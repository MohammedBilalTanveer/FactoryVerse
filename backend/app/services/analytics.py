"""Operations overview. Labelled simulated: it is computed from seeded history + demo workflow data."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.enums import ASSET_STATUSES, FAULT_CATEGORIES
from app.core.timeutil import iso_z, utcnow
from app.models import Asset, FaultReport, MaintenanceRecord, WorkOrder


def overview(db: Session) -> dict:
    now = utcnow()
    by_status = {s: 0 for s in ASSET_STATUSES}
    for status, n in db.execute(select(Asset.status, func.count()).group_by(Asset.status)).all():
        by_status[status] = n
    wo_by_status = {s: n for s, n in db.execute(select(WorkOrder.status, func.count()).group_by(WorkOrder.status)).all()}
    cat_counts: dict[str, int] = {c: 0 for c in FAULT_CATEGORIES}
    for c, n in db.execute(select(MaintenanceRecord.fault_category, func.count()).group_by(MaintenanceRecord.fault_category)).all():
        cat_counts[c] += n
    for c, n in db.execute(select(FaultReport.fault_category, func.count())
                           .where(FaultReport.status != "DUPLICATE").group_by(FaultReport.fault_category)).all():
        cat_counts[c] += n
    start = (now - timedelta(days=13)).date()
    trend = {(start + timedelta(days=i)).isoformat(): {"reported": 0, "completed": 0} for i in range(14)}
    since = now - timedelta(days=14)
    for (d,) in db.execute(select(func.date(FaultReport.created_at)).where(FaultReport.created_at >= since)).all():
        if d.isoformat() in trend:
            trend[d.isoformat()]["reported"] += 1
    for (d,) in db.execute(select(func.date(WorkOrder.created_at)).where(WorkOrder.created_at >= since,
                                                                          WorkOrder.fault_report_id.is_(None))).all():
        if d.isoformat() in trend:
            trend[d.isoformat()]["reported"] += 1
    for (d,) in db.execute(select(func.date(MaintenanceRecord.closed_at)).where(MaintenanceRecord.closed_at >= since)).all():
        if d.isoformat() in trend:
            trend[d.isoformat()]["completed"] += 1
    durations = [
        (c - o).total_seconds() / 3600
        for o, c in db.execute(select(MaintenanceRecord.occurred_at, MaintenanceRecord.closed_at)
                               .where(MaintenanceRecord.closed_at.is_not(None))).all()
    ]
    return {
        "simulated": True,
        "generatedAt": iso_z(now),
        "assets": {"total": sum(by_status.values()), "byStatus": by_status},
        "openFaultReports": db.execute(select(func.count()).select_from(FaultReport)
                                       .where(FaultReport.status.in_(("OPEN", "LINKED")))).scalar_one(),
        "pendingApprovals": wo_by_status.get("PENDING_SUPERVISOR_APPROVAL", 0),
        "workOrdersByStatus": wo_by_status,
        "faultCategoryCounts": [{"faultCategory": c, "count": n} for c, n in cat_counts.items() if n > 0],
        "maintenanceTrend": [{"date": d, **v} for d, v in trend.items()],
        "mttrHoursSimulated": round(sum(durations) / len(durations), 2) if durations else None,
    }
