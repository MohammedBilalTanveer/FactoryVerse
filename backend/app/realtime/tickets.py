"""Short-lived, single-use WebSocket tickets.

Browsers cannot send an Authorization header on a WebSocket, and a JWT in `?token=` ends up in proxy and
access logs. Instead the signed-in client calls `POST /api/auth/ws-ticket` (Bearer JWT over HTTPS) and then
opens `/ws/factory-events?ticket=<opaque>`. A ticket is random (32 bytes), bound to one user and one purpose
(`factory-events` | `voice`), valid for `WS_TICKET_TTL_SECONDS` (default 60 s) and consumed on first use.
Only the SHA-256 of the ticket is kept (in process memory). Even if a ticket leaks into a log it is already
dead after the handshake.

Limitation: the store is per process. With several backend workers/replicas use sticky routing for the
handshake or move the store to a shared cache (documented in docs/security/DEPLOYMENT_SECURITY.md).
"""
from __future__ import annotations

import hashlib
import secrets
import threading
import time
from dataclasses import dataclass

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.errors import AppError, forbidden, validation
from app.core.metrics import metrics
from app.core.security import Principal, get_principal

PURPOSES = ("factory-events", "voice")
MAX_OUTSTANDING = 5000


@dataclass
class _Ticket:
    user_id: str
    purpose: str
    expires: float


_store: dict[str, _Ticket] = {}
_lock = threading.Lock()


def _h(ticket: str) -> str:
    return hashlib.sha256(ticket.encode()).hexdigest()


def issue(user_id: str, purpose: str, ttl: float | None = None) -> tuple[str, int]:
    ttl = get_settings().ws_ticket_ttl_seconds if ttl is None else ttl
    raw = secrets.token_urlsafe(32)
    now = time.monotonic()
    with _lock:
        if len(_store) >= MAX_OUTSTANDING:
            for k in [k for k, t in _store.items() if t.expires < now]:
                _store.pop(k, None)
            if len(_store) >= MAX_OUTSTANDING:
                raise AppError(429, "RATE_LIMITED", "Too many outstanding WebSocket tickets.")
        _store[_h(raw)] = _Ticket(user_id, purpose, now + ttl)
    metrics.inc("ws_ticket_issued_total", purpose=purpose)
    return raw, int(ttl)


def consume(ticket: str | None, purpose: str) -> str:
    """Return the user id the ticket was issued for, or raise 401. Always single use."""
    if not ticket:
        raise AppError(401, "UNAUTHENTICATED", "WebSocket ticket required.")
    with _lock:
        t = _store.pop(_h(ticket), None)  # pop first: a wrong-purpose or expired ticket is burned as well
    if t is None or t.expires < time.monotonic() or t.purpose != purpose:
        metrics.inc("ws_ticket_rejected_total", purpose=purpose)
        raise AppError(401, "UNAUTHENTICATED", "WebSocket ticket invalid, expired or already used.")
    return t.user_id


def clear() -> None:
    with _lock:
        _store.clear()


class TicketIn(BaseModel):
    purpose: str = "factory-events"


router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/ws-ticket")
def create_ticket(body: TicketIn, p: Principal = Depends(get_principal)):
    if body.purpose not in PURPOSES:
        raise validation("purpose must be one of: " + ", ".join(PURPOSES))
    if p.is_service:
        raise forbidden("The service token cannot request browser WebSocket tickets.")
    if p.user is None:
        raise validation("A signed-in user is required to request a ticket.")
    ticket, ttl = issue(str(p.user.id), body.purpose)
    return {"ticket": ticket, "purpose": body.purpose, "expiresInSeconds": ttl}
