from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import AuditLog
from app.services.context import ActionContext


def write_audit(db: Session, ctx: ActionContext | None, entity_type: str, entity_id: str, action: str,
                before: dict[str, Any] | None = None, after: dict[str, Any] | None = None) -> AuditLog:
    p = ctx.principal if ctx else None
    row = AuditLog(
        actor_id=p.user_id if p else None,
        actor_role=p.role if p else "SYSTEM",
        entity_type=entity_type,
        entity_id=str(entity_id),
        action=action,
        request_id=ctx.request_id if ctx else None,
        idempotency_key=ctx.idempotency_key if ctx else None,
        before=before,
        after=after,
        created_at=utcnow(),
    )
    db.add(row)
    return row
