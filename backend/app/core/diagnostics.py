"""Operational endpoints: readiness probe and metrics export (no secrets, no user data)."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, Response
from sqlalchemy import text

from app.core.config import get_settings
from app.core.metrics import metrics
from app.core.security import require_roles
from app.db.session import new_session

router = APIRouter(tags=["diagnostics"])
log = logging.getLogger("factoryverse.diagnostics")


def _alembic_head() -> str | None:
    try:
        from alembic.config import Config
        from alembic.script import ScriptDirectory

        from app.core.config import BACKEND_DIR

        cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        return ScriptDirectory.from_config(cfg).get_current_head()
    except Exception as exc:  # noqa: BLE001 - readiness reports "unknown"
        log.warning("could not read the alembic head (%s)", exc.__class__.__name__)
        return None


@router.get("/api/ready")
def ready(response: Response):
    """Readiness: DB reachable and migrated to head. Optional integrations are reported, not required."""
    s = get_settings()
    checks: dict[str, str] = {}
    db = new_session()
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = "ok"
        try:
            cur = db.execute(text("SELECT version_num FROM alembic_version")).scalar()
            head = _alembic_head()
            checks["migrations"] = "ok" if head and cur == head else ("behind" if head else "unknown")
        except Exception as exc:  # noqa: BLE001
            log.warning("readiness: migration table unreadable (%s)", exc.__class__.__name__)
            db.rollback()
            checks["migrations"] = "missing"
    except Exception as exc:  # noqa: BLE001
        log.warning("readiness: database unavailable (%s)", exc.__class__.__name__)
        checks["database"] = "error"
    finally:
        db.close()
    ok = checks.get("database") == "ok" and checks.get("migrations") in ("ok", "unknown")
    response.status_code = 200 if ok else 503
    return {"status": "ready" if ok else "not-ready", "checks": checks,
            "integrations": {"gemini": "configured" if s.gemini_configured else "not-configured",
                             "embeddings": "enabled" if s.embeddings_enabled else "disabled"},
            "environment": "production-like" if s.is_production else "local", "version": s.app_version}


@router.get("/api/diagnostics/metrics", dependencies=[Depends(require_roles("MANAGER", "PLANT_ADMIN", "SUPERVISOR"))])
def metrics_json():
    return metrics.snapshot()


@router.get("/api/diagnostics/metrics.prom", dependencies=[Depends(require_roles("MANAGER", "PLANT_ADMIN", "SUPERVISOR"))])
def metrics_prom():
    return Response(metrics.prometheus(), media_type="text/plain; version=0.0.4")
