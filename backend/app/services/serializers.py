"""ORM → wire (camelCase) conversion. Every response shape goes through the pydantic schemas so
field names always match API_CONTRACTS §3 / contracts.ts."""
from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.core.enums import TERMINAL_WO_STATUSES
from app.core.security import AGENT_PSEUDO_USER
from app.models import (
    Asset,
    AuditLog,
    FaultReport,
    MaintenanceRecord,
    SparePart,
    SupervisorApproval,
    User,
    WorkOrder,
    Zone,
)

STATUS_PRIORITY = {"IN_PROGRESS": 0, "CREATED": 1, "APPROVED": 2, "PENDING_SUPERVISOR_APPROVAL": 3,
                   "AWAITING_WORKER_CONFIRMATION": 4, "DRAFT": 5}


def user_out(u: User | None) -> S.UserOut | None:
    if u is None:
        return None
    return S.UserOut(id=str(u.id), username=u.username, display_name=u.display_name, role=u.role)


def user_dict(u: User | None) -> dict | None:
    out = user_out(u)
    return out.dump() if out else None


def agent_user_dict() -> dict:
    return dict(AGENT_PSEUDO_USER)


# ───────────── assets / zones ─────────────
def open_work_orders_by_asset(db: Session, asset_ids: list[str] | None = None) -> dict[str, list[WorkOrder]]:
    q = select(WorkOrder).where(WorkOrder.status.not_in(TERMINAL_WO_STATUSES))
    if asset_ids is not None:
        q = q.where(WorkOrder.asset_id.in_(asset_ids))
    out: dict[str, list[WorkOrder]] = {}
    for wo in db.execute(q).scalars():
        out.setdefault(wo.asset_id, []).append(wo)
    return out


def badge(wo: WorkOrder) -> S.WorkOrderBadge:
    return S.WorkOrderBadge(work_order_id=str(wo.id), request_number=wo.request_number,
                            work_order_number=wo.work_order_number, status=wo.status, priority=wo.priority)


def _active(wos: list[WorkOrder]) -> WorkOrder | None:
    if not wos:
        return None
    return sorted(wos, key=lambda w: (STATUS_PRIORITY.get(w.status, 9), -w.updated_at.timestamp()))[0]


def asset_model(a: Asset, open_wos: list[WorkOrder] | None = None) -> S.AssetOut:
    open_wos = open_wos or []
    active = _active(open_wos)
    return S.AssetOut(
        asset_id=a.asset_id, name=a.display_name, equipment_type=a.equipment_type, zone_id=a.zone_id,
        zone_name=a.zone.name if a.zone else a.zone_id, production_line_id=a.production_line_id,
        description=a.description, make_model=a.make_model,
        position=S.Vec3(x=a.pos_x, y=a.pos_y, z=a.pos_z), rotation=S.Vec3(x=a.rot_x, y=a.rot_y, z=a.rot_z),
        footprint=S.Footprint(**a.footprint), model_key=a.model_key, interaction_radius=a.interaction_radius,
        nav_node_id=a.nav_node_id, view_position=S.Vec3(x=a.view_x, y=a.view_y, z=a.view_z), status=a.status,
        open_work_order_count=len(open_wos), active_work_order=badge(active) if active else None,
        aliases=[S.AssetAliasOut(alias=al.alias, language_code=al.language_code, alias_type=al.alias_type)
                 for al in a.aliases],
        sop_codes=[l.sop_code for l in a.sop_links],
        building_id=a.zone.building_id if a.zone else None, floor_id=a.floor_id, space_id=a.space_id,
        lifecycle_status=a.lifecycle_status or "ACTIVE", location=asset_location(a),
    )


def asset_location(a: Asset) -> S.AssetLocation:
    b = a.zone.building if a.zone else None
    return S.AssetLocation(
        building_id=b.id if b else None, building_name=b.name if b else None,
        floor_id=a.floor_id, floor_name=a.floor.name if a.floor else None,
        floor_number=a.floor.floor_number if a.floor else None,
        space_id=a.space_id, space_name=a.space.name if a.space else None,
        zone_id=a.zone_id, zone_name=a.zone.name if a.zone else a.zone_id,
    )


def asset_dict(a: Asset, open_wos: list[WorkOrder] | None = None) -> dict:
    return asset_model(a, open_wos).dump()


def assets_dicts(db: Session, assets: list[Asset]) -> list[dict]:
    wos = open_work_orders_by_asset(db, [a.asset_id for a in assets])
    return [asset_dict(a, wos.get(a.asset_id)) for a in assets]


def zone_dict(z: Zone, assets: list[Asset]) -> dict:
    summary = S.StatusSummary()
    for a in assets:
        setattr(summary, a.status, getattr(summary, a.status) + 1)
    return S.ZoneOut(
        id=z.id, name=z.name, building_id=z.building_id, zone_type=z.zone_type, bounds=z.bounds,
        floor_finish=z.floor_finish, production_lines=[S.IdName(id=p.id, name=p.name) for p in z.production_lines],
        description=z.description, asset_ids=[a.asset_id for a in assets], status_summary=summary,
    ).dump()


# ───────────── inventory ─────────────
def stock_status(p: SparePart) -> str:
    available = p.quantity_on_hand - p.quantity_reserved
    if available <= 0:
        return "OUT_OF_STOCK"
    if available <= p.reorder_level:
        return "LOW"
    return "IN_STOCK"


def part_dict(p: SparePart) -> dict:
    return S.SparePartOut(
        part_number=p.part_number, name=p.name, description=p.description, quantity_on_hand=p.quantity_on_hand,
        quantity_reserved=p.quantity_reserved, quantity_available=max(0, p.quantity_on_hand - p.quantity_reserved),
        unit=p.unit, unit_cost=float(p.unit_cost), currency=p.currency,
        location=S.PartLocation(warehouse=p.warehouse, rack=p.rack, shelf=p.shelf, bin=p.bin,
                                label=f"{p.rack}-{p.shelf}-{p.bin}"),
        compatible_equipment_types=list(p.compatible_equipment_types or []),
        compatible_asset_ids=list(p.compatible_asset_ids or []), fault_categories=list(p.fault_categories or []),
        approved_alternatives=list(p.approved_alternatives or []), stock_status=stock_status(p),
    ).dump()


# ───────────── fault reports ─────────────
def fault_report_dict(fr: FaultReport) -> dict:
    return S.FaultReportOut(
        id=str(fr.id), report_number=fr.report_number, asset_id=fr.asset_id, asset_name=fr.asset.display_name,
        reported_by=user_out(fr.reported_by), symptom=fr.symptom, fault_category=fr.fault_category,
        severity_hint=fr.severity_hint, source_language=fr.source_language, channel=fr.channel,
        session_id=fr.session_id, status=fr.status,
        duplicate_of_id=str(fr.duplicate_of_id) if fr.duplicate_of_id else None, created_at=fr.created_at,
    ).dump()


# ───────────── work orders ─────────────
def _required_parts(db: Session, stored: list[dict], prefetched: dict | None = None) -> list[S.RequiredPartOut]:
    numbers = [p["partNumber"] for p in stored]
    if prefetched is not None:
        parts = prefetched
    else:
        parts = {p.part_number: p for p in db.execute(select(SparePart).where(SparePart.part_number.in_(numbers))).scalars()} if numbers else {}
    out = []
    for p in stored:
        sp = parts.get(p["partNumber"])
        out.append(S.RequiredPartOut(
            part_number=p["partNumber"], name=sp.name if sp else p.get("name", p["partNumber"]),
            quantity=int(p["quantity"]),
            quantity_available=max(0, sp.quantity_on_hand - sp.quantity_reserved) if sp else 0,
            stock_status=stock_status(sp) if sp else "OUT_OF_STOCK",
            unit_cost=float(sp.unit_cost) if sp else float(p.get("unitCost", 0)),
        ))
    return out


def work_order_dicts(db: Session, wos: list[WorkOrder]) -> list[dict]:
    """List form of `work_order_dict`: the spare parts of all rows are read with one query."""
    numbers = {p["partNumber"] for w in wos for p in (w.required_parts or [])}
    parts = ({p.part_number: p for p in db.execute(select(SparePart).where(SparePart.part_number.in_(numbers))).scalars()}
             if numbers else {})
    return [work_order_dict(db, w, parts=parts) for w in wos]


def work_order_dict(db: Session, wo: WorkOrder, *, token: str | None = None, parts: dict | None = None) -> dict:
    ev = wo.evidence or {}
    model = S.WorkOrderOut(
        id=str(wo.id), request_number=wo.request_number, work_order_number=wo.work_order_number, status=wo.status,
        asset_id=wo.asset_id, asset_name=wo.asset.display_name, zone_id=wo.asset.zone_id,
        fault_report_id=str(wo.fault_report_id) if wo.fault_report_id else None, fault_category=wo.fault_category,
        symptom=wo.symptom, diagnosis_note=wo.diagnosis_note, proposed_action=wo.proposed_action,
        action_type=wo.action_type, priority=wo.priority, priority_reasons=list(wo.priority_reasons or []),
        requires_supervisor_approval=wo.requires_supervisor_approval,
        approval_reasons=list(wo.approval_reasons or []),
        sop_references=[S.SopReferenceIO(**r) for r in (wo.sop_references or [])],
        required_parts=_required_parts(db, wo.required_parts or [], parts),
        evidence=S.EvidenceOut(
            telemetry=ev.get("telemetry", []), history_summary=ev.get("historySummary"),
            repeat_incident=bool(ev.get("repeatIncident", False)), citations=ev.get("citations", []),
        ),
        assigned_team=wo.assigned_team, source_language=wo.source_language, session_id=wo.session_id,
        created_by=user_out(wo.created_by), confirmed_by=user_out(wo.confirmed_by), confirmed_at=wo.confirmed_at,
        confirmation_method=wo.confirmation_method, approved_by=user_out(wo.approved_by), approved_at=wo.approved_at,
        rejected_by=user_out(wo.rejected_by), rejection_reason=wo.rejection_reason,
        cancelled_reason=wo.cancelled_reason,
        superseded_by_id=str(wo.superseded_by_id) if wo.superseded_by_id else None,
        supersedes_id=str(wo.supersedes_id) if wo.supersedes_id else None,
        confirmation_token=token, confirmation_expires_at=wo.confirmation_expires_at,
        created_at=wo.created_at, updated_at=wo.updated_at, committed_at=wo.committed_at, version=wo.version,
    )
    d = model.dump()
    if token is None:
        d.pop("confirmationToken", None)
    return d


def approval_dict(a: SupervisorApproval, *, with_badge: bool = False) -> dict:
    d = S.ApprovalOut(
        id=str(a.id), work_order_id=str(a.work_order_id), approver=user_out(a.approver), decision=a.decision,
        reason=a.reason, created_at=a.created_at, work_order=badge(a.work_order) if with_badge else None,
    ).dump()
    if not with_badge:
        d.pop("workOrder", None)
    return d


def audit_dict(a: AuditLog) -> dict:
    actor = user_out(a.actor)
    if actor is None and a.actor_role == "AGENT":
        actor = S.UserOut(**{"id": AGENT_PSEUDO_USER["id"], "username": AGENT_PSEUDO_USER["username"],
                             "display_name": AGENT_PSEUDO_USER["displayName"], "role": "AGENT"})
    return S.AuditEntryOut(
        id=str(a.id), actor=actor, actor_role=a.actor_role, entity_type=a.entity_type, entity_id=a.entity_id,
        action=a.action, request_id=a.request_id, idempotency_key=a.idempotency_key, before=a.before,
        after=a.after, created_at=a.created_at,
    ).dump()


def maintenance_record_dict(r: MaintenanceRecord) -> dict:
    return S.MaintenanceRecordOut(
        id=str(r.id), record_number=r.record_number, asset_id=r.asset_id, fault_category=r.fault_category,
        symptom=r.symptom, action_taken=r.action_taken, resolution_notes=r.resolution_notes,
        technician_name=r.technician_name, work_order_number=r.work_order_number, occurred_at=r.occurred_at,
        closed_at=r.closed_at,
    ).dump()


def strip_private(d: dict[str, Any]) -> dict[str, Any]:
    d = dict(d)
    d.pop("confirmationToken", None)
    return d
