"""MOCKED-AI regression tests: one user turn gives one spoken answer, and turns never mix.

Each test covers a concrete way the assistant could repeat itself, talk over itself or split a worker's
sentence. Real ``LiveServerMessage`` objects go through the real bridge; only the network session is faked.
"""
from __future__ import annotations

import asyncio

import pytest
from google.genai import types

from .fakes import wait_until
from .test_gateway_live import M, model_audio, report_cnc, responses, start_live, tool_call, turn_complete, user_says

pytestmark = pytest.mark.mocked_ai

AUDIO = b"\x00\x01" * 100


def model_says(text: str) -> types.LiveServerMessage:
    return M(server_content=types.LiveServerContent(output_transcription=types.Transcription(text=text)))


def interrupted() -> types.LiveServerMessage:
    return M(server_content=types.LiveServerContent(interrupted=True))


def finals(frames, role: str) -> list[dict]:
    return [f for f in frames.of("transcript") if f["role"] == role and f["final"]]


def spoken_prompts(genai) -> list[str]:
    """Messages that make the model speak without the worker having said anything."""
    return [t for s in genai.sessions for t, complete in s.client_content if complete and t.startswith("[system]")]


# ── one answer per turn ──
async def test_transcription_and_completion_events_are_not_new_answers(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(user_says("hello"))
    await s.inbox.put(model_audio(AUDIO))
    await s.inbox.put(model_says("Hello, "))
    await s.inbox.put(model_audio(AUDIO))
    await s.inbox.put(model_says("how can I help?"))
    await s.inbox.put(M(server_content=types.LiveServerContent(generation_complete=True)))
    await s.inbox.put(turn_complete())
    await wait_until(lambda: finals(frames, "assistant"))
    await asyncio.sleep(0.02)
    assert frames.audio == [AUDIO, AUDIO]  # only model audio is relayed, once per chunk
    assert [f["text"] for f in finals(frames, "assistant")] == ["Hello, how can I help?"]
    assert len({f["turnId"] for f in frames.of("transcript")}) == 1
    assert s.client_content[1:] == [] and s.tool_responses == []  # nothing that would trigger another answer
    await gw.close()


async def test_two_tool_calls_in_one_message_get_one_consolidated_response(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    batches: list[list[str]] = []
    original = s.send_tool_response

    async def record(*, function_responses):
        batches.append([r.id for r in function_responses])
        await original(function_responses=function_responses)

    s.send_tool_response = record
    await s.inbox.put(M(tool_call=types.LiveServerToolCall(function_calls=[
        types.FunctionCall(id="a", name="navigate_to_asset", args={"asset": "hydraulic press"}),
        types.FunctionCall(id="b", name="get_work_order_status", args={"work_order": "MR-999999"}),
    ])))
    await wait_until(lambda: responses(genai, "a") and responses(genai, "b"))
    assert batches == [["a", "b"]]
    await gw.close()


async def test_same_tool_call_delivered_twice_runs_once(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    for _ in range(2):
        await s.inbox.put(tool_call("run_factory_workflow", {"request": "CNC Milling Centre A vibration"}, "dup"))
    await wait_until(lambda: responses(genai, "dup"))
    await s.inbox.put(tool_call("run_factory_workflow", {"request": "CNC Milling Centre A vibration"}, "dup"))
    await asyncio.sleep(0.1)
    assert len(responses(genai, "dup")) == 1
    assert len(backend.work_orders) == 1
    await gw.close()


async def test_tool_call_cancelled_before_it_starts_is_not_executed(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await gw.on_live_message(tool_call("run_factory_workflow", {"request": "CNC Milling Centre A vibration"}, "x1"))
    await gw.on_live_message(M(tool_call_cancellation=types.LiveServerToolCallCancellation(ids=["x1"])))
    await asyncio.sleep(0.1)
    assert backend.work_orders == {} and responses(genai, "x1") == []
    assert [f["ok"] for f in frames.of("tool.result") if f["callId"] == "x1"] == [False]
    await gw.close()


async def test_commit_event_racing_the_confirm_response_is_announced_once(backend) -> None:
    """The backend publishes work_order.created before our confirm request has returned: the tool result already
    tells the worker, so the event must not make the model announce the same work order again."""
    gw, frames, genai = await start_live(backend)
    await report_cnc(gw, frames, genai)
    real_confirm = gw.api.confirm

    async def confirm_with_event_first(work_order_id, **kw):
        res = await real_confirm(work_order_id, **kw)
        wo = backend.work_orders[work_order_id]
        wo.update(status="CREATED", workOrderNumber="WO-2026-000777")
        await gw.on_factory_event(backend._emit("work_order.created", wo))
        return {**res, "status": "CREATED", "workOrderNumber": "WO-2026-000777"}

    gw.api.confirm = confirm_with_event_first
    await genai.session.inbox.put(user_says("yes, submit it"))
    await genai.session.inbox.put(tool_call("confirm_work_order", {}, "c9"))
    await wait_until(lambda: responses(genai, "c9"))
    await asyncio.sleep(0.05)
    assert "WO-2026-000777" in responses(genai, "c9")[0].response["say"]
    assert spoken_prompts(genai) == []
    await gw.close()


async def test_model_sees_each_sentence_once(backend) -> None:
    """The same read-back under three keys invites the model to read it more than once."""
    gw, frames, genai = await start_live(backend)
    r = await report_cnc(gw, frames, genai)
    texts = [v for v in r.values() if isinstance(v, str) and v == r["readbackText"]]
    assert r["readbackText"] and len(texts) == 1
    await gw.close()


# ── interruption ──
async def test_barge_in_closes_the_spoken_turn_and_keeps_the_new_user_turn_whole(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(user_says("take me to the CNC"))
    await s.inbox.put(model_audio(AUDIO))
    await s.inbox.put(model_says("Taking you to"))
    await s.inbox.put(user_says("no, the ", finished=False))  # the worker's words can arrive before `interrupted`
    await s.inbox.put(interrupted())
    await s.inbox.put(turn_complete())  # closes the interrupted generation, not the worker's sentence
    await s.inbox.put(user_says("hydraulic press", finished=True))
    await wait_until(lambda: len(finals(frames, "user")) >= 2)
    await asyncio.sleep(0.02)
    assert [f["text"] for f in finals(frames, "user")] == ["take me to the CNC", "no, the hydraulic press"]
    spoken = finals(frames, "assistant")
    assert [f["text"] for f in spoken] == ["Taking you to"]
    assert frames.last("interrupted")["turnId"] == spoken[0]["turnId"] == finals(frames, "user")[0]["turnId"]
    assert len(frames.of("interrupted")) == 1
    await gw.close()


# ── reconnects ──
async def test_turn_ids_are_unique_across_sessions(backend) -> None:
    """The browser keeps its transcript when the socket reconnects: a reused id would overwrite old turns."""
    ids = []
    for _ in range(2):
        gw, frames, genai = await start_live(backend)
        await genai.session.inbox.put(user_says("hello"))
        await wait_until(lambda: finals(frames, "user"))
        ids.append(finals(frames, "user")[0]["turnId"])
        await gw.close()
    assert ids[0] != ids[1]


async def test_reconnect_does_not_continue_the_cut_off_turn(backend) -> None:
    gw, frames, genai = await start_live(backend)
    await genai.session.inbox.put(user_says("status please"))
    await genai.session.inbox.put(model_says("The request"))
    await genai.session.inbox.put(RuntimeError("socket closed"))
    await wait_until(lambda: len(genai.sessions) == 2)
    await genai.session.inbox.put(model_says("Hello again"))
    await genai.session.inbox.put(turn_complete())
    await wait_until(lambda: len(finals(frames, "assistant")) == 2)
    a, b = finals(frames, "assistant")
    assert (a["text"], b["text"]) == ("The request", "Hello again") and a["turnId"] != b["turnId"]
    await gw.close()


async def test_tool_result_is_delivered_once_when_the_session_drops_mid_call(backend) -> None:
    gw, frames, genai = await start_live(backend)
    first = genai.session

    async def broken(**kw):
        raise RuntimeError("socket closed")

    first.send_tool_response = broken
    await first.inbox.put(tool_call("navigate_to_asset", {"asset": "hydraulic press"}, "n9"))
    await wait_until(lambda: any(f.get("callId") == "n9" for f in frames.of("tool.result")))
    await first.inbox.put(RuntimeError("socket closed"))
    await wait_until(lambda: len(genai.sessions) == 2 and spoken_prompts(genai))
    await asyncio.sleep(0.05)
    assert len(spoken_prompts(genai)) == 1 and "HYD-P01" in spoken_prompts(genai)[0]
    await gw.close()


async def test_audio_send_failure_does_not_end_the_voice_session(backend) -> None:
    gw, frames, genai = await start_live(backend)

    async def broken(**kw):
        raise RuntimeError("socket closed")

    genai.session.send_realtime_input = broken
    await gw.handle_audio(AUDIO)  # must not raise: the bridge is about to reconnect
    assert frames.last("error")["code"] == "LIVE_RECONNECTING"
    await gw.close()


async def test_go_away_lets_the_current_sentence_finish(backend) -> None:
    gw, frames, genai = await start_live(backend)
    s = genai.session
    await s.inbox.put(user_says("hello"))
    await s.inbox.put(model_audio(AUDIO))
    await s.inbox.put(M(go_away=types.LiveServerGoAway(time_left="30s")))
    await s.inbox.put(model_audio(AUDIO))
    await s.inbox.put(turn_complete())
    await wait_until(lambda: len(genai.sessions) == 2)
    assert len(frames.audio) == 2
    await gw.close()


# ── long sessions ──
async def test_long_session_state_stays_bounded(backend) -> None:
    gw, frames, genai = await start_live(backend)
    for i in range(1500):
        await gw.on_factory_event({"type": "work_order.created", "eventId": f"e{i}", "payload": {}})
        await gw.on_live_message(M(tool_call_cancellation=types.LiveServerToolCallCancellation(ids=[f"never-{i}"])))
    assert len(gw._seen_events) <= 1000 and len(gw._cancelled_calls) <= 1000
    await gw.close()
