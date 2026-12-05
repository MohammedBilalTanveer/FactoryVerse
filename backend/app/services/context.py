from __future__ import annotations

from dataclasses import dataclass

from app.core.security import Principal


@dataclass
class ActionContext:
    """Who is acting and how the request is identified (audit + idempotency)."""

    principal: Principal
    request_id: str | None = None
    idempotency_key: str | None = None
