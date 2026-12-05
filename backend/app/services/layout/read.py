"""Read side of the configurable layout: current revision, v2 layout document, floors, spaces, catalogue."""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import not_found
from app.core.timeutil import iso_z
from app.models import Asset, Building, EquipmentType, FactoryLayoutRevision, Floor, Site, Space, User
from app.services.layout.document import build_document

# Model keys the 3-D renderer has dedicated models for (frontend scene registry; anything else renders a
# generic labelled box → MODEL_KEY_UNSUPPORTED warning). Keep in sync with the 3-D session's registry.
SUPPORTED_MODEL_KEYS = ("cnc_vertical_machining_centre", "cnc_turning_centre", "hydraulic_press_h_frame",
                        "belt_conveyor_line", "robotic_welding_cell", "rotary_screw_compressor",
                        "palletising_robot_cell", "bridge_cmm", "electric_reach_truck")


def site(db: Session) -> Site | None:
    return db.execute(select(Site).order_by(Site.id).limit(1)).scalar_one_or_none()


def current_revision(db: Session, site_id: str | None = None) -> FactoryLayoutRevision | None:
    q = select(FactoryLayoutRevision).where(FactoryLayoutRevision.status == "PUBLISHED",
                                            FactoryLayoutRevision.is_current.is_(True))
    if site_id:
        q = q.where(FactoryLayoutRevision.site_id == site_id)
    return db.execute(q.limit(1)).scalar_one_or_none()


def revision_meta(r: FactoryLayoutRevision | None) -> dict | None:
    if r is None:
        return None
    return {"id": str(r.id), "number": r.revision_number, "status": r.status, "publishedAt": iso_z(r.published_at),
            "basedOnRevisionId": str(r.based_on_revision_id) if r.based_on_revision_id else None}


def live_document(db: Session, *, for_clients: bool = True) -> dict | None:
    """LayoutDocument from the live tables. for_clients: active objects only, no restricted edges/placements."""
    rev = current_revision(db)
    return build_document(db.connection(), rev.site_id if rev else None, revision=revision_meta(rev),
                          active_only=for_clients, include_placements=not for_clients,
                          include_restricted_edges=not for_clients)


def versions(db: Session) -> list[dict]:
    rows = db.execute(select(FactoryLayoutRevision).where(FactoryLayoutRevision.status != "DRAFT")
                      .order_by(FactoryLayoutRevision.revision_number.desc())).scalars().all()
    users = {u.id: u for u in db.execute(select(User).where(User.id.in_(
        [r.published_by for r in rows if r.published_by]))).scalars()}
    out = []
    for r in rows:
        u = users.get(r.published_by)
        out.append({"id": str(r.id), "number": r.revision_number, "status": r.status, "isCurrent": r.is_current,
                    "publishedAt": iso_z(r.published_at),
                    "publishedBy": {"id": str(u.id), "displayName": u.display_name, "role": u.role} if u else None,
                    "changeSummary": r.change_summary,
                    "basedOnRevisionId": str(r.based_on_revision_id) if r.based_on_revision_id else None})
    return out


# ───────────── floors / spaces / catalogue ─────────────
def floor_dict(f: Floor) -> dict:
    return {"id": f.id, "buildingId": f.building_id, "name": f.name, "floorNumber": f.floor_number,
            "elevationM": f.elevation_m, "floorToCeilingHeightM": f.floor_to_ceiling_height_m,
            "footprint": f.footprint, "displayOrder": f.display_order, "isActive": f.is_active}


def space_dict(s: Space) -> dict:
    return {"id": s.id, "floorId": s.floor_id, "zoneId": s.zone_id, "name": s.name, "code": s.code,
            "spaceType": s.space_type, "geometry": s.geometry, "areaSqM": s.area_sq_m,
            "ceilingHeightM": s.ceiling_height_m, "floorMaterial": s.floor_material,
            "allowOverlap": s.allow_overlap, "isActive": s.is_active}


def _asset_counts(db: Session, col) -> dict[str, int]:
    rows = db.execute(select(col, func.count()).where(Asset.lifecycle_status != "RETIRED").group_by(col)).all()
    return {k: n for k, n in rows if k}


def list_floors(db: Session, building_id: str | None) -> list[dict]:
    q = select(Floor).where(Floor.is_active.is_(True)).order_by(Floor.building_id, Floor.display_order,
                                                                  Floor.floor_number)
    if building_id:
        q = q.where(Floor.building_id == building_id)
    counts = _asset_counts(db, Asset.floor_id)
    return [{**floor_dict(f), "assetCount": counts.get(f.id, 0)} for f in db.execute(q).scalars()]


def get_floor(db: Session, floor_id: str) -> dict:
    f = db.get(Floor, floor_id)
    if f is None:
        raise not_found("NOT_FOUND", f"Floor {floor_id} does not exist.", floorId=floor_id)
    counts = _asset_counts(db, Asset.space_id)
    spaces = db.execute(select(Space).where(Space.floor_id == f.id, Space.is_active.is_(True))
                        .order_by(Space.code)).scalars().all()
    b = db.get(Building, f.building_id)
    return {**floor_dict(f), "buildingName": b.name if b else None,
            "assetCount": _asset_counts(db, Asset.floor_id).get(f.id, 0),
            "spaces": [{**space_dict(s), "assetCount": counts.get(s.id, 0)} for s in spaces]}


def list_spaces(db: Session, floor_id: str | None, zone_id: str | None) -> list[dict]:
    q = select(Space).where(Space.is_active.is_(True)).order_by(Space.floor_id, Space.code)
    if floor_id:
        q = q.where(Space.floor_id == floor_id)
    if zone_id:
        q = q.where(Space.zone_id == zone_id)
    counts = _asset_counts(db, Asset.space_id)
    return [{**space_dict(s), "assetCount": counts.get(s.id, 0)} for s in db.execute(q).scalars()]


def get_space(db: Session, space_id: str) -> Space:
    s = db.get(Space, space_id)
    if s is None:
        raise not_found("NOT_FOUND", f"Space {space_id} does not exist.", spaceId=space_id)
    return s


def equipment_types(db: Session) -> dict:
    rows = db.execute(select(EquipmentType).order_by(EquipmentType.code)).scalars().all()
    return {"equipmentTypes": [{"code": e.code, "label": e.label, "defaultModelKey": e.default_model_key,
                                "defaultFootprint": e.default_footprint, "telemetryProfile": e.telemetry_profile,
                                "modelKeySupported": e.default_model_key in SUPPORTED_MODEL_KEYS} for e in rows],
            "supportedModelKeys": list(SUPPORTED_MODEL_KEYS)}
