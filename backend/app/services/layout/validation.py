"""Backend-authoritative layout validation (FACTORY_CONFIGURATION_SPEC.md §5; codes are contract) and the
APPROACH_<assetId> node planner shared with publish (MULTI_FLOOR_NAVIGATION_SPEC.md §1)."""
from __future__ import annotations

import copy
import math
import re
from collections import defaultdict, deque
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import Asset, EquipmentType, NavNode, ProductionLine, WorkOrder, Zone
from app.models.entities import OPEN_WO_PREDICATE
from app.services.layout import geometry as G
from app.services.layout import integrity
from app.services.layout.read import SUPPORTED_MODEL_KEYS

TAG_RE = re.compile(r"^[A-Z]{2,5}-[A-Z]?\d{2,3}$")
DOOR_KINDS = {"DOOR", "OPEN_BAY", "MAIN_ENTRANCE", "ROLLER_DOOR", "PERSONNEL_DOOR", "LOADING_DOCK"}
DOOR_CLEARANCE_M = 1.0
SPACE_OVERLAP_MIN = 0.05
APPROACH_OFFSET_M = 2.0
VERTICAL = ("STAIRS", "ELEVATOR")


class Findings:
    def __init__(self) -> None:
        self.errors: list[dict] = []
        self.warnings: list[dict] = []

    def add(self, code: str, severity: str, message: str, object_type: str, object_id: str | None, *,
            field: str | None = None, floor_id: str | None = None, at: tuple[float, float] | None = None) -> None:
        f: dict[str, Any] = {"code": code, "severity": severity, "message": message, "objectType": object_type,
                             "objectId": object_id}
        if field:
            f["field"] = field
        if floor_id:
            f["floorId"] = floor_id
        if at is not None:
            f["at"] = {"x": round(at[0], 3), "z": round(at[1], 3)}
        (self.errors if severity == "ERROR" else self.warnings).append(f)

    def err(self, code, msg, otype, oid, **kw):
        self.add(code, "ERROR", msg, otype, oid, **kw)

    def warn(self, code, msg, otype, oid, **kw):
        self.add(code, "WARNING", msg, otype, oid, **kw)


def _active(o: dict) -> bool:
    return o.get("isActive", True) is not False


def _placement_active(p: dict) -> bool:
    return (p.get("lifecycleStatus") or "ACTIVE") == "ACTIVE"


def _all_walls(doc: dict) -> list[dict]:
    w = doc.get("walls") or {}
    if isinstance(w, list):
        return w
    return list(w.get("exterior") or []) + list(w.get("interior") or [])


def _corners(p: dict) -> list[G.Pt] | None:
    try:
        pos, fp = p["position"], p["footprint"]
        return G.footprint_corners(float(pos["x"]), float(pos["z"]), float(fp["width"]), float(fp["depth"]),
                                   float(p.get("rotationYDeg") or 0))
    except (KeyError, TypeError, ValueError):
        return None


# ───────────── approach nodes ─────────────
def default_view_position(p: dict, elevation: float) -> dict:
    pos, fp = p["position"], p.get("footprint") or {}
    r = math.radians(float(p.get("rotationYDeg") or 0))
    off = float(fp.get("depth") or 1.0) / 2 + APPROACH_OFFSET_M
    return {"x": round(pos["x"] + off * math.sin(r), 3), "y": round(elevation + 1.7, 3),
            "z": round(pos["z"] + off * math.cos(r), 3)}


def plan_approach_nodes(doc: dict) -> tuple[dict, list[str], list[str]]:
    """→ (augmented copy of doc, generated node ids, asset ids whose approach could not be generated)."""
    out = copy.deepcopy(doc)
    nodes = out.setdefault("navNodes", [])
    edges = out.setdefault("navEdges", [])
    node_ids = {n.get("id") for n in nodes}
    floors = {f.get("id"): f for f in out.get("floors") or []}
    generated, failed = [], []
    for p in out.get("assetPlacements") or []:
        if not _placement_active(p) or (p.get("navNodeId") and p["navNodeId"] in node_ids):
            continue
        aid = p.get("assetId")
        fl = floors.get(p.get("floorId"))
        if not aid or fl is None or not isinstance(p.get("position"), dict):
            failed.append(aid)
            continue
        elev = float(fl.get("elevationM") or 0)
        view = p.get("viewPosition") or default_view_position(p, elev)
        p["viewPosition"] = view
        nid = f"APPROACH_{aid}"
        same_space = [n for n in nodes if n.get("floorId") == p.get("floorId") and n.get("spaceId") == p.get("spaceId")
                      and n.get("kind") != "ASSET_APPROACH" and n.get("id") != nid]
        doors = [n for n in same_space if n.get("kind") == "DOOR"]
        cands = same_space or doors
        if not cands:
            failed.append(aid)
            continue
        near = min(cands, key=lambda n: (math.hypot(n["position"]["x"] - view["x"], n["position"]["z"] - view["z"]),
                                         n["id"]))
        if nid not in node_ids:
            nodes.append({"id": nid, "position": {"x": view["x"], "y": elev, "z": view["z"]},
                          "floorId": p.get("floorId"), "spaceId": p.get("spaceId"), "zoneId": p.get("zoneId"),
                          "kind": "ASSET_APPROACH", "label": f"{p.get('name') or aid} approach", "assetId": aid})
            node_ids.add(nid)
            edges.append({"from": near["id"], "to": nid, "type": "WALK", "costM": None, "bidirectional": True,
                          "restricted": False, "structuralElementId": None})
        p["navNodeId"] = nid
        generated.append(nid)
    return out, generated, failed


# ───────────── live state ─────────────
def _live_state(db: Session) -> dict:
    hist_sql = """SELECT asset_id FROM asset_telemetry UNION SELECT asset_id FROM work_orders
                  UNION SELECT asset_id FROM maintenance_records UNION SELECT asset_id FROM fault_reports"""
    return {
        "equipment": set(db.execute(select(EquipmentType.code)).scalars()),
        "assets": {a.asset_id: a.lifecycle_status for a in db.execute(select(Asset)).scalars()},
        "history": set(db.execute(text(hist_sql)).scalars()),
        "open_wo": set(db.execute(select(WorkOrder.asset_id).where(text(OPEN_WO_PREDICATE))).scalars()),
        "zones": set(db.execute(select(Zone.id)).scalars()),
        "lines": set(db.execute(select(ProductionLine.id)).scalars()),
        "node_refs": {a.nav_node_id for a in db.execute(select(Asset)).scalars()},
        "nodes": set(db.execute(select(NavNode.id)).scalars()),
    }


# ───────────── rules ─────────────
def validate(db: Session, doc: dict, *, extra_warnings: list[dict] | None = None) -> dict:
    F = Findings()
    live = _live_state(db)
    doc, generated, failed = plan_approach_nodes(doc)

    buildings = {b.get("id"): b for b in doc.get("buildings") or []}
    floors = {f.get("id"): f for f in doc.get("floors") or []}
    zones = {z.get("id"): z for z in doc.get("zones") or []}
    lines = {pl.get("id"): z.get("id") for z in doc.get("zones") or [] for pl in z.get("productionLines") or []}
    spaces = {s.get("id"): s for s in doc.get("spaces") or []}
    elements = {e.get("id"): e for e in doc.get("structuralElements") or []}
    nodes = {n.get("id"): n for n in doc.get("navNodes") or []}
    placements = doc.get("assetPlacements") or []
    walls = _all_walls(doc)

    def ref(otype, oid, field, value, table, required=True, floor_id=None):
        if value is None:
            if required:
                F.err("REFERENCE_INVALID", f"{otype} {oid}: {field} is required.", otype, oid, field=field,
                      floor_id=floor_id)
            return False
        if value not in table:
            F.err("REFERENCE_INVALID", f"{otype} {oid}: unknown {field} {value}.", otype, oid, field=field,
                  floor_id=floor_id)
            return False
        return True

    # buildings
    for bid, b in buildings.items():
        r = G.rect_of(b.get("footprint"))
        if r is None or not G.finite_pos(r[2] - r[0], r[3] - r[1]):
            F.err("DIMENSION_INVALID", f"Building {bid} footprint is invalid.", "building", bid, field="footprint")
        if (b.get("rotationDeg") or 0) != 0:
            F.err("DIMENSION_INVALID", f"Building {bid}: rotationDeg must be 0 in v1.", "building", bid,
                  field="rotationDeg")

    # floors
    by_building: dict[str, list[dict]] = defaultdict(list)
    for fid, f in floors.items():
        ref("floor", fid, "buildingId", f.get("buildingId"), buildings)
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
        if _active(f):
            by_building[f.get("buildingId")].append(f)
    for bid, fl in by_building.items():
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

    # zones / spaces
    for zid, z in zones.items():
        ref("zone", zid, "buildingId", z.get("buildingId"), buildings)
    active_spaces: dict[str, list[tuple[dict, tuple]]] = defaultdict(list)
    for sid, s in spaces.items():
        fid = s.get("floorId")
        ok = ref("space", sid, "floorId", fid, floors, floor_id=fid)
        ref("space", sid, "zoneId", s.get("zoneId"), zones, required=False, floor_id=fid)
        r = G.rect_of(s.get("geometry"))
        if r is None or not G.finite_pos(r[2] - r[0], r[3] - r[1]):
            F.err("DIMENSION_INVALID", f"Space {sid}: geometry must be a RECT with x0<x1, z0<z1.", "space", sid,
                  field="geometry", floor_id=fid)
            continue
        if not _active(s):
            continue
        if ok:
            fr = G.rect_of(floors[fid].get("footprint"))
            if fr and not G.rect_inside(r, fr):
                F.err("SPACE_OUTSIDE_FLOOR", f"Space {sid} extends outside floor {fid}.", "space", sid,
                      field="geometry", floor_id=fid, at=((r[0] + r[2]) / 2, (r[1] + r[3]) / 2))
            if not _active(floors[fid]):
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

    # walls / openings
    floor_doors: dict[str, list[tuple[str, G.Pt, G.Pt]]] = defaultdict(list)
    for w in walls:
        wid, fid = w.get("id"), w.get("floorId")
        ref("wall", wid, "floorId", fid, floors, floor_id=fid)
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
            if _active(w) and o.get("kind") in DOOR_KINDS:
                ux, uz = (bx - ax) / length, (bz - az) / length
                floor_doors[fid].append((o.get("label") or o.get("id") or wid, (ax + ux * a0, az + uz * a0),
                                         (ax + ux * a1, az + uz * a1)))

    # structural elements + vertical links
    for eid, e in elements.items():
        ref("structuralElement", eid, "buildingId", e.get("buildingId"), buildings)
        ref("structuralElement", eid, "baseFloorId", e.get("baseFloorId"), floors)
        for fid in e.get("servesFloorIds") or []:
            ref("structuralElement", eid, "servesFloorIds", fid, floors)
    edge_list = doc.get("navEdges") or []
    for nid, n in nodes.items():
        if n.get("floorId") is not None:
            ref("navNode", nid, "floorId", n.get("floorId"), floors)
        ref("navNode", nid, "spaceId", n.get("spaceId"), spaces, required=False)
        ref("navNode", nid, "zoneId", n.get("zoneId"), zones, required=False)
    for e in edge_list:
        eid = f"{e.get('from')}->{e.get('to')}"
        ok = ref("navEdge", eid, "from", e.get("from"), nodes) & ref("navEdge", eid, "to", e.get("to"), nodes)
        sid = e.get("structuralElementId")
        if sid is not None:
            ref("navEdge", eid, "structuralElementId", sid, elements)
        etype = e.get("type") or "WALK"
        if not ok:
            continue
        fa, fb = nodes[e["from"]].get("floorId"), nodes[e["to"]].get("floorId")
        if etype in VERTICAL:
            el = elements.get(sid)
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
    for eid, e in elements.items():
        if e.get("kind") not in VERTICAL or not _active(e):
            continue
        serves = e.get("servesFloorIds") or []
        if len(serves) < 2:
            F.err("VERTICAL_LINK_INVALID", f"{e.get('kind')} {eid} must serve at least 2 floors.",
                  "structuralElement", eid, field="servesFloorIds")
            continue
        linked = {nodes[x].get("floorId") for ed in edge_list if ed.get("structuralElementId") == eid
                  for x in (ed.get("from"), ed.get("to")) if x in nodes}
        linked |= {p.get("floorId") for p in e.get("endpoints") or [] if p.get("navNodeId") in nodes}
        missing = [f for f in serves if f not in linked]
        if missing:
            F.err("VERTICAL_LINK_INVALID", f"{e.get('kind')} {eid} has no endpoint on {', '.join(map(str, missing))}.",
                  "structuralElement", eid, field="endpoints")

    # assets
    seen_tags: set[str] = set()
    floor_assets: dict[str, list[tuple[dict, list]]] = defaultdict(list)
    for p in placements:
        aid = p.get("assetId")
        fid = p.get("floorId")
        if not isinstance(aid, str) or not TAG_RE.match(aid):
            F.err("ASSET_TAG_INVALID", f"Asset tag {aid!r} must match {TAG_RE.pattern}.", "asset", aid,
                  field="assetId", floor_id=fid)
        if aid in seen_tags:
            F.err("ASSET_TAG_DUPLICATE", f"Asset tag {aid} is used twice.", "asset", aid, field="assetId",
                  floor_id=fid)
        seen_tags.add(aid)
        if p.get("equipmentType") not in live["equipment"]:
            F.err("EQUIPMENT_TYPE_UNKNOWN", f"{aid}: equipment type {p.get('equipmentType')} is not in the "
                  "catalogue.", "asset", aid, field="equipmentType", floor_id=fid)
        if p.get("modelKey") not in SUPPORTED_MODEL_KEYS:
            F.warn("MODEL_KEY_UNSUPPORTED", f"{aid}: model {p.get('modelKey')} renders as a generic labelled model.",
                   "asset", aid, field="modelKey", floor_id=fid)
        ref("asset", aid, "zoneId", p.get("zoneId"), zones, floor_id=fid)
        if p.get("productionLineId") is not None and ref("asset", aid, "productionLineId", p.get("productionLineId"),
                                                         lines, floor_id=fid):
            if lines[p["productionLineId"]] != p.get("zoneId"):
                F.err("REFERENCE_INVALID", f"{aid}: production line is not in zone {p.get('zoneId')}.", "asset",
                      aid, field="productionLineId", floor_id=fid)
        fok = ref("asset", aid, "floorId", fid, floors, floor_id=fid)
        sok = ref("asset", aid, "spaceId", p.get("spaceId"), spaces, floor_id=fid)
        if p.get("buildingId") is not None and fok and floors[fid].get("buildingId") != p.get("buildingId"):
            F.err("REFERENCE_INVALID", f"{aid}: buildingId does not match its floor.", "asset", aid,
                  field="buildingId", floor_id=fid)
        space = spaces.get(p.get("spaceId")) if sok else None
        if space is not None and space.get("floorId") != fid:
            F.err("REFERENCE_INVALID", f"{aid}: floorId must equal the floor of space {space['id']}.", "asset", aid,
                  field="floorId", floor_id=fid)
        fp = p.get("footprint") or {}
        if not G.finite_pos(fp.get("width"), fp.get("depth"), fp.get("height")):
            F.err("DIMENSION_INVALID", f"{aid}: footprint width/depth/height must be > 0.", "asset", aid,
                  field="footprint", floor_id=fid)
            continue
        # retire rules
        live_status = live["assets"].get(aid)
        if not _placement_active(p):
            if live_status == "ACTIVE" and aid in live["open_wo"]:
                F.err("ASSET_RETIRE_BLOCKED", f"{aid} has an open work order and cannot be retired.", "asset", aid,
                      field="lifecycleStatus", floor_id=fid)
            continue
        corners = _corners(p)
        if corners is None:
            F.err("DIMENSION_INVALID", f"{aid}: position is required.", "asset", aid, field="position", floor_id=fid)
            continue
        if space is not None:
            if not _active(space):
                F.err("REFERENCE_INVALID", f"Active asset {aid} is in archived space {space['id']}.", "asset", aid,
                      field="spaceId", floor_id=fid)
            sr = G.rect_of(space.get("geometry"))
            if sr and not G.rect_inside(G.bbox(corners), sr):
                F.err("ASSET_OUTSIDE_SPACE", f"{aid} footprint is not inside space {space['id']}.", "asset", aid,
                      field="position", floor_id=fid, at=(p["position"]["x"], p["position"]["z"]))
        for label, a, b in floor_doors.get(fid, []):
            if G.poly_segment_distance(corners, a, b) < DOOR_CLEARANCE_M:
                F.err("ASSET_BLOCKS_DOOR", f"{aid} is within {DOOR_CLEARANCE_M} m of opening {label}.", "asset", aid,
                      field="position", floor_id=fid, at=(p["position"]["x"], p["position"]["z"]))
        for s, sr in active_spaces.get(fid, []):
            if s.get("spaceType") == "CORRIDOR" and s.get("id") != p.get("spaceId") and \
                    G.polys_intersect(corners, G.rect_poly(sr)):
                F.warn("ASSET_BLOCKS_WALKWAY", f"{aid} intrudes into corridor {s['id']}.", "asset", aid,
                       field="position", floor_id=fid)
        for e in elements.values():
            r = G.rect_of(e.get("geometry"))
            if e.get("kind") == "WALKWAY" and _active(e) and r and fid in ([e.get("baseFloorId")] +
                                                                           list(e.get("servesFloorIds") or [])) \
                    and G.polys_intersect(corners, G.rect_poly(r)):
                F.warn("ASSET_BLOCKS_WALKWAY", f"{aid} intrudes into walkway {e['id']}.", "asset", aid,
                       field="position", floor_id=fid)
        floor_assets[fid].append((p, corners))
    for fid, lst in floor_assets.items():
        for i, (a, ca) in enumerate(lst):
            for b, cb in lst[i + 1:]:
                if G.polys_intersect(ca, cb):
                    sev = "WARNING" if a.get("allowOverlap") or b.get("allowOverlap") else "ERROR"
                    F.add("ASSET_COLLISION", sev, f"{a['assetId']} and {b['assetId']} footprints intersect.",
                          "asset", b["assetId"], floor_id=fid, at=(b["position"]["x"], b["position"]["z"]))

    # navigation reachability (unrestricted edges, any type)
    adj: dict[str, set[str]] = {nid: set() for nid in nodes}
    for e in edge_list:
        if e.get("from") in nodes and e.get("to") in nodes and not e.get("restricted"):
            adj[e["from"]].add(e["to"])
            if e.get("bidirectional", True):
                adj[e["to"]].add(e["from"])
    start = doc.get("defaultStartNodeId")
    seen: set[str] = set()
    if start not in nodes:
        F.err("REFERENCE_INVALID", f"defaultStartNodeId {start} is not a navigation node.", "site",
              (doc.get("site") or {}).get("id"), field="defaultStartNodeId")
    else:
        seen, q = {start}, deque([start])
        while q:
            for nb in adj[q.popleft()] - seen:
                seen.add(nb)
                q.append(nb)
    retired_nodes = {p.get("navNodeId") for p in placements if not _placement_active(p)} | \
                    {nid for nid, n in nodes.items() if n.get("assetId") and any(
                        p.get("assetId") == n["assetId"] and not _placement_active(p) for p in placements)}
    unreachable: dict[str, list[str]] = defaultdict(list)
    for nid, n in nodes.items():
        fid = n.get("floorId")
        if nid in seen or nid in retired_nodes or (fid is not None and fid in floors and not _active(floors[fid])):
            continue
        unreachable[fid].append(nid)
    if start in nodes:
        for fid, lst in unreachable.items():
            F.err("NAV_DISCONNECTED", f"{len(lst)} navigation node(s) on {fid or 'site ground'} are not reachable "
                  f"from {start}: {', '.join(sorted(lst)[:5])}.", "floor", fid, floor_id=fid)
    for p in placements:
        if not _placement_active(p):
            continue
        aid = p.get("assetId")
        nn = p.get("navNodeId")
        if aid in failed or nn not in nodes or (start in nodes and nn not in seen):
            F.err("NAV_TARGET_MISSING", f"{aid} has no reachable approach node.", "asset", aid, field="navNodeId",
                  floor_id=p.get("floorId"))

    integrity.check(doc, F, reachable=seen, start_ok=start in nodes)

    # removals (live objects absent from the draft)
    doc_assets = {p.get("assetId") for p in placements}
    for aid, status in live["assets"].items():
        if aid not in doc_assets:
            F.err("REMOVAL_FORBIDDEN", f"Asset {aid} cannot be removed; retire it instead.", "asset", aid,
                  field="lifecycleStatus")
    referenced_zones = {p.get("zoneId") for p in placements} | {s.get("zoneId") for s in spaces.values()}
    for zid in live["zones"] - set(zones):
        if zid in referenced_zones or any(n.get("zoneId") == zid for n in nodes.values()):
            F.err("REMOVAL_FORBIDDEN", f"Zone {zid} cannot be removed (it has dependants or history).", "zone", zid)
    for lid in live["lines"] - set(lines):
        if any(p.get("productionLineId") == lid for p in placements):
            F.err("REMOVAL_FORBIDDEN", f"Production line {lid} is still referenced.", "productionLine", lid)
    for nid in live["nodes"] - set(nodes):
        if nid in live["node_refs"] and any(p.get("assetId") and p.get("navNodeId") == nid for p in placements):
            F.err("REMOVAL_FORBIDDEN", f"Navigation node {nid} is referenced by an asset.", "navNode", nid)

    warnings = F.warnings + list(extra_warnings or [])
    stats = {"buildings": len(buildings), "floors": len(floors), "spaces": len(spaces), "walls": len(walls),
             "structuralElements": len(elements), "assets": len(placements),
             "activeAssets": sum(1 for p in placements if _placement_active(p)), "navNodes": len(nodes),
             "navEdges": len(edge_list), "generatedApproachNodes": generated}
    return {"valid": not F.errors, "errors": F.errors, "warnings": warnings, "stats": stats}
