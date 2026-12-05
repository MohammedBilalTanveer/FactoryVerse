"""Session D: workflow integrity. Correction chain, scenario clock, expiry, idempotency races, RBAC matrix,
inventory concurrency, event audiences and audit redaction."""
from __future__ import annotations

import threading
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from tests.helpers import confirm, proposal_body, propose

OP, TECH, SUP, MGR, ADM = ("operator.ravi", "technician.anita", "supervisor.meera", "manager.arjun", "admin.vikram")
CNC = dict(asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")


@pytest.fixture(autouse=True)
def _fresh(reset):
    yield


@pytest.fixture()
def admin_headers(client):
    r = client.post("/api/auth/demo-login", json={"username": ADM})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['accessToken']}"}


def _detail(client, auth, wo_id):
    return client.get(f"/api/work-orders/{wo_id}", headers=auth(SUP)).json()


def _sql(sql, **params):
    from app.db.session import new_session

    db = new_session()
    try:
        r = db.execute(text(sql), params)
        out = r.fetchall() if r.returns_rows else None
        db.commit()
        return out
    finally:
        db.close()


def _par(fn_list):
    barrier = threading.Barrier(len(fn_list))
    out = [None] * len(fn_list)

    def run(i, fn):
        barrier.wait()
        out[i] = fn()

    ts = [threading.Thread(target=run, args=(i, f)) for i, f in enumerate(fn_list)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return out


# ───────────── correction chain ─────────────
def test_correction_is_atomic_and_audited(client, auth, service_headers):
    agent = service_headers(OP)
    old = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(**{
        "asset_id": "CNC-A01", "category": "VIBRATION", "action": "INSPECTION", "sop": "SOP-CNC-014"})).json()
    new = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(
        asset_id="HYD-P01", category="VIBRATION", action="INSPECTION", sop="SOP-HYD-003",
        supersedesWorkOrderId=old["id"]))
    assert new.status_code == 201, new.text
    new = new.json()
    assert new["supersedesId"] == old["id"]
    o = _detail(client, auth, old["id"])
    assert o["status"] == "SUPERSEDED" and o["supersededById"] == new["id"]
    # both sides of the chain are in the audit history, with the linking ids
    n = _detail(client, auth, new["id"])
    link_old = [a for a in o["audit"] if a["action"] == "work_order.correction_linked"]
    link_new = [a for a in n["audit"] if a["action"] == "work_order.correction_linked"]
    assert link_old and link_old[0]["after"]["supersededById"] == new["id"]
    assert link_new and link_new[0]["after"]["supersedesId"] == old["id"]


def test_correction_failure_leaves_old_untouched(client, auth, service_headers):
    agent = service_headers(OP)
    old = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(**CNC)).json()
    # replacement fails (INSUFFICIENT_STOCK) -> old must still be awaiting confirmation, token still valid
    bad = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(
        asset_id="ROB-W01", category="QUALITY_DEFECT", action="PART_REPLACEMENT", sop="SOP-ROB-007",
        parts=[("SP-ROB-LNR-350", 1)], supersedesWorkOrderId=old["id"]))
    assert bad.status_code == 422
    o = _detail(client, auth, old["id"])
    assert o["status"] == "AWAITING_WORKER_CONFIRMATION" and o["supersededById"] is None
    assert confirm(client, agent, old, utterance="yes").status_code == 200


def test_correction_same_asset_inherits_fault_report(client, auth, service_headers):
    agent = service_headers(OP)
    fr = client.post("/api/fault-reports", headers=agent, json={
        "assetId": "CNC-A01", "symptom": "Spindle vibration", "channel": "VOICE", "faultCategory": "VIBRATION"}).json()
    frid = fr["faultReport"]["id"]
    old = client.post("/api/work-orders/proposals", headers=agent,
                      json=proposal_body(**CNC, faultReportId=frid)).json()
    new = client.post("/api/work-orders/proposals", headers=agent,
                      json=proposal_body(**{**CNC, "category": "NOISE"}, supersedesWorkOrderId=old["id"])).json()
    assert new["faultReportId"] == frid  # inherited because the asset is unchanged
    rep = client.get("/api/fault-reports", params={"assetId": "CNC-A01"}, headers=auth(OP)).json()
    assert [f["status"] for f in rep if f["id"] == frid] == ["LINKED"]


def test_correction_other_asset_reopens_old_fault_report(client, auth, service_headers):
    agent = service_headers(OP)
    fr = client.post("/api/fault-reports", headers=agent, json={
        "assetId": "CNC-A01", "symptom": "Spindle vibration", "channel": "VOICE", "faultCategory": "VIBRATION"}).json()
    frid = fr["faultReport"]["id"]
    old = client.post("/api/work-orders/proposals", headers=agent,
                      json=proposal_body(**CNC, faultReportId=frid)).json()
    new = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(
        asset_id="HYD-P01", category="VIBRATION", action="INSPECTION", sop="SOP-HYD-003",
        supersedesWorkOrderId=old["id"])).json()
    assert new["faultReportId"] is None
    rep = client.get("/api/fault-reports", params={"assetId": "CNC-A01"}, headers=auth(OP)).json()
    assert [f["status"] for f in rep if f["id"] == frid] == ["OPEN"]


def test_concurrent_corrections_of_same_proposal_yield_one_replacement(client, auth, service_headers):
    agent = service_headers(OP)
    old = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(**CNC)).json()
    mk = lambda asset, sop: (lambda: client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(
        asset_id=asset, category="NOISE", action="INSPECTION", sop=sop, supersedesWorkOrderId=old["id"])).status_code)
    res = _par([mk("CNC-B02", "SOP-CNC-014"), mk("CONV-P01", "SOP-CONV-005")])
    assert sorted(res) == [201, 409]
    rows = _sql("SELECT count(*) FROM work_orders WHERE supersedes_id = :i", i=old["id"])
    assert rows[0][0] == 1


def test_supersede_link_requires_creator(client, auth, service_headers):
    old = propose(client, auth(OP), **CNC)
    client.post(f"/api/work-orders/{old['id']}/supersede", json={}, headers=auth(OP))
    # a different user may not claim the orphaned superseded request as their predecessor
    r = client.post("/api/work-orders/proposals", headers=auth(TECH), json=proposal_body(
        asset_id="CNC-B02", category="NOISE", action="INSPECTION", sop="SOP-CNC-014", supersedesWorkOrderId=old["id"]))
    assert r.status_code == 403


def test_correction_idempotent_retry_no_duplicate(client, auth, service_headers):
    agent = service_headers(OP)
    old = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(**CNC)).json()
    h = {**agent, "Idempotency-Key": str(uuid.uuid4())}
    body = proposal_body(asset_id="CNC-B02", category="NOISE", action="INSPECTION", sop="SOP-CNC-014",
                         supersedesWorkOrderId=old["id"])
    r1 = client.post("/api/work-orders/proposals", headers=h, json=body)
    r2 = client.post("/api/work-orders/proposals", headers=h, json=body)
    assert r1.status_code == r2.status_code == 201 and r1.json()["id"] == r2.json()["id"]
    assert _sql("SELECT count(*) FROM work_orders WHERE supersedes_id=:i", i=old["id"])[0][0] == 1


# ───────────── scenario clock ─────────────
def test_scenario_clock_env_and_override(monkeypatch):
    from app.services import scenario_clock as sc

    monkeypatch.setenv("SCENARIO_NOW", "2026-12-04T09:00:00Z")
    assert sc.now() == datetime(2026, 12, 4, 9, tzinfo=timezone.utc)
    with sc.override(datetime(2030, 1, 1, tzinfo=timezone.utc)):
        assert sc.now().year == 2030
    assert sc.now().year == 2026
    monkeypatch.delenv("SCENARIO_NOW")
    assert abs((sc.now() - datetime.now(timezone.utc)).total_seconds()) < 5
    monkeypatch.setenv("SCENARIO_NOW", "not-a-date")
    with pytest.raises(ValueError):
        sc.now()


def _repeat(client, auth, at):
    from app.services import scenario_clock as sc

    with sc.override(at):
        wo = propose(client, auth(OP), **CNC)
    client.post(f"/api/work-orders/{wo['id']}/cancel", json={}, headers=auth(OP))
    return wo["evidence"]["repeatIncident"]


def test_repeat_window_boundaries_are_deterministic(client, auth):
    rec = datetime(2026, 10, 14, 5, 40, tzinfo=timezone.utc)  # CNC-A01 VIBRATION seed record
    assert _repeat(client, auth, rec + timedelta(days=90)) is True  # inclusive
    assert _repeat(client, auth, rec + timedelta(days=90, seconds=1)) is False
    assert _repeat(client, auth, datetime(2027, 6, 1, tzinfo=timezone.utc)) is False
    assert _repeat(client, auth, datetime(2026, 12, 4, tzinfo=timezone.utc)) is True


def test_work_order_number_uses_scenario_year(client, auth):
    from app.services import scenario_clock as sc

    with sc.override(datetime(2031, 3, 1, tzinfo=timezone.utc)):
        wo = propose(client, auth(OP))
        r = confirm(client, auth(OP), wo)
    assert r.json()["workOrderNumber"].startswith("WO-2031-")


# ───────────── expiry must not wedge the asset ─────────────
def test_expired_unconfirmed_proposal_does_not_block_reproposal(client, auth):
    wo = propose(client, auth(OP))
    _sql("UPDATE work_orders SET confirmation_expires_at = now() - interval '1 minute' WHERE id = :i", i=wo["id"])
    again = client.post("/api/work-orders/proposals", json=proposal_body(), headers=auth(OP))
    assert again.status_code == 201, again.text
    d = _detail(client, auth, wo["id"])
    assert d["status"] == "CANCELLED" and "expired" in d["cancelledReason"].lower()
    assert any(a["action"] == "work_order.expired" for a in d["audit"])
    assert confirm(client, auth(OP), wo).status_code == 409  # old token is dead


def test_live_unconfirmed_proposal_still_blocks_duplicates(client, auth):
    propose(client, auth(OP))
    r = client.post("/api/work-orders/proposals", json=proposal_body(), headers=auth(TECH))
    assert r.status_code == 409 and r.json()["error"]["code"] == "DUPLICATE_OPEN_WORK_ORDER"


def test_expired_pending_approval_does_not_block_reproposal(client, auth):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo)
    _sql("UPDATE work_orders SET confirmed_at = now() - interval '25 hours' WHERE id = :i", i=wo["id"])
    again = client.post("/api/work-orders/proposals", json=proposal_body(**CNC), headers=auth(OP))
    assert again.status_code == 201, again.text
    assert _detail(client, auth, wo["id"])["status"] == "CANCELLED"


# ───────────── idempotency races ─────────────
def test_same_key_concurrent_confirm_replays_instead_of_409(client, auth):
    wo = propose(client, auth(OP))
    h = auth(OP, **{"Idempotency-Key": str(uuid.uuid4())})
    res = _par([lambda: confirm(client, h, wo), lambda: confirm(client, h, wo)])
    assert [r.status_code for r in res] == [200, 200]
    assert res[0].json() == res[1].json()
    d = _detail(client, auth, wo["id"])
    assert [a["action"] for a in d["audit"]].count("work_order.created") == 1


def test_same_key_concurrent_approve_single_effect(client, auth):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo)
    h = auth(SUP, **{"Idempotency-Key": str(uuid.uuid4())})
    call = lambda: client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=h)
    res = _par([call, call])
    assert [r.status_code for r in res] == [200, 200]
    assert _sql("SELECT count(*) FROM supervisor_approvals WHERE work_order_id=:i", i=wo["id"])[0][0] == 1


def test_concurrent_approve_and_reject_exactly_one_wins(client, auth):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo)
    a = lambda: client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP)).status_code
    r = lambda: client.post(f"/api/work-orders/{wo['id']}/reject", json={"reason": "no thanks"}, headers=auth(MGR)).status_code
    res = _par([a, r])
    assert sorted(res) == [200, 409]
    assert _sql("SELECT count(*) FROM supervisor_approvals WHERE work_order_id=:i", i=wo["id"])[0][0] == 1


def test_concurrent_proposals_same_asset_one_wins(client, auth):
    p = lambda who: (lambda: client.post("/api/work-orders/proposals", json=proposal_body(), headers=auth(who)).status_code)
    res = _par([p(OP), p(TECH)])
    assert sorted(res) == [201, 409]


# ───────────── RBAC / four-eyes matrix ─────────────
def _pending(client, auth):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo)
    return wo


def test_approval_matrix_denies_everyone_but_other_approvers(client, auth, service_headers, admin_headers):
    wo = _pending(client, auth)
    path = f"/api/work-orders/{wo['id']}"
    for name, headers in [("operator", auth(OP)), ("technician", auth(TECH)), ("admin", admin_headers),
                          ("agent-sup", service_headers(SUP)), ("agent-mgr", service_headers(MGR)),
                          ("agent-op", service_headers(OP))]:
        for ep, body in [("approve", {}), ("reject", {"reason": "denied test"}), ("commit", None)]:
            r = client.post(f"{path}/{ep}", json=body, headers=headers) if body is not None else \
                client.post(f"{path}/{ep}", headers=headers)
            assert r.status_code == 403, (name, ep, r.status_code)
    assert _detail(client, auth, wo["id"])["status"] == "PENDING_SUPERVISOR_APPROVAL"


def test_forged_headers_cannot_grant_agent_approval(client, auth, service_headers, tokens):
    wo = _pending(client, auth)
    h = {**service_headers(SUP), "X-Role": "SUPERVISOR", "X-User-Role": "MANAGER"}
    assert client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=h).status_code == 403


def test_four_eyes_creator_supervisor_cannot_approve_own(client, auth, service_headers):
    wo = propose(client, service_headers(SUP), **CNC)  # agent on behalf of supervisor
    r = confirm(client, service_headers(SUP), wo)
    assert r.status_code == 200 and r.json()["status"] == "PENDING_SUPERVISOR_APPROVAL"
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
    assert r.status_code == 403 and r.json()["error"]["code"] == "SELF_APPROVAL_FORBIDDEN"
    assert client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(MGR)).status_code == 200


def test_four_eyes_confirmer_cannot_approve(client, auth):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo)
    _sql("UPDATE work_orders SET confirmed_by_id = (SELECT id FROM users WHERE username=:u) WHERE id=:i",
         u=MGR, i=wo["id"])
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(MGR))
    assert r.status_code == 403 and r.json()["error"]["code"] == "SELF_APPROVAL_FORBIDDEN"


def test_progress_and_cancel_matrix(client, auth, service_headers, admin_headers):
    wo = propose(client, auth(OP))
    confirm(client, auth(OP), wo)
    p = f"/api/work-orders/{wo['id']}/progress"
    for headers in (auth(OP), admin_headers, service_headers(TECH)):
        assert client.post(p, json={"status": "IN_PROGRESS"}, headers=headers).status_code == 403
    assert client.post(p, json={"status": "COMPLETED"}, headers=auth(TECH)).status_code == 409  # skip a step
    assert client.post(p, json={"status": "IN_PROGRESS"}, headers=auth(TECH)).status_code == 200
    assert client.post(p, json={"status": "IN_PROGRESS"}, headers=auth(TECH)).status_code == 409
    assert client.post(f"/api/work-orders/{wo['id']}/cancel", json={}, headers=auth(SUP)).status_code == 409
    # plant admin who is not the creator cannot cancel a pending proposal either
    w2 = propose(client, auth(OP), **CNC)
    assert client.post(f"/api/work-orders/{w2['id']}/cancel", json={}, headers=admin_headers).status_code == 403
    assert client.post(f"/api/work-orders/{w2['id']}/cancel", json={}, headers=service_headers(TECH)).status_code == 403
    assert client.post(f"/api/work-orders/{w2['id']}/cancel", json={}, headers=service_headers(OP)).status_code == 200


def test_transition_matrix_terminal_states_are_final(client, auth):
    wo = propose(client, auth(OP), parts=[("SP-QC-STY-020", 1)])
    confirm(client, auth(OP), wo)
    for s in ("IN_PROGRESS", "COMPLETED"):
        assert client.post(f"/api/work-orders/{wo['id']}/progress", json={"status": s}, headers=auth(TECH)).status_code == 200
    base = f"/api/work-orders/{wo['id']}"
    for ep, body in [("progress", {"status": "IN_PROGRESS"}), ("progress", {"status": "COMPLETED"}),
                     ("approve", {}), ("reject", {"reason": "after the fact"}), ("cancel", {}), ("supersede", {})]:
        assert client.post(f"{base}/{ep}", json=body, headers=auth(SUP)).status_code in (403, 409), ep
    assert _detail(client, auth, wo["id"])["status"] == "COMPLETED"
    # stock issued exactly once
    p = client.get("/api/inventory/parts/SP-QC-STY-020", headers=auth(OP)).json()
    assert p["quantityReserved"] == 0


def test_stale_and_wrong_actor_confirmation(client, auth, service_headers):
    wo = propose(client, auth(OP))
    assert confirm(client, auth(TECH), wo).status_code == 403
    assert confirm(client, auth(OP), wo, token="x" * 40).json()["error"]["code"] == "CONFIRMATION_TOKEN_INVALID"
    for u in ("yes but wait", "yes?", "I think so", "", "   "):
        assert confirm(client, auth(OP), wo, utterance=u).status_code == 422, u
    assert confirm(client, service_headers(OP), wo, utterance="no way", method="UI_BUTTON").status_code == 422
    assert _detail(client, auth, wo["id"])["status"] == "AWAITING_WORKER_CONFIRMATION"


# ───────────── inventory ─────────────
def _set_stock(part, on_hand, reserved=0):
    _sql("UPDATE spare_parts SET quantity_on_hand=:o, quantity_reserved=:r WHERE part_number=:p", o=on_hand, r=reserved, p=part)


def test_reserve_aggregates_duplicate_lines(db_session):
    from app.core.errors import AppError
    from app.services import inventory

    _set_stock("SP-QC-STY-020", 1)
    with pytest.raises(AppError) as e:
        inventory.reserve(db_session, [{"partNumber": "SP-QC-STY-020", "quantity": 1},
                                       {"partNumber": "SP-QC-STY-020", "quantity": 1}], uuid.uuid4(), None)
    assert e.value.code == "INSUFFICIENT_STOCK"
    db_session.rollback()


def test_concurrent_confirms_never_oversell_last_unit(client, auth, service_headers):
    pn = "SP-QC-STY-020"
    a = propose(client, auth(OP), parts=[(pn, 1)])
    b = propose(client, auth(TECH), asset_id="CNC-B02", category="NOISE", action="PART_REPLACEMENT",
                sop="SOP-CNC-014", parts=[(pn, 1)])
    _set_stock(pn, 1)
    # make b skip approval so both race straight to reserve
    _sql("UPDATE work_orders SET requires_supervisor_approval=false WHERE id=:i", i=b["id"])
    res = _par([lambda: confirm(client, auth(OP), a).status_code, lambda: confirm(client, auth(TECH), b).status_code])
    assert sorted(res) == [200, 422], res
    r = _sql("SELECT quantity_on_hand, quantity_reserved FROM spare_parts WHERE part_number=:p", p=pn)[0]
    assert tuple(r) == (1, 1)
    # the loser is still awaiting confirmation (rolled back), nothing half-written
    loser = a if res[0] == 422 else b
    assert _detail(client, auth, loser["id"])["status"] == "AWAITING_WORKER_CONFIRMATION"


def test_many_parallel_reserves_stay_within_stock(client, auth):
    pn = "SP-QC-STY-020"
    _set_stock(pn, 3)
    assets = [("QC-I01", "QUALITY_DEFECT"), ("CNC-A01", "NOISE"), ("CNC-B02", "NOISE"), ("HYD-P01", "NOISE"),
              ("CONV-P01", "NOISE")]
    wos = []
    for aid, cat in assets:
        w = propose(client, auth(OP), asset_id=aid, category=cat, action="INSPECTION", sop="SOP-CNC-014" if aid != "QC-I01" else "SOP-QC-004")
        wos.append(w)
    for w in wos:
        _sql("UPDATE work_orders SET required_parts=CAST(:p AS jsonb), requires_supervisor_approval=false WHERE id=:i",
             p='[{"partNumber":"SP-QC-STY-020","name":"x","quantity":1,"unitCost":1}]', i=w["id"])
    res = _par([(lambda w=w: confirm(client, auth(OP), w).status_code) for w in wos])
    assert sorted(res) == [200, 200, 200, 422, 422], res
    on_hand, reserved = _sql("SELECT quantity_on_hand, quantity_reserved FROM spare_parts WHERE part_number=:p", p=pn)[0]
    assert (on_hand, reserved) == (3, 3)


def test_issue_never_drives_stock_negative(client, auth, db_session):
    from app.services import inventory

    wo = propose(client, auth(OP))
    _set_stock("SP-QC-STY-020", 1, 1)
    db_session.expire_all()
    inventory.issue_reserved(db_session, [{"partNumber": "SP-QC-STY-020", "quantity": 5}], uuid.UUID(wo["id"]), None)
    db_session.commit()
    assert tuple(_sql("SELECT quantity_on_hand, quantity_reserved FROM spare_parts WHERE part_number='SP-QC-STY-020'")[0]) == (0, 0)


def test_reserve_only_at_commit_transition(client, auth):
    pn = "SP-CNC-BRG-7014"
    wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="PART_REPLACEMENT",
                 sop="SOP-CNC-014", parts=[(pn, 1)])
    res = lambda: _sql("SELECT quantity_reserved FROM spare_parts WHERE part_number=:p", p=pn)[0][0]
    assert res() == 0
    confirm(client, auth(OP), wo)
    assert res() == 0  # pending approval: nothing reserved
    client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
    assert res() == 1
    client.post(f"/api/work-orders/{wo['id']}/commit", headers=auth(SUP))
    assert res() == 1  # repair path does not double reserve
    assert _sql("SELECT count(*) FROM inventory_transactions WHERE work_order_id=:i AND kind='RESERVE'", i=wo["id"])[0][0] == 1


# ───────────── events & audit ─────────────
def test_events_not_published_for_rolled_back_request(client, auth):
    from app.realtime.manager import bus

    seen = []
    bus.add_listener(seen.append)
    try:
        propose(client, auth(OP))
        n = len(seen)
        r = client.post("/api/work-orders/proposals", json=proposal_body(), headers=auth(TECH))  # duplicate -> 409
        assert r.status_code == 409
        r = client.post("/api/work-orders/proposals", headers=auth(TECH), json=proposal_body(
            asset_id="ROB-W01", category="QUALITY_DEFECT", action="PART_REPLACEMENT", sop="SOP-ROB-007",
            parts=[("SP-ROB-LNR-350", 1)]))
        assert r.status_code == 422
    finally:
        bus.remove_listener(seen.append)
    assert len(seen) == n


def test_correction_events_carry_both_ids_after_commit(client, auth, service_headers):
    from app.realtime.manager import bus

    agent = service_headers(OP)
    old = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(**CNC)).json()
    seen = []
    bus.add_listener(seen.append)
    try:
        new = client.post("/api/work-orders/proposals", headers=agent, json=proposal_body(
            asset_id="CNC-B02", category="NOISE", action="INSPECTION", sop="SOP-CNC-014",
            supersedesWorkOrderId=old["id"])).json()
    finally:
        bus.remove_listener(seen.append)
    types = [e["type"] for e in seen]
    assert types.count("work_order.superseded") == 1 and types.count("work_order.proposed") == 1
    sup = next(e for e in seen if e["type"] == "work_order.superseded")
    assert sup["entityId"] == old["id"] and sup["payload"]["supersededById"] == new["id"]
    prop = next(e for e in seen if e["type"] == "work_order.proposed")
    assert prop["payload"]["workOrder"]["supersedesId"] == old["id"]
    assert len({e["eventId"] for e in seen}) == len(seen)


def test_event_audiences_server_side(client, auth, service_headers, admin_headers):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo)
    client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
    for headers, may_see_approval in [(auth(OP), False), (auth(TECH), False), (admin_headers, False),
                                      (service_headers(OP), False), (auth(SUP), True), (auth(MGR), True)]:
        evs = client.get("/api/events", headers=headers).json()
        types = {e["type"] for e in evs}
        assert ("approval.decided" in types) is may_see_approval, headers
        assert "work_order.created" in types


def test_event_payloads_carry_no_secrets_or_audit_internals(client, auth):
    wo = propose(client, auth(OP))
    confirm(client, auth(OP), wo)
    blob = str([e["payload"] for e in client.get("/api/events", headers=auth(OP)).json()])
    for needle in ("confirmationToken", "confirmationTokenHash", "idempotencyKey", "password", "utterance"):
        assert needle not in blob, needle


def test_work_order_detail_redacts_audit_for_non_approvers(client, auth, service_headers):
    wo = propose(client, auth(OP), **CNC)
    confirm(client, auth(OP), wo, utterance="yes please submit it")
    key = str(uuid.uuid4())
    client.post(f"/api/work-orders/{wo['id']}/approve", json={"reason": "internal rationale"},
                headers=auth(SUP, **{"Idempotency-Key": key}))
    full = client.get(f"/api/work-orders/{wo['id']}", headers=auth(SUP)).json()
    assert any(a["idempotencyKey"] == key for a in full["audit"])
    for who in (auth(OP), auth(TECH), service_headers(OP)):
        d = client.get(f"/api/work-orders/{wo['id']}", headers=who).json()
        assert d["id"] == wo["id"] and d["status"] == "CREATED"
        blob = str(d.get("audit")) + str(d.get("approvals"))
        assert key not in blob and "utterance" not in blob and "requestId" not in blob.replace("'requestId': None", "")


def test_audit_written_in_same_transaction_as_state(client, auth):
    wo = propose(client, auth(OP))
    n0 = _sql("SELECT count(*) FROM audit_logs WHERE entity_id=:i", i=wo["id"])[0][0]
    # failing confirm (negative) must not leave audit rows or state change
    confirm(client, auth(OP), wo, utterance="no")
    assert _sql("SELECT count(*) FROM audit_logs WHERE entity_id=:i", i=wo["id"])[0][0] == n0
    assert _sql("SELECT version FROM work_orders WHERE id=:i", i=wo["id"])[0][0] == 1
