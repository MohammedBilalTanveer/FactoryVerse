"""Plant Admin layout configuration API (FACTORY_LAYOUT_CONTRACT.md §3). AGENT is always 403."""
from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Body, Depends, Header, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import action_context
from app.core.errors import AppError, validation
from app.core.permissions import EDIT_PERMISSIONS, require_permission
from app.core.security import Principal
from app.db.session import get_db
from app.services import idempotency
from app.services.context import ActionContext
from app.services.layout import admin
from app.services.layout import schema as layout_schema

router = APIRouter(prefix="/api/admin/factory/layout", tags=["factory-admin"])

VIEW = require_permission("viewFactoryConfiguration")
EDIT = require_permission(*EDIT_PERMISSIONS)


class CreateDraftIn(BaseModel):
    fromRevisionId: Optional[str] = None


class PublishIn(BaseModel):
    changeSummary: str = Field(min_length=1, max_length=2000)


class RollbackIn(BaseModel):
    toRevisionId: str
    changeSummary: Optional[str] = Field(None, max_length=2000)


def _if_match(value: str | None) -> int:
    if value is None:
        raise AppError(428, "PRECONDITION_REQUIRED", "If-Match: <draftVersion> is required.")
    v = value.strip().removeprefix("W/").strip('"')
    try:
        return int(v)
    except ValueError as exc:
        raise validation("If-Match must be the integer draftVersion.", ifMatch=value) from exc


def _need_key(ctx: ActionContext) -> None:
    if not ctx.idempotency_key:
        raise validation("Idempotency-Key header is required.")


@router.get("/draft")
def get_draft(db: Session = Depends(get_db), _: Principal = Depends(VIEW)):
    return admin.draft_out(db, admin.get_draft(db))


@router.post("/draft", status_code=201)
def create_draft(body: CreateDraftIn | None = Body(None), db: Session = Depends(get_db), _: Principal = Depends(EDIT),
                 ctx: ActionContext = Depends(action_context)):
    d = admin.create_draft(db, ctx, body.fromRevisionId if body else None)
    out = admin.draft_out(db, d)
    db.commit()
    return out


@router.put("/draft")
def put_draft(doc: Any = Body(...), if_match: str | None = Header(None, alias="If-Match"),
              db: Session = Depends(get_db), _: Principal = Depends(EDIT), ctx: ActionContext = Depends(action_context)):
    version = _if_match(if_match)
    errs = layout_schema.check(doc)
    if errs:
        raise validation("The layout document is malformed.", errors=errs)
    d = admin.replace_draft(db, ctx, doc, version)
    out = admin.draft_out(db, d)
    db.commit()
    return out


@router.delete("/draft", status_code=204)
def delete_draft(db: Session = Depends(get_db), _: Principal = Depends(EDIT), ctx: ActionContext = Depends(action_context)):
    admin.discard_draft(db, ctx)
    db.commit()


@router.post("/draft/validate")
def validate_draft(db: Session = Depends(get_db), _: Principal = Depends(require_permission("validateFactoryLayout")),
                   ctx: ActionContext = Depends(action_context)):
    res = admin.validate_draft(db, ctx)
    db.commit()
    return res


@router.post("/draft/publish")
def publish(request: Request, body: PublishIn, db: Session = Depends(get_db),
            _: Principal = Depends(require_permission("publishFactoryLayout")),
            ctx: ActionContext = Depends(action_context)):
    _need_key(ctx)
    return idempotency.run(db, ctx, request.url.path, body.model_dump(),
                           lambda: (200, admin.publish_draft(db, ctx, body.changeSummary)))


@router.post("/rollback")
def rollback(request: Request, body: RollbackIn, db: Session = Depends(get_db),
             _: Principal = Depends(require_permission("rollbackFactoryLayout")),
             ctx: ActionContext = Depends(action_context)):
    _need_key(ctx)
    return idempotency.run(db, ctx, request.url.path, body.model_dump(),
                           lambda: (200, admin.rollback(db, ctx, body.toRevisionId, body.changeSummary)))


@router.get("/versions/{revision_id}")
def version(revision_id: str, db: Session = Depends(get_db), _: Principal = Depends(require_permission("viewLayoutHistory"))):
    return admin.revision_snapshot(db, revision_id)
