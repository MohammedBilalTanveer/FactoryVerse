"""FastAPI router exposing ``/ws/voice`` (API_CONTRACTS.md §6).

Mounted into the backend app by ``backend/app/main.py`` (INTEGRATION_GUIDE.md §3.3)::

    from services.voice.router import router as voice_router
    app.include_router(voice_router)

Authentication: the first frame is ``{"type": "auth", "token": <JWT>}``, so the JWT stays out of URLs and
access logs. It is checked by calling ``GET /api/auth/me`` on the backend (no Python imports from
``backend.app``). The older ``?token=`` form is still accepted for clients that have not been updated. All
business calls go over HTTP to ``FACTORYVERSE_API_BASE_URL``.
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections import Counter
from dataclasses import dataclass
from typing import Any, Callable, Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from services.agent.invoker import AgentInvoker
from services.agent.tools import is_error
from services.config import ServiceSettings, load_settings, make_genai_client

from .backend_api import ServiceApi, WorkerApi
from .factory_events import FactoryEventsSubscriber, factory_events_url
from .gateway import VoiceGateway
from .live_bridge import GeminiLiveBridge
from services.redact import describe_exception

log = logging.getLogger("factoryverse.voice.router")

router = APIRouter()

AUTH_TIMEOUT_S = 10.0
MAX_AUTH_FRAME_CHARS = 8192
MAX_SESSIONS_PER_USER = 4  # several tabs are fine; an open loop of paid Live sessions is not
_active_sessions: Counter[str] = Counter()


@dataclass
class GatewayDeps:
    """Overridable wiring (tests inject fakes; production uses the defaults)."""

    settings_factory: Callable[[], ServiceSettings] = load_settings
    transport: Any = None  # httpx transport for backend calls (tests: httpx.MockTransport)
    live_client_factory: Optional[Callable[[ServiceSettings], Any]] = None  # → google.genai.Client-like
    live_enabled: bool = True
    events_enabled: bool = True
    events_connect: Optional[Callable[..., Any]] = None  # websockets.connect-like
    invoker_factory: Optional[Callable[[ServiceSettings], AgentInvoker]] = None


deps = GatewayDeps()
_invoker_cache: dict[str, AgentInvoker] = {}


def configure(**kwargs: Any) -> GatewayDeps:
    """Replace wiring (used by tests). Returns the active deps."""
    global deps
    deps = GatewayDeps(**{**deps.__dict__, **kwargs})
    _invoker_cache.clear()
    return deps


def _get_invoker(settings: ServiceSettings) -> AgentInvoker:
    if deps.invoker_factory is not None:
        return deps.invoker_factory(settings)
    key = f"{settings.agent_backend_mode}|{settings.agent_runtime_resource_name}|{settings.gemini_agent_model}|{settings.api_base}"
    inv = _invoker_cache.get(key)
    if inv is None:
        inv = AgentInvoker(settings, transport=deps.transport)
        _invoker_cache[key] = inv
    return inv


def _live_factory(settings: ServiceSettings) -> Optional[Callable[[VoiceGateway], Any]]:
    if not deps.live_enabled:
        return None
    client_factory = deps.live_client_factory or make_genai_client

    def factory(gw: VoiceGateway) -> GeminiLiveBridge:
        return GeminiLiveBridge(
            client=client_factory(settings),
            model=settings.gemini_live_model,
            on_message=gw.on_live_message,
            on_status=gw.on_live_status,
            voice_name=settings.gemini_live_voice,
            language=gw.language,
            max_reconnects=settings.voice_live_max_reconnects,
            connect_timeout=settings.voice_live_connect_timeout_seconds,
        )

    return factory


def _events_factory(settings: ServiceSettings, worker: WorkerApi) -> Optional[Callable[[VoiceGateway], Any]]:
    if not deps.events_enabled:
        return None

    async def url() -> str:
        return factory_events_url(settings.api_base, await worker.events_ticket())

    def factory(gw: VoiceGateway) -> FactoryEventsSubscriber:
        return FactoryEventsSubscriber(
            url,
            gw.on_factory_event,
            on_reconnect=gw.catch_up_events,
            connect=deps.events_connect,
        )

    return factory


async def _read_auth_frame(websocket: WebSocket) -> str:
    """The token from the first frame; "" when it is missing, malformed or late."""
    try:
        msg = await asyncio.wait_for(websocket.receive(), timeout=AUTH_TIMEOUT_S)
        text = msg.get("text") or ""
        if len(text) > MAX_AUTH_FRAME_CHARS:
            return ""
        obj = json.loads(text)
    except (asyncio.TimeoutError, ValueError):
        return ""
    if not isinstance(obj, dict) or obj.get("type") != "auth":
        return ""
    return str(obj.get("token") or "")


@router.websocket("/ws/voice")
async def voice_ws(websocket: WebSocket) -> None:
    settings = deps.settings_factory()
    await websocket.accept()
    token = websocket.query_params.get("token") or await _read_auth_frame(websocket)

    async def send_error_and_close(code: str, message: str, close_code: int, retryable: bool = False) -> None:
        try:
            await websocket.send_text(json.dumps({"type": "error", "code": code, "message": message, "retryable": retryable}))
            await websocket.close(code=close_code)
        except Exception:  # noqa: BLE001
            pass

    if not token:
        await send_error_and_close("UNAUTHENTICATED", "Sign in before starting voice.", 4401)
        return
    worker = WorkerApi(settings.api_base, token, transport=deps.transport, timeout=settings.voice_http_timeout_seconds)
    me = await worker.me()
    if is_error(me) or not isinstance(me, dict) or not me.get("id"):
        err = me["error"] if is_error(me) else {"code": "UNAUTHENTICATED", "message": "Invalid user"}
        unavailable = err.get("code") == "UPSTREAM_UNAVAILABLE"
        await worker.aclose()
        await send_error_and_close(
            "UPSTREAM_UNAVAILABLE" if unavailable else "UNAUTHENTICATED",
            str(err.get("message") or "Authentication failed"),
            1011 if unavailable else 4401,
            retryable=unavailable,
        )
        return

    user_id = str(me["id"])
    if _active_sessions[user_id] >= MAX_SESSIONS_PER_USER:
        await worker.aclose()
        await send_error_and_close(
            "TOO_MANY_VOICE_SESSIONS", "Voice is already open in several tabs. Close one and try again.", 4429, retryable=True
        )
        return
    _active_sessions[user_id] += 1

    service = ServiceApi(
        settings.api_base, settings.service_api_token, on_behalf_of=str(me["id"]), transport=deps.transport,
        timeout=settings.voice_http_timeout_seconds,
    )

    async def send_json(frame: dict[str, Any]) -> None:
        await websocket.send_text(json.dumps(frame, default=str))

    async def send_bytes(data: bytes) -> None:
        await websocket.send_bytes(data)

    gw = VoiceGateway(
        settings=settings,
        user=me,
        token=token,
        send_json=send_json,
        send_bytes=send_bytes,
        invoker=_get_invoker(settings),
        worker_api=worker,
        service_api=service if settings.service_api_token else None,
        live_factory=_live_factory(settings),
        events_factory=_events_factory(settings, worker),
    )
    try:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            data = msg.get("bytes")
            if data is not None:
                await gw.handle_audio(data)
                continue
            text = msg.get("text")
            if text is None:
                continue
            try:
                obj = json.loads(text)
            except ValueError:
                await gw.send_error("BAD_FRAME", "Text frames must be JSON.", False)
                continue
            if not isinstance(obj, dict):
                await gw.send_error("BAD_FRAME", "Frame must be a JSON object.", False)
                continue
            await gw.handle_message(obj)
            if obj.get("type") == "session.end":
                break
    except WebSocketDisconnect:
        pass
    except Exception as exc:  # noqa: BLE001
        log.error("voice websocket failed: %s", describe_exception(exc, settings.api_key, token), exc_info=log.isEnabledFor(logging.DEBUG))
        await gw.send_error("GATEWAY_ERROR", "The voice session ran into a problem and is restarting.", True)
    finally:
        _active_sessions[user_id] -= 1
        if _active_sessions[user_id] <= 0:
            del _active_sessions[user_id]
        await gw.close()
        try:
            await websocket.close()
        except Exception:  # noqa: BLE001
            pass


async def on_startup(app: Any) -> None:  # optional hook for backend/app/main.py
    app.state.voice_gateway_backend = _get_invoker(deps.settings_factory()).selection.__dict__


async def on_shutdown(app: Any) -> None:
    _invoker_cache.clear()
