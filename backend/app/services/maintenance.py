"""Maintenance history and repeat-incident detection."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.services import scenario_clock
from app.models import MaintenanceRecord

REPEAT_WINDOW_DAYS = 90


def history(db: Session, asset_id: str, limit: int = 10) -> list[MaintenanceRecord]:
    limit = max(1, min(limit, 200))
    return list(db.execute(
        select(MaintenanceRecord).where(MaintenanceRecord.asset_id == asset_id)
        .order_by(MaintenanceRecord.occurred_at.desc()).limit(limit)
    ).scalars())


def recent_same_category(db: Session, asset_id: str, fault_category: str,
                         days: int = REPEAT_WINDOW_DAYS) -> list[MaintenanceRecord]:
    since = scenario_clock.now() - timedelta(days=days)  # inclusive: a record exactly `days` old counts
    return list(db.execute(
        select(MaintenanceRecord).where(MaintenanceRecord.asset_id == asset_id,
                                        MaintenanceRecord.fault_category == fault_category,
                                        MaintenanceRecord.occurred_at >= since)
        .order_by(MaintenanceRecord.occurred_at.desc())
    ).scalars())


def history_summary(db: Session, asset_id: str, fault_category: str) -> tuple[str | None, bool]:
    """Short factual summary from stored records + whether this is a repeat incident (same category ≤ 90 days)."""
    recent = recent_same_category(db, asset_id, fault_category)
    records = history(db, asset_id, limit=5)
    if not records:
        return None, False
    if recent:
        r = recent[0]
        text = (f"Repeat incident: {fault_category} recorded on {r.occurred_at.date().isoformat()} "
                f"({r.record_number}) — {r.action_taken}")
        return text[:600], True
    r = records[0]
    return (f"Last maintenance {r.occurred_at.date().isoformat()} ({r.record_number}, {r.fault_category}): "
            f"{r.action_taken}")[:600], False
