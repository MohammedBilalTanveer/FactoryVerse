"""Data-preserving, idempotent backfill of the multi-floor layout tables (FACTORY_LAYOUT_CONTRACT.md §1).

Used by migration 0002 (existing databases) and by the bootstrap seed (empty databases), so both paths produce
identical rows and an identical revision-1 snapshot. Plain SQL over a Connection (see document.py note).
"""
from __future__ import annotations

import json
import uuid

from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.core.timeutil import iso_z
from app.services.layout.document import build_document, current_site_id, rect

ZONE_TO_SPACE_TYPE = {"PRODUCTION": "PRODUCTION", "STORAGE": "STORAGE", "CIRCULATION": "CORRIDOR",
                      "UTILITY": "UTILITY", "LAB": "LAB", "SUPPORT": "MAINTENANCE", "LOGISTICS": "OPEN_AREA"}
WALL_THICKNESS = {"EXTERIOR": 0.3, "INTERIOR": 0.15}
INITIAL_SUMMARY = "Initial import of the demo plant"

# equipment catalogue seeded from the 9 legacy CHECK values (model key / footprint from the demo registry)
EQUIPMENT_TYPES = [
    ("CNC_MILLING", "CNC Milling Centre", "cnc_vertical_machining_centre", (3.4, 2.8, 2.9)),
    ("CNC_TURNING", "CNC Turning Centre", "cnc_turning_centre", (4.2, 2.2, 2.3)),
    ("HYDRAULIC_PRESS", "Hydraulic Press", "hydraulic_press_h_frame", (2.6, 2.2, 4.2)),
    ("CONVEYOR", "Conveyor", "belt_conveyor_line", (20.0, 1.2, 1.0)),
    ("WELDING_ROBOT", "Welding Robot Cell", "robotic_welding_cell", (6.0, 6.0, 3.0)),
    ("AIR_COMPRESSOR", "Air Compressor", "rotary_screw_compressor", (3.0, 1.8, 2.0)),
    ("PACKAGING_ROBOT", "Packaging Robot Cell", "palletising_robot_cell", (5.0, 5.0, 3.0)),
    ("INSPECTION_STATION", "Inspection Station", "bridge_cmm", (3.0, 2.2, 2.8)),
    ("MATERIAL_HANDLING", "Material Handling Vehicle", "electric_reach_truck", (1.3, 2.6, 2.4)),
]


def seed_equipment_types(conn: Connection) -> None:
    for code, label, model, (w, d, h) in EQUIPMENT_TYPES:
        conn.execute(text("""INSERT INTO equipment_types (code, label, default_model_key, default_footprint,
            telemetry_profile) VALUES (:c, :l, :m, CAST(:f AS jsonb), :c) ON CONFLICT (code) DO NOTHING"""),
                     {"c": code, "l": label, "m": model, "f": json.dumps({"width": w, "depth": d, "height": h})})


def _j(v) -> str:
    return json.dumps(v)


def backfill(conn: Connection, lay: dict | None) -> None:
    """Fill floors/spaces/walls/settings/location columns from existing rows (+ JSON-only data if given)."""
    site_id = current_site_id(conn)
    if site_id is None:
        return
    lay = lay or {}
    jb = {b["id"]: b for b in lay.get("buildings", [])}
    # site settings: layout data that used to live only in JSON
    settings = conn.execute(text("SELECT settings FROM sites WHERE id = :s"), {"s": site_id}).scalar() or {}
    if not settings and lay:
        settings = {
            "defaultStartNodeId": lay.get("defaultStartNodeId"),
            "cameraPresets": lay.get("cameraPresets") or {},
            "order": {"zones": [z["id"] for z in lay.get("zones", [])],
                      "navNodes": [n["id"] for n in lay.get("navNodes", [])],
                      "walls": [w["id"] for k in ("exterior", "interior") for w in lay.get("walls", {}).get(k, [])]},
        }
        conn.execute(text("UPDATE sites SET settings = CAST(:v AS jsonb) WHERE id = :s"),
                     {"v": _j(settings), "s": site_id})

    buildings = list(conn.execute(text(
        "SELECT id, footprint, eave_height, floor_id, floor_name, floor_level FROM buildings")).mappings())
    for b in buildings:
        x0, z0, x1, z1 = b["footprint"]
        j = jb.get(b["id"], {})
        conn.execute(text("""UPDATE buildings SET origin_x = COALESCE(origin_x, :x), origin_z = COALESCE(origin_z, :z),
            default_floor_height_m = COALESCE(default_floor_height_m, eave_height),
            ridge_height = COALESCE(ridge_height, :r),
            structural_grid = COALESCE(structural_grid, CAST(:g AS jsonb)) WHERE id = :id"""),
                     {"x": x0, "z": z0, "r": j.get("ridgeHeight", b["eave_height"]),
                      "g": _j(j.get("structuralGrid")) if j.get("structuralGrid") else None, "id": b["id"]})
        conn.execute(text("""INSERT INTO floors (id, building_id, name, floor_number, elevation_m,
            floor_to_ceiling_height_m, footprint, display_order, is_active)
            VALUES (:id, :b, :n, :num, 0, :h, CAST(:fp AS jsonb), :num, true) ON CONFLICT (id) DO NOTHING"""),
                     {"id": b["floor_id"], "b": b["id"], "n": b["floor_name"], "num": b["floor_level"] or 0,
                      "h": b["eave_height"], "fp": _j(rect(x0, z0, x1, z1))})
    gf = {b["id"]: b["floor_id"] for b in buildings}

    for z in conn.execute(text("SELECT id, name, building_id, zone_type, bounds, floor_finish FROM zones")).mappings():
        x0, z0, x1, z1 = z["bounds"]
        conn.execute(text("""INSERT INTO spaces (id, floor_id, zone_id, name, code, space_type, geometry, area_sq_m,
            floor_material, allow_overlap, is_active)
            VALUES (:id, :f, :z, :n, :c, :t, CAST(:g AS jsonb), :a, :m, false, true) ON CONFLICT (id) DO NOTHING"""),
                     {"id": "SP_" + z["id"], "f": gf[z["building_id"]], "z": z["id"], "n": z["name"],
                      "c": z["id"][:32], "t": ZONE_TO_SPACE_TYPE.get(z["zone_type"], "OPEN_AREA"),
                      "g": _j(rect(x0, z0, x1, z1)), "a": round((x1 - x0) * (z1 - z0), 3), "m": z["floor_finish"]})

    walls = lay.get("walls") or {}
    for kind, key in (("EXTERIOR", "exterior"), ("INTERIOR", "interior")):
        for w in walls.get(key, []):
            (ax, az), (bx, bz) = w["from"], w["to"]
            mx, mz = (ax + bx) / 2, (az + bz) / 2
            owner = next((b for b in buildings if b["footprint"][0] <= mx <= b["footprint"][2]
                          and b["footprint"][1] <= mz <= b["footprint"][3]), None)
            if owner is None:  # outside every footprint: nearest building centre
                owner = min(buildings, key=lambda b: ((b["footprint"][0] + b["footprint"][2]) / 2 - mx) ** 2
                            + ((b["footprint"][1] + b["footprint"][3]) / 2 - mz) ** 2)
            openings = [{"id": o.get("id") or f"{w['id']}_O{i + 1}", **{k: v for k, v in o.items() if k != "id"}}
                        for i, o in enumerate(w.get("openings", []))]
            conn.execute(text("""INSERT INTO walls (id, floor_id, kind, x0, z0, x1, z1, height_m, thickness_m,
                material, openings, is_active) VALUES (:id, :f, :k, :x0, :z0, :x1, :z1, :h, :t, :m,
                CAST(:o AS jsonb), true) ON CONFLICT (id) DO NOTHING"""),
                         {"id": w["id"], "f": owner["floor_id"], "k": kind, "x0": ax, "z0": az, "x1": bx, "z1": bz,
                          "h": w["height"], "t": WALL_THICKNESS[kind], "m": w.get("material"), "o": _j(openings)})

    conn.execute(text("""UPDATE assets a SET floor_id = s.floor_id, space_id = s.id FROM spaces s
        WHERE s.zone_id = a.zone_id AND s.id = 'SP_' || a.zone_id AND a.floor_id IS NULL"""))
    conn.execute(text("""UPDATE nav_nodes n SET floor_id = s.floor_id, space_id = s.id FROM spaces s
        WHERE s.id = 'SP_' || n.zone_id AND n.floor_id IS NULL"""))
    conn.execute(text("""UPDATE nav_nodes n SET asset_id = a.asset_id FROM assets a
        WHERE a.nav_node_id = n.id AND n.kind = 'ASSET_APPROACH' AND n.asset_id IS NULL"""))
    conn.execute(text("UPDATE nav_edges SET edge_type = 'WALK' WHERE edge_type IS NULL"))


def ensure_initial_revision(conn: Connection, created_by=None) -> uuid.UUID | None:
    """Create revision 1 (PUBLISHED, current) from the live tables unless a published revision exists."""
    site_id = current_site_id(conn)
    if site_id is None:
        return None
    if conn.execute(text("SELECT 1 FROM factory_layout_revisions WHERE site_id = :s AND status = 'PUBLISHED'"),
                    {"s": site_id}).first():
        return None
    rid = uuid.uuid4()
    now = conn.execute(text("SELECT now()")).scalar()
    rev = {"id": str(rid), "number": 1, "status": "PUBLISHED", "publishedAt": iso_z(now),
           "basedOnRevisionId": None}
    doc = build_document(conn, site_id, revision=rev)
    conn.execute(text("""INSERT INTO factory_layout_revisions (id, site_id, revision_number, status, is_current,
        layout_snapshot, draft_version, change_summary, created_by, published_by, created_at, updated_at,
        published_at) VALUES (:id, :s, 1, 'PUBLISHED', true, CAST(:doc AS jsonb), 1, :cs, :u, :u, :t, :t, :t)"""),
                 {"id": rid, "s": site_id, "doc": _j(doc), "cs": INITIAL_SUMMARY, "u": created_by, "t": now})
    return rid
