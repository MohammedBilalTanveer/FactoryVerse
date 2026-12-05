"""UNIT: wall/segment geometry and the layout-integrity rules (no layout mutation; see test_zzz_layout_integrity_api
for the API-INTEGRATION tests that publish)."""
from __future__ import annotations

import copy
import math
import random

import pytest

from app.services.layout import geometry as G
from app.services.layout import integrity, validation
from app.services.layout.document import build_document


# ───────────── geometry ─────────────
def test_seg_wall_overlap_basic():
    w0, w1 = (0.0, 0.0), (10.0, 0.0)
    # perpendicular crossing through the middle
    u0, u1 = G.seg_wall_overlap((5, -3), (5, 3), w0, w1, 0.2)
    assert u0 == pytest.approx(5) and u1 == pytest.approx(5)
    # parallel, clear of the slab
    assert G.seg_wall_overlap((0, 1), (10, 1), w0, w1, 0.2) is None
    # touching the slab surface is not a crossing
    assert G.seg_wall_overlap((0, 0.1), (10, 0.1), w0, w1, 0.2) is None
    # running along the wall centre line overlaps its whole length
    u0, u1 = G.seg_wall_overlap((-2, 0), (12, 0), w0, w1, 0.2)
    assert (u0, u1) == (pytest.approx(0), pytest.approx(10))
    # stops short of the wall
    assert G.seg_wall_overlap((5, -3), (5, -0.5), w0, w1, 0.2) is None
    # beyond the wall end
    assert G.seg_wall_overlap((11, -3), (11, 3), w0, w1, 0.2) is None
    # a point on the centre line (a door node)
    assert G.seg_wall_overlap((4, 0), (4, 0), w0, w1, 0.2) == (pytest.approx(4), pytest.approx(4))
    # degenerate wall
    assert G.seg_wall_overlap((0, 0), (1, 1), (2, 2), (2, 2), 0.2) is None


def test_seg_wall_overlap_matches_dense_sampling_seeded():
    rng = random.Random(20261205)
    for _ in range(400):
        w0 = (rng.uniform(-10, 10), rng.uniform(-10, 10))
        ang = rng.uniform(0, math.tau)
        L = rng.uniform(1, 12)
        w1 = (w0[0] + L * math.cos(ang), w0[1] + L * math.sin(ang))
        th = rng.choice([0.1, 0.2, 0.4])
        a = (rng.uniform(-14, 14), rng.uniform(-14, 14))
        b = (rng.uniform(-14, 14), rng.uniform(-14, 14))
        got = G.seg_wall_overlap(a, b, w0, w1, th)
        ux, uz = (w1[0] - w0[0]) / L, (w1[1] - w0[1]) / L
        inside = 0
        for i in range(2001):
            t = i / 2000
            px, pz = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            u = (px - w0[0]) * ux + (pz - w0[1]) * uz
            v = -(px - w0[0]) * uz + (pz - w0[1]) * ux
            if 0.01 < u < L - 0.01 and abs(v) < th / 2 - 0.01:
                inside += 1
        if inside:
            assert got is not None, (a, b, w0, w1, th)
        if got is None:
            assert inside == 0


WALL = {"id": "W", "floorId": "F", "from": [0, 0], "to": [10, 0], "thicknessM": 0.2,
        "openings": [{"id": "O1", "from": 2, "to": 3, "kind": "DOOR"}, {"id": "O2", "from": 5, "to": 5.5, "kind": "DOOR"},
                     {"id": "O3", "from": 7, "to": 9, "kind": "WINDOW"}]}


def test_crossing_problem_openings():
    assert integrity.crossing_problem((2.5, -2), (2.5, 2), WALL) is None            # through a 1 m door
    assert integrity.crossing_problem((2.0, -2), (2.0, 2), WALL) is None            # door edge
    assert integrity.crossing_problem((4, -2), (4, 2), WALL)[0] == "SOLID"          # solid wall
    assert integrity.crossing_problem((5.25, -2), (5.25, 2), WALL)[0] == "NARROW"   # 0.5 m door < route width
    assert integrity.crossing_problem((8, -2), (8, 2), WALL)[0] == "SOLID"          # windows do not count
    assert integrity.crossing_problem((2.5, -2), (4.5, 2), WALL)[0] == "SOLID"      # slanted, leaves the opening
    assert integrity.crossing_problem((0, 3), (10, 3), WALL) is None                # parallel, clear


# ───────────── validation rules ─────────────
@pytest.fixture()
def doc(db_session):
    d = build_document(db_session.connection())
    return copy.deepcopy(d)


def codes(res, severity="errors"):
    return {f["code"] for f in res[severity]}


def run(db_session, d):
    return validation.validate(db_session, d)


def node(nid, x, z, floor="MAIN_FACTORY_GF", kind="JUNCTION", space=None, y=0):
    return {"id": nid, "position": {"x": x, "y": y, "z": z}, "floorId": floor, "spaceId": space, "zoneId": None,
            "kind": kind, "label": nid}


def edge(a, b, t="WALK", el=None):
    return {"from": a, "to": b, "type": t, "costM": None, "bidirectional": True, "restricted": False,
            "structuralElementId": el}


def test_seed_is_clean_under_new_rules(db_session, doc):
    res = run(db_session, doc)
    assert res["valid"] and not res["errors"] and not res["warnings"]


def test_edge_through_solid_wall_is_blocked_but_through_opening_passes(db_session, doc):
    # INT_MH_AISLE runs z=2, x -48..-8 with an OPEN_BAY at 13..21 (x -35..-27)
    doc["navNodes"] += [node("T_A", -40, 0), node("T_B", -40, 4), node("T_C", -31, 0), node("T_D", -31, 4)]
    doc["navEdges"] += [edge("AISLE_W37", "T_B"), edge("T_B", "T_A"), edge("AISLE_W31", "T_D"), edge("T_D", "T_C")]
    res = run(db_session, doc)
    bad = [f for f in res["errors"] if f["code"] == "NAV_EDGE_CROSSES_WALL"]
    assert [f["objectId"] for f in bad] == ["T_B->T_A"]
    assert bad[0]["floorId"] == "MAIN_FACTORY_GF" and bad[0]["at"]["z"] == pytest.approx(2)
    assert "NAV_OPENING_TOO_NARROW" not in codes(res)


def test_archived_wall_no_longer_blocks(db_session, doc):
    doc["navNodes"] += [node("T_A", -40, 0), node("T_B", -40, 4)]
    doc["navEdges"] += [edge("AISLE_W37", "T_B"), edge("T_B", "T_A")]
    assert "NAV_EDGE_CROSSES_WALL" in codes(run(db_session, doc))
    for w in doc["walls"]["interior"]:
        if w["id"] == "INT_MH_AISLE":
            w["isActive"] = False
    assert "NAV_EDGE_CROSSES_WALL" not in codes(run(db_session, doc))


def test_node_inside_wall_and_narrow_opening(db_session, doc):
    doc["navNodes"] += [node("IN_WALL", -40, 2.0)]
    doc["navEdges"] += [edge("AISLE_W37", "IN_WALL")]
    assert "NAV_NODE_IN_WALL" in codes(run(db_session, doc))
    for w in doc["walls"]["interior"]:
        if w["id"] == "INT_MH_AISLE":
            w["openings"] = [{"id": "N", "from": 13, "to": 13.5, "kind": "DOOR", "label": "Narrow"}]
    doc["navNodes"][-1]["position"]["x"] = -34.75
    doc["navNodes"] += [node("T_B", -34.75, 4)]
    doc["navEdges"] += [edge("IN_WALL", "T_B")]
    res = run(db_session, doc)
    assert "NAV_OPENING_TOO_NARROW" in codes(res)


def test_identifier_and_structure_rules(db_session, doc):
    doc["spaces"].append(copy.deepcopy(doc["spaces"][0]))
    dup_code = copy.deepcopy(doc["spaces"][1])
    dup_code["id"] = "SP_COPY"
    dup_code["geometry"] = {"kind": "RECT", "x0": 200, "z0": 200, "x1": 201, "z1": 201}
    doc["spaces"].append(dup_code)
    doc["navEdges"].append(copy.deepcopy(doc["navEdges"][0]))
    doc["navEdges"].append(edge("DOOR_WEST", "DOOR_WEST"))
    doc["buildings"].append({"id": "B2", "name": "Empty", "footprint": [100, 100, 110, 110], "eaveHeight": 4,
                             "isActive": True})
    res = run(db_session, doc)
    assert {"ID_DUPLICATE", "SPACE_CODE_DUPLICATE", "NAV_EDGE_DUPLICATE", "NAV_EDGE_INVALID",
            "BUILDING_NO_FLOOR"} <= codes(res)


def test_zone_wall_and_opening_rules(db_session, doc):
    doc["zones"][0]["bounds"] = [5, 5, 1, 1]
    wall = copy.deepcopy(doc["walls"]["interior"][0])
    wall["id"] = "W_TEST"
    wall["openings"] = [{"id": "a", "from": 1, "to": 3, "kind": "DOOR"}, {"id": "b", "from": 2, "to": 4, "kind": "DOOR"}]
    doc["walls"]["interior"].append(wall)
    res = run(db_session, doc)
    assert {"DIMENSION_INVALID", "OPENING_OVERLAP"} <= codes(res)


def test_machine_space_zone_consistency(db_session, doc):
    # move CNC-A01 into the neighbouring room without reassigning space/zone
    a = next(p for p in doc["assetPlacements"] if p["assetId"] == "CNC-A01")
    other = next(s for s in doc["spaces"] if s["id"] == "SP_QUALITY_INSPECTION")
    g = other["geometry"]
    a["position"].update({"x": (g["x0"] + g["x1"]) / 2, "z": (g["z0"] + g["z1"]) / 2})
    res = run(db_session, doc)
    mismatch = [f for f in res["errors"] if f["code"] == "ASSET_SPACE_MISMATCH"]
    assert mismatch and "SP_QUALITY_INSPECTION" in mismatch[0]["message"]
    a["spaceId"] = "SP_QUALITY_INSPECTION"
    assert "ASSET_SPACE_MISMATCH" not in codes(run(db_session, doc))
    assert "ASSET_ZONE_MISMATCH" in codes(run(db_session, doc))      # zone still MACHINING_HALL
    a["zoneId"] = other["zoneId"]
    assert "ASSET_ZONE_MISMATCH" not in codes(run(db_session, doc))
    a["position"]["y"] = 3.0
    assert "ASSET_ELEVATION_MISMATCH" in codes(run(db_session, doc), "warnings")


def test_unreachable_room_and_vertical_landing_distance(db_session, doc):
    gf = "MAIN_FACTORY_GF"
    doc["spaces"].append({"id": "SP_NEW", "floorId": gf, "zoneId": None, "name": "Store", "code": "STORE",
                          "spaceType": "ROOM", "geometry": {"kind": "RECT", "x0": 40, "z0": 20, "x1": 44, "z1": 24},
                          "isActive": True})
    res = run(db_session, doc)
    assert any(f["code"] == "SPACE_UNREACHABLE" and f["objectId"] == "SP_NEW" for f in res["errors"])
    doc["navNodes"].append(node("STORE_N", 42, 22, kind="ZONE_ENTRY", space="SP_NEW"))
    doc["navEdges"].append(edge("AISLE_E39", "STORE_N"))
    res = run(db_session, doc)
    assert not any(f["code"] == "SPACE_UNREACHABLE" for f in res["errors"])
    # a lift whose landing is far from its footprint
    doc["floors"].append({"id": "F1", "buildingId": "MAIN_FACTORY", "name": "1F", "floorNumber": 1, "elevationM": 5,
                          "floorToCeilingHeightM": 4, "footprint": copy.deepcopy(doc["floors"][0]["footprint"]),
                          "displayOrder": 1, "isActive": True})
    doc["structuralElements"].append({"id": "L1", "buildingId": "MAIN_FACTORY", "kind": "ELEVATOR", "name": "L",
                                      "baseFloorId": gf, "servesFloorIds": [gf, "F1"], "properties": {},
                                      "geometry": {"kind": "RECT", "x0": 0, "z0": 20, "x1": 2, "z1": 22},
                                      "isActive": True})
    doc["navNodes"] += [node("L1_G", 1, 21, kind="LIFT_LOBBY"), node("L1_1", 30, 21, floor="F1", kind="LIFT_LOBBY", y=5)]
    doc["navEdges"] += [edge("AISLE_00", "L1_G"), edge("L1_G", "L1_1", "ELEVATOR", "L1")]
    res = run(db_session, doc)
    assert any(f["code"] == "VERTICAL_LINK_INVALID" and f["objectId"] == "L1_1" for f in res["errors"])
    doc["navNodes"][-1]["position"]["x"] = 1
    res = run(db_session, doc)
    assert not any(f["code"] == "VERTICAL_LINK_INVALID" for f in res["errors"]), res["errors"]
