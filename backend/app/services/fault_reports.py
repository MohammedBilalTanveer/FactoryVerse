"""Fault reports with duplicate detection (OPEN report, same asset + category, within duplicateWindowHours)."""
from __future__ import annotations

import re
import uuid
from datetime import timedelta

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app import schemas as S
from app.core.enums import TERMINAL_WO_STATUSES
from app.core.timeutil import utcnow
from app.models import FaultReport, WorkOrder
from app.services import events, numbering
from app.services import serializers as ser
from app.services.assets import get_asset
from app.services.audit import write_audit
from app.services.context import ActionContext
from app.services.seed_data import approval_rules

# Deterministic keyword classifier used only when the caller omits faultCategory.
CATEGORY_KEYWORDS = [
    ("VIBRATION", ["vibrat", "shak", "chatter", "wobbl", "kampan", "alugaat", "thartharah"]),
    ("OVERHEATING", ["overheat", "hot", "heat", "temperatur", "bisi", "garam", "garmi", "burning smell"]),
    ("LEAK", ["leak", "drip", "sorik", "tapak", "oil on floor", "weep"]),
    ("PRESSURE", ["pressure", "dabaav", "otthada", "fluctuat", "psi", "bar "]),
    ("STOPPAGE", ["stop", "stuck", "jam", "tripp", "not running", "nintid", "ruk gay", "band ho"]),
    ("ELECTRICAL", ["electric", "spark", "power", "short circuit", "shock", "battery", "current"]),
    ("NOISE", ["noise", "noisy", "sound", "squeal", "knock", "grind", "rattl", "shabda", "sadde", "awaaz"]),
    ("QUALITY_DEFECT", ["defect", "porosity", "quality", "dimension", "out of tolerance", "reject", "scratch"]),
]


def infer_category(symptom: str) -> str:
    s = symptom.lower()
    for cat, keys in CATEGORY_KEYWORDS:
        if any(re.search(rf"\b{re.escape(k)}", s) for k in keys):
            return cat
    return "OTHER"


def create(db: Session, ctx: ActionContext, body: S.FaultReportIn) -> tuple[FaultReport, FaultReport | None, list[WorkOrder]]:
    user = ctx.principal.require_user()
    asset = get_asset(db, body.asset_id)
    category = body.fault_category or infer_category(body.symptom)
    window = int(approval_rules().get("duplicateWindowHours", 72))
    since = utcnow() - timedelta(hours=window)
    # serialise concurrent reports for the same asset: lock the asset row
    db.execute(select(type(asset)).where(type(asset).asset_id == asset.asset_id).with_for_update())
    dup = db.execute(
        select(FaultReport).where(FaultReport.asset_id == asset.asset_id, FaultReport.fault_category == category,
                                  FaultReport.status == "OPEN", FaultReport.created_at >= since)
        .order_by(FaultReport.created_at.asc()).limit(1)
    ).scalar_one_or_none()
    now = utcnow()
    fr = FaultReport(
        id=uuid.uuid4(), report_number=numbering.fault_report_number(db), asset_id=asset.asset_id,
        reported_by_id=user.id, symptom=body.symptom, fault_category=category, severity_hint=body.severity_hint,
        source_language=body.source_language, channel=body.channel, session_id=body.session_id,
        status="DUPLICATE" if dup else "OPEN", duplicate_of_id=dup.id if dup else None, created_at=now, updated_at=now,
    )
    db.add(fr)
    db.flush()
    db.refresh(fr)
    write_audit(db, ctx, "fault_report", str(fr.id), "fault_report.created", None,
                {"reportNumber": fr.report_number, "status": fr.status, "assetId": fr.asset_id,
                 "faultCategory": category, "duplicateOfId": str(dup.id) if dup else None})
    events.emit(db, "fault_report.created", "fault_report", str(fr.id), asset.asset_id,
                {"faultReport": ser.fault_report_dict(fr)})
    open_wos = list(db.execute(
        select(WorkOrder).where(WorkOrder.asset_id == asset.asset_id, WorkOrder.status.not_in(TERMINAL_WO_STATUSES))
        .order_by(WorkOrder.created_at)
    ).scalars())
    return fr, dup, open_wos


def unresolved_clause():
    """Canonical SQL definition of an unresolved fault report (single source for lists, summaries and voice).

    * OPEN is unresolved.
    * LINKED is unresolved unless it has linked work orders and every one of them is terminal
      (COMPLETED / REJECTED / CANCELLED / SUPERSEDED). A LINKED report with no work order row is kept visible.
    * DUPLICATE, CANCELLED and CLOSED are resolved.
    """
    has_wo = exists().where(WorkOrder.fault_report_id == FaultReport.id)
    has_active_wo = exists().where(WorkOrder.fault_report_id == FaultReport.id, WorkOrder.status.not_in(TERMINAL_WO_STATUSES))
    return or_(FaultReport.status == "OPEN", and_(FaultReport.status == "LINKED", or_(~has_wo, has_active_wo)))


def _filters(q, asset_id: str | None, status: str | None, unresolved: bool | None):
    if asset_id:
        q = q.where(FaultReport.asset_id == asset_id)
    if status:
        q = q.where(FaultReport.status == status.upper())
    if unresolved is True:
        q = q.where(unresolved_clause())
    elif unresolved is False:
        q = q.where(~unresolved_clause())
    return q


def list_reports(db: Session, asset_id: str | None, status: str | None, limit: int, offset: int,
                 unresolved: bool | None = None) -> list[FaultReport]:
    q = _filters(select(FaultReport).options(joinedload(FaultReport.asset), joinedload(FaultReport.reported_by)),
                 asset_id, status, unresolved)
    return list(db.execute(q.order_by(FaultReport.created_at.desc()).limit(limit).offset(offset)).scalars())


def summary(db: Session, asset_id: str | None = None, status: str | None = None, unresolved: bool | None = None) -> dict:
    """Authoritative counts for the given filters (computed in SQL, never by a model)."""
    base = _filters(select(FaultReport.id), asset_id, status, unresolved).subquery()
    ids = select(base.c.id)
    rows = dict(db.execute(select(FaultReport.status, func.count()).where(FaultReport.id.in_(ids)).group_by(FaultReport.status)).all())
    total = sum(rows.values())
    unresolved_n = db.execute(select(func.count()).select_from(FaultReport).where(FaultReport.id.in_(ids), unresolved_clause())).scalar_one()
    linked_active = db.execute(
        select(func.count()).select_from(FaultReport).where(
            FaultReport.id.in_(ids), FaultReport.status == "LINKED", unresolved_clause())
    ).scalar_one()
    top = db.execute(
        select(FaultReport.asset_id, func.count().label("n")).where(FaultReport.id.in_(ids), unresolved_clause())
        .group_by(FaultReport.asset_id).order_by(func.count().desc(), FaultReport.asset_id).limit(5)
    ).all()
    names = {}
    if top:
        from app.models import Asset
        names = dict(db.execute(select(Asset.asset_id, Asset.display_name).where(Asset.asset_id.in_([a for a, _ in top]))).all())
    oldest = db.execute(
        select(FaultReport).where(FaultReport.id.in_(ids), unresolved_clause()).order_by(FaultReport.created_at.asc()).limit(1)
    ).scalar_one_or_none()
    return {
        "total": total,
        "unresolved": unresolved_n,
        "open": rows.get("OPEN", 0),
        "linkedActive": linked_active,
        "linkedClosedOut": rows.get("LINKED", 0) - linked_active,
        "closed": rows.get("CLOSED", 0),
        "duplicate": rows.get("DUPLICATE", 0),
        "cancelled": rows.get("CANCELLED", 0),
        "topAssets": [{"assetId": a, "name": names.get(a, a), "unresolved": n} for a, n in top],
        "oldestUnresolved": (
            {"reportNumber": oldest.report_number, "assetId": oldest.asset_id, "assetName": oldest.asset.display_name,
             "createdAt": oldest.created_at.isoformat().replace("+00:00", "Z"), "symptom": oldest.symptom[:160]}
            if oldest else None
        ),
        "appliedFilters": {"assetId": asset_id, "status": status.upper() if status else None, "unresolved": unresolved},
        "generatedAt": utcnow().isoformat().replace("+00:00", "Z"),
        "source": "DATABASE",
    }
