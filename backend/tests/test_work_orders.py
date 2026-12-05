"""API-INTEGRATION: work-order state machine — every branch in TESTING_STRATEGY §1."""
from __future__ import annotations

import threading
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import text

from tests.helpers import confirm, proposal_body, propose

OP = "operator.ravi"
SUP = "supervisor.meera"


@pytest.fixture(autouse=True)
def _fresh(reset):
    yield


def _status(client, auth, wo_id):
    return client.get(f"/api/work-orders/{wo_id}", headers=auth(SUP)).json()


def _reserved(client, auth, part):
    return client.get(f"/api/inventory/parts/{part}", headers=auth(OP)).json()["quantityReserved"]


def test_propose_confirm_without_approval_creates_once(client, auth):
    wo = propose(client, auth(OP), parts=[("SP-QC-STY-020", 1)])
    assert wo["status"] == "AWAITING_WORKER_CONFIRMATION" and wo["workOrderNumber"] is None
    assert wo["priority"] == "MEDIUM" and wo["requiresSupervisorApproval"] is False
    assert wo["confirmationToken"] and wo["requestNumber"].startswith("MR-")
    # client-supplied priority is ignored
    r = confirm(client, auth(OP), wo)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "CREATED" and body["workOrderNumber"].startswith("WO-2026-")
    assert "confirmationToken" not in body and body["confirmedBy"]["username"] == OP
    assert _reserved(client, auth, "SP-QC-STY-020") == 1
    again = confirm(client, auth(OP), wo)
    assert again.status_code == 409 and again.json()["error"]["code"] == "WORK_ORDER_INVALID_TRANSITION"
    detail = _status(client, auth, wo["id"])
    assert [a["action"] for a in detail["audit"]] == ["work_order.proposed", "work_order.confirmed", "work_order.created"]
    assert detail["version"] == 2
    # GET never exposes the token
    listed = client.get("/api/work-orders", params={"assetId": "QC-I01"}, headers=auth(OP)).json()
    assert listed and all("confirmationToken" not in w for w in listed)


def test_backend_computes_priority_and_ignores_client(client, auth):
    body = proposal_body(asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014",
                         priority="LOW", requiresSupervisorApproval=False)
    wo = client.post("/api/work-orders/proposals", json=body, headers=auth(OP)).json()
    assert wo["priority"] == "HIGH" and wo["requiresSupervisorApproval"] is True
    assert any("WARNING" in r for r in wo["priorityReasons"])
    assert any("Repeat incident" in r for r in wo["priorityReasons"])
    assert wo["evidence"]["repeatIncident"] is True and wo["evidence"]["telemetry"]
    assert wo["sopReferences"][0]["version"] == "3.2"


def test_high_priority_approve_with_idempotent_replay(client, auth):
    wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="PART_REPLACEMENT",
                 sop="SOP-CNC-014", parts=[("SP-CNC-BRG-7014", 1)])
    assert wo["requiresSupervisorApproval"] is True
    assert any("PART_REPLACEMENT" in r for r in wo["approvalReasons"])
    assert any("exceeds" in r for r in wo["approvalReasons"])  # 38 500 INR > 25 000
    r = confirm(client, auth(OP), wo, utterance="haan ji, submit kar do")
    assert r.status_code == 200 and r.json()["status"] == "PENDING_SUPERVISOR_APPROVAL"
    assert r.json()["workOrderNumber"] is None
    pending = client.get("/api/approvals/pending", headers=auth(SUP)).json()
    assert [p["id"] for p in pending] == [wo["id"]]
    key = str(uuid.uuid4())
    a1 = client.post(f"/api/work-orders/{wo['id']}/approve", json={"reason": "ok"}, headers=auth(SUP, **{"Idempotency-Key": key}))
    assert a1.status_code == 200 and a1.json()["status"] == "CREATED"
    number = a1.json()["workOrderNumber"]
    assert number and number.startswith("WO-2026-")
    a2 = client.post(f"/api/work-orders/{wo['id']}/approve", json={"reason": "ok"}, headers=auth(SUP, **{"Idempotency-Key": key}))
    assert a2.status_code == 200 and a2.json() == a1.json() and a2.headers.get("Idempotent-Replayed") == "true"
    a3 = client.post(f"/api/work-orders/{wo['id']}/approve", json={"reason": "different"}, headers=auth(SUP, **{"Idempotency-Key": key}))
    assert a3.status_code == 409 and a3.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSED"
    a4 = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
    assert a4.status_code == 409 and a4.json()["error"]["code"] == "WORK_ORDER_INVALID_TRANSITION"
    detail = _status(client, auth, wo["id"])
    assert detail["workOrderNumber"] == number and len(detail["approvals"]) == 1
    assert _reserved(client, auth, "SP-CNC-BRG-7014") == 1
    hist = client.get("/api/approvals/history", headers=auth(SUP)).json()
    assert hist[0]["workOrder"]["workOrderNumber"] == number and hist[0]["decision"] == "APPROVED"
    # commit repair path is idempotent on an already-created order
    c = client.post(f"/api/work-orders/{wo['id']}/commit", headers=auth(SUP))
    assert c.status_code == 200 and c.json()["workOrderNumber"] == number


def test_reject_leaves_no_number_and_no_reservation(client, auth):
    wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="PART_REPLACEMENT",
                 sop="SOP-CNC-014", parts=[("SP-CNC-BRG-7014", 1)])
    confirm(client, auth(OP), wo)
    short = client.post(f"/api/work-orders/{wo['id']}/reject", json={"reason": "no"}, headers=auth(SUP))
    assert short.status_code == 400  # reason ≥ 3 chars
    r = client.post(f"/api/work-orders/{wo['id']}/reject", json={"reason": "Run vibration analysis first"}, headers=auth(SUP))
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "REJECTED" and body["workOrderNumber"] is None
    assert body["rejectionReason"] == "Run vibration analysis first" and body["rejectedBy"]["username"] == SUP
    assert _reserved(client, auth, "SP-CNC-BRG-7014") == 0
    assert client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP)).status_code == 409


def test_negative_and_ambiguous_utterances(client, auth):
    wo = propose(client, auth(OP))
    for utter, code in [("no", "CONFIRMATION_NEGATIVE"), ("illa, beda", "CONFIRMATION_NEGATIVE"),
                        ("maybe later?", "CONFIRMATION_AMBIGUOUS"), ("wait, I meant the press", "CONFIRMATION_AMBIGUOUS")]:
        r = confirm(client, auth(OP), wo, utterance=utter)
        assert r.status_code == 422 and r.json()["error"]["code"] == code, utter
    assert _status(client, auth, wo["id"])["status"] == "AWAITING_WORKER_CONFIRMATION"
    ok = confirm(client, auth(OP), wo, utterance="houdu, submit maadi")
    assert ok.status_code == 200 and ok.json()["status"] == "CREATED"


def test_ui_button_confirm_needs_no_utterance(client, auth):
    wo = propose(client, auth(OP))
    r = confirm(client, auth(OP), wo, utterance=None, method="UI_BUTTON")
    assert r.status_code == 200 and r.json()["confirmationMethod"] == "UI_BUTTON"


def test_cancel_before_commit(client, auth):
    wo = propose(client, auth(OP))
    r = client.post(f"/api/work-orders/{wo['id']}/cancel", json={"reason": "Reported by mistake"}, headers=auth(OP))
    assert r.status_code == 200 and r.json()["status"] == "CANCELLED" and r.json()["cancelledReason"] == "Reported by mistake"
    assert confirm(client, auth(OP), wo).status_code == 409
    # cancel after commit is not allowed
    wo2 = propose(client, auth(OP))
    confirm(client, auth(OP), wo2)
    r = client.post(f"/api/work-orders/{wo2['id']}/cancel", json={"reason": "late"}, headers=auth(SUP))
    assert r.status_code == 409


def test_supersede_correction_flow(client, auth, service_headers):
    agent = service_headers(OP)
    old = client.post("/api/work-orders/proposals", headers=agent,
                      json=proposal_body(asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")).json()
    assert old["createdBy"]["username"] == OP
    new = client.post("/api/work-orders/proposals", headers=agent,
                      json=proposal_body(asset_id="HYD-P01", category="VIBRATION", action="INSPECTION", sop="SOP-HYD-003",
                                         supersedesWorkOrderId=old["id"]))
    assert new.status_code == 201, new.text
    new = new.json()
    assert new["assetId"] == "HYD-P01" and new["supersedesId"] == old["id"]
    o = _status(client, auth, old["id"])
    assert o["status"] == "SUPERSEDED" and o["supersededById"] == new["id"]
    r = confirm(client, agent, old, utterance="yes")
    assert r.status_code == 409 and r.json()["error"]["code"] == "WORK_ORDER_INVALID_TRANSITION"
    r = confirm(client, agent, new, token=old["confirmationToken"], utterance="yes")
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFIRMATION_TOKEN_INVALID"
    # HYD-P01: telemetry NORMAL but repeat VIBRATION within 90 days → HIGH → supervisor approval
    assert new["priority"] == "HIGH" and new["requiresSupervisorApproval"] is True
    r = confirm(client, agent, new, utterance="yes, submit it")
    assert r.status_code == 200 and r.json()["status"] == "PENDING_SUPERVISOR_APPROVAL"
    # proposal-then-supersede endpoint path
    p = propose(client, auth(OP))
    s = client.post(f"/api/work-orders/{p['id']}/supersede", json={"reason": "wrong asset"}, headers=agent)
    assert s.status_code == 200 and s.json()["status"] == "SUPERSEDED"
    linked = client.post("/api/work-orders/proposals", headers=agent,
                         json=proposal_body(asset_id="CNC-B02", category="NOISE", action="INSPECTION", sop="SOP-CNC-014",
                                            supersedesWorkOrderId=p["id"])).json()
    assert _status(client, auth, p["id"])["supersededById"] == linked["id"]
    stale = client.post("/api/work-orders/proposals", headers=agent,
                        json=proposal_body(asset_id="CONV-P01", category="NOISE", action="INSPECTION", sop="SOP-CONV-005",
                                           supersedesWorkOrderId=p["id"]))
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "STALE_PROPOSAL"


def test_asset_mismatch(client, auth):
    wo = propose(client, auth(OP))
    r = confirm(client, auth(OP), wo, asset="CNC-A01")
    assert r.status_code == 409 and r.json()["error"]["code"] == "ASSET_MISMATCH"


def test_duplicate_open_work_order(client, auth):
    wo = propose(client, auth(OP))
    r = client.post("/api/work-orders/proposals", json=proposal_body(), headers=auth("technician.anita"))
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "DUPLICATE_OPEN_WORK_ORDER" and err["details"]["existingWorkOrder"]["id"] == wo["id"]
    assert "confirmationToken" not in err["details"]["existingWorkOrder"]


def test_role_restrictions(client, auth, service_headers):
    wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")
    confirm(client, auth(OP), wo)
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(OP))
    assert r.status_code == 403 and r.json()["error"]["code"] == "FORBIDDEN"
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=service_headers(SUP))
    assert r.status_code == 403
    r = client.post(f"/api/work-orders/{wo['id']}/reject", json={"reason": "agent cannot"}, headers=service_headers(SUP))
    assert r.status_code == 403
    assert client.get("/api/approvals/pending", headers=auth(OP)).status_code == 403
    # only the creator (or agent on their behalf) may confirm
    wo2 = propose(client, auth(OP))
    r = confirm(client, auth("technician.anita"), wo2)
    assert r.status_code == 403
    r = confirm(client, service_headers("technician.anita"), wo2)
    assert r.status_code == 403
    # agent confirming on behalf of the creator requires an affirmative utterance, even for UI_BUTTON
    r = confirm(client, service_headers(OP), wo2, utterance=None, method="UI_BUTTON")
    assert r.status_code == 422 and r.json()["error"]["code"] == "CONFIRMATION_AMBIGUOUS"
    # agent cannot progress
    r = client.post(f"/api/work-orders/{wo2['id']}/progress", json={"status": "IN_PROGRESS"}, headers=service_headers(SUP))
    assert r.status_code == 403


def test_expired_token(client, auth, db_session):
    wo = propose(client, auth(OP))
    db_session.execute(text("UPDATE work_orders SET confirmation_expires_at = now() - interval '1 minute' WHERE id = :i"),
                       {"i": wo["id"]})
    db_session.commit()
    r = confirm(client, auth(OP), wo)
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFIRMATION_TOKEN_EXPIRED"


def test_approval_expired(client, auth, db_session):
    wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")
    confirm(client, auth(OP), wo)
    db_session.execute(text("UPDATE work_orders SET confirmed_at = now() - interval '25 hours' WHERE id = :i"), {"i": wo["id"]})
    db_session.commit()
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
    assert r.status_code == 409 and r.json()["error"]["code"] == "APPROVAL_EXPIRED"


def test_concurrent_double_confirm_single_transition(client, auth):
    wo = propose(client, auth(OP))
    results = []
    barrier = threading.Barrier(2)

    def go():
        barrier.wait()
        results.append(confirm(client, auth(OP), wo).status_code)

    threads = [threading.Thread(target=go) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [200, 409]
    detail = _status(client, auth, wo["id"])
    assert detail["status"] == "CREATED"
    assert [a["action"] for a in detail["audit"]].count("work_order.created") == 1


def test_validation_of_sops_and_parts(client, auth):
    r = client.post("/api/work-orders/proposals", headers=auth(OP),
                    json=proposal_body(asset_id="CNC-A01", category="OVERHEATING", sop="SOP-CNC-020"))
    assert r.status_code == 400  # DRAFT SOP
    body = proposal_body(asset_id="CNC-A01", category="VIBRATION", sop="SOP-CNC-014")
    body["sopReferences"][0]["version"] = "2.0"
    assert client.post("/api/work-orders/proposals", headers=auth(OP), json=body).status_code == 400
    r = client.post("/api/work-orders/proposals", headers=auth(OP), json=proposal_body(parts=[("SP-NOPE", 1)]))
    assert r.status_code == 400
    r = client.post("/api/work-orders/proposals", headers=auth(OP),
                    json=proposal_body(asset_id="ROB-W01", category="QUALITY_DEFECT", action="PART_REPLACEMENT",
                                       sop="SOP-ROB-007", parts=[("SP-ROB-LNR-350", 1)]))
    assert r.status_code == 422 and r.json()["error"]["code"] == "INSUFFICIENT_STOCK"
    assert r.json()["error"]["details"]["parts"][0]["approvedAlternatives"] == ["SP-ROB-LNR-350A"]


def test_progress_to_completion(client, auth):
    wo = propose(client, auth(OP), parts=[("SP-QC-STY-020", 1)])
    confirm(client, auth(OP), wo)
    before = client.get("/api/inventory/parts/SP-QC-STY-020", headers=auth(OP)).json()
    r = client.post(f"/api/work-orders/{wo['id']}/progress", json={"status": "IN_PROGRESS"}, headers=auth("technician.anita"))
    assert r.status_code == 200 and r.json()["status"] == "IN_PROGRESS"
    asset = client.get("/api/assets/QC-I01", headers=auth(OP)).json()
    assert asset["status"] == "UNDER_MAINTENANCE" and asset["activeWorkOrder"]["status"] == "IN_PROGRESS"
    r = client.post(f"/api/work-orders/{wo['id']}/progress", json={"status": "COMPLETED", "notes": "Stylus replaced"},
                    headers=auth("technician.anita"))
    assert r.status_code == 200 and r.json()["status"] == "COMPLETED"
    after = client.get("/api/inventory/parts/SP-QC-STY-020", headers=auth(OP)).json()
    assert after["quantityOnHand"] == before["quantityOnHand"] - 1 and after["quantityReserved"] == 0
    hist = client.get("/api/assets/QC-I01/maintenance-history", headers=auth(OP)).json()
    assert hist[0]["workOrderNumber"] == r.json()["workOrderNumber"] and hist[0]["technicianName"] == "Anita Rao"
    assert client.get("/api/assets/QC-I01", headers=auth(OP)).json()["status"] == "OPERATIONAL"


def test_fault_report_duplicate_detection(client, auth, service_headers):
    body = {"assetId": "CNC-A01", "symptom": "Spindle vibration jaasti ide", "channel": "VOICE", "sourceLanguage": "kn-IN"}
    r1 = client.post("/api/fault-reports", json=body, headers=service_headers(OP))
    assert r1.status_code == 201
    fr1 = r1.json()
    assert fr1["faultReport"]["faultCategory"] == "VIBRATION" and fr1["faultReport"]["status"] == "OPEN"
    assert fr1["duplicateOf"] is None and fr1["faultReport"]["reportNumber"].startswith("FR-")
    r2 = client.post("/api/fault-reports", json={**body, "faultCategory": "VIBRATION"}, headers=auth("technician.anita"))
    fr2 = r2.json()
    assert fr2["faultReport"]["status"] == "DUPLICATE" and fr2["duplicateOf"]["id"] == fr1["faultReport"]["id"]
    wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014",
                 faultReportId=fr1["faultReport"]["id"])
    r3 = client.post("/api/fault-reports", json={**body, "faultCategory": "VIBRATION"}, headers=auth(OP)).json()
    assert [w["id"] for w in r3["openWorkOrders"]] == [wo["id"]]
    reports = client.get("/api/fault-reports", params={"assetId": "CNC-A01"}, headers=auth(OP)).json()
    assert {f["status"] for f in reports} == {"LINKED", "DUPLICATE", "OPEN"}


def test_idempotent_proposal_replay_reissues_token(client, auth):
    key = str(uuid.uuid4())
    h = auth(OP, **{"Idempotency-Key": key})
    r1 = client.post("/api/work-orders/proposals", json=proposal_body(), headers=h)
    r2 = client.post("/api/work-orders/proposals", json=proposal_body(), headers=h)
    assert r1.status_code == r2.status_code == 201 and r1.json()["id"] == r2.json()["id"]
    assert r2.json()["requestNumber"] == r1.json()["requestNumber"]
    assert r2.json()["confirmationToken"] != r1.json()["confirmationToken"]
    assert confirm(client, auth(OP), r1.json()).json()["error"]["code"] == "CONFIRMATION_TOKEN_INVALID"
    assert confirm(client, auth(OP), r2.json()).status_code == 200
    with_token = client.get("/api/audit", params={"entityId": r1.json()["id"]}, headers=auth(SUP)).json()
    assert any(a["action"] == "work_order.token_reissued" for a in with_token)
    from app.db.session import new_session

    db = new_session()
    try:
        stored = db.execute(text("SELECT response FROM idempotency_keys WHERE key = :k"), {"k": key}).scalar()
        assert "confirmationToken" not in stored  # only the SHA-256 of tokens is persisted
        h_ = db.execute(text("SELECT confirmation_token_hash FROM work_orders WHERE id=:i"), {"i": r1.json()["id"]}).scalar()
        assert h_ is None  # cleared after single use
    finally:
        db.close()
    assert timedelta  # keep import used
