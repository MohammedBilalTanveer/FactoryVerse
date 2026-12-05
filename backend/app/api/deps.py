from __future__ import annotations

from fastapi import Depends, Query, Request

from app.core.request_context import get_request_id
from app.core.security import Principal, get_principal
from app.services.context import ActionContext


def action_context(request: Request, principal: Principal = Depends(get_principal)) -> ActionContext:
    key = request.headers.get("idempotency-key")
    return ActionContext(principal=principal, request_id=get_request_id(),
                         idempotency_key=key.strip()[:128] if key and key.strip() else None)


class Page:
    def __init__(self, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
        self.limit = limit
        self.offset = offset
