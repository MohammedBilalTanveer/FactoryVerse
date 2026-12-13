"""SECURITY: WebSocket handshake (tickets, legacy token) and audience filtering over the socket."""
from __future__ import annotations

import time

import pytest
from starlette.websockets import WebSocketDisconnect

from app.realtime import tickets
from tests.helpers import confirm, propose

WS = "/ws/factory-events"


def _ticket(client, token, purpose="factory-events"):
    r = client.post("/api/auth/ws-ticket", json={"purpose": purpose}, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200, r.text
    return r.json()["ticket"]


def _rejected(client, qs):
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(f"{WS}?{qs}") as ws:
            ws.receive_json()
    return exc.value.code


def test_ticket_handshake_works_once(client, role_tokens):
    t = _ticket(client, role_tokens["OPERATOR"])
    with client.websocket_connect(f"{WS}?ticket={t}") as ws:
        assert ws.receive_json()["type"] == "hello"


def test_ticket_replay_rejected(client, role_tokens):
    t = _ticket(client, role_tokens["OPERATOR"])
    with client.websocket_connect(f"{WS}?ticket={t}") as ws:
        ws.receive_json()
    assert _rejected(client, f"ticket={t}") == 4401


def test_expired_ticket_rejected(client, role_tokens):
    t = _ticket(client, role_tokens["OPERATOR"])
    for v in tickets._store.values():
        v.expires = time.monotonic() - 1
    assert _rejected(client, f"ticket={t}") == 4401


def test_wrong_purpose_ticket_rejected_and_burned(client, role_tokens):
    t = _ticket(client, role_tokens["OPERATOR"], purpose="voice")
    assert _rejected(client, f"ticket={t}") == 4401
    assert _rejected(client, f"ticket={t}") == 4401


def test_garbage_and_missing_ticket_rejected(client):
    assert _rejected(client, "ticket=not-a-ticket") == 4401
    assert _rejected(client, "x=1") == 4401


def test_jwt_is_not_a_ticket(client, role_tokens):
    assert _rejected(client, f"ticket={role_tokens['OPERATOR']}") == 4401


def test_ticket_requires_authentication(client):
    assert client.post("/api/auth/ws-ticket", json={}).status_code == 401


def test_service_token_cannot_get_a_ticket(client):
    r = client.post("/api/auth/ws-ticket", json={}, headers={"Authorization": "Bearer test-service-token"})
    assert r.status_code == 403


def test_unknown_purpose_rejected(client, role_tokens):
    r = client.post("/api/auth/ws-ticket", json={"purpose": "admin"}, headers={"Authorization": f"Bearer {role_tokens['OPERATOR']}"})
    assert r.status_code == 400


def test_ticket_is_not_stored_in_clear(client, role_tokens):
    t = _ticket(client, role_tokens["OPERATOR"])
    assert t not in tickets._store


def test_ticket_ttl_is_short(client, role_tokens):
    r = client.post("/api/auth/ws-ticket", json={}, headers={"Authorization": f"Bearer {role_tokens['OPERATOR']}"})
    assert r.json()["expiresInSeconds"] <= 120


def test_legacy_token_rejected_when_disabled(client, role_tokens, settings_override):
    settings_override(ws_allow_query_token=False)
    assert _rejected(client, f"token={role_tokens['OPERATOR']}") == 4401


def test_legacy_token_rejected_in_production(client, role_tokens, settings_override):
    settings_override(app_env="production")
    assert _rejected(client, f"token={role_tokens['OPERATOR']}") == 4401


def test_oversized_frame_closes_socket(client, role_tokens):
    t = _ticket(client, role_tokens["OPERATOR"])
    with client.websocket_connect(f"{WS}?ticket={t}") as ws:
        ws.receive_json()
        ws.send_text("x" * 10_000)
        with pytest.raises(WebSocketDisconnect) as exc:
            ws.receive_json()
        assert exc.value.code == 1009


def test_event_audience_over_websocket(client, auth, role_tokens, reset):
    """OPERATOR socket never sees approval.*; SUPERVISOR socket does."""
    ot, st = _ticket(client, role_tokens["OPERATOR"]), _ticket(client, role_tokens["SUPERVISOR"])
    with client.websocket_connect(f"{WS}?ticket={ot}") as ows, client.websocket_connect(f"{WS}?ticket={st}") as sws:
        ows.receive_json()
        sws.receive_json()
        wo = propose(client, auth("operator.ravi"), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION",
                     sop="SOP-CNC-014")
        confirm(client, auth("operator.ravi"), wo)
        client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth("supervisor.meera"))
        sup = [sws.receive_json()["type"] for _ in range(5)]
        ops = [ows.receive_json()["type"] for _ in range(3)]
    assert "approval.requested" in sup and "approval.decided" in sup
    assert ops == ["work_order.proposed", "work_order.confirmed", "work_order.created"]


def test_subscription_released_when_handshake_send_fails(client, role_tokens, monkeypatch):
    """A client that vanishes while the hello frame is being sent must not leave a queue subscribed."""
    from starlette.websockets import WebSocket

    from app.realtime.manager import bus

    before = bus.connection_count
    monkeypatch.setattr(WebSocket, "send_json", lambda self, *a, **k: (_ for _ in ()).throw(RuntimeError("gone")))
    t = _ticket(client, role_tokens["OPERATOR"])
    with pytest.raises(Exception):  # noqa: B017 - the test client surfaces the server-side error or the close
        with client.websocket_connect(f"{WS}?ticket={t}") as ws:
            ws.receive_json()
    assert bus.connection_count == before


def test_connection_cap_rejects_new_sockets(client, role_tokens, monkeypatch):
    from app.realtime import ws as ws_mod
    from app.realtime.manager import bus

    monkeypatch.setattr(ws_mod, "MAX_CONNECTIONS", bus.connection_count)
    t = _ticket(client, role_tokens["OPERATOR"])
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(f"{WS}?ticket={t}") as ws:
            ws.receive_json()
    assert exc.value.code == 1013
