"""End-to-end draft → validate → publish → route → rollback (spec §8 acceptance, backend part).

Named `zz` so it runs last: publishing creates history (CNC-C03 keeps its telemetry and is RETIRED, never
deleted, after the final rollback), which other modules' seed-count assertions do not expect.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from sqlalchemy import select, text

from app.models import Floor, Site, User
from app.services.layout.apply import apply_document
from app.services.layout.document import build_document
from app.services.layout.validation import plan_approach_nodes

BASE = "/api/admin/factory/layout"
BASELINE = json.loads((Path(__file__).parent / "data" / "baseline_routes.json").read_text())
GF, F1 = "MAIN_FACTORY_GF", "MAIN_FACTORY_1F"


def rect(x0, z0, x1, z1):
    return {"kind": "RECT", "x0": x0, "z0": z0, "x1": x1, "z1": z1}


def node(nid, x, y, z, floor, space, zone, kind, label):
    return {"id": nid, "position": {"x": x, "y": y, "z": z}, "floorId": floor, "spaceId": space, "zoneId": zone,
            "kind": kind, "label": label}


def edge(a, b, t="WALK", el=None):
    return {"from": a, "to": b, "type": t, "costM": None, "bidirectional": True, "restricted": False,
            "structuralElementId": el}


def first_floor(doc: dict) -> dict:
    d = copy.deepcopy(doc)
    d["floors"].append({"id": F1, "buildingId": "MAIN_FACTORY", "name": "First Floor", "floorNumber": 1,
                        "elevationM": 5.0, "floorToCeilingHeightM": 4.0, "footprint": rect(-48, -30, 48, 30),
                        "displayOrder": 1, "isActive": True})
    d["spaces"] += [
        {"id": "SP_1F_CORRIDOR", "floorId": F1, "zoneId": None, "name": "First Floor Corridor", "code": "CORRIDOR_1F",
         "spaceType": "CORRIDOR", "geometry": rect(-40, -2, 0, 2), "isActive": True},
        {"id": "SP_TESTING_ROOM", "floorId": F1, "zoneId": "QUALITY_INSPECTION", "name": "Testing Room",
         "code": "TESTING_ROOM", "spaceType": "LAB", "geometry": rect(-40, -14, -20, -2), "isActive": True},
        {"id": "SP_CONTROL_ROOM", "floorId": F1, "zoneId": None, "name": "Control Room", "code": "CONTROL_ROOM",
         "spaceType": "OFFICE", "geometry": rect(-20, -14, 0, -2), "isActive": True},
    ]
    d["structuralElements"] += [
        {"id": "STAIR_A", "buildingId": "MAIN_FACTORY", "kind": "STAIRS", "name": "Stair A", "baseFloorId": GF,
         "servesFloorIds": [GF, F1], "geometry": rect(-26, 2.5, -22, 4.5), "properties": {"stepCount": 28}},
        {"id": "LIFT_1", "buildingId": "MAIN_FACTORY", "kind": "ELEVATOR", "name": "Lift 1", "baseFloorId": GF,
         "servesFloorIds": [GF, F1], "geometry": rect(-18, 6, -16, 8), "properties": {"travelTimeS": 6}},
    ]
    d["navNodes"] += [
        node("STAIR_A_GF", -24, 0, 5, GF, "SP_CENTRAL_AISLE", "CENTRAL_AISLE", "STAIR_LANDING", "Stair A (GF)"),
        node("LIFT_1_GF", -17, 0, 6, GF, "SP_CENTRAL_AISLE", "CENTRAL_AISLE", "LIFT_LOBBY", "Lift 1 (GF)"),
        node("STAIR_A_1F", -24, 5, 3, F1, "SP_1F_CORRIDOR", None, "STAIR_LANDING", "Stair A (1F)"),
        node("LIFT_1_1F", -17, 5, 6.5, F1, "SP_1F_CORRIDOR", None, "LIFT_LOBBY", "Lift 1 (1F)"),
        node("CORR_1F_W", -30, 5, 0, F1, "SP_1F_CORRIDOR", None, "AISLE", "First floor corridor west"),
        node("TR_DOOR", -30, 5, -2, F1, "SP_TESTING_ROOM", "QUALITY_INSPECTION", "DOOR", "Testing Room door"),
        node("CR_DOOR", -10, 5, -2, F1, "SP_CONTROL_ROOM", None, "DOOR", "Control Room door"),
    ]
    d["navEdges"] += [edge("AISLE_W31", "STAIR_A_GF"), edge("AISLE_W17", "LIFT_1_GF"),
                      edge("STAIR_A_GF", "STAIR_A_1F", "STAIRS", "STAIR_A"),
                      edge("LIFT_1_GF", "LIFT_1_1F", "ELEVATOR", "LIFT_1"),
                      edge("STAIR_A_1F", "CORR_1F_W"), edge("CORR_1F_W", "TR_DOOR"), edge("STAIR_A_1F", "LIFT_1_1F"),
                      edge("LIFT_1_1F", "CR_DOOR")]
    d["assetPlacements"].append({
        "assetId": "CNC-C03", "name": "CNC Milling Centre C", "equipmentType": "CNC_MILLING",
        "makeModel": "Generic VMC-650 (illustrative)", "zoneId": "QUALITY_INSPECTION", "productionLineId": None,
        "buildingId": "MAIN_FACTORY", "floorId": F1, "spaceId": "SP_TESTING_ROOM",
        "position": {"x": -32, "y": 5, "z": -8}, "rotationYDeg": 0,
        "footprint": {"width": 3.4, "depth": 2.8, "height": 2.9}, "modelKey": "cnc_vertical_machining_centre",
        "interactionRadius": 3.5, "navNodeId": None, "lifecycleStatus": "ACTIVE",
        "aliases": [{"alias": "test room CNC", "languageCode": "en", "aliasType": "NICKNAME"}],
        "sopCodes": ["SOP-CNC-014"], "description": "Test-room machining centre", "allowOverlap": False})
    return d


@pytest.fixture(scope="module")
def admin_h(client):
    r = client.post("/api/auth/demo-login", json={"username": "admin.vikram"})
    return {"Authorization": f"Bearer {r.json()['accessToken']}"}


def test_two_floors_can_swap_their_numbers(db_session):
    """floor_number is unique per building, so a swap must not collide half-way. Nothing is committed here."""
    site = db_session.execute(select(Site)).scalars().one()
    user_id = db_session.execute(select(User.id)).scalars().first()
    doc = first_floor(build_document(db_session))
    apply_document(db_session, user_id, site, plan_approach_nodes(doc)[0])
    ground, first = (next(f for f in doc["floors"] if f["id"] == fid) for fid in (GF, F1))
    ground["floorNumber"], first["floorNumber"] = 1, 0
    apply_document(db_session, user_id, site, plan_approach_nodes(doc)[0])
    db_session.expire_all()
    assert (db_session.get(Floor, GF).floor_number, db_session.get(Floor, F1).floor_number) == (1, 0)
    db_session.rollback()


def test_full_publish_route_rollback(client, auth, admin_h, db_session):
    op, mgr = auth("operator.ravi"), auth("manager.arjun")
    assert client.get(f"{BASE}/draft", headers=admin_h).json()["error"]["code"] == "NO_DRAFT"
    r = client.post(f"{BASE}/draft", headers=admin_h)
    assert r.status_code == 201, r.text
    draft = r.json()
    assert draft["draftVersion"] == 1 and draft["draft"]["revision"]["status"] == "DRAFT"
    assert len(draft["draft"]["assetPlacements"]) == 9
    assert client.post(f"{BASE}/draft", headers=admin_h).json()["error"]["code"] == "DRAFT_EXISTS"
    assert client.get(f"{BASE}/draft", headers=mgr).status_code == 200      # managers can view
    assert client.put(f"{BASE}/draft", headers=mgr, json=draft["draft"]).status_code == 403

    doc = first_floor(draft["draft"])
    assert client.put(f"{BASE}/draft", headers=admin_h, json=doc).status_code == 428
    assert client.put(f"{BASE}/draft", headers={**admin_h, "If-Match": "7"},
                      json=doc).json()["error"]["code"] == "DRAFT_VERSION_CONFLICT"
    bad = client.put(f"{BASE}/draft", headers={**admin_h, "If-Match": "1"}, json={**doc, "floors": "nope"})
    assert bad.status_code == 400 and bad.json()["error"]["details"]["errors"]
    r = client.put(f"{BASE}/draft", headers={**admin_h, "If-Match": '"1"'}, json=doc)
    assert r.status_code == 200 and r.json()["draftVersion"] == 2

    v = client.post(f"{BASE}/draft/validate", headers=admin_h).json()
    assert v["valid"], v["errors"]
    assert v["stats"]["generatedApproachNodes"] == ["APPROACH_CNC-C03"]

    assert client.post(f"{BASE}/draft/publish", headers=admin_h, json={"changeSummary": "x"}).status_code == 400
    h = {**admin_h, "Idempotency-Key": "pub-1f-1"}
    pub = client.post(f"{BASE}/draft/publish", headers=h, json={"changeSummary": "Add First Floor + CNC-C03"})
    assert pub.status_code == 200, pub.text
    assert pub.json()["revisionNumber"] == 2
    again = client.post(f"{BASE}/draft/publish", headers=h, json={"changeSummary": "Add First Floor + CNC-C03"})
    assert again.status_code == 200 and again.headers.get("Idempotent-Replayed") == "true"
    assert again.json()["revisionId"] == pub.json()["revisionId"]
    assert client.get(f"{BASE}/draft", headers=admin_h).status_code == 404  # draft consumed

    # live reads
    lay = client.get("/api/factory/layout", headers=op)
    assert lay.headers["ETag"] == '"r2"'
    lay = lay.json()
    assert [f["id"] for f in lay["floors"] if f["buildingId"] == "MAIN_FACTORY"] == [GF, F1]
    assert {e["id"] for e in lay["structuralElements"]} == {"STAIR_A", "LIFT_1"}
    stair = next(e for e in lay["structuralElements"] if e["id"] == "STAIR_A")
    assert {p["floorId"] for p in stair["endpoints"]} == {GF, F1}
    assert any(n["id"] == "APPROACH_CNC-C03" for n in lay["navNodes"])
    a = client.get("/api/assets/CNC-C03", headers=op).json()
    assert a["location"]["floorName"] == "First Floor" and a["location"]["spaceName"] == "Testing Room"
    assert a["navNodeId"] == "APPROACH_CNC-C03" and a["equipmentType"] == "CNC_MILLING"
    assert {x["assetId"] for x in client.get("/api/spaces/SP_TESTING_ROOM", headers=op).json()["assets"]} == {"CNC-C03"}
    assert client.get("/api/assets/resolve", params={"q": "test room CNC"}, headers=op).json()["asset"]["assetId"] == "CNC-C03"

    # multi-floor route
    r = client.get("/api/navigation/route", params={"fromNodeId": "DOOR_WEST", "toAssetId": "CNC-C03"}, headers=op).json()
    assert r["nodeIds"][-2:] == ["TR_DOOR", "APPROACH_CNC-C03"] and r["floorsVisited"] == [GF, F1]
    kinds = [s["kind"] for s in r["segments"]]
    assert kinds == ["WALK", "STAIRS", "WALK"]
    st = r["segments"][1]
    assert st["structuralElementId"] == "STAIR_A" and st["fromFloorId"] == GF and st["toFloorId"] == F1
    assert st["instruction"] == "Take Stair A up to First Floor"
    assert r["segments"][0]["instruction"].endswith("to Stair A")
    assert r["target"]["floorId"] == F1 and r["target"]["spaceId"] == "SP_TESTING_ROOM"
    lift = client.get("/api/navigation/route", params={"fromNodeId": "DOOR_WEST", "toAssetId": "CNC-C03",
                                                       "avoid": "STAIRS"}, headers=op).json()
    assert [s["kind"] for s in lift["segments"]] == ["WALK", "ELEVATOR", "WALK"]
    assert lift["segments"][1]["instruction"] == "Take Lift 1 up to First Floor"
    sp = client.get("/api/navigation/route", params={"toSpaceId": "SP_CONTROL_ROOM"}, headers=op).json()
    assert sp["toNodeId"] == "CR_DOOR"
    # seed routes unchanged after adding a floor
    for key, want in BASELINE.items():
        s, aid = key.split("->")
        got = client.get("/api/navigation/route", params={"fromNodeId": s, "toAssetId": aid}, headers=op).json()
        assert got["nodeIds"] == want["nodeIds"] and abs(got["distanceM"] - want["distanceM"]) <= 0.01, key

    # events by audience
    evs_op = {e["type"] for e in client.get("/api/events", headers=op).json()}
    evs_mgr = {e["type"] for e in client.get("/api/events", headers=mgr).json()}
    evs_adm = {e["type"] for e in client.get("/api/events", headers=admin_h).json()}
    assert "factory.layout_published" in evs_op and not any(t.startswith("factory.floor") for t in evs_op)
    assert "factory.draft_updated" not in evs_op | evs_mgr and "factory.draft_updated" in evs_adm
    assert {"factory.floor_changed", "factory.space_changed", "factory.asset_configuration_changed"} <= evs_mgr
    pubev = next(e for e in client.get("/api/events", headers=op).json() if e["type"] == "factory.layout_published")
    assert pubev["payload"]["changed"]["floorIds"] == [F1] and pubev["payload"]["changed"]["assetIds"] == ["CNC-C03"]
    assert pubev["payload"]["changed"]["navigation"] is True
    # audit
    actions = {a["action"] for a in client.get("/api/audit", params={"limit": 200}, headers=mgr).json()}
    assert {"layout.draft_created", "layout.draft_saved", "layout.validated", "layout.published",
            "layout.floor_added", "layout.asset_added"} <= actions

    # simulator includes the published asset
    from app.services.telemetry import simulator

    simulator.tick()
    n = db_session.execute(text("SELECT count(*) FROM asset_telemetry WHERE asset_id = 'CNC-C03'")).scalar()
    assert n > 0
    assert client.get("/api/assets/CNC-C03/telemetry", params={"window": "1h"}, headers=op).json()["latest"]

    # snapshot immutable + equal to live tables; versions list
    vers = client.get("/api/factory/layout/versions", headers=mgr).json()
    assert [x["number"] for x in vers] == [2, 1] and vers[0]["isCurrent"] and vers[1]["status"] == "ARCHIVED"
    assert vers[0]["publishedBy"]["role"] == "PLANT_ADMIN"
    r1_id = vers[1]["id"]
    snap = client.get(f"{BASE}/versions/{vers[0]['id']}", headers=mgr).json()["snapshot"]
    assert any(f["id"] == F1 for f in snap["floors"])

    # stale base → 409
    client.post(f"{BASE}/draft", headers=admin_h)
    db_session.execute(text("UPDATE factory_layout_revisions SET based_on_revision_id = :r WHERE status='DRAFT'"),
                       {"r": r1_id})
    db_session.commit()
    stale = client.post(f"{BASE}/draft/publish", headers={**admin_h, "Idempotency-Key": "pub-stale"},
                        json={"changeSummary": "stale"})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "BASE_REVISION_STALE"
    # invalid draft → 422 with findings
    d = client.get(f"{BASE}/draft", headers=admin_h).json()
    client.delete(f"{BASE}/draft", headers=admin_h)
    client.post(f"{BASE}/draft", headers=admin_h)
    bad = copy.deepcopy(d["draft"])
    next(p for p in bad["assetPlacements"] if p["assetId"] == "CNC-C03")["position"]["x"] = -45  # outside the room
    client.put(f"{BASE}/draft", headers={**admin_h, "If-Match": "1"}, json=bad)
    inv = client.post(f"{BASE}/draft/publish", headers={**admin_h, "Idempotency-Key": "pub-bad"},
                      json={"changeSummary": "bad"})
    assert inv.status_code == 422 and inv.json()["error"]["code"] == "LAYOUT_INVALID"
    assert "ASSET_OUTSIDE_SPACE" in {f["code"] for f in inv.json()["error"]["details"]["errors"]}

    # rollback to r1: CNC-C03 has history → kept, RETIRED
    rb = client.post(f"{BASE}/rollback", headers={**admin_h, "Idempotency-Key": "rb-1"},
                     json={"toRevisionId": r1_id})
    assert rb.status_code == 200, rb.text
    assert rb.json()["revisionNumber"] == 3
    assert "ASSET_RETIRED_BY_ROLLBACK" in {w["code"] for w in rb.json()["warnings"]}
    assert client.get(f"{BASE}/draft", headers=admin_h).status_code == 404
    lay = client.get("/api/factory/layout", headers=op).json()
    assert [f["id"] for f in lay["floors"]] == [GF, "UTILITIES_BLOCK_GF"] and lay["structuralElements"] == []
    assert not any(n["id"] == "APPROACH_CNC-C03" for n in lay["navNodes"])
    assert "CNC-C03" not in {a["assetId"] for a in client.get("/api/assets", headers=op).json()}
    assert "CNC-C03" in {a["assetId"] for a in client.get("/api/assets", params={"includeRetired": "true"},
                                                          headers=op).json()}
    gone = client.get("/api/assets/CNC-C03", headers=op).json()
    assert gone["lifecycleStatus"] == "RETIRED"
    nr = client.get("/api/navigation/route", params={"toAssetId": "CNC-C03"}, headers=op)
    assert nr.status_code == 404 and nr.json()["error"]["details"]["reason"] == "TARGET_RETIRED"
    evs = {e["type"] for e in client.get("/api/events", headers=mgr).json()}
    assert {"factory.layout_rolled_back", "factory.asset_retired"} <= evs
    for key, want in BASELINE.items():
        s, aid = key.split("->")
        got = client.get("/api/navigation/route", params={"fromNodeId": s, "toAssetId": aid}, headers=op).json()
        assert got["nodeIds"] == want["nodeIds"], key
    # history rows are immutable: r2 still shows the first floor
    snap2 = client.get(f"{BASE}/versions/{vers[0]['id']}", headers=mgr).json()["snapshot"]
    assert any(f["id"] == F1 for f in snap2["floors"])
    # re-seeding never overwrites a published layout
    from app.services import demo

    before = client.get("/api/factory/layout", headers=op).json()
    demo.seed_all(db_session)
    after = client.get("/api/factory/layout", headers=op).json()
    assert before["revision"] == after["revision"] and before["floors"] == after["floors"]
