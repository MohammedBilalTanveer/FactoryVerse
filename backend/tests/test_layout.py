"""Multi-floor layout: read APIs, RBAC matrix, validation rules, A* (no layout mutation in this module)."""
from __future__ import annotations

import copy
import json
import math
import random
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.services import navigation as nav
from app.services.layout import read, validation

BASELINE = json.loads((Path(__file__).parent / "data" / "baseline_routes.json").read_text())
ROLES_DENIED_ALL = ("operator.ravi", "technician.anita")


@pytest.fixture(scope="module")
def admin_h(client):
    r = client.post("/api/auth/demo-login", json={"username": "admin.vikram"})
    assert r.status_code == 200 and r.json()["user"]["role"] == "PLANT_ADMIN"
    return {"Authorization": f"Bearer {r.json()['accessToken']}"}


# ───────────── read API ─────────────
def test_layout_v2_from_db(client, auth, db_session):
    r = client.get("/api/factory/layout", headers=auth("operator.ravi"))
    assert r.status_code == 200 and r.headers["ETag"] == '"r1"'
    lay = r.json()
    assert lay["schemaVersion"] == 2 and lay["revision"]["number"] == 1 and lay["revision"]["status"] == "PUBLISHED"
    assert [f["id"] for f in lay["floors"]] == ["MAIN_FACTORY_GF", "UTILITIES_BLOCK_GF"]
    assert len(lay["spaces"]) == 9 and {s["id"] for s in lay["spaces"]} >= {"SP_MACHINING_HALL"}
    assert len(lay["walls"]["exterior"]) == 8 and len(lay["walls"]["interior"]) == 12
    assert all(w["floorId"] for w in lay["walls"]["exterior"] + lay["walls"]["interior"])
    assert lay["buildings"][0]["floor"] == {"id": "MAIN_FACTORY_GF", "name": "Ground Floor", "level": 0}
    assert lay["defaultStartNodeId"] == "DOOR_WEST" and "assetPlacements" not in lay
    # legacy compatibility: shapes kept, order preserved from the original JSON
    seed = json.loads((Path(__file__).parents[2] / "data" / "seed" / "factory_layout.json").read_text())
    assert [z["id"] for z in lay["zones"]] == [z["id"] for z in seed["zones"]]
    assert [n["id"] for n in lay["navNodes"]] == [n["id"] for n in seed["navNodes"]]
    assert lay["cameraPresets"] == seed["cameraPresets"]
    assert {"assetIds", "statusSummary"} <= set(lay["zones"][0])
    # revision-1 snapshot (built by migration/seed bootstrap) equals the live tables
    from app.models import FactoryLayoutRevision
    from app.services.layout.document import build_document

    rev = db_session.query(FactoryLayoutRevision).filter_by(revision_number=1).one()
    live = build_document(db_session.connection(), rev.site_id, revision=rev.layout_snapshot["revision"])
    assert rev.layout_snapshot == json.loads(json.dumps(live))
    assert rev.change_summary == "Initial import of the demo plant"


def test_floors_spaces_equipment_types_and_asset_location(client, auth):
    h = auth("technician.anita")
    floors = client.get("/api/floors", params={"buildingId": "MAIN_FACTORY"}, headers=h).json()
    assert [f["id"] for f in floors] == ["MAIN_FACTORY_GF"] and floors[0]["assetCount"] == 8
    f = client.get("/api/floors/MAIN_FACTORY_GF", headers=h).json()
    assert len(f["spaces"]) == 8 and f["elevationM"] == 0
    assert client.get("/api/floors/NOPE", headers=h).status_code == 404
    sp = client.get("/api/spaces", params={"zoneId": "MACHINING_HALL"}, headers=h).json()
    assert [s["id"] for s in sp] == ["SP_MACHINING_HALL"] and sp[0]["spaceType"] == "PRODUCTION"
    one = client.get("/api/spaces/SP_MACHINING_HALL", headers=h).json()
    assert {a["assetId"] for a in one["assets"]} == {"CNC-A01", "CNC-B02"}
    et = client.get("/api/equipment-types", headers=h).json()
    assert len(et["equipmentTypes"]) == 9 and "bridge_cmm" in et["supportedModelKeys"]
    a = client.get("/api/assets/CNC-A01", headers=h).json()
    assert a["floorId"] == "MAIN_FACTORY_GF" and a["spaceId"] == "SP_MACHINING_HALL" and a["lifecycleStatus"] == "ACTIVE"
    assert a["location"] == {"buildingId": "MAIN_FACTORY", "buildingName": "Main Factory", "floorId": "MAIN_FACTORY_GF",
                             "floorName": "Ground Floor", "floorNumber": 0, "spaceId": "SP_MACHINING_HALL",
                             "spaceName": "Machining Hall", "zoneId": "MACHINING_HALL", "zoneName": "Machining Hall"}
    assert a["hierarchy"]["floor"]["id"] == "MAIN_FACTORY_GF" and a["hierarchy"]["space"]["id"] == "SP_MACHINING_HALL"
    lst = client.get("/api/assets", params={"floorId": "UTILITIES_BLOCK_GF"}, headers=h).json()
    assert [x["assetId"] for x in lst] == ["UTIL-C01"]


# ───────────── navigation ─────────────
def test_route_regression_every_seed_asset(client, auth):
    h = auth("operator.ravi")
    for key, want in BASELINE.items():
        start, asset = key.split("->")
        r = client.get("/api/navigation/route", params={"fromNodeId": start, "toAssetId": asset}, headers=h)
        assert r.status_code == 200, (key, r.text)
        got = r.json()
        assert got["nodeIds"] == want["nodeIds"], key
        assert abs(got["distanceM"] - want["distanceM"]) <= 0.01, key
        assert got["floorsVisited"] and got["segments"][0]["kind"] == "WALK"
        assert sum(s["distanceM"] for s in got["segments"]) == pytest.approx(got["distanceM"], abs=0.05)


def test_route_segments_and_space_target(client, auth):
    h = auth("operator.ravi")
    r = client.get("/api/navigation/route", params={"fromNodeId": "DOOR_WEST", "toAssetId": "UTIL-C01"}, headers=h).json()
    assert r["floorsVisited"][0] == "MAIN_FACTORY_GF" and r["target"]["floorId"] == "UTILITIES_BLOCK_GF"
    assert r["target"]["spaceId"] == "SP_UTILITIES_BUILDING" and r["target"]["buildingId"] == "UTILITIES_BLOCK"
    assert all(s["instruction"].startswith("Walk") for s in r["segments"])
    s = client.get("/api/navigation/route", params={"toSpaceId": "SP_QUALITY_INSPECTION"}, headers=h).json()
    assert s["toNodeId"] == "QC_ENTRY" and s["target"]["spaceId"] == "SP_QUALITY_INSPECTION"
    bad = client.get("/api/navigation/route", params={"toSpaceId": "X", "toNodeId": "QC_ENTRY"}, headers=h)
    assert bad.status_code == 400


def _graph(nodes: dict, edges: list[tuple]) -> nav.Graph:
    ns = {k: SimpleNamespace(id=k, x=v[0], y=v[1], z=v[2], floor_id=v[3] if len(v) > 3 else "GF") for k, v in
          nodes.items()}
    g = nav.Graph(nodes=ns, adj={k: [] for k in ns})
    for e in edges:
        a, b = e[0], e[1]
        t = e[2] if len(e) > 2 else "WALK"
        kw = e[3] if len(e) > 3 else {}
        g.adj[a].append(nav.Edge(to=b, type=t, **kw))
        g.adj[b].append(nav.Edge(to=a, type=t, **kw))
    return g


def _dijkstra(g: nav.Graph, s: str, t: str) -> float:
    import heapq

    dist, pq = {s: 0.0}, [(0.0, s)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == t:
            return d
        if d > dist.get(u, math.inf):
            continue
        for e in g.adj[u]:
            if e.restricted:
                continue
            nd = d + nav.edge_cost(g, g.nodes[u], g.nodes[e.to], e)
            if nd < dist.get(e.to, math.inf):
                dist[e.to] = nd
                heapq.heappush(pq, (nd, e.to))
    return math.inf


def test_astar_multi_floor_units():
    from app.models import StructuralElement

    nodes = {"A": (0, 0, 0, "GF"), "S0": (10, 0, 0, "GF"), "L0": (0, 0, 10, "GF"),
             "S1": (12, 5, 0, "1F"), "L1": (0, 5, 10, "1F"), "T": (6, 5, 4, "1F"), "B": (3, 0, 0, "GF")}
    edges = [("A", "B"), ("B", "S0"), ("A", "L0"), ("S0", "S1", "STAIRS", {"element_id": "ST"}),
             ("L0", "L1", "ELEVATOR", {"element_id": "LI"}), ("S1", "T"), ("L1", "T")]
    g = _graph(nodes, edges)
    g.elements = {"LI": StructuralElement(id="LI", name="Lift 1", properties={"travelTimeS": 6}),
                  "ST": StructuralElement(id="ST", name="Stair A", properties={})}
    assert nav.astar(g, "A", "B") == ["A", "B"]                       # same floor
    p = nav.astar(g, "A", "T")
    assert p == ["A", "B", "S0", "S1", "T"]                          # via stairs (cheaper)
    assert nav.astar(g, "A", "T", avoid={"STAIRS"}) == ["A", "L0", "L1", "T"]
    assert nav.astar(g, "A", "T", prefer="ELEVATOR") == ["A", "L0", "L1", "T"]
    # stairs cost = horizontal + 2 * rise; elevator = rise + travel + 8
    assert nav.edge_cost(g, g.nodes["S0"], g.nodes["S1"], g.adj["S0"][-1]) == pytest.approx(2 + 10)
    assert nav.edge_cost(g, g.nodes["L0"], g.nodes["L1"], next(e for e in g.adj["L0"] if e.type == "ELEVATOR")) \
        == pytest.approx(5 + 6 + 8)
    # elevator only
    g2 = _graph(nodes, [e for e in edges if e[2:3] != ("STAIRS",)])
    g2.elements = g.elements
    assert nav.astar(g2, "A", "T") == ["A", "L0", "L1", "T"]
    # restricted edge excluded; permission-gated edge needs the permission
    g3 = _graph({"A": (0, 0, 0), "B": (1, 0, 0), "C": (2, 0, 0)},
                [("A", "B", "WALK", {"restricted": True}), ("B", "C")])
    assert nav.astar(g3, "A", "C") is None and nav.astar(g3, "A", "C", ignore_restrictions=True) == ["A", "B", "C"]
    g4 = _graph({"A": (0, 0, 0), "B": (1, 0, 0)}, [("A", "B", "WALK", {"permission": "manageNavigation"})])
    assert nav.astar(g4, "A", "B", permissions={"reportFault"}) is None
    assert nav.astar(g4, "A", "B", permissions={"manageNavigation"}) == ["A", "B"]


def test_no_route_reasons(db_session):
    g = _graph({"A": (0, 0, 0, "GF"), "B": (0, 5, 0, "1F"), "C": (9, 5, 0, "1F"), "D": (0, 0, 9, "GF"),
                "E": (40, 0, 0, "GF")},
               [("B", "C"), ("A", "D"), ("D", "E", "WALK", {"restricted": True})])
    err = nav._no_route(db_session, g, "A", "C", None)
    assert err.code == "NO_ROUTE" and err.details["reason"] == "NO_VERTICAL_CONNECTION"
    assert err.details["fromFloorId"] == "GF" and err.details["toFloorId"] == "1F"
    assert nav._no_route(db_session, g, "A", "E", None).details["reason"] == "RESTRICTED_ONLY"
    g.adj["A"].append(nav.Edge(to="B", type="STAIRS"))  # floors linked, but C... reachable → use isolated node
    g.nodes["Z"] = SimpleNamespace(id="Z", x=1, y=5, z=1, floor_id="1F")
    g.adj["Z"] = []
    assert nav._no_route(db_session, g, "A", "Z", None).details["reason"] == "DISCONNECTED_FLOOR"


def test_astar_admissible_matches_dijkstra():
    rnd = random.Random(7)
    for _ in range(40):
        n = 25
        nodes = {f"N{i}": (rnd.uniform(0, 50), rnd.choice([0, 0, 5]), rnd.uniform(0, 50)) for i in range(n)}
        edges = []
        for i in range(n):
            for j in rnd.sample(range(n), 3):
                if i != j:
                    a, b = f"N{i}", f"N{j}"
                    vert = nodes[a][1] != nodes[b][1]
                    t = rnd.choice(["STAIRS", "ELEVATOR"]) if vert else rnd.choice(["WALK", "WALK", "DOOR"])
                    kw = {"cost_m": rnd.uniform(0, 80)} if t == "WALK" and rnd.random() < 0.2 else {}
                    edges.append((a, b, t, kw))
        g = _graph({k: (*v, "F") for k, v in nodes.items()}, edges)
        for _ in range(5):
            s, t = rnd.sample(list(nodes), 2)
            p = nav.astar(g, s, t)
            d = _dijkstra(g, s, t)
            if p is None:
                assert d == math.inf
            else:
                assert nav.path_cost(g, p) == pytest.approx(d, abs=1e-6)


# ───────────── RBAC (403 for every admin route and role) ─────────────
ADMIN_ROUTES = [
    ("GET", "/api/admin/factory/layout/draft", None, "viewFactoryConfiguration"),
    ("POST", "/api/admin/factory/layout/draft", {}, "edit"),
    ("PUT", "/api/admin/factory/layout/draft", {}, "edit"),
    ("DELETE", "/api/admin/factory/layout/draft", None, "edit"),
    ("POST", "/api/admin/factory/layout/draft/validate", None, "validate"),
    ("POST", "/api/admin/factory/layout/draft/publish", {"changeSummary": "x"}, "publish"),
    ("POST", "/api/admin/factory/layout/rollback", {"toRevisionId": "x"}, "rollback"),
    ("GET", "/api/admin/factory/layout/versions/00000000-0000-0000-0000-000000000000", None, "viewLayoutHistory"),
    ("GET", "/api/factory/layout/versions", None, "viewLayoutHistory"),
]
VIEWERS = {"viewFactoryConfiguration", "viewLayoutHistory"}


@pytest.mark.parametrize("method,path,body,perm", ADMIN_ROUTES)
def test_admin_routes_rbac(client, auth, service_headers, admin_h, method, path, body, perm):
    def call(h):
        h = {**h, "Idempotency-Key": "rbac-probe", "If-Match": "999"}
        return client.request(method, path, json=body, headers=h)

    for u in ROLES_DENIED_ALL:
        r = call(auth(u))
        assert r.status_code == 403 and r.json()["error"]["code"] == "FORBIDDEN", (u, path)
    for u in ("supervisor.meera", "manager.arjun"):
        r = call(auth(u))
        assert (r.status_code != 403) if perm in VIEWERS else (r.status_code == 403), (u, path, r.status_code)
    for h in (service_headers(), service_headers("manager.arjun")):  # AGENT: always 403
        assert call(h).status_code == 403, path
    r = call(admin_h)
    assert r.status_code != 403, (path, r.text)
    if method == "POST" and path.endswith("/draft"):  # leave no draft behind for other tests
        client.delete(path, headers=admin_h)


def test_permission_map():
    from app.core.permissions import ROLE_PERMISSIONS, has_permission
    from app.core.security import Principal

    agent = Principal(role="AGENT", user=None, is_service=True)
    assert not has_permission(agent, "publishFactoryLayout") and not has_permission(agent, "rollbackFactoryLayout")
    assert "publishFactoryLayout" in ROLE_PERMISSIONS["PLANT_ADMIN"]
    assert not any("publish" in p for r in ("OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "AGENT")
                   for p in ROLE_PERMISSIONS[r])


def test_plant_admin_can_report_fault_but_not_approve(client, admin_h, reset):
    r = client.post("/api/fault-reports", headers=admin_h, json={
        "assetId": "QC-I01", "symptom": "noise near the probe", "faultCategory": "NOISE", "channel": "UI"})
    assert r.status_code == 201, r.text
    assert client.get("/api/approvals/pending", headers=admin_h).status_code == 403
    assert client.get("/api/analytics/overview", headers=admin_h).status_code == 200


# ───────────── validation rules ─────────────
@pytest.fixture()
def seed_doc(db_session):
    return read.live_document(db_session, for_clients=False)


def _codes(res) -> set[str]:
    return {f["code"] for f in res["errors"]} | {f["code"] for f in res["warnings"]}


def _placement(doc, aid):
    return next(p for p in doc["assetPlacements"] if p["assetId"] == aid)


def test_seed_layout_is_valid(db_session, seed_doc):
    res = validation.validate(db_session, seed_doc)
    assert res["valid"] and res["errors"] == [] and res["warnings"] == []
    assert res["stats"]["assets"] == 9 and res["stats"]["generatedApproachNodes"] == []


CASES = {
    "DIMENSION_INVALID": lambda d: _placement(d, "CNC-A01")["footprint"].update(width=0),
    "FLOOR_NUMBER_DUPLICATE": lambda d: d["floors"].append(dict(d["floors"][0], id="MAIN_FACTORY_DUP")),
    "FLOOR_ELEVATION_INVALID": lambda d: d["floors"][0].update(floorToCeilingHeightM=25),
    "SPACE_OUTSIDE_FLOOR": lambda d: d["spaces"][0]["geometry"].update(x0=-60),
    "SPACE_OVERLAP": lambda d: d["spaces"].append(dict(d["spaces"][0], id="SP_X", code="SPX")),
    "OPENING_OUT_OF_RANGE": lambda d: d["walls"]["exterior"][1]["openings"][0].update(to=500),
    "ASSET_OUTSIDE_SPACE": lambda d: _placement(d, "CNC-A01")["position"].update(x=-7.5),
    "ASSET_COLLISION": lambda d: _placement(d, "CNC-B02")["position"].update(x=-37, z=-18),
    "ASSET_BLOCKS_DOOR": lambda d: _placement(d, "QC-I01")["position"].update(x=-37, z=9.8),
    "ASSET_TAG_INVALID": lambda d: d["assetPlacements"].append(dict(_placement(d, "CNC-A01"), assetId="bad tag",
                                                                    position={"x": -20, "y": 0, "z": -25})),
    "ASSET_TAG_DUPLICATE": lambda d: d["assetPlacements"].append(copy.deepcopy(_placement(d, "MAT-H01"))),
    "EQUIPMENT_TYPE_UNKNOWN": lambda d: _placement(d, "CNC-A01").update(equipmentType="LASER_CUTTER"),
    "MODEL_KEY_UNSUPPORTED": lambda d: _placement(d, "CNC-A01").update(modelKey="laser_cutter_v1"),
    # no non-approach node in the utilities space → approach generation fails
    "NAV_TARGET_MISSING": lambda d: d["assetPlacements"].append(dict(
        copy.deepcopy(_placement(d, "CNC-A01")), assetId="UTIL-C02", navNodeId=None, zoneId="UTILITIES_BUILDING",
        productionLineId=None, floorId="UTILITIES_BLOCK_GF", spaceId="SP_UTILITIES_BUILDING",
        buildingId="UTILITIES_BLOCK", position={"x": 54, "y": 0, "z": -27})),
    "NAV_DISCONNECTED": lambda d: d.update(navEdges=[e for e in d["navEdges"] if "UTIL_ENTRY" not in (e["from"], e["to"])]),
    "VERTICAL_LINK_INVALID": lambda d: d["structuralElements"].append({
        "id": "STAIR_X", "buildingId": "MAIN_FACTORY", "kind": "STAIRS", "name": "Stair X",
        "baseFloorId": "MAIN_FACTORY_GF", "servesFloorIds": ["MAIN_FACTORY_GF"], "geometry": None, "properties": {}}),
    "REFERENCE_INVALID": lambda d: _placement(d, "CNC-A01").update(spaceId="SP_NOPE"),
    "REMOVAL_FORBIDDEN": lambda d: d.update(assetPlacements=[p for p in d["assetPlacements"] if p["assetId"] != "HYD-P01"]),
}


@pytest.mark.parametrize("code", sorted(CASES))
def test_validation_rule(db_session, seed_doc, code):
    doc = copy.deepcopy(seed_doc)
    CASES[code](doc)
    res = validation.validate(db_session, doc)
    assert code in _codes(res), (code, res["errors"], res["warnings"])
    finding = next(f for f in res["errors"] + res["warnings"] if f["code"] == code)
    assert set(finding) >= {"code", "severity", "message", "objectType", "objectId"}
    if code == "MODEL_KEY_UNSUPPORTED":
        assert res["valid"] and finding["severity"] == "WARNING"
    else:
        assert not res["valid"] and finding["severity"] == "ERROR"


def test_overlap_and_walkway_warnings(db_session, seed_doc):
    doc = copy.deepcopy(seed_doc)
    doc["spaces"].append(dict(doc["spaces"][0], id="SP_X", code="SPX", allowOverlap=True))
    _placement(doc, "CONV-P01")["position"].update(z=1.8)  # pokes into the central aisle (CORRIDOR)
    res = validation.validate(db_session, doc)
    sev = {f["code"]: f["severity"] for f in res["warnings"]}
    assert sev.get("SPACE_OVERLAP") == "WARNING" and sev.get("ASSET_BLOCKS_WALKWAY") == "WARNING"


def test_retire_blocked_by_open_work_order(client, auth, db_session, seed_doc, reset):
    from tests.helpers import propose

    propose(client, auth("technician.anita"), asset_id="QC-I01")
    doc = copy.deepcopy(seed_doc)
    _placement(doc, "QC-I01")["lifecycleStatus"] = "RETIRED"
    res = validation.validate(db_session, doc)
    assert "ASSET_RETIRE_BLOCKED" in _codes(res)


def test_approach_node_generation_plan(seed_doc):
    doc = copy.deepcopy(seed_doc)
    p = dict(copy.deepcopy(_placement(doc, "CNC-A01")), assetId="CNC-A09", navNodeId=None,
             position={"x": -20, "y": 0, "z": -24})
    doc["assetPlacements"].append(p)
    out, gen, failed = validation.plan_approach_nodes(doc)
    assert gen == ["APPROACH_CNC-A09"] and failed == []
    node = next(n for n in out["navNodes"] if n["id"] == "APPROACH_CNC-A09")
    assert node["kind"] == "ASSET_APPROACH" and node["floorId"] == "MAIN_FACTORY_GF"
    edge = next(e for e in out["navEdges"] if e["to"] == "APPROACH_CNC-A09")
    assert edge["from"] in {"MH_ENTRY", "MH_CENTER"} and edge["type"] == "WALK"
