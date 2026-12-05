"""API-INTEGRATION: four-eyes approval, analytics role gate, per-role event filtering, multilingual aliases."""
from __future__ import annotations

import pytest

from app.services.events import visible_to
from tests.helpers import confirm, propose

OP = "operator.ravi"
TECH = "technician.anita"
SUP = "supervisor.meera"
MGR = "manager.arjun"


@pytest.fixture(autouse=True)
def _fresh(reset):
    yield


def _pending(client, auth, who):
    wo = propose(client, auth(who), asset_id="CNC-A01", category="VIBRATION", action="PART_REPLACEMENT",
                 sop="SOP-CNC-014", parts=[("SP-CNC-BRG-7014", 1)])
    r = confirm(client, auth(who), wo)
    assert r.status_code == 200 and r.json()["status"] == "PENDING_SUPERVISOR_APPROVAL", r.text
    return wo


def test_requester_cannot_approve_own_request(client, auth):
    wo = _pending(client, auth, SUP)
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
    assert r.status_code == 403 and r.json()["error"]["code"] == "SELF_APPROVAL_FORBIDDEN"
    assert client.get(f"/api/work-orders/{wo['id']}", headers=auth(MGR)).json()["status"] == "PENDING_SUPERVISOR_APPROVAL"
    ok = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(MGR))
    assert ok.status_code == 200 and ok.json()["status"] == "CREATED"


def test_analytics_is_manager_only(client, auth):
    for who in (OP, TECH, SUP):
        assert client.get("/api/analytics/overview", headers=auth(who)).status_code == 403
    assert client.get("/api/analytics/overview", headers=auth(MGR)).status_code == 200


def test_approval_events_hidden_from_operators(client, auth):
    _pending(client, auth, OP)
    op_types = {e["type"] for e in client.get("/api/events", headers=auth(OP)).json()}
    sup_types = {e["type"] for e in client.get("/api/events", headers=auth(SUP)).json()}
    assert "approval.requested" in sup_types and "approval.requested" not in op_types
    assert "work_order.confirmed" in op_types  # the same work-order state still reaches operators
    assert visible_to({"type": "approval.decided"}, "MANAGER") and not visible_to({"type": "approval.decided"}, "TECHNICIAN")
    assert visible_to({"type": "telemetry.updated"}, "OPERATOR")


@pytest.mark.parametrize("q,asset", [
    ("ಹೈಡ್ರಾಲಿಕ್ ಪ್ರೆಸ್", "HYD-P01"),
    ("हाइड्रोलिक प्रेस", "HYD-P01"),
    ("मिलिंग मशीन", "CNC-A01"),
    ("ಏರ್ ಕಂಪ್ರೆಸರ್", "UTIL-C01"),
    ("ಫೋರ್ಕ್ಲಿಫ್ಟ್", "MAT-H01"),          # typed without ZWNJ still matches
    ("lathe machine alli", "CNC-B02"),
    ("कन्वेयर बेल्ट", "CONV-P01"),
])
def test_kannada_hindi_aliases(client, auth, q, asset):
    r = client.get("/api/assets/resolve", params={"q": q}, headers=auth(OP)).json()
    assert r["status"] == "RESOLVED" and r["asset"]["assetId"] == asset, r
