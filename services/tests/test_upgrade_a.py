"""Session A upgrade tests: auth resolution, redaction, diagnostics, Live lifecycle/failure branches,
agent authority boundary, correction chain and ambiguous-asset behaviour.

Labels: UNIT / MOCKED-AI / OFFLINE-RULES. Nothing here calls Google services.
"""
from __future__ import annotations

import asyncio
import json
import logging

import pytest
from google.genai import types

from services import config as cfg
from services.agent import tools as agent_tools
from services.agent.invoker import AgentInvoker
from services.agent.offline_orchestrator import run_offline_workflow
from services.agent.schemas import WorkflowRequest
from services.agent.tools import BackendClient
from services.redact import redact_text
from services.voice import diagnostics
from services.voice.live_bridge import LIVE_TOOL_DECLARATIONS

from . import fakes
from .conftest import API, build_gateway, make_settings
from .fakes import SERVICE_TOKEN, USERS, WORKER_TOKEN, FakeGenaiClient, wait_until
from .test_gateway_live import CTX, M, report_cnc, responses, start_live, tool_call, turn_complete, user_says

WORKER_ID = USERS[WORKER_TOKEN]["id"]
FAKE_KEY = "AIzaSyFAKEFAKEFAKEFAKEFAKEFAKE123456"


# ───────────────────────── auth resolution (UNIT) ─────────────────────────
@pytest.mark.unit
def test_duplicate_vertex_flag_is_reported_and_last_wins(tmp_path) -> None:
    env = tmp_path / ".env"
    env.write_text(
        "GEMINI_API_KEY=%s\nGOOGLE_GENAI_USE_VERTEXAI=false\nGOOGLE_CLOUD_PROJECT=p\nGOOGLE_GENAI_USE_VERTEXAI=true\n" % FAKE_KEY,
        encoding="utf-8",
    )
    dups = cfg.duplicate_env_keys(env)
    assert dups == {"GOOGLE_GENAI_USE_VERTEXAI": ["false", "true"]}
    assert FAKE_KEY not in json.dumps(dups)
    s = cfg.ServiceSettings(_env_file=str(env))
    assert s.google_genai_use_vertexai is True  # the last definition wins, and the resolver says so
    auth = cfg.resolve_auth(s, env_path=env, check_adc=False)
    assert auth.use_vertexai and auth.source == "GOOGLE_GENAI_USE_VERTEXAI"
    assert any("defined 2 times" in w for w in auth.warnings)
    assert any("API key is also set" in w for w in auth.warnings)
    assert FAKE_KEY not in json.dumps(auth.public())


@pytest.mark.unit
def test_explicit_auth_mode_overrides_legacy_flag_and_never_falls_back(monkeypatch) -> None:
    s = make_settings(gemini_api_key=FAKE_KEY, google_genai_use_vertexai=True, google_cloud_project="p", gemini_auth_mode="api_key")
    a = cfg.resolve_auth(s, check_adc=False)
    assert a.mode == "api_key" and not a.use_vertexai and a.source == "GEMINI_AUTH_MODE=api_key"
    # vertex selected without ADC: reported unusable, NOT silently switched to the API key
    monkeypatch.setattr(cfg, "_adc_available", lambda project: False)
    v = cfg.resolve_auth(make_settings(gemini_api_key=FAKE_KEY, google_cloud_project="p", gemini_auth_mode="vertex"))
    assert v.mode is None and v.use_vertexai and v.adc_available is False and "Application Default" in v.reason
    assert cfg.gemini_credentials(make_settings(gemini_api_key=FAKE_KEY, google_cloud_project="p", gemini_auth_mode="vertex")) is None
    # vertex without a project
    assert cfg.resolve_auth(make_settings(gemini_auth_mode="vertex"), check_adc=False).mode is None
    # unknown value is called out and treated as auto
    bad = cfg.resolve_auth(make_settings(gemini_auth_mode="bogus", gemini_api_key=FAKE_KEY), check_adc=False)
    assert bad.requested == "auto" and bad.mode == "api_key" and any("bogus" in w for w in bad.warnings)


@pytest.mark.unit
def test_export_genai_env_overwrites_ambient_values(monkeypatch) -> None:
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "true")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    cfg.export_genai_env(make_settings(gemini_api_key=FAKE_KEY, gemini_auth_mode="api_key"))
    import os

    assert os.environ["GOOGLE_GENAI_USE_VERTEXAI"] == "false" and os.environ["GOOGLE_API_KEY"] == FAKE_KEY


@pytest.mark.unit
def test_backend_selection_exposes_auth_without_secrets() -> None:
    inv = AgentInvoker(make_settings(gemini_api_key=FAKE_KEY, gemini_agent_model="m", agent_backend_mode="auto"))
    assert inv.backend == "LOCAL_ADK" and inv.selection.checks["auth"]["authMode"] == "api_key"
    assert FAKE_KEY not in json.dumps(inv.selection.__dict__, default=str)


# ───────────────────────── redaction + diagnostics (UNIT) ─────────────────────────
@pytest.mark.unit
def test_redaction_removes_keys_urls_and_tokens() -> None:
    raw = f"wss://x/ws?key={FAKE_KEY}&alt=1 failed; Authorization: Bearer abcdef1234567890; token=zzz999"
    out = redact_text(raw, "zzz999")
    assert FAKE_KEY not in out and "abcdef1234567890" not in out and "zzz999" not in out
    assert "REDACTED" in out


@pytest.mark.unit
def test_durations_missing_and_negative_marks_are_none() -> None:
    d = diagnostics.compute_durations({"t0_endOfSpeech": 1000, "t1_firstResponse": 1400, "t2_firstAudio": 900})
    assert d["speechEndToFirstResponseMs"] == 400
    assert d["speechEndToFirstSoundMs"] is None  # negative → not reported as a bogus duration
    assert d["toolMs"] is None and d["speechEndToWorkflowCompleteMs"] is None  # missing marks


@pytest.mark.unit
def test_percentiles_report_sample_size() -> None:
    recs = [{"durations": {"toolMs": v}} for v in (10, 20, 30, 40, 100)]
    s = diagnostics.summarise(recs, "toolMs")
    assert s["n"] == 5 and s["p50"] == 30 and s["p90"] == 100 and s["max"] == 100
    assert diagnostics.summarise([], "toolMs")["n"] == 0 and diagnostics.percentile([], 50) is None


@pytest.mark.mocked_ai
async def test_turn_diagnostics_have_durations_tools_and_no_text(backend, caplog) -> None:
    caplog.set_level(logging.INFO, logger="factoryverse.voice.diag")
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(user_says("CNC Milling Centre A alli vibration jaasti ide"))
    await s.inbox.put(tool_call("run_factory_workflow", {"request": "CNC Milling Centre A alli vibration jaasti ide"}, "c1"))
    await wait_until(lambda: responses(genai, "c1"))
    await s.inbox.put(model_audio_msg())
    await s.inbox.put(M(server_content=types.LiveServerContent(output_transcription=types.Transcription(text="secret read-back words"))))
    await s.inbox.put(turn_complete())
    await wait_until(lambda: frames.of("latency"))
    lat = frames.last("latency")
    assert lat["correlationId"].endswith("-" + lat["turnId"])
    assert {"t3_firstTranscript", "t7_workflowComplete", "t4_toolStart", "t5_toolEnd"} <= set(lat["marks"])
    rec = gw.metrics["diagnostics"][-1]
    assert rec["tools"][0]["name"] == "run_factory_workflow" and rec["tools"][0]["ok"] is True
    assert rec["durations"]["toolMs"] is not None and rec["connectMs"] is not None
    blob = json.dumps(rec) + "".join(r.getMessage() for r in caplog.records)
    assert "secret read-back" not in blob and "vibration" not in blob.lower() and "CNC" not in blob
    # the backend call carried the correlation id
    assert backend.requests and any(r.get("corr") for r in backend.requests if r["path"].endswith("/proposals"))
    await gw.close()


def model_audio_msg():
    return M(server_content=types.LiveServerContent(
        model_turn=types.Content(role="model", parts=[types.Part(inline_data=types.Blob(data=b"\x01\x00" * 8, mime_type="audio/pcm;rate=24000"))])))


# ───────────────────────── Live lifecycle / failure branches (MOCKED-AI) ─────────────────────────
@pytest.mark.mocked_ai
async def test_connect_timeout_falls_back_labelled_and_leaves_no_bridge(backend, monkeypatch) -> None:
    g = FakeGenaiClient()
    g.hang_connect = True
    from services.voice.live_bridge import GeminiLiveBridge

    s = make_settings(gemini_api_key=FAKE_KEY, gemini_live_model="fake-live-model")
    gw, frames, _ = build_gateway(backend, live=True, genai=g, settings=s)
    gw._live_factory = lambda w: GeminiLiveBridge(client=g, model="m", on_message=w.on_live_message, on_status=w.on_live_status,
                                                  max_reconnects=1, connect_timeout=0.05)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    assert frames.last("session.ready")["mode"] == "OFFLINE_TEXT" and gw.live is None
    err = frames.last("error")
    assert err["code"] == "LIVE_UNAVAILABLE" and err["retryable"] and "connect timeout" in err["message"]
    assert frames.last("session.ready")["connectMs"] is not None
    # audio is refused honestly in the fallback mode
    await gw.handle_audio(b"\x00\x00")
    assert frames.last("error")["code"] == "AUDIO_NOT_AVAILABLE"
    await gw.close()


@pytest.mark.mocked_ai
async def test_connect_error_message_is_redacted(backend) -> None:
    g = FakeGenaiClient()
    g.fail_connect = True
    g.connect_error = RuntimeError(f"403 PERMISSION_DENIED wss://host/live?key={FAKE_KEY}")
    gw, frames, _ = build_gateway(backend, live=True, genai=g, settings=make_settings(gemini_api_key=FAKE_KEY, gemini_live_model="m"))
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    msg = frames.last("error")["message"]
    assert "PERMISSION_DENIED" in msg and FAKE_KEY not in msg
    await gw.close()


@pytest.mark.mocked_ai
async def test_reconnect_limit_is_bounded_and_reported_failed(backend) -> None:
    gw, frames, genai = await start_live(backend)  # bridge max_reconnects=2
    genai.fail_after_first = True
    await genai.session.inbox.put(RuntimeError("socket dropped"))
    await wait_until(lambda: any(f.get("code") == "LIVE_FAILED" for f in frames.of("error")), timeout=15)
    assert frames.last("state")["state"] == "error"
    assert gw.live.reconnects <= 3 and len(genai.sessions) == 1  # never opened a second session
    # audio after the failure is dropped with a retryable notice, not queued forever
    await gw.handle_audio(b"\x00\x00" * 4)
    assert genai.sessions[0].sent_audio == []
    await gw.close()


@pytest.mark.mocked_ai
async def test_go_away_triggers_resumed_reconnect(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(M(session_resumption_update=types.LiveServerSessionResumptionUpdate(new_handle="h-7", resumable=True)))
    await s.inbox.put(M(go_away=types.LiveServerGoAway(time_left="5s")))
    await wait_until(lambda: len(genai.sessions) == 2)
    assert genai.configs[-1].session_resumption.handle == "h-7"
    await wait_until(lambda: frames.last("state")["state"] == "listening")
    # context is re-injected after the reconnect so the new connection knows what the worker is looking at
    assert sum(1 for t, c in genai.sessions[-1].client_content if t.startswith("[context]")) == 1
    await gw.close()


@pytest.mark.mocked_ai
async def test_close_cancels_bridge_and_stops_sending(backend) -> None:
    gw, frames, genai = await start_live(backend)
    bridge = gw.live
    await gw.close()
    assert bridge.connected is False and gw.live is None
    n = len(frames.json)
    await gw.send({"type": "state", "state": "idle"})
    assert len(frames.json) == n  # nothing is sent on a closed gateway
    await gw.close()  # idempotent


@pytest.mark.mocked_ai
async def test_new_session_start_tears_down_previous_live(backend) -> None:
    gw, frames, genai = await start_live(backend)
    first = gw.live
    await gw.handle_message({"type": "session.start", "language": "en-IN", "context": CTX, "inputSampleRate": 16000})
    assert gw.live is not first and first.connected is False and len(genai.sessions) == 2
    await gw.close()


@pytest.mark.mocked_ai
async def test_barge_in_discards_stale_state_and_marks_turn_interrupted(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(user_says("hello"))
    await s.inbox.put(model_audio_msg())
    await s.inbox.put(M(server_content=types.LiveServerContent(interrupted=True)))
    await wait_until(lambda: frames.of("interrupted"))
    assert gw.metrics["interruptions"] == 1
    await wait_until(lambda: gw.metrics["diagnostics"])
    assert gw.metrics["diagnostics"][-1]["interrupted"] is True
    await gw.close()


# ───────────────────────── authority boundary ─────────────────────────
FORBIDDEN = ("confirm", "approve", "reject", "commit", "publish", "rollback", "cancel", "supersede", "delete")


@pytest.mark.unit
def test_agent_tool_set_is_exactly_the_thirteen_read_and_propose_tools() -> None:
    names = [f.__name__ for f in agent_tools.ADK_TOOL_FUNCTIONS]
    assert len(names) == 13
    assert set(names) == {"gather_evidence", "find_asset", "get_asset_details", "get_asset_location", "get_factory_zone", "get_machine_telemetry",
                          "get_maintenance_history", "get_open_work_orders", "search_maintenance_sop", "check_spare_parts",
                          "report_fault", "create_maintenance_proposal", "get_work_order_status"}
    assert not [n for n in names if any(w in n for w in FORBIDDEN)]
    from services.agent.agent import build_agent

    assert {t.name for t in build_agent("m").tools} == set(names)


@pytest.mark.unit
def test_service_client_has_no_authority_methods() -> None:
    assert not [m for m in dir(BackendClient) if not m.startswith("_") and any(w in m for w in FORBIDDEN)]


@pytest.mark.offline_rules
async def test_agent_workflow_only_touches_allowed_endpoints(backend) -> None:
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="CNC Milling Centre A alli vibration jaasti ide"))
    assert r.stage == "AWAITING_WORKER_CONFIRMATION"
    for req in backend.requests:
        assert req["auth"] == f"Bearer {SERVICE_TOKEN}" and req["obo"] == WORKER_ID
        assert not any(w in req["path"] for w in ("/confirm", "/approve", "/reject", "/cancel", "/supersede", "/publish", "/rollback"))
        if req["method"] != "GET":
            assert req["path"] in ("/api/fault-reports", "/api/work-orders/proposals", "/api/knowledge/search")
    wo = backend.work_orders[r.work_order_id]
    assert wo["status"] == "AWAITING_WORKER_CONFIRMATION" and wo["workOrderNumber"] is None


@pytest.mark.unit
def test_live_tool_declarations_cannot_approve_or_publish() -> None:
    names = {d.name for d in LIVE_TOOL_DECLARATIONS}
    assert names == {"run_factory_workflow", "navigate_to_asset", "confirm_work_order", "cancel_work_order", "correct_asset",
                     "get_work_order_status", "show_overview"}


@pytest.mark.mocked_ai
async def test_model_cannot_confirm_with_invented_ids_or_unknown_tools(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await genai.session.inbox.put(tool_call("approve_work_order", {"work_order": "WO-2026-000001"}, "x1"))
    await genai.session.inbox.put(tool_call("confirm_work_order", {"work_order_id": "made-up", "confirmation_token": "t"}, "x2"))
    await wait_until(lambda: responses(genai, "x1") and responses(genai, "x2"))
    assert responses(genai, "x1")[0].response["error"]["code"] == "UNKNOWN_TOOL"
    assert responses(genai, "x2")[0].response["error"]["code"] == "NO_PENDING_PROPOSAL"
    assert not backend.calls("POST", r"/confirm$") and not backend.work_orders
    await gw.close()


@pytest.mark.mocked_ai
async def test_adk_failure_after_partial_tools_is_failed_retryable_without_second_backend(backend) -> None:
    async def source(request, user_id):
        yield {"content": {"parts": [{"function_call": {"id": "1", "name": "find_asset", "args": {"query": "cnc"}}}]}}
        yield {"content": {"parts": [{"function_response": {"id": "1", "name": "find_asset", "response": {"status": "RESOLVED"}}}]}}
        raise RuntimeError(f"429 RESOURCE_EXHAUSTED key={FAKE_KEY}")

    s = make_settings(gemini_api_key=FAKE_KEY, gemini_agent_model="m", agent_backend_mode="local_adk")
    inv = AgentInvoker(s, transport=backend.transport(), local_event_source=source)
    r = await inv.run(WorkflowRequest(request_text="cnc vibrating"), user_id=WORKER_ID)
    assert r.stage == "FAILED_RETRYABLE" and r.agent_backend == "LOCAL_ADK"
    assert FAKE_KEY not in json.dumps(r.error) and "RESOURCE_EXHAUSTED" in r.error["message"]
    assert backend.requests == [] and not backend.work_orders  # no offline fallback ran after the partial run


@pytest.mark.mocked_ai
async def test_adk_correction_supersedes_id_comes_from_state_not_model() -> None:
    inv = AgentInvoker(make_settings(agent_backend_mode="offline"))
    state = inv._session_state(WorkflowRequest(request_text="x", session_id="s1", correction_of_work_order_id="wo-old", correlation_id="c-1"))
    assert state == {"voice_session_id": "s1", "supersedes_work_order_id": "wo-old", "correlation_id": "c-1"}
    seen = {}

    class Ctx:
        user_id = WORKER_ID
        state = {"supersedes_work_order_id": "wo-old", "voice_session_id": "s1"}

    async def fake_call(ctx, method, *args, **kw):
        seen["args"] = args
        return {"ok": True}

    orig = agent_tools._call
    agent_tools._call = fake_call
    try:
        await agent_tools.create_maintenance_proposal("CNC-A01", "s", "VIBRATION", "d", "a", "INSPECTION", [], [], Ctx())
    finally:
        agent_tools._call = orig
    assert seen["args"][-1] == "wo-old"


# ───────────────────────── correction chain ─────────────────────────
@pytest.mark.mocked_ai
async def test_correction_to_unresolvable_machine_withdraws_old_proposal(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    old = next(iter(backend.work_orders.values()))
    await genai.session.inbox.put(tool_call("correct_asset", {"corrected_asset": "the zzz grinder"}, "k1"))
    await wait_until(lambda: responses(genai, "k1"))
    r = responses(genai, "k1")[0].response
    assert r["stage"] == "NEEDS_CLARIFICATION"
    # no replacement exists, so the wrong-asset proposal is explicitly withdrawn rather than left confirmable
    assert old["status"] == "SUPERSEDED" and len(backend.calls("POST", r"/supersede$")) == 1
    assert gw.proposal is None
    await gw.close()


@pytest.mark.offline_rules
async def test_offline_correction_is_a_single_proposal_call(backend) -> None:
    gw, frames, _ = build_gateway(backend)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    await gw.handle_message({"type": "text.input", "text": "CNC Milling Centre A alli vibration jaasti ide"})
    await wait_until(lambda: gw.proposal is not None)
    old_id = gw.proposal.work_order_id
    await gw.handle_message({"type": "text.input", "text": "wait, not CNC A, I meant the hydraulic press"})
    await wait_until(lambda: gw.proposal is not None and gw.proposal.asset_id == "HYD-P01")
    assert backend.calls("POST", r"/supersede$") == []
    assert backend.calls("POST", r"/api/work-orders/proposals$")[-1]["json"]["supersedesWorkOrderId"] == old_id
    assert backend.work_orders[old_id]["status"] == "SUPERSEDED"
    await gw.close()


# ───────────────────────── ambiguous / published assets ─────────────────────────
@pytest.mark.offline_rules
async def test_named_unknown_machine_does_not_fall_back_to_selected_asset(backend) -> None:
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        r = await run_offline_workflow(
            c, WorkflowRequest(request_text="the zzz grinder is vibrating", selected_asset_id="HYD-P01"))
    assert r.stage == "NEEDS_CLARIFICATION" and not backend.work_orders and not backend.calls("POST", r"/fault-reports")


@pytest.mark.offline_rules
async def test_ambiguous_machine_never_picks_first_candidate_even_with_selection(backend) -> None:
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="the CNC is vibrating", selected_asset_id="CNC-B02"))
    assert r.stage == "NEEDS_CLARIFICATION" and "or" in r.readback_text and not backend.work_orders


@pytest.mark.offline_rules
async def test_newly_published_asset_resolves_through_the_registry(backend, monkeypatch) -> None:
    new = {"assetId": "PKG-W01", "name": "Packaging Wrapper", "equipmentType": "WRAPPER", "zoneId": "ASSEMBLY_HALL",
           "aliases": ["wrapper", "packaging wrapper"]}
    monkeypatch.setitem(fakes.ASSETS, "PKG-W01", new)
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="packaging wrapper is making noise"))
    assert r.stage == "AWAITING_WORKER_CONFIRMATION" and r.asset_id == "PKG-W01"
    # and once a second published asset shares the words, it asks instead of guessing
    monkeypatch.setitem(fakes.ASSETS, "PKG-W02", {**new, "assetId": "PKG-W02", "name": "Packaging Sealer", "aliases": ["sealer", "packaging sealer"]})
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        r2 = await run_offline_workflow(c, WorkflowRequest(request_text="the packaging machine has a leak"))
    assert r2.stage == "NEEDS_CLARIFICATION" and {x.asset_id for x in r2.clarification_candidates} >= {"PKG-W01", "PKG-W02"}


@pytest.mark.offline_rules
async def test_selected_asset_used_for_this_machine(backend) -> None:
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="this machine has too much noise", selected_asset_id="HYD-P01"))
    assert r.asset_id == "HYD-P01" and r.stage == "AWAITING_WORKER_CONFIRMATION"
