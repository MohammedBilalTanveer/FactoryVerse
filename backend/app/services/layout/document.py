"""LayoutDocument (FACTORY_LAYOUT_CONTRACT.md §2) generated from the live relational tables.

Plain SQL over a Connection, using only columns that exist since migration 0002, so the same function builds
the published snapshot in the migration backfill, on publish, and the `GET /api/factory/layout` v2 response.
If a later migration drops/renames a column read here, freeze a copy of this module into 0002 first.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection

SCHEMA_VERSION = 2


def _rows(conn: Connection, sql: str, **params) -> list[dict]:
    return [dict(r) for r in conn.execute(text(sql), params).mappings()]


def rect(x0: float, z0: float, x1: float, z1: float) -> dict:
    return {"kind": "RECT", "x0": x0, "z0": z0, "x1": x1, "z1": z1}


def _ordered(items: list[dict], order: list[str] | None, key: str = "id") -> list[dict]:
    if not order:
        return items
    pos = {k: i for i, k in enumerate(order)}
    return sorted(items, key=lambda it: (pos.get(it[key], len(pos)), it[key]))


def vec(x: float, y: float, z: float) -> dict:
    return {"x": round(x, 3), "y": round(y, 3), "z": round(z, 3)}


def current_site_id(conn: Connection) -> str | None:
    return conn.execute(text("SELECT id FROM sites ORDER BY id LIMIT 1")).scalar()


def build_document(conn: Connection, site_id: str | None = None, *, revision: dict | None = None,
                   active_only: bool = False, include_placements: bool = True,
                   include_restricted_edges: bool = True) -> dict[str, Any] | None:
    site_id = site_id or current_site_id(conn)
    if site_id is None:
        return None
    site = _rows(conn, "SELECT id, code, name, timezone, description, settings FROM sites WHERE id = :s", s=site_id)
    if not site:
        return None
    site = site[0]
    settings = site.pop("settings") or {}
    order = settings.get("order") or {}
    act = " AND is_active" if active_only else ""

    buildings = _rows(conn, f"""SELECT id, name, footprint, eave_height, ridge_height, structural_grid, origin_x,
        origin_z, rotation_deg, default_floor_height_m, is_active, floor_id, floor_name, floor_level
        FROM buildings WHERE site_id = :s{act} ORDER BY id""", s=site_id)
    bids = [b["id"] for b in buildings]
    floors = _rows(conn, f"""SELECT id, building_id, name, floor_number, elevation_m, floor_to_ceiling_height_m,
        footprint, display_order, is_active FROM floors WHERE building_id = ANY(:b){act}
        ORDER BY building_id, display_order, floor_number""", b=bids)
    fids = [f["id"] for f in floors]
    zones = _rows(conn, """SELECT id, name, building_id, zone_type, bounds, floor_finish, description FROM zones
        WHERE building_id = ANY(:b) ORDER BY id""", b=bids)
    lines = _rows(conn, "SELECT id, zone_id, name FROM production_lines ORDER BY id")
    spaces = _rows(conn, f"""SELECT id, floor_id, zone_id, name, code, space_type, geometry, area_sq_m,
        ceiling_height_m, floor_material, allow_overlap, is_active FROM spaces WHERE floor_id = ANY(:f){act}
        ORDER BY floor_id, code""", f=fids)
    walls = _rows(conn, f"""SELECT id, floor_id, kind, x0, z0, x1, z1, height_m, thickness_m, material, openings,
        is_active FROM walls WHERE floor_id = ANY(:f){act} ORDER BY id""", f=fids)
    elements = _rows(conn, f"""SELECT id, building_id, kind, name, base_floor_id, serves_floor_ids, geometry,
        properties, is_active FROM structural_elements WHERE building_id = ANY(:b){act} ORDER BY id""", b=bids)
    nodes = _rows(conn, """SELECT id, x, y, z, floor_id, space_id, zone_id, kind, label, asset_id FROM nav_nodes
        ORDER BY id""")
    edge_filter = "" if include_restricted_edges else " WHERE NOT restricted"
    edges = _rows(conn, f"""SELECT from_node_id, to_node_id, edge_type, cost_m, bidirectional, restricted,
        structural_element_id, required_permission, metadata FROM nav_edges{edge_filter} ORDER BY id""")

    if active_only:  # client view: hide approach nodes of retired assets and nodes on archived floors
        retired = {r["nav_node_id"] for r in _rows(conn, "SELECT nav_node_id FROM assets "
                                                         "WHERE lifecycle_status = 'RETIRED'")}
        retired |= {r["asset_id"] for r in _rows(conn, "SELECT asset_id FROM assets WHERE lifecycle_status = 'RETIRED'")}
        keep_floors = set(fids)
        nodes = [n for n in nodes if n["id"] not in retired and n["asset_id"] not in retired
                 and (n["floor_id"] is None or n["floor_id"] in keep_floors)]
        kept = {n["id"] for n in nodes}
        edges = [e for e in edges if e["from_node_id"] in kept and e["to_node_id"] in kept]
    node_floor = {n["id"]: n["floor_id"] for n in nodes}
    endpoints: dict[str, list[dict]] = {}
    for e in edges:
        sid = e["structural_element_id"]
        if sid:
            have = endpoints.setdefault(sid, [])
            for nid in (e["from_node_id"], e["to_node_id"]):
                if all(p["navNodeId"] != nid for p in have):
                    have.append({"floorId": node_floor.get(nid), "navNodeId": nid})

    def wall_doc(w: dict) -> dict:
        d = {"id": w["id"], "from": [w["x0"], w["z0"]], "to": [w["x1"], w["z1"]], "height": w["height_m"],
             "openings": w["openings"] or [], "floorId": w["floor_id"], "thicknessM": w["thickness_m"],
             "kind": w["kind"], "isActive": w["is_active"]}
        if w["material"]:
            d["material"] = w["material"]
        return d

    wall_docs = _ordered([wall_doc(w) for w in walls], order.get("walls"))
    doc: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "revision": revision,
        "site": site,
        "defaultStartNodeId": settings.get("defaultStartNodeId"),
        "cameraPresets": settings.get("cameraPresets") or {},
        "buildings": [{
            "id": b["id"], "name": b["name"],
            "origin": {"x": b["origin_x"], "z": b["origin_z"]}, "rotationDeg": b["rotation_deg"],
            "footprint": b["footprint"], "eaveHeight": b["eave_height"], "ridgeHeight": b["ridge_height"],
            "structuralGrid": b["structural_grid"], "defaultFloorHeightM": b["default_floor_height_m"],
            "isActive": b["is_active"],
            "floor": {"id": b["floor_id"], "name": b["floor_name"], "level": b["floor_level"]},
        } for b in buildings],
        "floors": [{
            "id": f["id"], "buildingId": f["building_id"], "name": f["name"], "floorNumber": f["floor_number"],
            "elevationM": f["elevation_m"], "floorToCeilingHeightM": f["floor_to_ceiling_height_m"],
            "footprint": f["footprint"], "displayOrder": f["display_order"], "isActive": f["is_active"],
        } for f in floors],
        "zones": _ordered([{
            "id": z["id"], "name": z["name"], "buildingId": z["building_id"], "zoneType": z["zone_type"],
            "bounds": z["bounds"], "floorFinish": z["floor_finish"],
            "productionLines": [{"id": p["id"], "name": p["name"]} for p in lines if p["zone_id"] == z["id"]],
            "description": z["description"],
        } for z in zones], order.get("zones")),
        "spaces": [{
            "id": s["id"], "floorId": s["floor_id"], "zoneId": s["zone_id"], "name": s["name"], "code": s["code"],
            "spaceType": s["space_type"], "geometry": s["geometry"], "areaSqM": s["area_sq_m"],
            "ceilingHeightM": s["ceiling_height_m"], "floorMaterial": s["floor_material"],
            "allowOverlap": s["allow_overlap"], "isActive": s["is_active"],
        } for s in spaces],
        "walls": {"exterior": [w for w in wall_docs if w["kind"] == "EXTERIOR"],
                  "interior": [w for w in wall_docs if w["kind"] != "EXTERIOR"]},
        "structuralElements": [{
            "id": e["id"], "buildingId": e["building_id"], "kind": e["kind"], "name": e["name"],
            "baseFloorId": e["base_floor_id"], "servesFloorIds": e["serves_floor_ids"] or [],
            "geometry": e["geometry"], "properties": e["properties"] or {},
            "endpoints": endpoints.get(e["id"], []), "isActive": e["is_active"],
        } for e in elements],
        "navNodes": _ordered([{
            "id": n["id"], "position": vec(n["x"], n["y"], n["z"]), "floorId": n["floor_id"],
            "spaceId": n["space_id"], "zoneId": n["zone_id"], "kind": n["kind"], "label": n["label"],
            **({"assetId": n["asset_id"]} if n["asset_id"] else {}),
        } for n in nodes], order.get("navNodes")),
        "navEdges": [{
            "from": e["from_node_id"], "to": e["to_node_id"], "type": e["edge_type"], "costM": e["cost_m"],
            "bidirectional": e["bidirectional"], "restricted": e["restricted"],
            "structuralElementId": e["structural_element_id"],
            **({"requiredPermission": e["required_permission"]} if e["required_permission"] else {}),
            **({"metadata": e["metadata"]} if e["metadata"] else {}),
        } for e in edges],
    }
    if include_placements:
        doc["assetPlacements"] = asset_placements(conn)
    return doc


def asset_placements(conn: Connection) -> list[dict]:
    assets = _rows(conn, """SELECT a.asset_id, a.display_name, a.equipment_type, a.make_model, a.zone_id,
        a.production_line_id, a.floor_id, a.space_id, a.pos_x, a.pos_y, a.pos_z, a.rot_y, a.footprint,
        a.model_key, a.interaction_radius, a.nav_node_id, a.view_x, a.view_y, a.view_z, a.lifecycle_status,
        a.description, a.allow_overlap, z.building_id
        FROM assets a JOIN zones z ON z.id = a.zone_id ORDER BY a.asset_id""")
    aliases = _rows(conn, "SELECT asset_id, alias, language_code, alias_type FROM asset_aliases ORDER BY id")
    sops = _rows(conn, "SELECT asset_id, sop_code FROM asset_sop_links ORDER BY sop_code")
    out = []
    for a in assets:
        aid = a["asset_id"]
        out.append({
            "assetId": aid, "name": a["display_name"], "equipmentType": a["equipment_type"],
            "makeModel": a["make_model"], "zoneId": a["zone_id"], "productionLineId": a["production_line_id"],
            "buildingId": a["building_id"], "floorId": a["floor_id"], "spaceId": a["space_id"],
            "position": {"x": a["pos_x"], "y": a["pos_y"], "z": a["pos_z"]}, "rotationYDeg": a["rot_y"],
            "footprint": a["footprint"], "modelKey": a["model_key"], "interactionRadius": a["interaction_radius"],
            "navNodeId": a["nav_node_id"],
            "viewPosition": {"x": a["view_x"], "y": a["view_y"], "z": a["view_z"]},
            "lifecycleStatus": a["lifecycle_status"],
            "aliases": [{"alias": x["alias"], "languageCode": x["language_code"], "aliasType": x["alias_type"]}
                        for x in aliases if x["asset_id"] == aid],
            "sopCodes": [x["sop_code"] for x in sops if x["asset_id"] == aid],
            "description": a["description"], "allowOverlap": bool(a["allow_overlap"]),
        })
    return out
