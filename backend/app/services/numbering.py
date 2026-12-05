"""Human-readable numbers from PostgreSQL sequences (created by the initial migration)."""
from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.services import scenario_clock

SEQUENCES = ("fault_report_number_seq", "request_number_seq", "work_order_number_seq",
             "maintenance_record_number_seq")


def _next(db: Session, seq: str) -> int:
    return int(db.execute(text(f"SELECT nextval('{seq}')")).scalar_one())


def fault_report_number(db: Session) -> str:
    return f"FR-{_next(db, 'fault_report_number_seq'):06d}"


def request_number(db: Session) -> str:
    return f"MR-{_next(db, 'request_number_seq'):06d}"


def work_order_number(db: Session) -> str:
    return f"WO-{scenario_clock.now().year}-{_next(db, 'work_order_number_seq'):06d}"


def maintenance_record_number(db: Session) -> str:
    return f"MH-{_next(db, 'maintenance_record_number_seq'):04d}"


def reset_sequences(db: Session, maintenance_start: int = 1) -> None:
    for seq in SEQUENCES:
        start = maintenance_start if seq == "maintenance_record_number_seq" else 1
        db.execute(text(f"ALTER SEQUENCE {seq} RESTART WITH {int(start)}"))
