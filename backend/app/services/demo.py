"""Idempotent seeding from data/seed + data/sops, and the deterministic demo reset."""
from __future__ import annotations

import logging
import uuid

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password, verify_password
from app.core.timeutil import parse_dt, utcnow
from app.models import (
    Asset,
    AssetAlias,
    AssetSopLink,
    AssetTelemetry,
    Building,
    FactoryLayoutRevision,
    MaintenanceRecord,
    NavEdge,
    NavNode,
    ProductionLine,
    Site,
    SparePart,
    TelemetryDefinition,
    User,
    Zone,
)
from app.services import events, numbering, telemetry
from app.services.assets import normalize
from app.services.layout import bootstrap as layout_bootstrap
from app.services.audit import write_audit
from app.services.context import ActionContext
from app.services.knowledge import embeddings, ingest
from app.services.seed_data import (
    asset_registry,
    factory_layout,
    maintenance_history_seed,
    spare_parts_seed,
    users_seed,
)

log = logging.getLogger("factoryverse.seed")
USER_NAMESPACE = uuid.UUID("6f1c3c2e-8f3a-4c55-9a51-0f6f0c1d2e3b")


def user_uuid(username: str) -> uuid.UUID:
    """Deterministic ids so tokens/fixtures survive re-seeding."""
    return uuid.uuid5(USER_NAMESPACE, username)


# ───────────── plant ─────────────
def layout_published(db: Session) -> bool:
    """True once the site has a published layout revision: JSON seeds are then bootstrap input only."""
    return db.execute(select(FactoryLayoutRevision.id).where(FactoryLayoutRevision.status == "PUBLISHED")
                      .limit(1)).first() is not None


def seed_plant(db: Session) -> bool:
    """Bootstrap-only: upsert the plant from factory_layout.json unless a published revision exists."""
    if layout_published(db):
        return False
    lay = factory_layout()
    s = lay["site"]
    db.merge(Site(id=s["id"], code=s["code"], name=s["name"], timezone=s["timezone"], description=s.get("description")))
    db.flush()
    for b in lay["buildings"]:
        db.merge(Building(id=b["id"], site_id=s["id"], name=b["name"], footprint=b["footprint"],
                          eave_height=b["eaveHeight"], floor_id=b["floor"]["id"], floor_name=b["floor"]["name"],
                          floor_level=b["floor"]["level"]))
    db.flush()
    for z in lay["zones"]:
        db.merge(Zone(id=z["id"], building_id=z["buildingId"], name=z["name"], zone_type=z["zoneType"],
                      bounds=z["bounds"], floor_finish=z.get("floorFinish"), description=z.get("description")))
    db.flush()
    for z in lay["zones"]:
        for pl in z.get("productionLines", []):
            db.merge(ProductionLine(id=pl["id"], zone_id=z["id"], name=pl["name"]))
    for n in lay["navNodes"]:
        x, y, zc = n["position"]
        db.merge(NavNode(id=n["id"], x=x, y=y, z=zc, zone_id=n.get("zoneId"), kind=n["kind"], label=n["label"]))
    db.flush()
    existing = {(e.from_node_id, e.to_node_id) for e in db.execute(select(NavEdge)).scalars()}
    for a, b in lay["navEdges"]:
        if (a, b) not in existing:
            db.add(NavEdge(from_node_id=a, to_node_id=b, bidirectional=True, restricted=False))
    db.flush()
    return True


def bootstrap_layout(db: Session) -> None:
    """Fill floors/spaces/walls + location columns and publish revision 1 (same code as migration 0002)."""
    conn = db.connection()
    layout_bootstrap.backfill(conn, factory_layout())
    layout_bootstrap.ensure_initial_revision(conn)


def seed_assets(db: Session, *, placement: bool = True) -> None:
    """Telemetry definitions, aliases and SOP links always; asset rows/placement only when `placement`
    (bootstrap, no published layout yet). Assets created or moved by a publish are never overwritten."""
    reg = asset_registry()
    layout_bootstrap.seed_equipment_types(db.connection())
    for eq, defs in reg["telemetryDefinitions"].items():
        if eq.startswith("$"):
            continue
        for i, d in enumerate(defs):
            db.merge(TelemetryDefinition(equipment_type=eq, metric_key=d["metricKey"], label=d["label"], unit=d["unit"],
                                         direction=d["direction"], warn=d["warn"], crit=d["crit"], sort_order=i))
    db.flush()
    telemetry.load_definitions(db, refresh=True)
    for a in reg["assets"]:
        row = db.get(Asset, a["assetId"])
        if not placement:
            if row is None:
                continue
            row.aliases.clear()
            row.sop_links.clear()
            db.flush()
            for al in a.get("aliases", []):
                row.aliases.append(AssetAlias(alias=al["alias"], alias_norm=normalize(al["alias"]),
                                              language_code=al.get("languageCode"), alias_type=al["aliasType"]))
            for code in a.get("sopCodes", []):
                row.sop_links.append(AssetSopLink(sop_code=code))
            continue
        if row is None:
            row = Asset(asset_id=a["assetId"], status=a.get("status", "OPERATIONAL"))
            db.add(row)
        row.display_name = a["name"]
        row.equipment_type = a["equipmentType"]
        row.zone_id = a["zoneId"]
        row.production_line_id = a.get("productionLineId")
        row.description = a.get("description")
        row.make_model = a.get("makeModel")
        row.pos_x, row.pos_y, row.pos_z = a["position"]["x"], a["position"]["y"], a["position"]["z"]
        row.rot_x, row.rot_y, row.rot_z = a["rotation"]["x"], a["rotation"]["y"], a["rotation"]["z"]
        row.footprint = a["footprint"]
        row.model_key = a["modelKey"]
        row.interaction_radius = a["interactionRadius"]
        row.nav_node_id = a["navNodeId"]
        row.view_x, row.view_y, row.view_z = a["viewPosition"]["x"], a["viewPosition"]["y"], a["viewPosition"]["z"]
        row.aliases.clear()
        row.sop_links.clear()
        db.flush()
        for al in a.get("aliases", []):
            row.aliases.append(AssetAlias(alias=al["alias"], alias_norm=normalize(al["alias"]),
                                          language_code=al.get("languageCode"), alias_type=al["aliasType"]))
        for code in a.get("sopCodes", []):
            row.sop_links.append(AssetSopLink(sop_code=code))
    db.flush()


def seed_users(db: Session) -> None:
    password = get_settings().demo_user_password
    if not password:
        log.warning("DEMO_USER_PASSWORD is empty: demo users get an unusable password (demo-login still works)")
    for u in users_seed():
        row = db.execute(select(User).where(User.username == u["username"])).scalar_one_or_none()
        if row is None:
            row = User(id=user_uuid(u["username"]), username=u["username"], password_hash="!")
            db.add(row)
        row.display_name = u["displayName"]
        row.role = u["role"]
        row.is_active = True
        if password and not verify_password(password, row.password_hash):
            row.password_hash = hash_password(password)
        elif not password:
            row.password_hash = "!"
    db.flush()


def seed_maintenance(db: Session, *, replace: bool) -> None:
    if replace:
        db.execute(text("DELETE FROM maintenance_records"))
    have = set(db.execute(select(MaintenanceRecord.record_number)).scalars())
    for r in maintenance_history_seed():
        if r["recordNumber"] in have:
            continue
        db.add(MaintenanceRecord(
            id=uuid.uuid5(USER_NAMESPACE, "mh:" + r["recordNumber"]), record_number=r["recordNumber"],
            asset_id=r["assetId"], fault_category=r["faultCategory"], symptom=r["symptom"],
            action_taken=r["actionTaken"], resolution_notes=r["resolutionNotes"], technician_name=r["technicianName"],
            work_order_number=r.get("workOrderNumber"), occurred_at=parse_dt(r["occurredAt"]),
            closed_at=parse_dt(r.get("closedAt")),
        ))
    db.flush()
    _bump_maintenance_seq(db)


def _bump_maintenance_seq(db: Session) -> None:
    nums = [int(n.split("-")[1]) for n in db.execute(select(MaintenanceRecord.record_number)).scalars()
            if n.startswith("MH-") and n.split("-")[1].isdigit()]
    nxt = (max(nums) if nums else 0) + 1
    cur = db.execute(text("SELECT last_value, is_called FROM maintenance_record_number_seq")).one()
    current_next = cur[0] + 1 if cur[1] else cur[0]
    if current_next < nxt:
        db.execute(text(f"ALTER SEQUENCE maintenance_record_number_seq RESTART WITH {nxt}"))


def seed_parts(db: Session, *, reset_stock: bool) -> None:
    data = spare_parts_seed()
    for p in data["parts"]:
        row = db.get(SparePart, p["partNumber"])
        if row is None:
            row = SparePart(part_number=p["partNumber"], quantity_on_hand=p["quantityOnHand"], quantity_reserved=0)
            db.add(row)
        elif reset_stock:
            row.quantity_reserved = 0
            row.quantity_on_hand = p["quantityOnHand"]
        row.name = p["name"]
        row.description = p.get("description")
        row.unit = p["unit"]
        row.unit_cost = p["unitCost"]
        row.currency = data.get("currency", "INR")
        loc = p["location"]
        row.warehouse, row.rack, row.shelf, row.bin = loc["warehouse"], loc["rack"], loc["shelf"], loc["bin"]
        row.compatible_equipment_types = p["compatibleEquipmentTypes"]
        row.compatible_asset_ids = p["compatibleAssetIds"]
        row.fault_categories = p["faultCategories"]
        row.recommended_quantity = p.get("recommendedQuantity", 1)
        row.approved_alternatives = p.get("approvedAlternatives", [])
        row.reorder_level = p.get("reorderLevel", 1)
    db.flush()


def seed_all(db: Session) -> dict:
    """Idempotent: safe to run repeatedly; never deletes workflow data."""
    bootstrapping = seed_plant(db)
    seed_assets(db, placement=bootstrapping)
    if bootstrapping:
        bootstrap_layout(db)
    seed_users(db)
    seed_maintenance(db, replace=False)
    seed_parts(db, reset_stock=False)
    sop_stats = ingest.ingest_directory(db)
    embedded = embeddings.embed_missing_chunks(db)
    has_telemetry = db.execute(select(func.count()).select_from(AssetTelemetry)).scalar_one() > 0
    if not has_telemetry:
        telemetry.generate_history(db)
    telemetry.refresh_asset_statuses(db, emit_events=False)
    db.commit()
    return {"assets": db.execute(select(func.count()).select_from(Asset)).scalar_one(), "sops": sop_stats,
            "embeddedChunks": embedded, "telemetryGenerated": not has_telemetry}


WORKFLOW_TABLES = ("supervisor_approvals", "inventory_transactions", "work_orders", "fault_reports",
                   "domain_events", "idempotency_keys")


def reset_demo(db: Session, ctx: ActionContext | None) -> dict:
    """Restore scenario `demo-default` exactly: clear workflow data, restore inventory, history and telemetry."""
    scen = telemetry.scenario()["id"]
    with telemetry.telemetry_lock:
        db.execute(text(f"TRUNCATE {', '.join(WORKFLOW_TABLES)} RESTART IDENTITY"))
        numbering.reset_sequences(db)
        seed_maintenance(db, replace=True)
        seed_parts(db, reset_stock=True)
        for a in db.execute(select(Asset)).scalars():
            a.status = "OPERATIONAL"
            a.status_reason = None
        db.flush()
        telemetry.generate_history(db)
        telemetry.refresh_asset_statuses(db, emit_events=False)
        write_audit(db, ctx, "system", "demo", "demo.reset", None, {"scenario": scen})
        events.emit(db, "demo.reset", "system", "demo", None, {"scenario": scen})
        db.commit()
        telemetry.simulator.reset_state()
    return {"status": "reset", "scenario": scen}
