"""UNIT: classifier rules, REST tool client, ADK agent construction, Live config compatibility."""
from __future__ import annotations

import httpx
import pytest

from services.agent.classifier import (
    classify_fault,
    correction_target,
    detect_language,
    extract_asset_phrase,
    is_affirmative,
    is_negative,
    navigation_target,
)
from services.agent.tools import BackendClient, is_error

from .conftest import API
from .fakes import SERVICE_TOKEN, USERS, WORKER_TOKEN

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    "text,category",
    [
        ("CNC Milling Centre A alli vibration jaasti ide", "VIBRATION"),
        ("Hydraulic press alli tumba shabda barta ide", "NOISE"),
        ("press machine kampana aagtide", "VIBRATION"),
        ("conveyor hil raha hai", "VIBRATION"),
        ("welding robot tumba bisi aagide", "OVERHEATING"),
        ("compressor bahut garam hai", "OVERHEATING"),
        ("compressor mein awaaz aa rahi hai", "NOISE"),
        ("air compressor daba kammi ide", "PRESSURE"),
        ("compressor ka dabav gir gaya", "PRESSURE"),
        ("conveyor nintide", "STOPPAGE"),
        ("conveyor ruk gaya", "STOPPAGE"),
        ("press alli oil sorike ide", "LEAK"),
        ("hydraulic press leak ho raha hai", "LEAK"),
        ("the paint on the guard looks nice", "OTHER"),
    ],
)
def test_fault_classifier_multilingual(text: str, category: str) -> None:
    assert classify_fault(text).category == category


def test_asset_phrase_and_language() -> None:
    assert extract_asset_phrase("CNC Milling Centre A alli vibration jaasti ide") == "cnc milling centre a"
    assert extract_asset_phrase("Hydraulic press alli tumba shabda barta ide") == "hydraulic press"
    assert extract_asset_phrase("There is a leak in the air compressor") == "air compressor"
    assert detect_language("CNC Milling Centre A alli vibration jaasti ide") == "kn-IN"
    assert detect_language("conveyor ruk gaya hai") == "hi-IN"
    assert detect_language("the conveyor stopped") == "en-IN"


def test_intent_helpers() -> None:
    assert correction_target("Wait, not CNC A — I meant the hydraulic press") == "hydraulic press"
    assert correction_target("CNC A alla, hydraulic press") == "hydraulic press"
    assert correction_target("the conveyor is not running") is None
    assert navigation_target("take me to the CNC milling centre") == "cnc milling centre"
    assert is_affirmative("haan, submit it") and is_affirmative("houdu") and not is_affirmative("no, cancel")
    assert is_negative("cancel maadi") and is_negative("nahi")


async def test_tools_send_service_token_and_on_behalf_of(backend) -> None:
    worker = USERS[WORKER_TOKEN]
    async with BackendClient(API, SERVICE_TOKEN, on_behalf_of=worker["id"], session_id="s1", transport=backend.transport()) as c:
        res = await c.report_fault("CNC-A01", "vibration", "VIBRATION", "kn-IN")
    assert res["faultReport"]["assetId"] == "CNC-A01"
    rec = backend.calls("POST", r"/api/fault-reports$")[0]
    assert rec["auth"] == f"Bearer {SERVICE_TOKEN}"
    assert rec["obo"] == worker["id"]
    assert rec["idem"]  # Idempotency-Key on writes
    assert rec["json"]["sessionId"] == "s1" and rec["json"]["channel"] == "VOICE"


async def test_tools_return_backend_error_verbatim(backend) -> None:
    backend.fail_paths[r"GET /api/assets/CNC-A01$"] = (
        404, {"error": {"code": "ASSET_NOT_FOUND", "message": "No asset CNC-A01", "details": {}, "requestId": "r1"}}
    )
    async with BackendClient(API, SERVICE_TOKEN, transport=backend.transport()) as c:
        res = await c.get_asset_details("CNC-A01")
    assert is_error(res)
    assert res["error"]["code"] == "ASSET_NOT_FOUND" and res["error"]["message"] == "No asset CNC-A01"
    assert res["error"]["httpStatus"] == 404


async def test_tools_transport_failure_is_reported_not_fabricated() -> None:
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    async with BackendClient(API, SERVICE_TOKEN, transport=httpx.MockTransport(boom)) as c:
        res = await c.find_asset("cnc a")
    assert is_error(res) and res["error"]["code"] == "UPSTREAM_UNAVAILABLE"


def test_adk_root_agent_constructs_without_credentials() -> None:
    from services.agent.agent import AGENT_NAME, root_agent

    assert root_agent.name == AGENT_NAME == "factory_operations_agent"
    names = {t.name for t in root_agent.tools}
    assert names == {
        "find_asset", "get_asset_details", "get_asset_location", "get_factory_zone", "get_machine_telemetry",
        "get_maintenance_history", "get_open_work_orders", "search_maintenance_sop", "check_spare_parts",
        "gather_evidence", "report_fault", "create_maintenance_proposal", "get_work_order_status",
    }
    # confirmation / approval are deliberately NOT agent tools
    assert not names & {"confirm_work_order", "approve_work_order", "cancel_work_order"}
    decl = next(t for t in root_agent.tools if t.name == "create_maintenance_proposal")._get_declaration()
    schema = decl.parameters_json_schema
    assert "tool_context" not in schema["properties"]
    assert set(schema["required"]) >= {"asset_id", "diagnosis_note", "sop_references", "required_parts"}


def test_live_config_builds_with_installed_sdk() -> None:
    """The LiveConnectConfig we send converts with google-genai's own Developer-API converter."""
    import asyncio

    from google.genai import _live_converters, live, types
    from google.genai._api_client import BaseApiClient

    from services.voice.live_bridge import LIVE_TOOL_DECLARATIONS, build_live_config

    cfg = build_live_config(voice_name="", resumption_handle="h-123")
    api = BaseApiClient(api_key="unit-test-not-a-key")
    pm = asyncio.run(live._t_live_connect_config(api, cfg))
    setup = _live_converters._LiveConnectParameters_to_mldev(
        api_client=api, from_object=types.LiveConnectParameters(model="models/test", config=pm).model_dump(exclude_none=True)
    )["setup"]
    assert setup["generationConfig"]["responseModalities"] == ["AUDIO"]
    assert "inputAudioTranscription" in setup and "outputAudioTranscription" in setup
    assert setup["sessionResumption"]["handle"] == "h-123"
    assert "contextWindowCompression" in setup and "realtimeInputConfig" in setup
    assert [d.name for d in LIVE_TOOL_DECLARATIONS] == [
        "run_factory_workflow", "navigate_to_asset", "confirm_work_order", "cancel_work_order", "correct_asset", "show_overview", "get_work_order_status",
    ]
