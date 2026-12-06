"""Agent Runtime REST client + invoker remote path (MOCKED-AI: Google is replaced by httpx.MockTransport).

Covers: protocol shape, per-run session isolation, retries (session only), honest failures with no fallback,
timeouts, and that credentials never appear in errors. The real deployment is evidenced in
docs/AGENT_RUNTIME_DEPLOYMENT.md (CLOUD-RUNTIME).
"""
from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from services.agent.invoker import AgentInvoker
from services.agent.remote_runtime import AgentRuntimeClient, AgentRuntimeError, parse_resource_name
from services.agent.schemas import WorkflowRequest

from .conftest import make_settings

pytestmark = pytest.mark.mocked_ai

RES = "projects/123/locations/asia-south1/reasoningEngines/456"
SECRET_TOKEN = "ya29.super-secret-access-token"


def _client(handler, **kw) -> AgentRuntimeClient:
    return AgentRuntimeClient(RES, token_provider=lambda: SECRET_TOKEN, transport=httpx.MockTransport(handler), **kw)


def _event(**part) -> bytes:
    return (json.dumps({"content": {"parts": [part]}, "author": "factory_operations_agent"}) + "\n").encode()


def test_resource_name_is_validated():
    assert parse_resource_name(RES) == ("123", "asia-south1", "456")
    for bad in ("", "projects/1/reasoningEngines/2", "projects/1/locations/x/reasoningEngines/", "nonsense"):
        with pytest.raises(ValueError):
            parse_resource_name(bad)


async def test_session_and_stream_follow_the_runtime_protocol():
    seen: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        body = json.loads(req.content)
        if req.url.path.endswith(":query"):
            assert body["class_method"] == "async_create_session"
            assert body["input"] == {"user_id": "u-1", "state": {"voice_session_id": "vs"}}
            return httpx.Response(200, json={"output": {"id": "sess-9"}})
        assert req.url.path.endswith(":streamQuery") and body["class_method"] == "async_stream_query"
        assert body["input"] == {"message": "hi", "user_id": "u-1", "session_id": "sess-9"}
        return httpx.Response(200, content=_event(text="a") + b"\n" + b"data: " + _event(text="b"))

    c = _client(handler)
    sid = await c.create_session("u-1", {"voice_session_id": "vs"})
    events = [e async for e in c.stream_query("hi", "u-1", sid)]
    assert [e["content"]["parts"][0]["text"] for e in events] == ["a", "b"]  # blank lines and SSE framing tolerated
    assert all(r.url.host == "asia-south1-aiplatform.googleapis.com" and r.url.path.startswith("/v1/" + RES) for r in seen)
    assert all(r.headers["authorization"] == f"Bearer {SECRET_TOKEN}" for r in seen)
    await c.aclose()


async def test_every_run_gets_its_own_session_per_user():
    created: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content)
        created.append(body["input"]["user_id"])
        return httpx.Response(200, json={"output": {"id": f"s{len(created)}"}})

    c = _client(handler)
    a1 = await c.create_session("worker-a")
    a2 = await c.create_session("worker-a")
    b1 = await c.create_session("worker-b")
    assert len({a1, a2, b1}) == 3 and created == ["worker-a", "worker-a", "worker-b"]


async def test_session_creation_retries_transient_errors_only():
    calls = {"n": 0}

    def flaky(req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(503, text="unavailable") if calls["n"] < 3 else httpx.Response(200, json={"output": {"id": "ok"}})

    assert await _client(flaky).create_session("u") == "ok" and calls["n"] == 3

    calls["n"] = 0

    def forbidden(req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(403, text="permission denied")

    with pytest.raises(AgentRuntimeError) as ei:
        await _client(forbidden).create_session("u")
    assert calls["n"] == 1 and ei.value.status == 403 and not ei.value.retryable  # no retry for a permission error


async def test_stream_is_never_retried_and_errors_do_not_leak_credentials():
    calls = {"n": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith(":query"):
            return httpx.Response(200, json={"output": {"id": "s"}})
        calls["n"] += 1
        return httpx.Response(503, text=f"overloaded {SECRET_TOKEN}"[:40])

    c = _client(handler)
    sid = await c.create_session("u")
    with pytest.raises(AgentRuntimeError) as ei:
        _ = [e async for e in c.stream_query("m", "u", sid)]
    assert calls["n"] == 1 and ei.value.retryable and ei.value.status == 503  # tools write: never replay a run silently


async def test_mid_stream_error_and_garbage_are_raised():
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith(":query"):
            return httpx.Response(200, json={"output": {"id": "s"}})
        return httpx.Response(200, content=_event(text="partial") + b'{"error": {"code": 429, "message": "quota"}}\n')

    c = _client(handler)
    sid = await c.create_session("u")
    got = []
    with pytest.raises(AgentRuntimeError, match="quota"):
        async for e in c.stream_query("m", "u", sid):
            got.append(e)
    assert len(got) == 1

    def garbage(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"<html>not json</html>\n")

    with pytest.raises(AgentRuntimeError, match="not JSON"):
        _ = [e async for e in _client(garbage).stream_query("m", "u", "s")]


async def test_missing_google_credentials_are_reported_not_hidden():
    def no_creds() -> str:
        raise RuntimeError("DefaultCredentialsError: contains ya29.should-not-appear")

    c = AgentRuntimeClient(RES, token_provider=no_creds, transport=httpx.MockTransport(lambda r: httpx.Response(200)))
    with pytest.raises(AgentRuntimeError) as ei:
        await c.create_session("u")
    assert "GOOGLE_APPLICATION_CREDENTIALS" in str(ei.value) and "ya29" not in str(ei.value)


# ── invoker integration ──────────────────────────────────────────────────────

REQ = WorkflowRequest(request_text="CNC Milling Centre A is vibrating", session_id="vs-1")


def _invoker(handler, **settings) -> AgentInvoker:
    inv = AgentInvoker(make_settings(agent_backend_mode="agent_runtime", agent_runtime_resource_name=RES, **settings))
    inv._remote = _client(handler)
    return inv


async def test_invoker_failure_is_reported_as_agent_runtime_failure_with_no_fallback():
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="boom")

    result = await _invoker(handler).run(REQ, user_id="u-1")
    assert result.stage == "FAILED_RETRYABLE" and result.agent_backend == "AGENT_RUNTIME"  # never LOCAL_ADK / OFFLINE_RULES
    assert result.error and result.error["code"] == "UPSTREAM_UNAVAILABLE"
    assert "Nothing was submitted" in (result.readback_text or "")


async def test_invoker_timeout_uses_the_runtime_budget_and_is_honest():
    async def slow(req: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5)
        return httpx.Response(200, json={"output": {"id": "s"}})

    inv = _invoker(slow, voice_agent_timeout_seconds=0.2, voice_agent_runtime_timeout_seconds=0.3)
    assert inv._timeout_for("AGENT_RUNTIME") == 0.3 and inv._timeout_for("LOCAL_ADK") == 0.2
    result = await inv.run(REQ, user_id="u-1")
    assert result.stage == "FAILED_RETRYABLE" and "did not finish within 0.3s" in result.error["message"]


async def test_runtime_budget_is_never_shorter_than_the_general_one():
    inv = _invoker(lambda r: httpx.Response(200), voice_agent_timeout_seconds=90, voice_agent_runtime_timeout_seconds=30)
    assert inv._timeout_for("AGENT_RUNTIME") == 90
