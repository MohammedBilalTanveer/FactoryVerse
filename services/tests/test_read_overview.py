"""Read-only overview questions: typed command -> ui.navigate_page + ui.show_summary, no Agent Runtime, no writes."""
from __future__ import annotations

import pytest

from services.voice.read_queries import classify_read_query

from .conftest import build_gateway
from .test_gateway_offline import CTX, say

pytestmark = pytest.mark.offline_rules


@pytest.mark.parametrize(
    "text,expected",
    [
        ("show me all fault reports so far", {"topic": "fault_reports", "unresolved": False}),
        ("how many fault reports are unresolved", {"topic": "fault_reports", "unresolved": True}),
        ("show unresolved fault reports", {"topic": "fault_reports", "unresolved": True}),
        ("how many work orders are there", {"topic": "work_orders", "unresolved": False}),
        ("show pending approvals", {"topic": "approvals", "unresolved": False}),
        ("sab fault reports dikhao", {"topic": "fault_reports", "unresolved": False}),
    ],
)
def test_classifier_positive(text, expected):
    assert classify_read_query(text) == expected


@pytest.mark.parametrize(
    "text",
    ["file a fault report for CNC A", "CNC Milling Centre A vibration jaasti ide", "status of MR-000001", "yes confirm", "take me to the hydraulic press"],
)
def test_classifier_does_not_hijack_writes_or_assets(text):
    assert classify_read_query(text) is None


def test_follow_up_uses_previous_topic():
    assert classify_read_query("only the unresolved ones", {"topic": "fault_reports"}) == {"topic": "fault_reports", "unresolved": True}
    assert classify_read_query("only the unresolved ones", None) is None


async def test_typed_overview_emits_navigation_and_summary_without_writes(backend) -> None:
    gw, frames, _ = build_gateway(backend)
    await gw.handle_message({"type": "session.start", "language": "auto", "context": CTX, "inputSampleRate": 16000})
    new = await say(gw, frames, "show me all fault reports so far")
    nav = [f for f in new if f.get("type") == "ui.navigate_page"]
    card = [f for f in new if f.get("type") == "ui.show_summary"]
    assert nav and nav[0]["page"] == "maintenance" and nav[0]["params"] == {"tab": "fault-reports"}
    assert card and card[0]["summary"]["counts"][0] == {"label": "Total", "value": 7, "tone": "info"}
    assert card[0]["summary"]["counts"][1]["value"] == 3  # unresolved comes from the backend, not computed here
    assert "7 fault reports" in new[-1].get("text", "") or any("7 fault reports" in f.get("text", "") for f in new if f.get("type") == "transcript")
    # follow-up narrows to unresolved using the previous topic
    new = await say(gw, frames, "only the unresolved ones")
    nav = [f for f in new if f.get("type") == "ui.navigate_page"]
    assert nav and nav[0]["params"] == {"tab": "fault-reports", "unresolved": "true"}
    assert not [r for r in backend.requests if r["method"] != "GET" and "/api/work-orders" in r["path"]]
    assert gw.proposal is None
