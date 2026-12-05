"""OFFLINE-RULES: OFFLINE_TEXT voice sessions (typed input, deterministic orchestrator, no LLM)
against the in-memory fake backend, plus the /ws/voice router over a real Starlette WebSocket."""
from __future__ import annotations

import asyncio
import json

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.voice import router as voice_router_module
from services.voice.gateway import OFFLINE_PREFIX

from .conftest import build_gateway, make_settings
from .fakes import SUPERVISOR_TOKEN, WORKER_TOKEN, FakeBackend, wait_until

pytestmark = pytest.mark.offline_rules

CTX = {"selectedAssetId": None, "currentZoneId": None, "viewMode": "overview"}


async def say(gw, frames, text: str) -> list[dict]:
    n = len(frames.json)
    await gw.handle_message({"type": "text.input", "text": text})
    await wait_until(lambda: any(f.get("type") == "transcript" and f["role"] == "assistant" for f in frames.json[n:]), timeout=5)
    await wait_until(lambda: not gw._offline_lock.locked(), timeout=5)
    return frames.json[n:]


def assistant_text(new: list[dict]) -> str:
    return [f for f in new if f.get("type") == "transcript" and f["role"] == "assistant"][-1]["text"]


async def test_offline_full_flow_report_correct_confirm_approve(backend) -> None:
    gw, frames, _ = build_gateway(backend)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    ready = frames.last("session.ready")
    assert ready["mode"] == "OFFLINE_TEXT" and ready["liveModel"] is None and ready["agentBackend"] == "OFFLINE_RULES"
    assert backend.voice_sessions[gw.session_id]["mode"] == "OFFLINE_TEXT"

    # 1. report
    new = await say(gw, frames, "CNC Milling Centre A alli vibration jaasti ide")
    text = assistant_text(new)
    assert text.startswith(OFFLINE_PREFIX) and "CNC-A01" in text and "Request MR-000001" in text
    cnc = next(iter(backend.work_orders.values()))
    assert gw.proposal and gw.proposal.work_order_id == cnc["id"]
    assert [f["role"] for f in new if f["type"] == "transcript"][0] == "user"
    assert any(f["type"] == "latency" for f in new)

    # 2. correction
    new = await say(gw, frames, "Wait, not CNC A — I meant the hydraulic press")
    assert cnc["status"] == "SUPERSEDED"
    hyd = [w for w in backend.work_orders.values() if w["assetId"] == "HYD-P01"][0]
    assert hyd["status"] == "AWAITING_WORKER_CONFIRMATION" and gw.proposal.work_order_id == hyd["id"]
    assert "superseded" in assistant_text(new) and "HYD-P01" in assistant_text(new)

    # 3. confirm with the worker's own words
    new = await say(gw, frames, "yes, submit")
    confirm = backend.calls("POST", r"/confirm$")
    assert [c["path"] for c in confirm] == [f"/api/work-orders/{hyd['id']}/confirm"]
    assert confirm[0]["json"]["utterance"] == "yes, submit" and confirm[0]["auth"] == f"Bearer {WORKER_TOKEN}"
    # HYD vibration with normal telemetry → no approval needed → CREATED immediately with backend number
    if hyd["status"] == "CREATED":
        assert hyd["workOrderNumber"] in assistant_text(new)
    else:
        assert hyd["status"] == "PENDING_SUPERVISOR_APPROVAL"
    assert gw.proposal is None
    await gw.close()


async def test_offline_supervisor_approval_relayed(backend) -> None:
    gw, frames, _ = build_gateway(backend)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    await say(gw, frames, "CNC Milling Centre A alli vibration jaasti ide")
    new = await say(gw, frames, "houdu")
    wo = next(iter(backend.work_orders.values()))
    assert wo["status"] == "PENDING_SUPERVISOR_APPROVAL" and "waiting for supervisor approval" in assistant_text(new)
    async with httpx.AsyncClient(transport=backend.transport(), base_url="http://fv.test") as c:
        assert (await c.post(f"/api/work-orders/{wo['id']}/approve", json={},
                             headers={"Authorization": f"Bearer {SUPERVISOR_TOKEN}"})).status_code == 200
    for ev in backend.events:
        await gw.on_factory_event(ev)
    relayed = [f for f in frames.of("transcript") if f["role"] == "assistant" and wo["workOrderNumber"] in f["text"]]
    assert relayed and relayed[-1]["text"].startswith(OFFLINE_PREFIX)
    assert frames.stages()[-1] == "COMMITTED"
    await gw.close()


async def test_offline_negative_cancels_and_audio_rejected(backend) -> None:
    gw, frames, _ = build_gateway(backend)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    await gw.handle_audio(b"\x00\x00" * 160)
    err = frames.last("error")
    assert err["code"] == "AUDIO_NOT_AVAILABLE" and not err["retryable"]
    await say(gw, frames, "Hydraulic press alli tumba shabda barta ide")
    new = await say(gw, frames, "no, cancel it")
    wo = next(iter(backend.work_orders.values()))
    assert wo["status"] == "CANCELLED" and "cancelled" in assistant_text(new)
    assert backend.calls("POST", r"/confirm$") == []
    new = await say(gw, frames, "yes")
    assert "no proposal waiting" in assistant_text(new)
    await gw.close()


async def test_offline_navigation_status_and_clarification(backend) -> None:
    gw, frames, _ = build_gateway(backend)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    new = await say(gw, frames, "take me to the hydraulic press")
    assert {"type": "ui.navigate", "assetId": "HYD-P01"} in new
    new = await say(gw, frames, "the CNC is vibrating")
    assert "Which machine" in assistant_text(new) and not backend.work_orders
    new = await say(gw, frames, "CNC A")
    assert any(w["assetId"] == "CNC-A01" for w in backend.work_orders.values())
    new = await say(gw, frames, "what is the status of CNC A")
    assert "AWAITING_WORKER_CONFIRMATION" in assistant_text(new)
    await gw.close()


# ───────────────────────── router over a real WebSocket ─────────────────────────

@pytest.fixture
def ws_app():
    fb = FakeBackend()
    voice_router_module.configure(
        settings_factory=lambda: make_settings(), transport=fb.transport(), events_enabled=False, live_enabled=False,
    )
    app = FastAPI()
    app.include_router(voice_router_module.router)
    yield app, fb
    voice_router_module.configure(settings_factory=voice_router_module.load_settings, transport=None,
                                  events_enabled=True, live_enabled=True)


def test_ws_rejects_bad_token(ws_app) -> None:
    app, fb = ws_app
    with TestClient(app) as client:
        with client.websocket_connect("/ws/voice?token=nope") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "error" and msg["code"] == "UNAUTHENTICATED"
    assert fb.calls("GET", r"/api/auth/me$")[0]["auth"] == "Bearer nope"


def test_ws_offline_session_over_router(ws_app) -> None:
    app, fb = ws_app
    with TestClient(app) as client:
        with client.websocket_connect(f"/ws/voice?token={WORKER_TOKEN}") as ws:
            ws.send_text(json.dumps({"type": "session.start", "language": "kn-IN", "context": CTX, "inputSampleRate": 16000}))
            frames = []
            while not any(f.get("type") == "session.ready" for f in frames):
                frames.append(ws.receive_json())
            ready = [f for f in frames if f["type"] == "session.ready"][0]
            assert ready["mode"] == "OFFLINE_TEXT" and ready["outputSampleRate"] == 24000
            ws.send_bytes(b"\x00\x00" * 10)
            ws.send_text(json.dumps({"type": "text.input", "text": "Hydraulic press alli tumba shabda barta ide"}))
            got = []
            while not any(f.get("type") == "transcript" and f.get("role") == "assistant" for f in got):
                got.append(ws.receive_json())
            types_seen = {f["type"] for f in got}
            assert {"error", "transcript", "tool.call", "tool.result", "workflow.update", "ui.select_asset"} <= types_seen
            assert any(f.get("stage") == "AWAITING_WORKER_CONFIRMATION" for f in got)
            ws.send_text(json.dumps({"type": "session.end"}))
    assert fb.work_orders and next(iter(fb.work_orders.values()))["assetId"] == "HYD-P01"
    sess = next(iter(fb.voice_sessions.values()))
    assert sess["language"] == "kn-IN" and "endedAt" in sess and "audio" not in json.dumps(sess).lower().replace("audiobytes", "")
