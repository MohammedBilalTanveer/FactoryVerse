"""MOCKED-AI: voice gateway in GEMINI_LIVE mode with a fake google-genai Live client.

Real ``google.genai.types.LiveServerMessage`` objects are fed through the real ``GeminiLiveBridge``;
only the network session is faked. Backend = in-memory fake (httpx.MockTransport).
"""
from __future__ import annotations

import asyncio

import pytest
from google.genai import types

from services.agent.invoker import AgentInvoker
from services.agent.schemas import WorkflowRequest

from .conftest import build_gateway, make_settings
from .fakes import SUPERVISOR_TOKEN, WORKER_TOKEN, wait_until

pytestmark = pytest.mark.mocked_ai

CTX = {"selectedAssetId": None, "currentZoneId": "MACHINING_HALL", "viewMode": "walk"}


def M(**kw) -> types.LiveServerMessage:
    return types.LiveServerMessage(**kw)


def user_says(text: str, finished: bool = True) -> types.LiveServerMessage:
    return M(server_content=types.LiveServerContent(input_transcription=types.Transcription(text=text, finished=finished)))


def tool_call(name: str, args: dict, cid: str) -> types.LiveServerMessage:
    return M(tool_call=types.LiveServerToolCall(function_calls=[types.FunctionCall(id=cid, name=name, args=args)]))


def model_audio(data: bytes) -> types.LiveServerMessage:
    return M(server_content=types.LiveServerContent(
        model_turn=types.Content(role="model", parts=[types.Part(inline_data=types.Blob(data=data, mime_type="audio/pcm;rate=24000"))])))


def turn_complete() -> types.LiveServerMessage:
    return M(server_content=types.LiveServerContent(turn_complete=True))


async def start_live(backend, **kw):
    gw, frames, genai = build_gateway(backend, live=True, **kw)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    return gw, frames, genai


def responses(genai, cid: str) -> list:
    return [r for r in genai.session.tool_responses if r.id == cid]


async def report_cnc(gw, frames, genai) -> dict:
    s = genai.session
    await s.inbox.put(user_says("CNC Milling Centre A alli vibration jaasti ide"))
    await s.inbox.put(tool_call("run_factory_workflow", {"request": "CNC Milling Centre A alli vibration jaasti ide"}, "c1"))
    await wait_until(lambda: responses(genai, "c1"))
    return responses(genai, "c1")[0].response


async def test_session_ready_live_and_audio_relay(backend) -> None:
    gw, frames, genai = await start_live(backend)
    ready = frames.last("session.ready")
    assert ready["mode"] == "GEMINI_LIVE" and ready["liveModel"] == "fake-live-model"
    assert ready["agentBackend"] == "OFFLINE_RULES" and ready["outputSampleRate"] == 24000
    # VoiceContext injected without triggering a model turn
    assert any(t.startswith("[context]") and not complete for t, complete in genai.session.client_content)
    # audio up: PCM16 16 kHz with the correct mime type
    await gw.handle_audio(b"\x01\x00" * 320)
    assert genai.session.sent_audio == [b"\x01\x00" * 320]
    await gw.handle_message({"type": "audio.stream_end"})
    assert genai.session.audio_stream_end == 1
    # audio down: relayed as binary, transcripts as frames, latency marks emitted
    await genai.session.inbox.put(user_says("hello"))
    await genai.session.inbox.put(model_audio(b"\x02\x00" * 480))
    await genai.session.inbox.put(M(server_content=types.LiveServerContent(output_transcription=types.Transcription(text="Namaskara"))))
    await genai.session.inbox.put(turn_complete())
    await wait_until(lambda: frames.of("latency"))
    assert frames.audio == [b"\x02\x00" * 480]
    lat = frames.last("latency")["marks"]
    assert {"t0_endOfSpeech", "t1_firstResponse", "t2_firstAudio"} <= set(lat)
    assert lat["t0_endOfSpeech"] <= lat["t1_firstResponse"] <= lat["t2_firstAudio"]
    assert any(f["role"] == "assistant" and f["final"] and f["text"] == "Namaskara" for f in frames.of("transcript"))
    await gw.close()
    assert backend.voice_sessions[gw.session_id]["metrics"]["audioBytesIn"] == 640  # counters only, no audio stored


async def test_odd_length_audio_rejected(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await gw.handle_audio(b"\x01\x02\x03")
    assert frames.last("error")["code"] == "BAD_AUDIO_FRAME" and genai.session.sent_audio == []
    await gw.close()


async def test_workflow_tool_routing_and_no_token_to_model(backend) -> None:
    gw, frames, genai = await start_live(backend)
    resp = await report_cnc(gw, frames, genai)
    wo = next(iter(backend.work_orders.values()))
    assert resp["ok"] and resp["stage"] == "AWAITING_WORKER_CONFIRMATION" and resp["assetId"] == "CNC-A01"
    assert resp["requestNumber"] == wo["requestNumber"]
    assert "confirmationToken" not in resp and wo["confirmationToken"] not in str(resp)
    stages = frames.stages()
    assert stages[:4] == ["ASSET_RESOLVED", "EVIDENCE_RETRIEVED", "REPORTED", "AWAITING_WORKER_CONFIRMATION"]
    final = frames.of("workflow.update")[-1]
    assert final["workOrder"]["id"] == wo["id"] and final["workOrder"]["confirmationToken"] == wo["confirmationToken"]
    assert final["evidence"]["citations"][0]["sopCode"] == "SOP-CNC-014"
    assert {"type": "ui.navigate", "assetId": "CNC-A01"} in frames.json
    names = [f["name"] for f in frames.of("tool.call")]
    assert names[0] == "run_factory_workflow" and "agent.create_maintenance_proposal" in names
    await gw.close()


async def test_confirm_refused_without_fresh_user_utterance(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    # model tries to confirm on its own, no new worker words since the read-back
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c2"))
    await wait_until(lambda: responses(genai, "c2"))
    r = responses(genai, "c2")[0].response
    assert r["ok"] is False and r["error"]["code"] == "NO_FRESH_USER_UTTERANCE"
    assert backend.calls("POST", r"/confirm$") == []
    await gw.close()


async def test_confirm_passes_worker_words_and_jwt(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    await genai.session.inbox.put(user_says("haan, submit it"))
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c3"))
    await wait_until(lambda: responses(genai, "c3"))
    r = responses(genai, "c3")[0].response
    wo = next(iter(backend.work_orders.values()))
    call = backend.calls("POST", r"/confirm$")[0]
    assert call["auth"] == f"Bearer {WORKER_TOKEN}" and call["obo"] is None
    assert call["json"] == {"confirmationToken": wo["confirmationToken"], "expectedAssetId": "CNC-A01",
                            "method": "VOICE", "utterance": "haan, submit it"}
    assert r["ok"] and r["status"] == "PENDING_SUPERVISOR_APPROVAL" and r["workOrderNumber"] is None
    assert frames.stages()[-1] == "AWAITING_SUPERVISOR_APPROVAL"
    # the same words cannot be reused for a second confirmation
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c4"))
    await wait_until(lambda: responses(genai, "c4"))
    assert responses(genai, "c4")[0].response["ok"] is False
    assert len(backend.calls("POST", r"/confirm$")) == 1
    await gw.close()


async def test_backend_422_surfaced_honestly(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    await genai.session.inbox.put(user_says("hmm maybe later"))
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c5"))
    await wait_until(lambda: responses(genai, "c5"))
    r = responses(genai, "c5")[0].response
    assert r["ok"] is False and r["error"]["code"] == "CONFIRMATION_AMBIGUOUS"
    assert r["error"]["message"] == "The worker's reply was not a clear yes."
    assert next(iter(backend.work_orders.values()))["status"] == "AWAITING_WORKER_CONFIRMATION"
    assert gw.proposal is not None  # still pending; a clear "yes" may follow
    await gw.close()


async def test_correction_supersedes_and_reruns_for_new_asset(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    old = next(iter(backend.work_orders.values()))
    await genai.session.inbox.put(user_says("Wait, not CNC A, I meant the hydraulic press"))
    await genai.session.inbox.put(tool_call("correct_asset", {"corrected_asset": "hydraulic press"}, "c6"))
    await wait_until(lambda: responses(genai, "c6"))
    r = responses(genai, "c6")[0].response
    # single atomic correction path: no separate supersede call, the proposal carries supersedesWorkOrderId
    assert backend.calls("POST", r"/supersede$") == []
    props = backend.calls("POST", r"/api/work-orders/proposals$")
    assert props[-1]["json"]["supersedesWorkOrderId"] == old["id"]
    assert old["status"] == "SUPERSEDED"
    new = [w for w in backend.work_orders.values() if w["id"] != old["id"]][0]
    assert new["supersedesId"] == old["id"] and old["supersededById"] == new["id"]
    assert new["assetId"] == "HYD-P01" and new["faultCategory"] == "VIBRATION"
    assert "cnc" not in new["symptom"].lower()  # old machine words stripped from the re-run
    assert r["assetId"] == "HYD-P01" and r["supersededRequestNumber"] == old["requestNumber"]
    assert "superseded" in r["say"]
    # a fresh "yes" confirms the NEW proposal only
    await genai.session.inbox.put(user_says("yes"))
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c7"))
    await wait_until(lambda: responses(genai, "c7"))
    confirms = backend.calls("POST", r"/confirm$")
    assert [c["path"] for c in confirms] == [f"/api/work-orders/{new['id']}/confirm"]
    assert confirms[0]["json"]["expectedAssetId"] == "HYD-P01"
    assert old["status"] == "SUPERSEDED"
    await gw.close()


async def test_in_flight_result_invalidated_by_correction(backend) -> None:
    gate = asyncio.Event()

    class SlowFirst(AgentInvoker):
        calls = 0

        async def run(self, request: WorkflowRequest, *, user_id, observer=None):
            SlowFirst.calls += 1
            if SlowFirst.calls == 1:
                await gate.wait()
            return await super().run(request, user_id=user_id, observer=observer)

    s = make_settings(gemini_api_key="fake-key-for-tests", gemini_live_model="fake-live-model")
    inv = SlowFirst(s, transport=backend.transport())
    gw, frames, genai = await start_live(backend, invoker=inv, settings=s)
    sess = genai.session
    await sess.inbox.put(user_says("CNC Milling Centre A alli vibration jaasti ide"))
    await sess.inbox.put(tool_call("run_factory_workflow", {"request": "CNC Milling Centre A alli vibration jaasti ide"}, "s1"))
    await wait_until(lambda: SlowFirst.calls == 1)
    await sess.inbox.put(user_says("no wait, I meant the hydraulic press"))
    await sess.inbox.put(tool_call("correct_asset", {"corrected_asset": "hydraulic press",
                                                     "symptom": "hydraulic press alli vibration jaasti ide"}, "s2"))
    await wait_until(lambda: responses(genai, "s2"))
    gate.set()
    await wait_until(lambda: responses(genai, "s1"))
    stale = responses(genai, "s1")[0].response
    assert stale["ok"] is False and stale["stale"] is True
    cnc = [w for w in backend.work_orders.values() if w["assetId"] == "CNC-A01"][0]
    assert cnc["status"] == "SUPERSEDED"  # the late proposal can never be confirmed
    assert gw.proposal.asset_id == "HYD-P01"
    await gw.close()


async def test_interruption_and_tool_cancellation(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(user_says("take me to the hydraulic press"))
    await s.inbox.put(model_audio(b"\x00\x01" * 100))
    await s.inbox.put(M(server_content=types.LiveServerContent(interrupted=True)))
    await wait_until(lambda: frames.of("interrupted"))
    assert frames.last("interrupted")["turnId"] == gw.turn.id
    assert {"type": "state", "state": "interrupted"} in frames.json
    # a cancelled tool call gets no tool response
    await s.inbox.put(user_says("take me to the hydraulic press"))
    await s.inbox.put(tool_call("navigate_to_asset", {"asset": "hydraulic press"}, "n1"))
    await s.inbox.put(M(tool_call_cancellation=types.LiveServerToolCallCancellation(ids=["n1"])))
    await wait_until(lambda: any(f.get("callId") == "n1" and f.get("name") == "navigate_to_asset" for f in frames.of("tool.result")))
    await asyncio.sleep(0.05)
    assert responses(genai, "n1") == []
    await gw.close()


async def test_navigate_ambiguous_asks_back(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await genai.session.inbox.put(tool_call("navigate_to_asset", {"asset": "the CNC"}, "n2"))
    await wait_until(lambda: responses(genai, "n2"))
    r = responses(genai, "n2")[0].response
    assert r["needsClarification"] and {c["assetId"] for c in r["candidates"]} == {"CNC-A01", "CNC-B02"}
    assert not frames.of("ui.navigate")
    await genai.session.inbox.put(tool_call("navigate_to_asset", {"asset": "hydraulic press"}, "n3"))
    await wait_until(lambda: responses(genai, "n3"))
    assert {"type": "ui.navigate", "assetId": "HYD-P01"} in frames.json
    await gw.close()


async def test_supervisor_approval_relayed_with_backend_wo_number(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    await genai.session.inbox.put(user_says("houdu, submit maadi"))
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c8"))
    await wait_until(lambda: responses(genai, "c8"))
    wo = next(iter(backend.work_orders.values()))
    # supervisor approves via REST (fake backend) → events delivered to the gateway subscriber callback
    import httpx

    async with httpx.AsyncClient(transport=backend.transport(), base_url="http://fv.test") as c:
        r = await c.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers={"Authorization": f"Bearer {SUPERVISOR_TOKEN}"})
        assert r.status_code == 200
    for ev in backend.events:
        await gw.on_factory_event(ev)
    number = wo["workOrderNumber"]
    assert number and number.startswith("WO-2026-")
    committed = [f for f in frames.of("workflow.update") if f["stage"] == "COMMITTED"]
    assert committed and committed[-1]["workOrder"]["workOrderNumber"] == number
    spoken = [t for t, complete in genai.session.client_content if t.startswith("[system]") and complete]
    assert spoken and number in spoken[-1]
    lat = [f for f in frames.of("latency") if "t6_commit" in f["marks"]]
    assert lat, "t6_commit latency mark emitted on commit"
    # duplicate delivery of the same events is ignored
    n = len(frames.json)
    for ev in backend.events:
        await gw.on_factory_event(ev)
    assert len(frames.json) == n
    await gw.close()


async def test_live_reconnect_uses_resumption_handle(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(M(session_resumption_update=types.LiveServerSessionResumptionUpdate(new_handle="h-42", resumable=True)))
    await s.inbox.put(RuntimeError("socket closed"))
    await wait_until(lambda: len(genai.sessions) == 2)
    assert genai.configs[-1].session_resumption.handle == "h-42"
    assert frames.last("error")["code"] == "LIVE_RECONNECTING"
    await gw.close()


async def test_live_connect_failure_falls_back_to_offline_text_labelled(backend) -> None:
    from .fakes import FakeGenaiClient

    g = FakeGenaiClient()
    g.fail_connect = True
    gw, frames, _ = build_gateway(backend, live=True, genai=g)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    assert frames.last("session.ready")["mode"] == "OFFLINE_TEXT"
    assert frames.last("error")["code"] == "LIVE_UNAVAILABLE"
    await gw.close()


async def test_stream_end_without_audio_does_not_enter_processing(backend) -> None:
    """Regression: a late 'mic released' with nothing spoken used to leave the UI stuck in 'thinking' forever."""
    gw, frames, genai = await start_live(backend)
    n = len(frames.json)
    await gw.handle_message({"type": "audio.stream_end"})
    assert genai.session.audio_stream_end == 0
    assert not [f for f in frames.json[n:] if f.get("type") == "state"]


async def test_processing_watchdog_recovers_when_model_never_answers(backend) -> None:
    gw, frames, genai = await start_live(backend)
    gw.PROCESSING_TIMEOUT_S = 0.2
    await gw.handle_audio(b"\x01\x00" * 320)
    await gw.handle_message({"type": "audio.stream_end"})
    assert frames.last("state")["state"] == "processing"
    await wait_until(lambda: [f for f in frames.json if f.get("type") == "error" and f.get("code") == "NO_RESPONSE"], timeout=3)
    assert frames.last("state")["state"] == "listening"
