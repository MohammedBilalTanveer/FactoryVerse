"""Idempotency-Key handling (API_CONTRACTS §0).

Same key + same actor + same endpoint → replay the stored (status, body). Same key, different body →
409 IDEMPOTENCY_KEY_REUSED. Only successful responses are stored; the record is written in the same
transaction as the state change.
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from typing import Any

from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.timeutil import utcnow
from app.models import IdempotencyKey
from app.services.context import ActionContext

Handler = Callable[[], tuple[int, Any]]
Replay = Callable[[int, Any], tuple[int, Any]]


def request_hash(body: Any) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":"), default=str).encode()).hexdigest()


def _lookup(db: Session, key: str, actor: str, endpoint: str) -> IdempotencyKey | None:
    return db.execute(select(IdempotencyKey).where(IdempotencyKey.key == key, IdempotencyKey.actor_id == actor,
                                                   IdempotencyKey.endpoint == endpoint)).scalar_one_or_none()


def _replay(row: IdempotencyKey, h: str, key: str) -> tuple[int, Any]:
    if row.request_hash != h:
        raise AppError(409, "IDEMPOTENCY_KEY_REUSED",
                       "This Idempotency-Key was already used with a different request body.",
                       {"idempotencyKey": key})
    return row.status_code, row.response


def run(db: Session, ctx: ActionContext, endpoint: str, body: Any, handler: Handler,
        *, store_transform: Callable[[Any], Any] | None = None, on_replay: Replay | None = None) -> JSONResponse:
    """Execute `handler` (which mutates via services, without committing) exactly once per key."""
    key = ctx.idempotency_key
    actor = ctx.principal.actor_key
    h = request_hash(body)
    if key:
        row = _lookup(db, key, actor, endpoint)
        if row is not None:
            status, resp = _replay(row, h, key)
            if on_replay is not None:
                status, resp = on_replay(status, resp)
                db.commit()
            return JSONResponse(status_code=status, content=resp, headers={"Idempotent-Replayed": "true"})
    try:
        status, resp = handler()
    except AppError:
        if not key:
            raise
        # a concurrent request with the same key may have committed while we waited on the row lock; the loser
        # of that race must see the winner's stored response, not a spurious conflict
        db.rollback()
        row = _lookup(db, key, actor, endpoint)
        if row is None:
            raise
        status, resp = _replay(row, h, key)
        if on_replay is not None:
            status, resp = on_replay(status, resp)
            db.commit()
        return JSONResponse(status_code=status, content=resp, headers={"Idempotent-Replayed": "true"})
    if key:
        stored = store_transform(resp) if store_transform else resp
        db.add(IdempotencyKey(key=key, actor_id=actor, endpoint=endpoint, request_hash=h, status_code=status,
                              response=stored, created_at=utcnow()))
    try:
        db.commit()
    except IntegrityError:
        # a concurrent request with the same key won the race → replay its stored response
        db.rollback()
        row = _lookup(db, key, actor, endpoint) if key else None
        if row is None:
            raise
        status, resp = _replay(row, h, key)
        if on_replay is not None:
            status, resp = on_replay(status, resp)
            db.commit()
        return JSONResponse(status_code=status, content=resp, headers={"Idempotent-Replayed": "true"})
    return JSONResponse(status_code=status, content=resp)
