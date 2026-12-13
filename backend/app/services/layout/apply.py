"""Writes a validated layout document into the live tables (used by publish, inside its transaction)."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import (
    Asset,
    AssetAlias,
    AssetSopLink,
    Building,
    Floor,
    NavEdge,
    NavNode,
    ProductionLine,
    Site,
    Space,
    StructuralElement,
    Wall,
    Zone,
)
from app.services.assets import normalize
from app.services.layout.checks_common import all_walls
from app.services.layout.geometry import rect_of
from app.services.layout.validation import default_view_position


def apply_document(db: Session, user_id: str, site: Site, doc: dict) -> None:
    """``doc`` must be validated and carry its approach nodes. Parents are written before the rows that refer to
    them; what the document no longer contains is archived, or deleted when nothing refers to it."""
    _apply_site(site, doc)
    _apply_buildings(db, site, doc)
    _apply_floors(db, doc)
    _apply_zones(db, doc)
    _apply_spaces(db, doc)
    _apply_walls(db, doc)
    _apply_elements(db, doc)
    _apply_nodes(db, doc)
    _apply_assets(db, user_id, doc)
    _replace_edges(db, doc)
    _prune_unreferenced(db, doc)


def _upsert(db: Session, model, pk, values: dict):
    row = db.get(model, pk)
    if row is None:
        row = model(**values)
        db.add(row)
        return row, True
    changed = False
    for k, v in values.items():
        if getattr(row, k) != v:
            setattr(row, k, v)
            changed = True
    return row, changed


def _apply_site(site: Site, doc: dict) -> None:
    settings = dict(site.settings or {})
    settings.update({"defaultStartNodeId": doc.get("defaultStartNodeId"),
                     "cameraPresets": doc.get("cameraPresets") or {},
                     "order": {"zones": [z["id"] for z in doc.get("zones") or []],
                               "navNodes": [n["id"] for n in doc.get("navNodes") or []],
                               "walls": [w["id"] for w in all_walls(doc)]}})
    site.settings = settings
    s = doc.get("site") or {}
    for k in ("name", "timezone", "description", "code"):
        if k in s and s[k] is not None:
            setattr(site, k, s[k])


def _apply_buildings(db: Session, site: Site, doc: dict) -> None:
    doc_floors = {f["id"]: f for f in doc.get("floors") or []}
    for b in doc.get("buildings") or []:
        fp = b["footprint"]
        x0, z0, _, _ = rect_of(fp) or (0, 0, 0, 0)
        gf = sorted([f for f in doc_floors.values() if f.get("buildingId") == b["id"]],
                    key=lambda f: (f.get("floorNumber") != 0, abs(f.get("floorNumber") or 0)))
        legacy = b.get("floor") or {}
        g0 = gf[0] if gf else {}
        _upsert(db, Building, b["id"], dict(
            id=b["id"], site_id=site.id, name=b["name"], footprint=fp, eave_height=b.get("eaveHeight") or 0,
            ridge_height=b.get("ridgeHeight"), structural_grid=b.get("structuralGrid"),
            origin_x=(b.get("origin") or {}).get("x", x0), origin_z=(b.get("origin") or {}).get("z", z0),
            rotation_deg=b.get("rotationDeg") or 0, default_floor_height_m=b.get("defaultFloorHeightM"),
            is_active=b.get("isActive", True) is not False,
            floor_id=g0.get("id") or legacy.get("id") or f"{b['id']}_GF",
            floor_name=g0.get("name") or legacy.get("name") or "Ground Floor",
            floor_level=g0.get("floorNumber", legacy.get("level", 0)) or 0))
    db.flush()


def _apply_floors(db: Session, doc: dict) -> None:
    doc_floors = {f["id"]: f for f in doc.get("floors") or []}
    # floor numbers may swap: park the changed ones first to satisfy UNIQUE(building_id, floor_number)
    for i, f in enumerate(doc_floors.values()):
        row = db.get(Floor, f["id"])
        if row is not None and row.floor_number != f["floorNumber"]:
            row.floor_number = -100000 - i
    db.flush()
    for f in doc_floors.values():
        _upsert(db, Floor, f["id"], dict(
            id=f["id"], building_id=f["buildingId"], name=f["name"], floor_number=f["floorNumber"],
            elevation_m=f["elevationM"], floor_to_ceiling_height_m=f["floorToCeilingHeightM"],
            footprint=f["footprint"], display_order=f.get("displayOrder", f["floorNumber"]),
            is_active=f.get("isActive", True) is not False))
    for row in db.execute(select(Floor).where(Floor.id.not_in(list(doc_floors) or [""]))).scalars():
        row.is_active = False
    db.flush()


def _apply_zones(db: Session, doc: dict) -> None:
    doc_zones = {z["id"]: z for z in doc.get("zones") or []}
    for z in doc_zones.values():
        _upsert(db, Zone, z["id"], dict(id=z["id"], building_id=z["buildingId"], name=z["name"],
                                        zone_type=z["zoneType"], bounds=z.get("bounds") or [0, 0, 0, 0],
                                        floor_finish=z.get("floorFinish"), description=z.get("description")))
    db.flush()
    for z in doc_zones.values():
        for pl in z.get("productionLines") or []:
            _upsert(db, ProductionLine, pl["id"], dict(id=pl["id"], zone_id=z["id"], name=pl["name"]))
    db.flush()


def _apply_spaces(db: Session, doc: dict) -> None:
    doc_spaces = {s["id"]: s for s in doc.get("spaces") or []}
    for sp in doc_spaces.values():
        r = rect_of(sp["geometry"])
        _upsert(db, Space, sp["id"], dict(
            id=sp["id"], floor_id=sp["floorId"], zone_id=sp.get("zoneId"), name=sp["name"], code=sp["code"],
            space_type=sp["spaceType"], geometry=sp["geometry"],
            area_sq_m=round((r[2] - r[0]) * (r[3] - r[1]), 3) if r else 0.0,
            ceiling_height_m=sp.get("ceilingHeightM"), floor_material=sp.get("floorMaterial"),
            allow_overlap=bool(sp.get("allowOverlap")), is_active=sp.get("isActive", True) is not False))
    for row in db.execute(select(Space).where(Space.id.not_in(list(doc_spaces) or [""]))).scalars():
        row.is_active = False


def _apply_walls(db: Session, doc: dict) -> None:
    doc_walls = all_walls(doc)
    wall_ids = set()
    for w in doc_walls:
        wall_ids.add(w["id"])
        kind = w.get("kind") or ("EXTERIOR" if w in ((doc.get("walls") or {}).get("exterior") or []) else "INTERIOR")
        (ax, az), (bx, bz) = w["from"], w["to"]
        _upsert(db, Wall, w["id"], dict(
            id=w["id"], floor_id=w["floorId"], kind=kind, x0=ax, z0=az, x1=bx, z1=bz, height_m=w["height"],
            thickness_m=w.get("thicknessM") or (0.3 if kind == "EXTERIOR" else 0.15), material=w.get("material"),
            openings=w.get("openings") or [], is_active=w.get("isActive", True) is not False))
    for row in db.execute(select(Wall).where(Wall.id.not_in(list(wall_ids) or [""]))).scalars():
        row.is_active = False


def _apply_elements(db: Session, doc: dict) -> None:
    doc_elements = {e["id"]: e for e in doc.get("structuralElements") or []}
    for e in doc_elements.values():
        _upsert(db, StructuralElement, e["id"], dict(
            id=e["id"], building_id=e["buildingId"], kind=e["kind"], name=e["name"], base_floor_id=e["baseFloorId"],
            serves_floor_ids=list(e.get("servesFloorIds") or []), geometry=e.get("geometry") or {},
            properties=e.get("properties") or {}, is_active=e.get("isActive", True) is not False))
    for row in db.execute(select(StructuralElement).where(
            StructuralElement.id.not_in(list(doc_elements) or [""]))).scalars():
        row.is_active = False
    db.flush()


def _apply_nodes(db: Session, doc: dict) -> None:
    doc_nodes = {n["id"]: n for n in doc.get("navNodes") or []}
    for n in doc_nodes.values():
        p = n["position"]
        _upsert(db, NavNode, n["id"], dict(id=n["id"], x=p["x"], y=p["y"], z=p["z"], zone_id=n.get("zoneId"),
                                           kind=n["kind"], label=n.get("label") or n["id"], floor_id=n.get("floorId"),
                                           space_id=n.get("spaceId"), asset_id=n.get("assetId")))
    db.flush()


def _apply_assets(db: Session, user_id: str, doc: dict) -> None:
    now = utcnow()
    elevations = {f["id"]: float(f.get("elevationM") or 0) for f in doc.get("floors") or []}
    for p in doc.get("assetPlacements") or []:
        row = _upsert_asset(db, p, elevations.get(p.get("floorId"), 0.0), now, user_id)
        db.flush()
        _sync_aliases(db, row, p)
        _sync_sops(db, row, p)
    db.flush()


def _upsert_asset(db: Session, p: dict, elevation: float, now: datetime, user_id: str) -> Asset:
    pos = p["position"]
    view = p.get("viewPosition") or default_view_position(p, elevation)
    retired = (p.get("lifecycleStatus") or "ACTIVE") == "RETIRED"
    row = db.get(Asset, p["assetId"])
    values = dict(
        asset_id=p["assetId"], display_name=p["name"], equipment_type=p["equipmentType"], zone_id=p["zoneId"],
        production_line_id=p.get("productionLineId"), description=p.get("description"),
        make_model=p.get("makeModel"), pos_x=pos["x"], pos_y=pos["y"], pos_z=pos["z"],
        rot_y=p.get("rotationYDeg") or 0, footprint=p["footprint"], model_key=p["modelKey"],
        interaction_radius=p.get("interactionRadius") or 3.0, nav_node_id=p["navNodeId"],
        view_x=view["x"], view_y=view["y"], view_z=view["z"], floor_id=p.get("floorId"),
        space_id=p.get("spaceId"), lifecycle_status="RETIRED" if retired else "ACTIVE",
        allow_overlap=bool(p.get("allowOverlap")))
    if row is None:
        row = Asset(status="OPERATIONAL", rot_x=0, rot_z=0, **values)
        db.add(row)
    else:
        for k, v in values.items():
            setattr(row, k, v)
    if retired and row.retired_at is None:
        row.retired_at, row.retired_by = now, user_id
    elif not retired:
        row.retired_at, row.retired_by = None, None
    return row


def _sync_aliases(db: Session, row: Asset, p: dict) -> None:
    want_aliases = [(a.get("alias"), a.get("languageCode"), a.get("aliasType") or "NICKNAME")
                    for a in p.get("aliases") or [] if a.get("alias")]
    if [(a.alias, a.language_code, a.alias_type) for a in row.aliases] != want_aliases:
        row.aliases.clear()
        db.flush()
        for al, lang, typ in want_aliases:
            row.aliases.append(AssetAlias(alias=al, alias_norm=normalize(al), language_code=lang, alias_type=typ))


def _sync_sops(db: Session, row: Asset, p: dict) -> None:
    want_sops = sorted(set(p.get("sopCodes") or []))
    if sorted(l.sop_code for l in row.sop_links) != want_sops:
        row.sop_links.clear()
        db.flush()
        for code in want_sops:
            row.sop_links.append(AssetSopLink(sop_code=code))


def _replace_edges(db: Session, doc: dict) -> None:
    """Edges have no history, so they are replaced wholesale."""
    db.execute(delete(NavEdge))
    seen = set()
    for e in doc.get("navEdges") or []:
        key = (e["from"], e["to"])
        if key in seen:
            continue
        seen.add(key)
        db.add(NavEdge(from_node_id=e["from"], to_node_id=e["to"], bidirectional=e.get("bidirectional", True),
                       restricted=bool(e.get("restricted")), edge_type=e.get("type") or "WALK", cost_m=e.get("costM"),
                       structural_element_id=e.get("structuralElementId"),
                       required_permission=e.get("requiredPermission"), metadata_=e.get("metadata") or {}))
    db.flush()


def _prune_unreferenced(db: Session, doc: dict) -> None:
    """Route nodes, production lines and zones have no archived state: delete those nothing refers to."""
    doc_nodes = {n["id"] for n in doc.get("navNodes") or []}
    doc_zones = {z["id"] for z in doc.get("zones") or []}
    line_ids = {pl["id"] for z in doc.get("zones") or [] for pl in z.get("productionLines") or []}
    referenced = set(db.execute(select(Asset.nav_node_id)).scalars())
    stale = [nid for nid in db.execute(select(NavNode.id)).scalars() if nid not in doc_nodes and nid not in referenced]
    if stale:
        db.execute(delete(NavNode).where(NavNode.id.in_(stale)))
    for lid in set(db.execute(select(ProductionLine.id)).scalars()) - line_ids:
        if not db.execute(select(Asset.asset_id).where(Asset.production_line_id == lid).limit(1)).first():
            db.execute(delete(ProductionLine).where(ProductionLine.id == lid))
    for zid in set(db.execute(select(Zone.id)).scalars()) - doc_zones:
        used = any(db.execute(select(m).where(col == zid).limit(1)).first() for m, col in (
            (Space.id, Space.zone_id), (Asset.asset_id, Asset.zone_id), (NavNode.id, NavNode.zone_id),
            (ProductionLine.id, ProductionLine.zone_id)))
        if not used:
            db.execute(delete(Zone).where(Zone.id == zid))
    db.flush()
