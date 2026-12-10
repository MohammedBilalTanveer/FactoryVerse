from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.errors import not_found
from app.core.permissions import require_permission
from app.core.security import Principal, get_principal
from app.db import read_cache
from app.db.session import get_db
from app.models import Zone
from app.services import navigation
from app.services import serializers as ser
from app.services.assets import load_assets
from app.services.layout import read as layout_read

router = APIRouter(prefix="/api", tags=["factory"], dependencies=[Depends(get_principal)])


def _zones(db: Session, order: list[str] | None = None) -> list[dict]:
    assets = load_assets(db)
    zones = db.execute(select(Zone).options(selectinload(Zone.production_lines)).order_by(Zone.id)).scalars().all()
    if order is None:
        doc_site = layout_read.site(db)
        order = ((doc_site.settings or {}).get("order") or {}).get("zones") if doc_site else None
    pos = {z: i for i, z in enumerate(order or [])}
    zones = sorted(zones, key=lambda z: (pos.get(z.id, len(pos)), z.id))
    return [ser.zone_dict(z, [a for a in assets if a.zone_id == z.id]) for z in zones]


@router.get("/factory/layout")
def layout(response: Response, db: Session = Depends(get_db)):
    """LayoutDocument v2 built only from the live tables (current published revision)."""
    doc = layout_payload(db)
    if doc is None:
        raise not_found("NOT_FOUND", "No factory layout has been configured.")
    if doc["revision"]:
        response.headers["ETag"] = f'"r{doc["revision"]["number"]}"'
    return doc


def layout_payload(db: Session) -> dict | None:
    """The client layout document (role-independent), cached until the next write (app/db/read_cache.py)."""

    def build() -> dict | None:
        doc = layout_read.live_document(db)
        if doc is not None:
            doc["zones"] = _zones(db, [z["id"] for z in doc["zones"]])
        return doc

    return read_cache.get_or_compute("layout", build)


@router.get("/factory/layout/versions")
def layout_versions(db: Session = Depends(get_db), _: Principal = Depends(require_permission("viewLayoutHistory"))):
    return layout_read.versions(db)


@router.get("/zones")
def zones(db: Session = Depends(get_db)):
    return _zones(db)


@router.get("/zones/{zone_id}")
def zone(zone_id: str, db: Session = Depends(get_db)):
    z = db.get(Zone, zone_id)
    if z is None:
        raise not_found("NOT_FOUND", f"Zone {zone_id} does not exist.", zoneId=zone_id)
    assets = [a for a in load_assets(db) if a.zone_id == z.id]
    out = ser.zone_dict(z, assets)
    out["assets"] = ser.assets_dicts(db, assets)
    return out


@router.get("/floors")
def floors(buildingId: str | None = None, db: Session = Depends(get_db)):
    return layout_read.list_floors(db, buildingId)


@router.get("/floors/{floor_id}")
def floor(floor_id: str, db: Session = Depends(get_db)):
    return layout_read.get_floor(db, floor_id)


@router.get("/spaces")
def spaces(floorId: str | None = None, zoneId: str | None = None, db: Session = Depends(get_db)):
    return layout_read.list_spaces(db, floorId, zoneId)


@router.get("/spaces/{space_id}")
def space(space_id: str, db: Session = Depends(get_db)):
    s = layout_read.get_space(db, space_id)
    assets = [a for a in load_assets(db) if a.space_id == s.id]
    return {**layout_read.space_dict(s), "assetCount": len(assets), "assets": ser.assets_dicts(db, assets)}


@router.get("/equipment-types")
def equipment_types(db: Session = Depends(get_db)):
    return layout_read.equipment_types(db)


@router.get("/navigation/route")
def route(fromNodeId: str | None = Query(None), toAssetId: str | None = Query(None),
          toZoneId: str | None = Query(None), toNodeId: str | None = Query(None),
          toSpaceId: str | None = Query(None), avoid: list[str] | None = Query(None),
          prefer: str | None = Query(None), db: Session = Depends(get_db),
          principal: Principal = Depends(get_principal)):
    # avoid may be repeated (?avoid=STAIRS&avoid=ELEVATOR) or comma separated
    avoid_set = {x.strip().upper() for v in (avoid or []) for x in v.split(",") if x.strip()}
    return navigation.route(db, fromNodeId, toAssetId, toZoneId, toNodeId, to_space_id=toSpaceId,
                            avoid=avoid_set, prefer=prefer.upper() if prefer else None, principal=principal)
