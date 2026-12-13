"""FactoryVerse backend — FastAPI application.

Run (from backend/):  ../.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8130
"""
from __future__ import annotations

import asyncio
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select

from app.api.routes import assets, auth, factory, internal, knowledge_inventory, layout_admin, system, workflow
from app.core import diagnostics
from app.core.config import get_settings, production_config_problems
from app.core.errors import install_error_handlers
from app.core.http_guard import AccessLogMiddleware, BlockedRoutesMiddleware, BodyLimitMiddleware, RateLimitMiddleware, SecurityHeadersMiddleware
from app.core.logging_safe import configure_logging, register_secret_values
from app.core.request_context import RequestIdMiddleware
from app.db.session import get_engine, new_session
from app.models import Asset
from app.realtime import tickets, ws
from app.realtime.manager import bus
from app.services import demo
from app.services.knowledge import embeddings
from app.services.telemetry import simulator

settings = get_settings()
register_secret_values(settings.jwt_secret, settings.service_api_token, settings.gemini_api_key,
                       settings.demo_user_password)
configure_logging(settings.log_level, settings.json_logs)
log = logging.getLogger("factoryverse")

_problems = production_config_problems(settings)
if _problems:  # fail closed: a production-like environment must not start with dev defaults
    raise RuntimeError("Unsafe configuration for APP_ENV=%s: %s" % (settings.app_env, "; ".join(_problems)))

# (method, path) -> (max requests, window seconds); per client address
RATE_RULES = {
    ("POST", "/api/auth/login"): (10, 60.0),
    ("POST", "/api/auth/demo-login"): (60, 60.0),
    ("POST", "/api/auth/ws-ticket"): (60, 60.0),
    ("POST", "/api/knowledge/documents"): (20, 60.0),
    ("POST", "/api/knowledge/search"): (120, 60.0),
    ("POST", "/api/internal/voice-sessions"): (60, 60.0),
}


def _auto_seed() -> None:
    db = new_session()
    try:
        if db.execute(select(func.count()).select_from(Asset)).scalar_one() == 0:
            log.info("database has no assets: seeding from data/seed and data/sops")
            demo.seed_all(db)
    finally:
        db.close()


def _warm_read_cache() -> None:
    """Fill the layout / asset-list cache so the first client after a (cold) start does not pay for it."""
    from app.api.routes.assets import all_assets_payload
    from app.api.routes.factory import layout_payload

    db = new_session()
    try:
        layout_payload(db)
        all_assets_payload(db)
    except Exception:  # noqa: BLE001 - only an optimisation
        log.warning("read cache warm-up failed", exc_info=True)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    get_engine()
    bus.bind_loop(asyncio.get_running_loop())
    if settings.auto_seed:
        try:
            await asyncio.to_thread(_auto_seed)
        except Exception:  # noqa: BLE001 - app still starts; /api/health reports db status
            log.exception("auto-seed failed")
    if settings.read_cache_ttl_seconds > 0:
        asyncio.get_running_loop().run_in_executor(None, _warm_read_cache)  # in the background, not awaited
    if settings.embeddings_enabled:
        # a daemon thread, so a slow sign-in to Google never delays startup, reload or shutdown
        threading.Thread(target=embeddings.warm_up, name="embedding-warm-up", daemon=True).start()
    if settings.telemetry_simulator_enabled:
        simulator.start(settings.telemetry_interval_seconds)
    hook = getattr(app.state, "voice_on_startup", None)
    if hook:
        try:
            await hook(app)
        except Exception:  # noqa: BLE001
            log.exception("voice gateway on_startup failed")
    try:
        yield
    finally:
        hook = getattr(app.state, "voice_on_shutdown", None)
        if hook:
            try:
                await hook(app)
            except Exception:  # noqa: BLE001
                log.exception("voice gateway on_shutdown failed")
        await simulator.stop()
        bus.bind_loop(None)


def docs_enabled_for(s) -> bool:
    """Interactive API docs and the OpenAPI schema are a development aid only."""
    return not s.is_production


_docs = docs_enabled_for(settings)
app = FastAPI(title="FactoryVerse API", version=settings.app_version, lifespan=lifespan,
              docs_url="/docs" if _docs else None, redoc_url="/redoc" if _docs else None,
              openapi_url="/openapi.json" if _docs else None)
# innermost first; the last one added is the outermost
app.add_middleware(BlockedRoutesMiddleware, blocked={("POST", "/api/demo/reset")}, enabled=settings.is_production)
app.add_middleware(BodyLimitMiddleware, default_limit=settings.max_request_bytes,
                   route_limits={("POST", "/api/knowledge/documents"): settings.max_upload_request_bytes})
app.add_middleware(RateLimitMiddleware, rules=RATE_RULES, enabled=settings.rate_limit_enabled,
                   trust_proxy=settings.trust_proxy_headers)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origin_list, allow_credentials=True,
                   allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                   allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "If-Match", "X-Request-Id",
                                  "X-On-Behalf-Of"],
                   expose_headers=["X-Request-Id", "ETag", "Retry-After"])
app.add_middleware(SecurityHeadersMiddleware, hsts=settings.is_production)
app.add_middleware(AccessLogMiddleware)
app.add_middleware(RequestIdMiddleware)
install_error_handlers(app)

for r in (auth.router, system.router, factory.router, assets.router, knowledge_inventory.router, workflow.router,
          internal.router, layout_admin.router, ws.router, tickets.router, diagnostics.router):
    app.include_router(r)

# --- optional voice gateway (services/voice, Session 3) ---
import sys, pathlib
_ROOT = pathlib.Path(__file__).resolve().parents[2]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))
try:
    from services.voice.router import router as voice_router  # type: ignore
    app.include_router(voice_router)
    app.state.voice_gateway = "mounted"
except Exception as exc:  # noqa: BLE001 - the voice gateway is optional; the API must still start
    app.state.voice_gateway = f"unavailable: {exc!r}"
    log.warning("voice gateway not mounted: %s", exc.__class__.__name__)

# optional lifecycle hooks exported by services/voice/router.py (INTEGRATION_GUIDE §3.3)
if app.state.voice_gateway == "mounted":
    try:
        import services.voice.router as _voice_mod  # type: ignore

        app.state.voice_on_startup = getattr(_voice_mod, "on_startup", None)
        app.state.voice_on_shutdown = getattr(_voice_mod, "on_shutdown", None)
    except ImportError:  # pragma: no cover - the module was imported just above
        pass
