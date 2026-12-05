"""OFFLINE-RULES: deterministic orchestrator end-to-end against canned backend responses (no LLM)."""
from __future__ import annotations

import pytest

from services.agent.offline_orchestrator import run_offline_workflow
from services.agent.schemas import WorkflowRequest
from services.agent.tools import BackendClient

from .conftest import API
from .fakes import SERVICE_TOKEN, USERS, WORKER_TOKEN

pytestmark = pytest.mark.offline_rules

WORKER_ID = USERS[WORKER_TOKEN]["id"]


def client(backend) -> BackendClient:
    return BackendClient(API, SERVICE_TOKEN, on_behalf_of=WORKER_ID, transport=backend.transport())


async def test_kannada_cnc_vibration_report(backend) -> None:
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="CNC Milling Centre A alli vibration jaasti ide"))
    assert r.stage == "AWAITING_WORKER_CONFIRMATION"
    assert r.asset_id == "CNC-A01" and r.fault_category == "VIBRATION"
    assert r.agent_backend == "OFFLINE_RULES"
    # tool sequence: resolve → telemetry → history → SOP → inventory → fault report → proposal
    assert [t["tool"] for t in r.tool_trace] == [
        "find_asset", "get_machine_telemetry", "get_maintenance_history", "search_maintenance_sop",
        "check_spare_parts", "report_fault", "create_maintenance_proposal",
    ]
    wo = backend.work_orders[r.work_order_id]
    # authoritative values verbatim from the backend
    assert r.request_number == wo["requestNumber"] and r.confirmation_token == backend.tokens[wo["id"]]
    assert r.priority == wo["priority"] == "HIGH" and r.requires_supervisor_approval is True
    # SOP citation + selected part come from the SOP/inventory responses
    assert wo["sopReferences"][0]["sopCode"] == "SOP-CNC-014" and wo["sopReferences"][0]["version"] == "3.2"
    assert wo["actionType"] == "PART_REPLACEMENT" and wo["requiredParts"][0]["partNumber"] == "CNC-SPB-7014"
    assert wo["diagnosisNote"].startswith("Suspected") and "confirmed" not in wo["diagnosisNote"].lower()
    assert "Spindle vibration 6.2 mm/s (WARNING)" in wo["diagnosisNote"]
    assert "MH-000041" in wo["diagnosisNote"]  # repeat incident from history
    proposal_req = backend.calls("POST", r"/api/work-orders/proposals$")[0]
    assert proposal_req["obo"] == WORKER_ID and proposal_req["json"]["sourceLanguage"] == "kn-IN"
    # read-back quotes backend values and never claims success
    assert "SOP-CNC-014 version 3.2, section 4. Bearing inspection" in r.readback_text
    assert wo["requestNumber"] in r.readback_text and "Priority HIGH" in r.readback_text
    assert "yes, submit" in r.readback_text and "WO-" not in r.readback_text
    assert r.evidence and r.evidence["telemetry"][0]["source"] == "SIMULATED"


async def test_kannada_hydraulic_press_noise_report(backend) -> None:
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="Hydraulic press alli tumba shabda barta ide"))
    assert r.stage == "AWAITING_WORKER_CONFIRMATION"
    assert r.asset_id == "HYD-P01" and r.fault_category == "NOISE"
    wo = backend.work_orders[r.work_order_id]
    assert wo["actionType"] == "INSPECTION" and wo["requiredParts"] == []  # telemetry normal → no part swap
    assert wo["sopReferences"][0]["sopCode"] == "SOP-HYD-003"
    assert r.requires_supervisor_approval is False and r.priority == "MEDIUM"
    assert "No supervisor approval needed" in r.readback_text


async def test_ambiguous_asset_asks_for_clarification(backend) -> None:
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="the CNC is vibrating"))
    assert r.stage == "NEEDS_CLARIFICATION"
    assert {c.asset_id for c in r.clarification_candidates} == {"CNC-A01", "CNC-B02"}
    assert not backend.calls("POST", r"/api/fault-reports") and not backend.work_orders


async def test_unknown_asset_without_context_asks(backend) -> None:
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="it is vibrating a lot"))
    assert r.stage == "NEEDS_CLARIFICATION" and not backend.work_orders


async def test_selected_asset_context_used_when_text_names_no_machine(backend) -> None:
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="tumba shabda barta ide", selected_asset_id="HYD-P01"))
    assert r.asset_id == "HYD-P01" and r.stage == "AWAITING_WORKER_CONFIRMATION"


async def test_duplicate_open_work_order_is_reported_not_recreated(backend) -> None:
    async with client(backend) as c:
        first = await run_offline_workflow(c, WorkflowRequest(request_text="CNC Milling Centre A alli vibration jaasti ide"))
        second = await run_offline_workflow(c, WorkflowRequest(request_text="CNC A vibration again"))
    assert second.stage == "DUPLICATE_FOUND"
    assert second.request_number == first.request_number
    assert len(backend.work_orders) == 1


async def test_no_sop_found_is_said_honestly(backend) -> None:
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="air compressor is leaking"))
    assert r.stage == "AWAITING_WORKER_CONFIRMATION"
    assert backend.work_orders[r.work_order_id]["sopReferences"] == []
    assert "No approved SOP was found" in r.readback_text


async def test_backend_failure_is_failed_retryable_with_verbatim_error(backend) -> None:
    backend.fail_paths[r"POST /api/work-orders/proposals"] = (
        503, {"error": {"code": "UPSTREAM_UNAVAILABLE", "message": "database unavailable", "details": {}, "requestId": "x"}}
    )
    async with client(backend) as c:
        r = await run_offline_workflow(c, WorkflowRequest(request_text="Hydraulic press alli tumba shabda barta ide"))
    assert r.stage == "FAILED_RETRYABLE" and r.error["message"] == "database unavailable"
    assert r.work_order_id is None and r.confirmation_token is None
