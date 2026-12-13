"""Backend-authoritative layout validation (FACTORY_CONFIGURATION_SPEC.md §5; codes are contract) and the
APPROACH_<assetId> node planner shared with publish (MULTI_FLOOR_NAVIGATION_SPEC.md §1)."""
from __future__ import annotations

import copy
import math

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import Asset, EquipmentType, NavNode, ProductionLine, WorkOrder, Zone
from app.models.entities import OPEN_WO_PREDICATE
from app.services.layout import integrity, rules
from app.services.layout.checks_common import Findings, LayoutIndex, placement_active

APPROACH_OFFSET_M = 2.0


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
        if not placement_active(p) or (p.get("navNodeId") and p["navNodeId"] in node_ids):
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


# ───────────── validation ─────────────
def validate(db: Session, doc: dict, *, extra_warnings: list[dict] | None = None) -> dict:
    F = Findings()
    live = _live_state(db)
    doc, generated, failed = plan_approach_nodes(doc)
    lay = LayoutIndex.build(doc)

    # The order below is the order in which the findings are listed.
    rules.check_buildings(lay, F)
    rules.check_floors(lay, F)
    spaces_by_floor = rules.check_spaces(lay, F)
    floor_doors = rules.check_walls(lay, F)
    rules.check_element_references(lay, F)
    rules.check_node_references(lay, F)
    rules.check_edges(lay, F)
    rules.check_vertical_service(lay, F)
    rules.check_assets(lay, F, live, spaces_by_floor, floor_doors)
    reachable = rules.reachable_nodes(lay, F)
    rules.check_reachability(lay, F, reachable, failed)
    integrity.check(lay, F, reachable=reachable)
    rules.check_removals(lay, F, live)

    stats = {"buildings": len(lay.buildings), "floors": len(lay.floors), "spaces": len(lay.spaces),
             "walls": len(lay.walls), "structuralElements": len(lay.elements), "assets": len(lay.placements),
             "activeAssets": sum(1 for p in lay.placements if placement_active(p)), "navNodes": len(lay.nodes),
             "navEdges": len(lay.edges), "generatedApproachNodes": generated}
    return {"valid": not F.errors, "errors": F.errors, "warnings": F.warnings + list(extra_warnings or []),
            "stats": stats}
