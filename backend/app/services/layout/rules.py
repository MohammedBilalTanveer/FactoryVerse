"""Layout rules of FACTORY_CONFIGURATION_SPEC.md §5: buildings, floors, spaces, walls, vertical links, machines,
route reachability and removals. Each function checks one subject and reports into ``F``; validation.validate runs
them in a fixed order. Further consistency rules are in integrity.py."""
from __future__ import annotations

import math
import re
from collections import defaultdict, deque

from app.services.layout import geometry as G
from app.services.layout.checks_common import (
    DOOR_KINDS,
    VERTICAL,
    Findings,
    LayoutIndex,
    is_active,
    placement_active,
)
from app.services.layout.read import SUPPORTED_MODEL_KEYS

TAG_RE = re.compile(r"^[A-Z]{2,5}-[A-Z]?\d{2,3}$")
DOOR_CLEARANCE_M = 1.0
SPACE_OVERLAP_MIN = 0.05

SpacesByFloor = dict[str, list[tuple[dict, tuple]]]        # floor id -> (space, rect)
DoorsByFloor = dict[str, list[tuple[str, G.Pt, G.Pt]]]     # floor id -> (label, end, end)
AssetsByFloor = dict[str, list[tuple[dict, list[G.Pt]]]]   # floor id -> (placement, footprint corners)


# ───────────── buildings, floors, spaces, walls ─────────────
def check_buildings(lay: LayoutIndex, F: Findings) -> None:
    for bid, b in lay.buildings.items():
        r = G.rect_of(b.get("footprint"))
        if r is None or not G.finite_pos(r[2] - r[0], r[3] - r[1]):
            F.err("DIMENSION_INVALID", f"Building {bid} footprint is invalid.", "building", bid, field="footprint")
        if (b.get("rotationDeg") or 0) != 0:
            F.err("DIMENSION_INVALID", f"Building {bid}: rotationDeg must be 0 in v1.", "building", bid,
                  field="rotationDeg")


def check_floors(lay: LayoutIndex, F: Findings) -> None:
    by_building: dict[str, list[dict]] = defaultdict(list)
    for fid, f in lay.floors.items():
        F.ref("floor", fid, "buildingId", f.get("buildingId"), lay.buildings)
        h = f.get("floorToCeilingHeightM")
        if not G.finite_pos(h):
            F.err("DIMENSION_INVALID", f"Floor {fid}: height must be > 0.", "floor", fid, field="floorToCeilingHeightM",
                  floor_id=fid)
        elif not 2 <= h <= 20:
            F.err("FLOOR_ELEVATION_INVALID", f"Floor {fid}: height {h} m outside 2–20 m.", "floor", fid,
                  field="floorToCeilingHeightM", floor_id=fid)
        r = G.rect_of(f.get("footprint"))
        if r is None or not G.finite_pos(r[2] - r[0], r[3] - r[1]):
            F.err("DIMENSION_INVALID", f"Floor {fid} footprint is invalid.", "floor", fid, field="footprint",
                  floor_id=fid)
        if is_active(f):
            by_building[f.get("buildingId")].append(f)
    for bid, fl in by_building.items():
        _check_floor_order(bid, fl, F)


def _check_floor_order(bid: str, fl: list[dict], F: Findings) -> None:
    """Floor numbers are unique and higher floors sit higher."""
    seen: dict[int, str] = {}
    for f in fl:
        n = f.get("floorNumber")
        if n in seen:
            F.err("FLOOR_NUMBER_DUPLICATE", f"Building {bid}: floor number {n} used by {seen[n]} and {f['id']}.",
                  "floor", f["id"], field="floorNumber", floor_id=f["id"])
        seen[n] = f["id"]
    ordered = sorted(fl, key=lambda f: (f.get("floorNumber") or 0))
    for lo, hi in zip(ordered, ordered[1:]):
        if lo.get("floorNumber") != hi.get("floorNumber") and \
                not (hi.get("elevationM") or 0) > (lo.get("elevationM") or 0):
            F.err("FLOOR_ELEVATION_INVALID", f"Floor {hi['id']} must be higher than {lo['id']}.", "floor",
                  hi["id"], field="elevationM", floor_id=hi["id"])


def check_spaces(lay: LayoutIndex, F: Findings) -> SpacesByFloor:
    """Returns the active spaces with a valid rectangle, per floor."""
    for zid, z in lay.zones.items():
        F.ref("zone", zid, "buildingId", z.get("buildingId"), lay.buildings)
    active_spaces: dict[str, list[tuple[dict, tuple]]] = defaultdict(list)
    for sid, s in lay.spaces.items():
        fid = s.get("floorId")
        ok = F.ref("space", sid, "floorId", fid, lay.floors, floor_id=fid)
        F.ref("space", sid, "zoneId", s.get("zoneId"), lay.zones, required=False, floor_id=fid)
        r = G.rect_of(s.get("geometry"))
        if r is None or not G.finite_pos(r[2] - r[0], r[3] - r[1]):
            F.err("DIMENSION_INVALID", f"Space {sid}: geometry must be a RECT with x0<x1, z0<z1.", "space", sid,
                  field="geometry", floor_id=fid)
            continue
        if not is_active(s):
            continue
        if ok:
            fr = G.rect_of(lay.floors[fid].get("footprint"))
            if fr and not G.rect_inside(r, fr):
                F.err("SPACE_OUTSIDE_FLOOR", f"Space {sid} extends outside floor {fid}.", "space", sid,
                      field="geometry", floor_id=fid, at=((r[0] + r[2]) / 2, (r[1] + r[3]) / 2))
            if not is_active(lay.floors[fid]):
                F.err("REFERENCE_INVALID", f"Active space {sid} is on archived floor {fid}.", "space", sid,
                      field="floorId", floor_id=fid)
        active_spaces[fid].append((s, r))
    for fid, lst in active_spaces.items():
        for i, (a, ra) in enumerate(lst):
            for b, rb in lst[i + 1:]:
                area = G.rect_overlap_area(ra, rb)
                if area > SPACE_OVERLAP_MIN:
                    sev = "WARNING" if a.get("allowOverlap") or b.get("allowOverlap") else "ERROR"
                    F.add("SPACE_OVERLAP", sev, f"Spaces {a['id']} and {b['id']} overlap by {area:.2f} m².",
                          "space", b["id"], floor_id=fid)
    return active_spaces


def check_walls(lay: LayoutIndex, F: Findings) -> DoorsByFloor:
    """Returns the door openings of active walls, per floor."""
    floor_doors: dict[str, list[tuple[str, G.Pt, G.Pt]]] = defaultdict(list)
    for w in lay.walls:
        wid, fid = w.get("id"), w.get("floorId")
        F.ref("wall", wid, "floorId", fid, lay.floors, floor_id=fid)
        try:
            (ax, az), (bx, bz) = w["from"], w["to"]
            length = math.hypot(bx - ax, bz - az)
        except (KeyError, TypeError, ValueError):
            F.err("DIMENSION_INVALID", f"Wall {wid}: from/to are required.", "wall", wid, floor_id=fid)
            continue
        if not G.finite_pos(length, w.get("height"), w.get("thicknessM", 0.2)):
            F.err("DIMENSION_INVALID", f"Wall {wid}: length, height and thickness must be > 0.", "wall", wid,
                  floor_id=fid)
            continue
        for o in w.get("openings") or []:
            a0, a1 = o.get("from"), o.get("to")
            if not (isinstance(a0, (int, float)) and isinstance(a1, (int, float)) and 0 <= a0 < a1 <= length + 1e-6):
                F.err("OPENING_OUT_OF_RANGE", f"Opening {o.get('id') or o.get('label')} on wall {wid} is outside "
                      f"0–{length:.2f} m.", "wall", wid, field="openings", floor_id=fid)
                continue
            if is_active(w) and o.get("kind") in DOOR_KINDS:
                ux, uz = (bx - ax) / length, (bz - az) / length
                floor_doors[fid].append((o.get("label") or o.get("id") or wid, (ax + ux * a0, az + uz * a0),
                                         (ax + ux * a1, az + uz * a1)))
    return floor_doors


# ───────────── stairs, lifts and route edges ─────────────
def check_element_references(lay: LayoutIndex, F: Findings) -> None:
    for eid, e in lay.elements.items():
        F.ref("structuralElement", eid, "buildingId", e.get("buildingId"), lay.buildings)
        F.ref("structuralElement", eid, "baseFloorId", e.get("baseFloorId"), lay.floors)
        for fid in e.get("servesFloorIds") or []:
            F.ref("structuralElement", eid, "servesFloorIds", fid, lay.floors)


def check_node_references(lay: LayoutIndex, F: Findings) -> None:
    for nid, n in lay.nodes.items():
        if n.get("floorId") is not None:
            F.ref("navNode", nid, "floorId", n.get("floorId"), lay.floors)
        F.ref("navNode", nid, "spaceId", n.get("spaceId"), lay.spaces, required=False)
        F.ref("navNode", nid, "zoneId", n.get("zoneId"), lay.zones, required=False)


def check_edges(lay: LayoutIndex, F: Findings) -> None:
    for e in lay.edges:
        eid = f"{e.get('from')}->{e.get('to')}"
        from_ok = F.ref("navEdge", eid, "from", e.get("from"), lay.nodes)
        to_ok = F.ref("navEdge", eid, "to", e.get("to"), lay.nodes)
        sid = e.get("structuralElementId")
        if sid is not None:
            F.ref("navEdge", eid, "structuralElementId", sid, lay.elements)
        etype = e.get("type") or "WALK"
        if not (from_ok and to_ok):
            continue
        fa, fb = lay.nodes[e["from"]].get("floorId"), lay.nodes[e["to"]].get("floorId")
        if etype in VERTICAL:
            el = lay.elements.get(sid)
            serves = list((el or {}).get("servesFloorIds") or [])
            if el is None or el.get("kind") != etype:
                F.err("VERTICAL_LINK_INVALID", f"{etype} edge {eid} needs a {etype} structural element.", "navEdge",
                      eid, field="structuralElementId")
            elif fa not in serves or fb not in serves or fa == fb or abs(serves.index(fa) - serves.index(fb)) != 1:
                F.err("VERTICAL_LINK_INVALID", f"Edge {eid} of {sid} must join adjacent served floors.",
                      "structuralElement", sid, field="servesFloorIds")
        elif fa != fb and None not in (fa, fb):
            F.err("VERTICAL_LINK_INVALID", f"{etype} edge {eid} joins two floors; only STAIRS/ELEVATOR may.",
                  "navEdge", eid, field="type")


def check_vertical_service(lay: LayoutIndex, F: Findings) -> None:
    """Stairs and lifts serve at least two floors and have an endpoint on each."""
    for eid, e in lay.elements.items():
        if e.get("kind") not in VERTICAL or not is_active(e):
            continue
        serves = e.get("servesFloorIds") or []
        if len(serves) < 2:
            F.err("VERTICAL_LINK_INVALID", f"{e.get('kind')} {eid} must serve at least 2 floors.",
                  "structuralElement", eid, field="servesFloorIds")
            continue
        linked = {lay.nodes[x].get("floorId") for ed in lay.edges if ed.get("structuralElementId") == eid
                  for x in (ed.get("from"), ed.get("to")) if x in lay.nodes}
        linked |= {p.get("floorId") for p in e.get("endpoints") or [] if p.get("navNodeId") in lay.nodes}
        missing = [f for f in serves if f not in linked]
        if missing:
            F.err("VERTICAL_LINK_INVALID", f"{e.get('kind')} {eid} has no endpoint on {', '.join(map(str, missing))}.",
                  "structuralElement", eid, field="endpoints")


# ───────────── machines ─────────────
def check_assets(lay: LayoutIndex, F: Findings, live: dict, spaces_by_floor: SpacesByFloor,
                 floor_doors: DoorsByFloor) -> None:
    seen_tags: set[str] = set()
    floor_assets: AssetsByFloor = defaultdict(list)
    for p in lay.placements:
        _check_asset_tag(p, seen_tags, F)
        space = _check_asset_references(p, lay, F, live)
        corners = _asset_corners(p, F, live)
        if corners is None:
            continue
        _check_asset_space(p, corners, space, F)
        _check_asset_clearance(p, corners, lay, F, spaces_by_floor, floor_doors)
        floor_assets[p.get("floorId")].append((p, corners))
    _check_asset_collisions(floor_assets, F)


def _check_asset_tag(p: dict, seen_tags: set[str], F: Findings) -> None:
    aid, fid = p.get("assetId"), p.get("floorId")
    if not isinstance(aid, str) or not TAG_RE.match(aid):
        F.err("ASSET_TAG_INVALID", f"Asset tag {aid!r} must match {TAG_RE.pattern}.", "asset", aid,
              field="assetId", floor_id=fid)
    if aid in seen_tags:
        F.err("ASSET_TAG_DUPLICATE", f"Asset tag {aid} is used twice.", "asset", aid, field="assetId",
              floor_id=fid)
    seen_tags.add(aid)


def _check_asset_references(p: dict, lay: LayoutIndex, F: Findings, live: dict) -> dict | None:
    """Returns the machine's space when that reference is valid."""
    aid, fid = p.get("assetId"), p.get("floorId")
    if p.get("equipmentType") not in live["equipment"]:
        F.err("EQUIPMENT_TYPE_UNKNOWN", f"{aid}: equipment type {p.get('equipmentType')} is not in the "
              "catalogue.", "asset", aid, field="equipmentType", floor_id=fid)
    if p.get("modelKey") not in SUPPORTED_MODEL_KEYS:
        F.warn("MODEL_KEY_UNSUPPORTED", f"{aid}: model {p.get('modelKey')} renders as a generic labelled model.",
               "asset", aid, field="modelKey", floor_id=fid)
    F.ref("asset", aid, "zoneId", p.get("zoneId"), lay.zones, floor_id=fid)
    if p.get("productionLineId") is not None and F.ref("asset", aid, "productionLineId", p.get("productionLineId"),
                                                     lay.lines, floor_id=fid):
        if lay.lines[p["productionLineId"]] != p.get("zoneId"):
            F.err("REFERENCE_INVALID", f"{aid}: production line is not in zone {p.get('zoneId')}.", "asset",
                  aid, field="productionLineId", floor_id=fid)
    fok = F.ref("asset", aid, "floorId", fid, lay.floors, floor_id=fid)
    sok = F.ref("asset", aid, "spaceId", p.get("spaceId"), lay.spaces, floor_id=fid)
    if p.get("buildingId") is not None and fok and lay.floors[fid].get("buildingId") != p.get("buildingId"):
        F.err("REFERENCE_INVALID", f"{aid}: buildingId does not match its floor.", "asset", aid,
              field="buildingId", floor_id=fid)
    space = lay.spaces.get(p.get("spaceId")) if sok else None
    if space is not None and space.get("floorId") != fid:
        F.err("REFERENCE_INVALID", f"{aid}: floorId must equal the floor of space {space['id']}.", "asset", aid,
              field="floorId", floor_id=fid)
    return space


def _asset_corners(p: dict, F: Findings, live: dict) -> list[G.Pt] | None:
    """Footprint corners of a machine that takes up room; None when it is retired or its geometry is unusable."""
    aid, fid = p.get("assetId"), p.get("floorId")
    fp = p.get("footprint") or {}
    if not G.finite_pos(fp.get("width"), fp.get("depth"), fp.get("height")):
        F.err("DIMENSION_INVALID", f"{aid}: footprint width/depth/height must be > 0.", "asset", aid,
              field="footprint", floor_id=fid)
        return None
    live_status = live["assets"].get(aid)
    if not placement_active(p):
        if live_status == "ACTIVE" and aid in live["open_wo"]:
            F.err("ASSET_RETIRE_BLOCKED", f"{aid} has an open work order and cannot be retired.", "asset", aid,
                  field="lifecycleStatus", floor_id=fid)
        return None
    corners = _corners(p)
    if corners is None:
        F.err("DIMENSION_INVALID", f"{aid}: position is required.", "asset", aid, field="position", floor_id=fid)
    return corners


def _check_asset_space(p: dict, corners: list[G.Pt], space: dict | None, F: Findings) -> None:
    if space is None:
        return
    aid, fid = p.get("assetId"), p.get("floorId")
    if not is_active(space):
        F.err("REFERENCE_INVALID", f"Active asset {aid} is in archived space {space['id']}.", "asset", aid,
              field="spaceId", floor_id=fid)
    sr = G.rect_of(space.get("geometry"))
    if sr and not G.rect_inside(G.bbox(corners), sr):
        F.err("ASSET_OUTSIDE_SPACE", f"{aid} footprint is not inside space {space['id']}.", "asset", aid,
              field="position", floor_id=fid, at=(p["position"]["x"], p["position"]["z"]))


def _check_asset_clearance(p: dict, corners: list[G.Pt], lay: LayoutIndex, F: Findings,
                           spaces_by_floor: SpacesByFloor, floor_doors: DoorsByFloor) -> None:
    """Doors, corridors and walkways stay free."""
    aid, fid = p.get("assetId"), p.get("floorId")
    for label, a, b in floor_doors.get(fid, []):
        if G.poly_segment_distance(corners, a, b) < DOOR_CLEARANCE_M:
            F.err("ASSET_BLOCKS_DOOR", f"{aid} is within {DOOR_CLEARANCE_M} m of opening {label}.", "asset", aid,
                  field="position", floor_id=fid, at=(p["position"]["x"], p["position"]["z"]))
    for s, sr in spaces_by_floor.get(fid, []):
        if s.get("spaceType") == "CORRIDOR" and s.get("id") != p.get("spaceId") and \
                G.polys_intersect(corners, G.rect_poly(sr)):
            F.warn("ASSET_BLOCKS_WALKWAY", f"{aid} intrudes into corridor {s['id']}.", "asset", aid,
                   field="position", floor_id=fid)
    for e in lay.elements.values():
        r = G.rect_of(e.get("geometry"))
        if e.get("kind") == "WALKWAY" and is_active(e) and r and fid in ([e.get("baseFloorId")] +
                                                                       list(e.get("servesFloorIds") or [])) \
                and G.polys_intersect(corners, G.rect_poly(r)):
            F.warn("ASSET_BLOCKS_WALKWAY", f"{aid} intrudes into walkway {e['id']}.", "asset", aid,
                   field="position", floor_id=fid)


def _check_asset_collisions(floor_assets: AssetsByFloor, F: Findings) -> None:
    for fid, lst in floor_assets.items():
        for i, (a, ca) in enumerate(lst):
            for b, cb in lst[i + 1:]:
                if G.polys_intersect(ca, cb):
                    sev = "WARNING" if a.get("allowOverlap") or b.get("allowOverlap") else "ERROR"
                    F.add("ASSET_COLLISION", sev, f"{a['assetId']} and {b['assetId']} footprints intersect.",
                          "asset", b["assetId"], floor_id=fid, at=(b["position"]["x"], b["position"]["z"]))


def _corners(p: dict) -> list[G.Pt] | None:
    try:
        pos, fp = p["position"], p["footprint"]
        return G.footprint_corners(float(pos["x"]), float(pos["z"]), float(fp["width"]), float(fp["depth"]),
                                   float(p.get("rotationYDeg") or 0))
    except (KeyError, TypeError, ValueError):
        return None


# ───────────── routes and removals ─────────────
def reachable_nodes(lay: LayoutIndex, F: Findings) -> set[str]:
    """Nodes that can be reached from the default start over unrestricted edges of any type."""
    adj: dict[str, set[str]] = {nid: set() for nid in lay.nodes}
    for e in lay.edges:
        if e.get("from") in lay.nodes and e.get("to") in lay.nodes and not e.get("restricted"):
            adj[e["from"]].add(e["to"])
            if e.get("bidirectional", True):
                adj[e["to"]].add(e["from"])
    start = lay.doc.get("defaultStartNodeId")
    seen: set[str] = set()
    if start not in lay.nodes:
        F.err("REFERENCE_INVALID", f"defaultStartNodeId {start} is not a navigation node.", "site",
              (lay.doc.get("site") or {}).get("id"), field="defaultStartNodeId")
    else:
        seen, q = {start}, deque([start])
        while q:
            for nb in adj[q.popleft()] - seen:
                seen.add(nb)
                q.append(nb)
    return seen


def check_reachability(lay: LayoutIndex, F: Findings, seen: set[str], failed: list[str]) -> None:
    """``failed``: machines for which no approach node could be planned."""
    start = lay.doc.get("defaultStartNodeId")
    retired_nodes = {p.get("navNodeId") for p in lay.placements if not placement_active(p)} | \
                    {nid for nid, n in lay.nodes.items() if n.get("assetId") and any(
                        p.get("assetId") == n["assetId"] and not placement_active(p) for p in lay.placements)}
    unreachable: dict[str, list[str]] = defaultdict(list)
    for nid, n in lay.nodes.items():
        fid = n.get("floorId")
        on_archived_floor = fid is not None and fid in lay.floors and not is_active(lay.floors[fid])
        if nid in seen or nid in retired_nodes or on_archived_floor:
            continue
        unreachable[fid].append(nid)
    if start in lay.nodes:
        for fid, lst in unreachable.items():
            F.err("NAV_DISCONNECTED", f"{len(lst)} navigation node(s) on {fid or 'site ground'} are not reachable "
                  f"from {start}: {', '.join(sorted(lst)[:5])}.", "floor", fid, floor_id=fid)
    for p in lay.placements:
        if not placement_active(p):
            continue
        aid = p.get("assetId")
        nn = p.get("navNodeId")
        if aid in failed or nn not in lay.nodes or (start in lay.nodes and nn not in seen):
            F.err("NAV_TARGET_MISSING", f"{aid} has no reachable approach node.", "asset", aid, field="navNodeId",
                  floor_id=p.get("floorId"))


def check_removals(lay: LayoutIndex, F: Findings, live: dict) -> None:
    """Live objects that the draft leaves out."""
    doc_assets = {p.get("assetId") for p in lay.placements}
    for aid in live["assets"]:
        if aid not in doc_assets:
            F.err("REMOVAL_FORBIDDEN", f"Asset {aid} cannot be removed; retire it instead.", "asset", aid,
                  field="lifecycleStatus")
    referenced_zones = {p.get("zoneId") for p in lay.placements} | {s.get("zoneId") for s in lay.spaces.values()}
    for zid in live["zones"] - set(lay.zones):
        if zid in referenced_zones or any(n.get("zoneId") == zid for n in lay.nodes.values()):
            F.err("REMOVAL_FORBIDDEN", f"Zone {zid} cannot be removed (it has dependants or history).", "zone", zid)
    for lid in live["lines"] - set(lay.lines):
        if any(p.get("productionLineId") == lid for p in lay.placements):
            F.err("REMOVAL_FORBIDDEN", f"Production line {lid} is still referenced.", "productionLine", lid)
    for nid in live["nodes"] - set(lay.nodes):
        if nid in live["node_refs"] and any(p.get("assetId") and p.get("navNodeId") == nid for p in lay.placements):
            F.err("REMOVAL_FORBIDDEN", f"Navigation node {nid} is referenced by an asset.", "navNode", nid)
