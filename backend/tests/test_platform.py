"""API-INTEGRATION: migrations, seed, auth, error envelope, assets, navigation, telemetry, knowledge, inventory."""
from __future__ import annotations

from collections import deque

from sqlalchemy import text

from tests.conftest import MIGRATION_LOG


# ───────────── migrations & seed ─────────────
def test_migrations_round_trip_and_schema(db_session):
    assert MIGRATION_LOG == ["upgrade", "downgrade", "upgrade"]
    assert db_session.execute(text("SELECT version_num FROM alembic_version")).scalar() == "0004"
    idx = db_session.execute(text("SELECT indexdef FROM pg_indexes WHERE indexname='uq_work_orders_open_asset_category'")).scalar()
    assert "UNIQUE" in idx and "WHERE" in idx
    gen = db_session.execute(text("SELECT is_generated FROM information_schema.columns "
                                  "WHERE table_name='sop_chunks' AND column_name='tsv'")).scalar()
    assert gen == "ALWAYS"


def test_seed_counts_and_nav_graph(client, auth):
    h = auth("operator.ravi")
    assets = client.get("/api/assets", headers=h).json()
    zones = client.get("/api/zones", headers=h).json()
    assert len(assets) == 9 and len(zones) == 9
    lay = client.get("/api/factory/layout", headers=h).json()
    adj: dict[str, set] = {n["id"]: set() for n in lay["navNodes"]}
    for e in lay["navEdges"]:
        adj[e["from"]].add(e["to"])
        adj[e["to"]].add(e["from"])
    seen, q = {"DOOR_WEST"}, deque(["DOOR_WEST"])
    while q:
        for nb in adj[q.popleft()] - seen:
            seen.add(nb)
            q.append(nb)
    approaches = [n["id"] for n in lay["navNodes"] if n["kind"] == "ASSET_APPROACH"]
    assert len(approaches) == 9 and all(a in seen for a in approaches)
    assert lay["walls"]["exterior"] and lay["cameraPresets"]["humanEyeHeight"] == 1.7


def test_seed_is_idempotent(db_session):
    from app.services import demo

    before = db_session.execute(text("SELECT count(*) FROM asset_aliases")).scalar()
    demo.seed_all(db_session)
    assert db_session.execute(text("SELECT count(*) FROM asset_aliases")).scalar() == before
    assert db_session.execute(text("SELECT count(*) FROM assets")).scalar() == 9
    assert db_session.execute(text("SELECT count(*) FROM users")).scalar() == 5


# ───────────── auth / envelope ─────────────
def test_login_and_me(client):
    import os

    from app.core.config import get_settings

    pw = get_settings().demo_user_password
    if pw:
        r = client.post("/api/auth/login", json={"username": "supervisor.meera", "password": pw})
        assert r.status_code == 200 and r.json()["user"]["role"] == "SUPERVISOR"
    bad = client.post("/api/auth/login", json={"username": "supervisor.meera", "password": "wrong-" + (pw or "x")})
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "UNAUTHENTICATED"
    assert os.environ["APP_ENV"] == "development"


def test_demo_users_and_demo_login(client):
    users = client.get("/api/auth/demo-users").json()
    assert {u["username"] for u in users} == {"operator.ravi", "technician.anita", "supervisor.meera", "manager.arjun",
                                                "admin.vikram"}
    assert all("password" not in u for u in users)
    r = client.post("/api/auth/demo-login", json={"username": "intruder"})
    assert r.status_code == 401
    tok = client.post("/api/auth/demo-login", json={"username": "manager.arjun"}).json()["accessToken"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()
    assert me == {"id": me["id"], "username": "manager.arjun", "displayName": "Arjun Shetty", "role": "MANAGER"}


def test_error_envelope_and_request_id(client, auth):
    r = client.get("/api/assets/NOPE-99", headers=auth("operator.ravi", **{"X-Request-Id": "req-123"}))
    assert r.status_code == 404
    assert r.headers["X-Request-Id"] == "req-123"
    err = r.json()["error"]
    assert err["code"] == "ASSET_NOT_FOUND" and err["requestId"] == "req-123"
    r = client.get("/api/assets")
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHENTICATED"
    r = client.post("/api/knowledge/search", json={"query": ""}, headers=auth("operator.ravi"))
    assert r.status_code == 400 and r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_service_token(client, service_headers):
    assert client.get("/api/auth/me", headers=service_headers()).json()["role"] == "AGENT"
    assert client.get("/api/assets", headers=service_headers()).status_code == 200
    r = client.post("/api/fault-reports", headers=service_headers(),
                    json={"assetId": "CNC-B02", "symptom": "noise", "channel": "AGENT"})
    assert r.status_code == 403  # writes need X-On-Behalf-Of
    r = client.get("/api/assets", headers={**service_headers(), "X-On-Behalf-Of": "00000000-0000-0000-0000-000000000000"})
    assert r.status_code == 403


def test_health(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["db"] == "ok" and h["telemetrySimulator"] == "stopped"
    assert h["geminiConfigured"] is False and h["agentBackendMode"] in ("OFFLINE_RULES", "LOCAL_ADK", "AGENT_RUNTIME")


# ───────────── assets & navigation ─────────────
def _resolve(client, h, q):
    return client.get("/api/assets/resolve", params={"q": q}, headers=h).json()


def test_asset_resolution(client, auth):
    h = auth("operator.ravi")
    r = _resolve(client, h, "CNC-A01")
    assert r["status"] == "RESOLVED" and r["asset"]["assetId"] == "CNC-A01"
    assert _resolve(client, h, "hydraulic press")["asset"]["assetId"] == "HYD-P01"   # alias
    assert _resolve(client, h, "palletizer")["asset"]["assetId"] == "PACK-R01"       # alias
    assert _resolve(client, h, "CNC A zero one")["asset"]["assetId"] == "CNC-A01"   # spoken tag
    assert _resolve(client, h, "cnc a 01")["asset"]["assetId"] == "CNC-A01"
    assert _resolve(client, h, "CNC A")["asset"]["assetId"] == "CNC-A01"
    amb = _resolve(client, h, "the CNC")
    assert amb["status"] == "AMBIGUOUS" and amb["asset"] is None
    assert {c["asset"]["assetId"] for c in amb["candidates"]} == {"CNC-A01", "CNC-B02"}
    nf = _resolve(client, h, "purple elephant")
    assert nf["status"] == "NOT_FOUND" and nf["asset"] is None


def test_asset_list_query_and_detail(client, auth):
    h = auth("operator.ravi")
    assert [a["assetId"] for a in client.get("/api/assets", params={"query": "milling"}, headers=h).json()] == ["CNC-A01"]
    assert [a["assetId"] for a in client.get("/api/assets", params={"query": "cnc a01"}, headers=h).json()] == ["CNC-A01"]
    d = client.get("/api/assets/CNC-A01", headers=h).json()
    assert d["name"] == "CNC Milling Centre A" and d["telemetrySource"] == "SIMULATED"
    assert d["hierarchy"]["zone"]["id"] == "MACHINING_HALL" and d["latestTelemetry"]
    assert set(d) >= {"assetId", "equipmentType", "zoneName", "position", "rotation", "footprint", "modelKey",
                      "navNodeId", "viewPosition", "status", "openWorkOrderCount", "activeWorkOrder", "aliases", "sopCodes"}
    z = client.get("/api/zones/MACHINING_HALL", headers=h).json()
    assert {a["assetId"] for a in z["assets"]} == {"CNC-A01", "CNC-B02"} and z["statusSummary"]["WARNING"] == 1


def test_navigation_routes_to_every_asset(client, auth):
    h = auth("operator.ravi")
    lay = client.get("/api/factory/layout", headers=h).json()
    edges = {frozenset((e["from"], e["to"])) for e in lay["navEdges"]}
    for a in client.get("/api/assets", headers=h).json():
        r = client.get("/api/navigation/route", params={"fromNodeId": "DOOR_WEST", "toAssetId": a["assetId"]},
                       headers=h).json()
        assert r["nodeIds"][0] == "DOOR_WEST" and r["nodeIds"][-1] == a["navNodeId"]
        assert r["distanceM"] > 0 and len(r["points"]) == len(r["nodeIds"])
        for x, y in zip(r["nodeIds"], r["nodeIds"][1:]):
            assert frozenset((x, y)) in edges
        assert r["target"]["assetId"] == a["assetId"]
    t = client.get("/api/assets/UTIL-C01/navigation-target", headers=h).json()
    assert t["navNodeId"] == "APP_UTIL_C01" and set(t) == {"assetId", "navNodeId", "viewPosition", "lookAt"}
    zr = client.get("/api/navigation/route", params={"toZoneId": "QUALITY_INSPECTION"}, headers=h).json()
    assert zr["fromNodeId"] == "DOOR_WEST" and zr["toNodeId"] == "QC_ENTRY"


# ───────────── telemetry ─────────────
def test_telemetry_scenario_after_reset(client, auth, reset):
    h = auth("operator.ravi")
    statuses = {a["assetId"]: a["status"] for a in client.get("/api/assets", headers=h).json()}
    assert {k for k, v in statuses.items() if v == "WARNING"} == {"CNC-A01", "ROB-W01", "UTIL-C01"}
    assert all(v == "OPERATIONAL" for k, v in statuses.items() if k not in ("CNC-A01", "ROB-W01", "UTIL-C01"))
    t = client.get("/api/assets/CNC-A01/telemetry", params={"window": "24h"}, headers=h).json()
    assert t["source"] == "SIMULATED" and t["scenario"] == "demo-default"
    vib = next(m for m in t["latest"] if m["metricKey"] == "spindle_vibration")
    assert vib["status"] == "WARNING" and 6.0 <= vib["value"] <= 6.4 and vib["source"] == "SIMULATED"
    pts = next(s for s in t["series"] if s["metricKey"] == "spindle_vibration")["points"]
    assert len(pts) == 97 and 2.0 <= pts[0]["v"] <= 2.2
    hyd = client.get("/api/assets/HYD-P01/telemetry", headers=h).json()
    pv = next(m for m in hyd["latest"] if m["metricKey"] == "pump_vibration")
    assert pv["status"] == "NORMAL" and 3.4 <= pv["value"] <= 3.8
    # deterministic: a second reset yields identical latest values
    first = {m["metricKey"]: m["value"] for m in t["latest"]}
    client.post("/api/demo/reset", headers=auth("supervisor.meera"))
    again = client.get("/api/assets/CNC-A01/telemetry", params={"window": "1h"}, headers=h).json()
    assert {m["metricKey"]: m["value"] for m in again["latest"] if m["metricKey"] != "operating_hours"} == \
        {k: v for k, v in first.items() if k != "operating_hours"}
    latest = client.get("/api/telemetry/latest", headers=h).json()
    assert len(latest) == 9 and all(r["metrics"] for r in latest)


def test_simulator_tick_appends_and_prunes(client, auth, reset, db_session):
    from datetime import timedelta

    from app.core.timeutil import utcnow
    from app.services.telemetry import simulator

    before = db_session.execute(text("SELECT count(*) FROM asset_telemetry")).scalar()
    db_session.execute(text("INSERT INTO asset_telemetry (asset_id, metric_key, value, unit, status, recorded_at, source) "
                            "VALUES ('CNC-A01','spindle_load',1,'%','NORMAL', :t, 'SIMULATED')"),
                       {"t": utcnow() - timedelta(hours=50)})
    db_session.commit()
    simulator.tick()
    after = db_session.execute(text("SELECT count(*) FROM asset_telemetry")).scalar()
    assert after == before + 34  # one row per metric (34 metrics), the 50 h-old row pruned
    assert db_session.execute(text("SELECT count(*) FROM asset_telemetry WHERE recorded_at < now() - interval '48 hours'")).scalar() == 0
    statuses = dict(db_session.execute(text("SELECT asset_id, status FROM assets")).all())
    assert statuses["CNC-A01"] == "WARNING"


# ───────────── knowledge ─────────────
def _search(client, h, query, **kw):
    return client.post("/api/knowledge/search", json={"query": query, **kw}, headers=h).json()


def test_knowledge_cnc_vibration_returns_approved_v32_only(client, auth):
    h = auth("operator.ravi")
    for q, kw in [("spindle vibration", {}), ("CNC vibration", {}), ("CNC spindle vibration high", {"assetId": "CNC-A01"}),
                  ("spindle vibration", {"faultCategory": "VIBRATION", "equipmentType": "CNC_MILLING"})]:
        r = _search(client, h, q, **kw)
        assert r["found"] is True and r["mode"] == "KEYWORD_ONLY"
        first = r["results"][0]
        assert (first["sopCode"], first["version"]) == ("SOP-CNC-014", "3.2")
        for c in r["results"]:
            assert not (c["sopCode"] == "SOP-CNC-014" and c["version"] == "2.0")
            assert c["sopCode"] != "SOP-CNC-020"
            assert c["section"] and isinstance(c["page"], int) and c["excerpt"] and c["chunkId"]
            assert c["semanticScore"] is None
    r = _search(client, h, "spindle vibration")
    assert r["results"][0]["section"] == "5. Spindle Bearing Inspection"


def test_knowledge_unrelated_query_not_found(client, auth):
    h = auth("operator.ravi")
    r = _search(client, h, "paint finish on the conveyor guard")
    assert r["found"] is False and r["results"] == []
    assert _search(client, h, "spindle thermal compensation")["results"] == [] or \
        all(c["sopCode"] != "SOP-CNC-020" for c in _search(client, h, "spindle thermal compensation")["results"])


def test_knowledge_documents(client, auth):
    h = auth("operator.ravi")
    # operators see APPROVED documents only; document managers (supervisor) see every status
    assert {d["status"] for d in client.get("/api/knowledge/documents", headers=h).json()} == {"APPROVED"}
    docs = client.get("/api/knowledge/documents", headers=auth("supervisor.meera")).json()
    assert len(docs) == 11
    assert {(d["sopCode"], d["version"], d["status"]) for d in docs} >= {
        ("SOP-CNC-014", "3.2", "APPROVED"), ("SOP-CNC-014", "2.0", "SUPERSEDED"), ("SOP-CNC-020", "0.3", "DRAFT")}
    d = client.get("/api/knowledge/documents/SOP-CNC-014", headers=h).json()
    assert d["version"] == "3.2" and any(s["section"] == "5. Spindle Bearing Inspection" for s in d["sections"])
    assert client.get("/api/knowledge/documents/SOP-CNC-020", headers=h).status_code == 404


# ───────────── inventory ─────────────
def test_inventory_alternatives(client, auth):
    h = auth("operator.ravi")
    chk = client.get("/api/inventory/check", params={"assetId": "ROB-W01", "faultCategory": "QUALITY_DEFECT"},
                     headers=h).json()
    liner = next(p for p in chk["parts"] if p["part"]["partNumber"] == "SP-ROB-LNR-350")
    assert liner["part"]["stockStatus"] == "OUT_OF_STOCK" and liner["sufficient"] is False
    assert [a["partNumber"] for a in liner["alternatives"]] == ["SP-ROB-LNR-350A"]
    assert liner["alternatives"][0]["stockStatus"] == "IN_STOCK"
    chk = client.get("/api/inventory/check", params={"assetId": "ROB-W01", "faultCategory": "OVERHEATING"},
                     headers=h).json()
    pump = next(p for p in chk["parts"] if p["part"]["partNumber"] == "SP-ROB-CPM-024")
    assert pump["part"]["stockStatus"] == "OUT_OF_STOCK" and pump["alternatives"] == []
    brg = client.get("/api/inventory/parts/SP-CNC-BRG-7014", headers=h).json()
    assert brg["quantityAvailable"] == 2 and brg["currency"] == "INR" and brg["location"]["rack"] == "WH-A"
    parts = client.get("/api/inventory/parts", headers=h).json()
    assert len(parts) >= 14
    assert {p["location"]["rack"] for p in parts} == {"WH-A", "WH-B", "WH-C", "WH-D"}
