"""Extra layout-integrity rules: identifier hygiene, building/zone/wall/opening sanity, physical route
correctness against wall geometry and openings, machine/space/zone consistency and unreachable areas.
Every finding code here is part of the validation contract (see docs/handover/upgrade-C.md)."""
from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import Any

from app.services.layout import geometry as G

DOOR_KINDS = {"DOOR", "OPEN_BAY", "MAIN_ENTRANCE", "ROLLER_DOOR", "PERSONNEL_DOOR", "LOADING_DOCK"}
ROUTE_WIDTH_M = 0.8          # minimum clear opening for a walkable route
MIN_DOOR_WIDTH_M = 0.6       # narrower door openings are flagged as a warning
LANDING_TOL_M = 1.5          # a stair/lift landing must lie within this distance of the element footprint
NODE_SPACE_TOL_M = 0.6
NODE_ELEV_TOL_M = 0.25
OPEN_SPACE_TYPES = {"CORRIDOR", "OPEN_AREA"}
KNOWN_NODE_KINDS = {"ENTRANCE", "DOOR", "AISLE", "OUTDOOR", "ZONE_ENTRY", "JUNCTION", "ASSET_APPROACH",
                    "STAIR_LANDING", "LIFT_LOBBY"}


def _active(o: dict) -> bool:
    return o.get("isActive", True) is not False


def _walls(doc: dict) -> list[dict]:
    w = doc.get("walls") or {}
    if isinstance(w, list):
        return w
    return list(w.get("exterior") or []) + list(w.get("interior") or [])


def wall_geom(w: dict) -> tuple[G.Pt, G.Pt, float] | None:
    try:
        (ax, az), (bx, bz) = w["from"], w["to"]
        th = w.get("thicknessM") or (0.3 if w.get("kind") == "EXTERIOR" else 0.15)
        return (float(ax), float(az)), (float(bx), float(bz)), float(th)
    except (KeyError, TypeError, ValueError):
        return None


def crossing_problem(a: G.Pt, b: G.Pt, wall: dict) -> tuple[str, float] | None:
    """('SOLID'|'NARROW', u) when segment a-b passes through `wall` other than via a wide-enough door opening."""
    g = wall_geom(wall)
    if g is None:
        return None
    w0, w1, th = g
    ov = G.seg_wall_overlap(a, b, w0, w1, th)
    if ov is None:
        return None
    u0, u1 = ov
    mid = (u0 + u1) / 2
    for o in wall.get("openings") or []:
        a0, a1 = o.get("from"), o.get("to")
        if o.get("kind") not in DOOR_KINDS or not isinstance(a0, (int, float)) or not isinstance(a1, (int, float)):
            continue
        if a0 - 0.01 <= u0 and u1 <= a1 + 0.01:
            return ("NARROW", mid) if a1 - a0 < ROUTE_WIDTH_M - 1e-6 else None
    return "SOLID", mid


def check(doc: dict, F: Any, *, reachable: set[str], start_ok: bool) -> None:
    buildings = {b.get("id"): b for b in doc.get("buildings") or []}
    floors = {f.get("id"): f for f in doc.get("floors") or []}
    zones = {z.get("id"): z for z in doc.get("zones") or []}
    spaces = {s.get("id"): s for s in doc.get("spaces") or []}
    elements = {e.get("id"): e for e in doc.get("structuralElements") or []}
    nodes = {n.get("id"): n for n in doc.get("navNodes") or []}
    placements = doc.get("assetPlacements") or []
    walls = _walls(doc)

    # identifiers
    for key, otype in (("buildings", "building"), ("floors", "floor"), ("zones", "zone"), ("spaces", "space"),
                       ("structuralElements", "structuralElement"), ("navNodes", "navNode")):
        for oid, n in Counter(o.get("id") for o in doc.get(key) or []).items():
            if n > 1:
                F.err("ID_DUPLICATE", f"{otype} id {oid} is used {n} times.", otype, oid, field="id")
    for oid, n in Counter(w.get("id") for w in walls).items():
        if n > 1:
            F.err("ID_DUPLICATE", f"wall id {oid} is used {n} times.", "wall", oid, field="id")
    codes: dict[tuple, str] = {}
    for s in doc.get("spaces") or []:
        if not _active(s):
            continue
        k = (s.get("floorId"), str(s.get("code")).upper())
        if k in codes:
            F.err("SPACE_CODE_DUPLICATE", f"Space code {s.get('code')} is used by {codes[k]} and {s.get('id')} on "
                  "the same floor.", "space", s.get("id"), field="code", floor_id=s.get("floorId"))
        codes[k] = s.get("id")
    names: dict[tuple, str] = {}
    for z in doc.get("zones") or []:
        k = (z.get("buildingId"), str(z.get("name")).strip().lower())
        if k in names:
            F.warn("ZONE_NAME_DUPLICATE", f"Zone name {z.get('name')!r} is used by {names[k]} and {z.get('id')}.",
                   "zone", z.get("id"), field="name")
        names[k] = z.get("id")

    # buildings / floors / zones
    active_floors: dict[str, list[dict]] = defaultdict(list)
    for f in floors.values():
        if _active(f):
            active_floors[f.get("buildingId")].append(f)
    for bid, b in buildings.items():
        if _active(b) and not active_floors.get(bid):
            F.err("BUILDING_NO_FLOOR", f"Building {bid} has no active floor.", "building", bid, field="floors")
        br = G.rect_of(b.get("footprint"))
        for f in active_floors.get(bid, []):
            fr = G.rect_of(f.get("footprint"))
            if br and fr and not G.rect_inside(fr, br):
                F.err("FLOOR_OUTSIDE_BUILDING", f"Floor {f['id']} extends outside building {bid}.", "floor",
                      f["id"], field="footprint", floor_id=f["id"])
    for zid, z in zones.items():
        r = G.rect_of(z.get("bounds"))
        if r is None or not G.finite_pos(r[2] - r[0], r[3] - r[1]):
            F.err("DIMENSION_INVALID", f"Zone {zid}: bounds must be [x0, z0, x1, z1] with x0<x1, z0<z1.", "zone",
                  zid, field="bounds")
            continue
        br = G.rect_of((buildings.get(z.get("buildingId")) or {}).get("footprint"))
        if br and not G.rect_inside(r, br, 0.5):
            F.warn("ZONE_OUTSIDE_BUILDING", f"Zone {zid} extends outside building {z.get('buildingId')}.", "zone",
                   zid, field="bounds")
        if not str(z.get("name") or "").strip():
            F.err("DIMENSION_INVALID", f"Zone {zid}: name is required.", "zone", zid, field="name")

    # walls / openings
    floor_walls: dict[str, list[dict]] = defaultdict(list)
    for w in walls:
        g = wall_geom(w)
        fid = w.get("floorId")
        if g is None or not _active(w):
            continue
        floor_walls[fid].append(w)
        fr = G.rect_of((floors.get(fid) or {}).get("footprint"))
        if fr and not all(G.point_in_rect(p[0], p[1], fr, 0.05) for p in g[:2]):
            F.warn("WALL_OUTSIDE_FLOOR", f"Wall {w.get('id')} extends outside floor {fid}.", "wall", w.get("id"),
                   field="from", floor_id=fid)
        ops = sorted((o for o in w.get("openings") or [] if isinstance(o.get("from"), (int, float))
                      and isinstance(o.get("to"), (int, float))), key=lambda o: o["from"])
        for o1, o2 in zip(ops, ops[1:]):
            if o2["from"] < o1["to"] - 1e-6:
                F.err("OPENING_OVERLAP", f"Openings on wall {w.get('id')} overlap.", "wall", w.get("id"),
                      field="openings", floor_id=fid)
        for o in ops:
            if o.get("kind") in DOOR_KINDS and 0 < o["to"] - o["from"] < MIN_DOOR_WIDTH_M:
                F.warn("OPENING_TOO_NARROW", f"Opening {o.get('label') or o.get('id')} on wall {w.get('id')} is "
                       f"narrower than {MIN_DOOR_WIDTH_M} m.", "wall", w.get("id"), field="openings", floor_id=fid)

    # vertical elements
    for eid, e in elements.items():
        if e.get("kind") not in ("STAIRS", "ELEVATOR") or not _active(e):
            continue
        serves = list(e.get("servesFloorIds") or [])
        for fid in serves:
            fl = floors.get(fid)
            if fl is None:
                continue
            if fl.get("buildingId") != e.get("buildingId"):
                F.err("VERTICAL_LINK_INVALID", f"{eid} serves {fid}, which is in another building.",
                      "structuralElement", eid, field="servesFloorIds")
            elif not _active(fl):
                F.err("VERTICAL_LINK_INVALID", f"{eid} serves archived floor {fid}.", "structuralElement", eid,
                      field="servesFloorIds")
        if serves and e.get("baseFloorId") not in serves:
            F.err("VERTICAL_LINK_INVALID", f"{eid}: baseFloorId must be one of the served floors.",
                  "structuralElement", eid, field="baseFloorId")
        r = G.rect_of(e.get("geometry"))
        if r is None:
            continue
        grown = (r[0] - LANDING_TOL_M, r[1] - LANDING_TOL_M, r[2] + LANDING_TOL_M, r[3] + LANDING_TOL_M)
        for ed in doc.get("navEdges") or []:
            if ed.get("structuralElementId") != eid:
                continue
            for end in (ed.get("from"), ed.get("to")):
                p = (nodes.get(end) or {}).get("position")
                if p and not G.point_in_rect(p["x"], p["z"], grown):
                    F.err("VERTICAL_LINK_INVALID", f"Landing {end} of {eid} is more than {LANDING_TOL_M} m from "
                          "the element footprint.", "navNode", end, field="position",
                          floor_id=nodes[end].get("floorId"), at=(p["x"], p["z"]))

    # nodes
    for nid, n in nodes.items():
        fid, p = n.get("floorId"), n.get("position") or {}
        if n.get("kind") not in KNOWN_NODE_KINDS:
            F.warn("NAV_NODE_KIND_UNKNOWN", f"Node {nid} has unknown kind {n.get('kind')}.", "navNode", nid,
                   field="kind", floor_id=fid)
        if fid is None or fid not in floors or not isinstance(p.get("x"), (int, float)):
            continue
        at = (p["x"], p["z"])
        fr = G.rect_of(floors[fid].get("footprint"))
        if fr and not G.point_in_rect(at[0], at[1], fr, 0.05):
            F.err("NAV_NODE_OUTSIDE_FLOOR", f"Node {nid} is outside floor {fid}.", "navNode", nid, field="position",
                  floor_id=fid, at=at)
        sp = spaces.get(n.get("spaceId"))
        sr = G.rect_of((sp or {}).get("geometry"))
        if sr and sp.get("floorId") != fid:
            F.err("REFERENCE_INVALID", f"Node {nid}: space {sp.get('id')} is not on floor {fid}.", "navNode", nid,
                  field="spaceId", floor_id=fid)
        elif sr and not G.point_in_rect(at[0], at[1], sr, NODE_SPACE_TOL_M) and n.get("kind") != "DOOR":
            F.warn("NAV_NODE_OUTSIDE_SPACE", f"Node {nid} is outside its space {sp.get('id')}.", "navNode", nid,
                   field="position", floor_id=fid, at=at)
        elev = floors[fid].get("elevationM")
        if isinstance(elev, (int, float)) and isinstance(p.get("y"), (int, float)) and \
                abs(p["y"] - elev) > NODE_ELEV_TOL_M and n.get("kind") != "ASSET_APPROACH":
            F.warn("NAV_NODE_ELEVATION", f"Node {nid} is at y={p['y']} but floor {fid} is at {elev}.", "navNode",
                   nid, field="position", floor_id=fid, at=at)
        for w in floor_walls.get(fid, []):
            if crossing_problem(at, at, w) is not None:
                F.err("NAV_NODE_IN_WALL", f"Node {nid} sits inside wall {w.get('id')}.", "navNode", nid,
                      field="position", floor_id=fid, at=at)
                break

    # edges
    seen_pairs: set[frozenset] = set()
    for e in doc.get("navEdges") or []:
        a, b = e.get("from"), e.get("to")
        eid = f"{a}->{b}"
        if a == b:
            F.err("NAV_EDGE_INVALID", f"Edge {eid} connects a node to itself.", "navEdge", eid)
            continue
        pair = frozenset((a, b))
        if pair in seen_pairs:
            F.err("NAV_EDGE_DUPLICATE", f"Edge {eid} duplicates another edge between the same nodes.", "navEdge", eid)
        seen_pairs.add(pair)
        na, nb = nodes.get(a), nodes.get(b)
        if na is None or nb is None:
            continue
        cost = e.get("costM")
        if cost is not None and not (isinstance(cost, (int, float)) and math.isfinite(cost) and cost >= 0):
            F.err("NAV_EDGE_INVALID", f"Edge {eid}: costM must be a non-negative number.", "navEdge", eid,
                  field="costM")
        fa, fb = na.get("floorId"), nb.get("floorId")
        if fa is not None and fb is not None and fa != fb:
            continue
        fid = fa if fa is not None else fb
        if fid is None or (e.get("type") or "WALK") in ("STAIRS", "ELEVATOR"):
            continue
        pa, pb = na.get("position") or {}, nb.get("position") or {}
        try:
            A, B = (float(pa["x"]), float(pa["z"])), (float(pb["x"]), float(pb["z"]))
        except (KeyError, TypeError, ValueError):
            continue
        for w in floor_walls.get(fid, []):
            prob = crossing_problem(A, B, w)
            if prob is None:
                continue
            kind, u = prob
            g = wall_geom(w)
            dx, dz = g[1][0] - g[0][0], g[1][1] - g[0][1]
            L = math.hypot(dx, dz) or 1.0
            at = (g[0][0] + dx / L * u, g[0][1] + dz / L * u)
            if kind == "SOLID":
                F.err("NAV_EDGE_CROSSES_WALL", f"Route edge {eid} passes through wall {w.get('id')}; route it "
                      "through a door or opening.", "navEdge", eid, floor_id=fid, at=at)
            else:
                F.err("NAV_OPENING_TOO_NARROW", f"Route edge {eid} passes through an opening on wall "
                      f"{w.get('id')} narrower than {ROUTE_WIDTH_M} m.", "navEdge", eid, floor_id=fid, at=at)

    # machines
    for p in placements:
        if (p.get("lifecycleStatus") or "ACTIVE") != "ACTIVE":
            continue
        aid, fid = p.get("assetId"), p.get("floorId")
        pos = p.get("position") or {}
        if not isinstance(pos.get("x"), (int, float)) or fid not in floors:
            continue
        sp = spaces.get(p.get("spaceId"))
        if sp is not None and sp.get("zoneId") and p.get("zoneId") != sp.get("zoneId"):
            F.err("ASSET_ZONE_MISMATCH", f"{aid} is in zone {p.get('zoneId')} but its space {sp['id']} belongs to "
                  f"zone {sp['zoneId']}.", "asset", aid, field="zoneId", floor_id=fid)
        sr = G.rect_of((sp or {}).get("geometry"))
        if sp is not None and sr and not G.point_in_rect(pos["x"], pos["z"], sr):
            hits = []
            for s in spaces.values():
                r = G.rect_of(s.get("geometry"))
                if s is not sp and _active(s) and s.get("floorId") == fid and r and \
                        G.point_in_rect(pos["x"], pos["z"], r, 0.0):
                    hits.append(s["id"])
            if len(hits) == 1:
                F.err("ASSET_SPACE_MISMATCH", f"{aid} stands inside {hits[0]} but is assigned to {sp['id']}; "
                      f"set its space to {hits[0]}.", "asset", aid, field="spaceId", floor_id=fid,
                      at=(pos["x"], pos["z"]))
        elev = floors[fid].get("elevationM")
        if isinstance(elev, (int, float)) and isinstance(pos.get("y"), (int, float)) and abs(pos["y"] - elev) > 0.05:
            F.warn("ASSET_ELEVATION_MISMATCH", f"{aid} is at y={pos['y']} but floor {fid} is at {elev}.", "asset",
                   aid, field="position", floor_id=fid)
        nn = nodes.get(p.get("navNodeId"))
        if nn is not None and nn.get("floorId") not in (None, fid):
            F.err("ASSET_APPROACH_MISMATCH", f"{aid}: approach node {nn['id']} is on floor {nn.get('floorId')}, "
                  f"not {fid}.", "asset", aid, field="navNodeId", floor_id=fid)

    # unreachable areas
    if start_ok:
        for sid, s in spaces.items():
            fid = s.get("floorId")
            if not _active(s) or fid not in floors or not _active(floors[fid]):
                continue
            r = G.rect_of(s.get("geometry"))
            if r is None:
                continue
            ground = floors[fid].get("floorNumber") == 0   # legacy nodes without a floor sit on the ground floor
            inside = [nid for nid, n in nodes.items() if True
                      and ((n.get("floorId") == fid and n.get("spaceId") == sid)
                           or (n.get("floorId") in ((fid, None) if ground else (fid,))
                               and G.point_in_rect(n["position"]["x"], n["position"]["z"], r, 0.0)))]
            if any(nid in reachable for nid in inside):
                continue
            msg = f"Space {s.get('name') or sid} has no reachable route node; add a door and its route nodes."
            if s.get("spaceType") in OPEN_SPACE_TYPES:
                F.warn("SPACE_UNREACHABLE", msg, "space", sid, floor_id=fid)
            else:
                F.err("SPACE_UNREACHABLE", msg, "space", sid, floor_id=fid)
