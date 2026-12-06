"""API-INTEGRATION: canonical 'unresolved' definition and the fault-report summary endpoint."""
from __future__ import annotations

import pytest
from sqlalchemy import select, text

from app.models import FaultReport, WorkOrder
from tests.helpers import propose

OP = "operator.ravi"
SUP = "supervisor.meera"


@pytest.fixture(autouse=True)
def _fresh(reset):
    yield


def _report(client, auth, asset, symptom, category):
    r = client.post("/api/fault-reports", headers=auth(OP), json={"assetId": asset, "symptom": symptom, "faultCategory": category, "channel": "UI"})
    assert r.status_code == 201, r.text
    return r.json()["faultReport"]


def test_summary_counts_match_the_filtered_list_for_every_state(client, auth, db_session):
    a = _report(client, auth, "CNC-A01", "spindle vibration", "VIBRATION")          # stays OPEN
    b = _report(client, auth, "HYD-P01", "oil leak at ram", "LEAK")                 # will be LINKED to an active WO
    c = _report(client, auth, "CONV-P01", "belt stopped", "STOPPAGE")               # LINKED, WO completed -> resolved
    d = _report(client, auth, "CNC-B02", "overheating spindle", "OVERHEATING")      # CLOSED
    e = _report(client, auth, "CNC-A01", "spindle vibration again", "VIBRATION")    # DUPLICATE of a
    assert e["status"] == "DUPLICATE"
    wo_b = propose(client, auth(OP), asset_id="HYD-P01", category="LEAK", action="INSPECTION", sop="SOP-HYD-003", faultReportId=b["id"])
    wo_c = propose(client, auth(OP), asset_id="CONV-P01", category="STOPPAGE", action="INSPECTION", sop="SOP-CONV-005", faultReportId=c["id"])
    db_session.execute(text("UPDATE work_orders SET status='COMPLETED' WHERE id=:i"), {"i": wo_c["id"]})
    db_session.execute(text("UPDATE fault_reports SET status='CLOSED' WHERE id=:i"), {"i": d["id"]})
    db_session.execute(text("UPDATE fault_reports SET status='LINKED' WHERE id=:i"), {"i": c["id"]})
    db_session.commit()

    s = client.get("/api/fault-reports/summary", headers=auth(OP)).json()
    assert s["total"] == 5 and s["source"] == "DATABASE" and s["generatedAt"].endswith("Z")
    assert s["open"] == 1 and s["duplicate"] == 1 and s["closed"] == 1
    assert s["linkedActive"] == 1 and s["linkedClosedOut"] == 1
    assert s["unresolved"] == 2  # a (OPEN) + b (LINKED to a non-terminal WO)
    lst = client.get("/api/fault-reports", params={"unresolved": "true", "limit": 100}, headers=auth(OP)).json()
    assert {r["id"] for r in lst} == {a["id"], b["id"]}
    resolved = client.get("/api/fault-reports", params={"unresolved": "false", "limit": 100}, headers=auth(OP)).json()
    assert {r["id"] for r in resolved} == {c["id"], d["id"], e["id"]}
    assert len(lst) == s["unresolved"] and len(lst) + len(resolved) == s["total"]
    assert s["oldestUnresolved"]["reportNumber"] == a["reportNumber"]
    assert {t["assetId"] for t in s["topAssets"]} == {"CNC-A01", "HYD-P01"}
    # the summary honours the same filters as the list
    one = client.get("/api/fault-reports/summary", params={"assetId": "CNC-A01"}, headers=auth(OP)).json()
    assert one["total"] == 2 and one["unresolved"] == 1 and one["appliedFilters"]["assetId"] == "CNC-A01"
    assert wo_b["id"]  # linked work order exists


def test_cancelled_work_order_returns_the_report_to_unresolved(client, auth, db_session):
    r = _report(client, auth, "HYD-P01", "pressure fluctuating", "PRESSURE")
    wo = propose(client, auth(OP), asset_id="HYD-P01", category="PRESSURE", action="INSPECTION", sop="SOP-HYD-003", faultReportId=r["id"])
    assert client.get("/api/fault-reports/summary", headers=auth(OP)).json()["unresolved"] == 1
    client.post(f"/api/work-orders/{wo['id']}/cancel", headers=auth(OP), json={"reason": "wrong machine"})
    s = client.get("/api/fault-reports/summary", headers=auth(OP)).json()
    assert s["unresolved"] == 1 and s["open"] == 1


def test_invalid_status_is_rejected_and_auth_is_required(client, auth):
    assert client.get("/api/fault-reports/summary", params={"status": "BOGUS"}, headers=auth(OP)).status_code == 422
    assert client.get("/api/fault-reports", params={"status": "BOGUS"}, headers=auth(OP)).status_code == 422
    assert client.get("/api/fault-reports/summary").status_code in (401, 403)
