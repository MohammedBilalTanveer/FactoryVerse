from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.errors import validation
from app.core.security import get_principal
from app.db import read_cache
from app.db.session import get_db
from app.models import Site
from app.services import maintenance, navigation, telemetry
from app.services import serializers as ser
from app.services.assets import filter_assets, get_asset, resolve

router = APIRouter(prefix="/api", tags=["assets"], dependencies=[Depends(get_principal)])

WINDOWS = {"1h": 1, "6h": 6, "24h": 24}


@router.get("/assets")
def list_assets(query: str | None = None, zoneId: str | None = None, status: str | None = None,
                floorId: str | None = None, spaceId: str | None = None, includeRetired: bool = False,
                db: Session = Depends(get_db)):
    if not (query or zoneId or status or floorId or spaceId or includeRetired):
        return all_assets_payload(db)  # what every client loads on start-up: served from the read cache
    return ser.assets_dicts(db, filter_assets(db, query, zoneId, status, floorId, spaceId, includeRetired))


def all_assets_payload(db: Session) -> list[dict]:
    """GET /api/assets without filters (role-independent), cached until the next write (app/db/read_cache.py)."""
    return read_cache.get_or_compute("assets", lambda: ser.assets_dicts(db, filter_assets(db, None, None, None)))


@router.get("/assets/resolve")
def resolve_asset(q: str = Query(..., min_length=1, max_length=500), db: Session = Depends(get_db)):
    r = resolve(db, q)
    wos = ser.open_work_orders_by_asset(db)
    chosen = r["chosen"]
    return {
        "status": r["status"],
        "asset": ser.asset_dict(chosen.asset, wos.get(chosen.asset.asset_id)) if chosen else None,
        "candidates": [{"asset": ser.asset_dict(c.asset, wos.get(c.asset.asset_id)), "score": c.score,
                        "matchedOn": c.matched_on} for c in r["candidates"]],
    }


@router.get("/telemetry/latest")
def telemetry_latest(db: Session = Depends(get_db)):
    from sqlalchemy import select

    from app.models import Asset

    latest = telemetry.latest_metrics(db)
    rows = db.execute(select(Asset.asset_id, Asset.status).order_by(Asset.asset_id)).all()
    return [{"assetId": aid, "status": st, "metrics": latest.get(aid, [])} for aid, st in rows]


@router.get("/assets/{asset_id}")
def asset_detail(asset_id: str, db: Session = Depends(get_db)):
    a = get_asset(db, asset_id)
    base = ser.asset_dict(a, ser.open_work_orders_by_asset(db, [a.asset_id]).get(a.asset_id))
    b = a.zone.building
    site = db.get(Site, b.site_id)
    base["hierarchy"] = {
        "site": {"id": site.id, "name": site.name},
        "building": {"id": b.id, "name": b.name},
        "floor": ({"id": a.floor.id, "name": a.floor.name, "floorNumber": a.floor.floor_number} if a.floor
                  else {"id": b.floor_id, "name": b.floor_name}),
        "space": {"id": a.space.id, "name": a.space.name} if a.space else None,
        "zone": {"id": a.zone.id, "name": a.zone.name},
        "productionLine": {"id": a.production_line.id, "name": a.production_line.name} if a.production_line else None,
    }
    base["latestTelemetry"] = telemetry.latest_metrics(db, [a.asset_id]).get(a.asset_id, [])
    base["telemetrySource"] = "SIMULATED"
    return base


@router.get("/assets/{asset_id}/navigation-target")
def navigation_target(asset_id: str, db: Session = Depends(get_db)):
    return navigation.navigation_target(get_asset(db, asset_id))


@router.get("/assets/{asset_id}/telemetry")
def asset_telemetry(asset_id: str, window: Literal["1h", "6h", "24h"] = "24h", db: Session = Depends(get_db)):
    a = get_asset(db, asset_id)
    if window not in WINDOWS:
        raise validation("window must be 1h, 6h or 24h")
    return {
        "assetId": a.asset_id,
        "source": "SIMULATED",
        "scenario": telemetry.scenario()["id"],
        "latest": telemetry.latest_metrics(db, [a.asset_id]).get(a.asset_id, []),
        "series": telemetry.series(db, a, WINDOWS[window]),
    }


@router.get("/assets/{asset_id}/maintenance-history")
def maintenance_history(asset_id: str, limit: int = Query(10, ge=1, le=200), db: Session = Depends(get_db)):
    a = get_asset(db, asset_id)
    return [ser.maintenance_record_dict(r) for r in maintenance.history(db, a.asset_id, limit)]
