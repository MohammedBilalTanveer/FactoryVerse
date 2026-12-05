"""API-INTEGRATION: domain events (after-commit broadcast, exactly once), WebSocket, catch-up, audit, demo reset."""
from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.helpers import confirm, propose

OP = "operator.ravi"
SUP = "supervisor.meera"


@pytest.fixture(autouse=True)
def _fresh(reset):
    yield


def test_work_order_created_once_and_only_after_commit(client, auth):
    from app.db.session import new_session
    from app.realtime.manager import bus

    seen = []

    def listener(ev):
        if ev["type"] != "work_order.created":
            return
        # runs in after_commit: a fresh connection must already see the committed row
        db = new_session()
        try:
            row = db.execute(text("SELECT status, work_order_number FROM work_orders WHERE id = :i"),
                             {"i": ev["entityId"]}).one()
        finally:
            db.close()
        seen.append((ev, row))

    bus.add_listener(listener)
    try:
        wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")
        confirm(client, auth(OP), wo)
        assert seen == []  # pending approval: nothing committed as a work order yet
        r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
        number = r.json()["workOrderNumber"]
        client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))  # rejected 409, no event
        client.post(f"/api/work-orders/{wo['id']}/commit", headers=auth(SUP))           # idempotent, no event
    finally:
        bus.remove_listener(listener)
    assert len(seen) == 1
    ev, row = seen[0]
    assert row == ("CREATED", number) and ev["payload"]["workOrder"]["workOrderNumber"] == number
    assert "confirmationToken" not in ev["payload"]["workOrder"]


def test_failed_transaction_emits_nothing(client, auth):
    from app.realtime.manager import bus

    seen = []
    bus.add_listener(seen.append)
    try:
        r = client.post("/api/work-orders/proposals", headers=auth(OP), json={
            "assetId": "ROB-W01", "symptom": "x liner", "faultCategory": "QUALITY_DEFECT", "diagnosisNote": "Suspected",
            "proposedAction": "Replace", "actionType": "PART_REPLACEMENT", "sopReferences": [],
            "requiredParts": [{"partNumber": "SP-ROB-CPM-024", "quantity": 1}]})
        assert r.status_code == 422
    finally:
        bus.remove_listener(seen.append)
    assert seen == []


def test_websocket_stream_and_catch_up(client, auth, tokens):
    tok = tokens[SUP]["token"]
    with client.websocket_connect(f"/ws/factory-events?token={tok}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello" and "lastEventId" in hello
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong"}
        wo = propose(client, auth(OP), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")
        confirm(client, auth(OP), wo)
        client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth(SUP))
        types = [ws.receive_json()["type"] for _ in range(5)]
    assert types == ["work_order.proposed", "work_order.confirmed", "approval.requested", "approval.decided",
                     "work_order.created"]
    assert types.count("work_order.created") == 1
    allev = client.get("/api/events", headers=auth(SUP)).json()
    assert [e["type"] for e in allev][-5:] == types
    first = allev[-5]["eventId"]
    since = client.get("/api/events", params={"sinceEventId": first}, headers=auth(SUP)).json()
    assert [e["type"] for e in since] == types[1:]
    for e in since:
        assert set(e) == {"eventId", "type", "occurredAt", "entityType", "entityId", "assetId", "payload"}
        assert e["occurredAt"].endswith("Z")


def test_websocket_rejects_bad_token(client):
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/ws/factory-events?token=bogus") as ws:
            ws.receive_json()
    assert exc.value.code == 4401


def test_audit_rows_per_transition(client, auth, service_headers):
    wo = propose(client, service_headers(OP), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")
    confirm(client, service_headers(OP), wo, utterance="yes", )
    client.post(f"/api/work-orders/{wo['id']}/approve", json={"reason": "go"}, headers=auth(SUP, **{"X-Request-Id": "rid-approve"}))
    rows = client.get("/api/audit", params={"entityId": wo["id"]}, headers=auth(SUP)).json()
    actions = [r["action"] for r in reversed(rows)]
    assert actions == ["work_order.proposed", "work_order.confirmed", "work_order.approved", "work_order.created"]
    by = {r["action"]: r for r in rows}
    assert by["work_order.proposed"]["actorRole"] == "AGENT" and by["work_order.proposed"]["actor"]["username"] == OP
    assert by["work_order.approved"]["requestId"] == "rid-approve"
    assert by["work_order.created"]["after"]["workOrderNumber"].startswith("WO-")


def test_demo_reset_restores_scenario(client, auth):
    wo = propose(client, auth(OP))
    confirm(client, auth(OP), wo)
    r = client.post("/api/demo/reset", headers=auth(SUP))
    assert r.json() == {"status": "reset", "scenario": "demo-default"}
    assert client.get("/api/work-orders", headers=auth(OP)).json() == []
    assert client.get("/api/inventory/parts/SP-QC-STY-020", headers=auth(OP)).json()["quantityReserved"] == 0
    evs = client.get("/api/events", headers=auth(OP)).json()
    assert [e["type"] for e in evs] == ["demo.reset"]
    wo2 = propose(client, auth(OP))
    assert wo2["requestNumber"] == "MR-000001"
    assert confirm(client, auth(OP), wo2).json()["workOrderNumber"].endswith("-000001")
    ov = client.get("/api/analytics/overview", headers=auth("manager.arjun")).json()
    assert ov["simulated"] is True and ov["assets"]["total"] == 9 and len(ov["maintenanceTrend"]) == 14


def test_internal_voice_sessions(client, auth, service_headers):
    r = client.post("/api/internal/voice-sessions", json={"mode": "OFFLINE_TEXT", "agentBackend": "OFFLINE_RULES",
                                                          "language": "en-IN"}, headers=service_headers(OP))
    assert r.status_code == 201
    sid = r.json()["id"]
    p = client.patch(f"/api/internal/voice-sessions/{sid}", json={"metrics": {"turns": 3}, "ended": True},
                     headers=service_headers())
    assert p.status_code == 200 and p.json()["metrics"] == {"turns": 3} and p.json()["endedAt"]
    assert client.post("/api/internal/voice-sessions", json={"mode": "x"}, headers=auth(SUP)).status_code == 403
