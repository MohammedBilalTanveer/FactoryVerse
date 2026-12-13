from __future__ import annotations

import logging

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import action_context
from app.core.config import get_settings
from app.core.errors import forbidden, not_found
from app.db.session import get_db, new_session
from app.services import demo
from app.services.context import ActionContext
from app.services.telemetry import simulator

router = APIRouter(prefix="/api", tags=["system"])
log = logging.getLogger("factoryverse.system")


@router.get("/health")
def health():
    s = get_settings()
    db_ok = "ok"
    try:
        db = new_session()
        try:
            db.execute(text("SELECT 1"))
        finally:
            db.close()
    except Exception as exc:  # noqa: BLE001 - reported as status; class name only (messages can carry the DSN)
        log.warning("health check: database unavailable (%s)", exc.__class__.__name__)
        db_ok = "error"
    return {
        "status": "ok" if db_ok == "ok" else "degraded",
        "db": db_ok,
        "telemetrySimulator": "running" if simulator.running else "stopped",
        "geminiConfigured": s.gemini_configured,
        "agentBackendMode": s.agent_backend,
        "version": s.app_version,
    }


@router.post("/demo/reset")
def demo_reset(ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    if get_settings().is_production:  # defence in depth: the middleware blocks it too (BlockedRoutesMiddleware)
        raise not_found("NOT_FOUND", "Not found.")
    if not get_settings().is_development and ctx.principal.role not in ("SUPERVISOR", "MANAGER"):
        raise forbidden("Only SUPERVISOR or MANAGER can reset the demo.")
    return demo.reset_demo(db, ctx)
