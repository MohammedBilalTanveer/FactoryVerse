"""UNIT + MOCKED-AI: backend selection and merging of ADK / Agent Runtime event streams.

The ADK model and the Agent Runtime are replaced by fake event sources that emit events in the
dict shape ADK's ``Event.model_dump`` / ``AdkApp.async_stream_query`` produce.
"""
from __future__ import annotations

from typing import Any

import pytest

from services.agent.invoker import AgentInvoker, select_backend
from services.agent.schemas import WorkflowRequest

from .conftest import make_settings
from .fakes import USERS, WORKER_TOKEN

WORKER_ID = USERS[WORKER_TOKEN]["id"]
RES = "projects/p1/locations/us-central1/reasoningEngines/123"


@pytest.mark.unit
@pytest.mark.parametrize(
    "kw,expected",
    [
        ({}, "OFFLINE_RULES"),
        ({"agent_backend_mode": "auto"}, "OFFLINE_RULES"),
        ({"agent_backend_mode": "auto", "agent_runtime_resource_name": RES}, "AGENT_RUNTIME"),
        ({"agent_backend_mode": "auto", "gemini_api_key": "k", "gemini_agent_model": "m"}, "LOCAL_ADK"),
        ({"agent_backend_mode": "auto", "gemini_api_key": "k"}, "OFFLINE_RULES"),  # no model id → unavailable
        ({"agent_backend_mode": "auto", "gemini_agent_model": "m"}, "OFFLINE_RULES"),  # no credentials
        ({"agent_backend_mode": "agent_runtime"}, "OFFLINE_RULES"),
        ({"agent_backend_mode": "local_adk", "gemini_api_key": "k", "gemini_agent_model": "m"}, "LOCAL_ADK"),
        ({"agent_backend_mode": "offline", "agent_runtime_resource_name": RES}, "OFFLINE_RULES"),
        ({"agent_backend_mode": "auto", "google_genai_use_vertexai": True, "google_cloud_project": "", "gemini_agent_model": "m"}, "OFFLINE_RULES"),
    ],
)
def test_backend_selection(kw: dict, expected: str) -> None:
    sel = select_backend(make_settings(**kw))
    assert sel.backend == expected, sel.reason


def _fc(name: str, args: dict, cid: str) -> dict:
    return {"invocation_id": "inv-1", "content": {"role": "model", "parts": [{"function_call": {"id": cid, "name": name, "args": args}}]}}


def _fr(name: str, resp: Any, cid: str) -> dict:
    return {"invocation_id": "inv-1", "content": {"role": "user", "parts": [{"function_response": {"id": cid, "name": name, "response": resp}}]}}


@pytest.mark.mocked_ai
async def test_local_adk_result_uses_backend_values_not_model_text(backend) -> None:
    """The fake 'model' claims a WO number and a wrong token; only backend tool responses are used."""
    from services.agent.tools import BackendClient

    from .conftest import API
    from .fakes import SERVICE_TOKEN

    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport()) as c:
        resolved = await c.find_asset("hydraulic press")
        proposal = await c.create_maintenance_proposal(
            "HYD-P01", "noise", "NOISE", "Suspected cavitation", "Inspect pump", "INSPECTION", [], []
        )

    async def fake_adk(request: WorkflowRequest, user_id: str):
        assert user_id == WORKER_ID
        yield _fc("find_asset", {"query": "hydraulic press"}, "c1")
        yield _fr("find_asset", resolved, "c1")
        yield _fc("create_maintenance_proposal", {"asset_id": "HYD-P01"}, "c2")
        yield _fr("create_maintenance_proposal", proposal, "c2")
        yield {"invocation_id": "inv-1", "content": {"role": "model", "parts": [{"text": (
            '{"stage":"COMMITTED","assetId":"HYD-P01","workOrderId":"fabricated","requestNumber":"WO-2026-999999",'
            '"confirmationToken":"made-up","readbackText":"Work order WO-2026-999999 created!","requiresSupervisorApproval":false}'
        )}]}}

    inv = AgentInvoker(make_settings(agent_backend_mode="local_adk", gemini_api_key="k", gemini_agent_model="m"),
                       local_event_source=fake_adk)
    assert inv.backend == "LOCAL_ADK"
    r = await inv.run(WorkflowRequest(request_text="Hydraulic press alli tumba shabda barta ide"), user_id=WORKER_ID)
    assert r.agent_backend == "LOCAL_ADK" and r.invocation_id == "inv-1"
    assert r.stage == "AWAITING_WORKER_CONFIRMATION"
    assert r.work_order_id == proposal["id"] and r.request_number == proposal["requestNumber"]
    assert r.confirmation_token == proposal["confirmationToken"]
    assert "WO-2026-999999" not in r.readback_text and proposal["requestNumber"] in r.readback_text
    assert [t["tool"] for t in r.tool_trace] == ["find_asset", "create_maintenance_proposal"]


@pytest.mark.mocked_ai
async def test_model_claiming_proposal_without_backend_response_is_failed() -> None:
    async def fake_adk(request, user_id):
        yield {"content": {"parts": [{"text": '{"stage":"AWAITING_WORKER_CONFIRMATION","workOrderId":"x","requestNumber":"MR-000999","readbackText":"done"}'}]}}

    inv = AgentInvoker(make_settings(agent_backend_mode="local_adk", gemini_api_key="k", gemini_agent_model="m"), local_event_source=fake_adk)
    r = await inv.run(WorkflowRequest(request_text="x"), user_id=WORKER_ID)
    assert r.stage == "FAILED_RETRYABLE" and r.work_order_id is None and r.request_number is None


@pytest.mark.mocked_ai
async def test_agent_runtime_stream_ambiguous_and_reported_backend() -> None:
    cands = {"status": "AMBIGUOUS", "asset": None, "candidates": [
        {"asset": {"assetId": "CNC-A01", "name": "CNC Milling Centre A"}, "score": 0.5, "matchedOn": "cnc"},
        {"asset": {"assetId": "CNC-B02", "name": "CNC Turning Centre B"}, "score": 0.5, "matchedOn": "cnc"},
    ]}

    async def fake_remote(request, user_id):
        yield {"invocationId": "rt-9", "content": {"parts": [{"functionCall": {"id": "a", "name": "find_asset", "args": {"query": "the cnc"}}}]}}
        yield {"content": {"parts": [{"functionResponse": {"id": "a", "name": "find_asset", "response": cands}}]}}
        yield {"content": {"parts": [{"text": '{"stage":"NEEDS_CLARIFICATION","clarificationCandidates":["CNC-A01","CNC-B02"],"readbackText":"Which CNC: A or B?"}'}]}}

    inv = AgentInvoker(make_settings(agent_backend_mode="auto", agent_runtime_resource_name=RES), remote_event_source=fake_remote)
    r = await inv.run(WorkflowRequest(request_text="the CNC is vibrating"), user_id=WORKER_ID)
    assert r.agent_backend == "AGENT_RUNTIME" and r.invocation_id == "rt-9"
    assert r.stage == "NEEDS_CLARIFICATION"
    assert [c.asset_id for c in r.clarification_candidates] == ["CNC-A01", "CNC-B02"]


@pytest.mark.mocked_ai
async def test_agent_backend_exception_is_reported_not_hidden() -> None:
    async def broken(request, user_id):
        raise RuntimeError("PERMISSION_DENIED reasoningEngines.query")
        yield {}  # pragma: no cover

    inv = AgentInvoker(make_settings(agent_backend_mode="agent_runtime", agent_runtime_resource_name=RES), remote_event_source=broken)
    r = await inv.run(WorkflowRequest(request_text="x"), user_id=WORKER_ID)
    assert r.stage == "FAILED_RETRYABLE" and r.agent_backend == "AGENT_RUNTIME"
    assert "PERMISSION_DENIED" in r.error["message"]


@pytest.mark.mocked_ai
async def test_fast_proposals_use_rules_and_skip_cloud_agent_when_machine_resolves(backend) -> None:
    calls: list[str] = []

    async def fake_remote(request, user_id):  # must never be reached
        calls.append("remote")
        if False:
            yield {}

    inv = AgentInvoker(
        make_settings(agent_backend_mode="auto", agent_runtime_resource_name=RES, voice_fast_proposals=True),
        transport=backend.transport(), remote_event_source=fake_remote,
    )
    res = await inv.run(WorkflowRequest(request_text="CNC Milling Centre A is vibrating badly", session_id="s1", correlation_id="c1"), user_id=WORKER_ID)
    assert calls == []
    assert res.agent_backend == "OFFLINE_RULES"  # reported honestly: the rules produced it, not the cloud agent
    assert res.stage == "AWAITING_WORKER_CONFIRMATION"
    assert any(w["status"] == "AWAITING_WORKER_CONFIRMATION" for w in backend.work_orders.values())


@pytest.mark.mocked_ai
async def test_fast_proposals_fall_back_to_cloud_agent_when_machine_unclear(backend) -> None:
    calls: list[str] = []

    async def fake_remote(request, user_id):
        calls.append("remote")
        yield {"invocation_id": "i", "content": {"role": "model", "parts": [{"text": '{"stage":"NEEDS_CLARIFICATION","readbackText":"Which machine?"}'}]}}

    inv = AgentInvoker(
        make_settings(agent_backend_mode="auto", agent_runtime_resource_name=RES, voice_fast_proposals=True),
        transport=backend.transport(), remote_event_source=fake_remote,
    )
    await inv.run(WorkflowRequest(request_text="something is making noise somewhere", session_id="s1", correlation_id="c1"), user_id=WORKER_ID)
    assert calls == ["remote"]
    assert not backend.work_orders  # the rules wrote nothing before handing over
