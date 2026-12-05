"""Domain events: written to `domain_events` in the caller's transaction and queued for
broadcast; the broadcast itself happens in the session `after_commit` hook."""
from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import iso_z, utcnow
from app.models import DomainEventRow
from app.realtime.manager import bus


def _event_dict(event_id: uuid.UUID, type_: str, entity_type: str, entity_id: str, asset_id: str | None,
                payload: dict, occurred_at) -> dict[str, Any]:
    return {
        "eventId": str(event_id),
        "type": type_,
        "occurredAt": iso_z(occurred_at),
        "entityType": entity_type,
        "entityId": str(entity_id),
        "assetId": asset_id,
        "payload": payload,
    }


# `approval.*` events feed the supervisor approval queue. Operators and technicians get the same work-order
# state from the paired `work_order.*` events (confirmed / created / rejected), matching REST, where the
# approval queue, approval history and audit endpoints are SUPERVISOR/MANAGER only.
APPROVAL_EVENT_ROLES = frozenset({"SUPERVISOR", "MANAGER"})


# Layout events (FACTORY_LAYOUT_CONTRACT.md §4): publish/rollback go to everyone; per-entity detail to
# PLANT_ADMIN + MANAGER; draft activity to PLANT_ADMIN only.
LAYOUT_BROADCAST_EVENTS = frozenset({"factory.layout_published", "factory.layout_rolled_back"})
LAYOUT_DETAIL_ROLES = frozenset({"PLANT_ADMIN", "MANAGER"})
DRAFT_EVENT_ROLES = frozenset({"PLANT_ADMIN"})
# Knowledge-library lifecycle events go to roles holding manageKnowledgeDocuments (core/permissions.py).
KNOWLEDGE_EVENT_ROLES = frozenset({"SUPERVISOR", "MANAGER", "PLANT_ADMIN"})


def visible_to(event: dict[str, Any], role: str) -> bool:
    """Per-role filter for the events socket and GET /api/events."""
    t = event.get("type") or ""
    if t.startswith("approval."):
        return role in APPROVAL_EVENT_ROLES
    if t.startswith("factory."):
        if t in LAYOUT_BROADCAST_EVENTS:
            return True
        if t == "factory.draft_updated":
            return role in DRAFT_EVENT_ROLES
        return role in LAYOUT_DETAIL_ROLES
    if t.startswith("knowledge."):
        return role in KNOWLEDGE_EVENT_ROLES
    return True


def emit(db: Session, type_: str, entity_type: str, entity_id: str, asset_id: str | None,
         payload: dict) -> dict[str, Any]:
    """Persist a domain event in the current transaction; broadcast after commit."""
    eid = uuid.uuid4()
    now = utcnow()
    db.add(DomainEventRow(id=eid, type=type_, entity_type=entity_type, entity_id=str(entity_id),
                          asset_id=asset_id, payload=payload, created_at=now))
    ev = _event_dict(eid, type_, entity_type, entity_id, asset_id, payload, now)
    db.info.setdefault("pending_events", []).append(ev)
    return ev


def broadcast_only(type_: str, entity_type: str, entity_id: str, asset_id: str | None, payload: dict) -> dict:
    """High-frequency, non-persisted events (telemetry.updated)."""
    ev = _event_dict(uuid.uuid4(), type_, entity_type, entity_id, asset_id, payload, utcnow())
    bus.publish([ev])
    return ev


def row_to_event(row: DomainEventRow) -> dict[str, Any]:
    return _event_dict(row.id, row.type, row.entity_type, row.entity_id, row.asset_id, row.payload, row.created_at)


def latest_event_id(db: Session) -> str | None:
    row = db.execute(select(DomainEventRow.id).order_by(DomainEventRow.seq.desc()).limit(1)).scalar()
    return str(row) if row else None


def events_since(db: Session, since_event_id: str | None, limit: int = 200) -> list[dict]:
    limit = max(1, min(limit, 200))
    q = select(DomainEventRow)
    if since_event_id:
        try:
            sid = uuid.UUID(since_event_id)
        except ValueError:
            sid = None
        seq = db.execute(select(DomainEventRow.seq).where(DomainEventRow.id == sid)).scalar() if sid else None
        if seq is not None:
            q = q.where(DomainEventRow.seq > seq)
        # unknown id (e.g. after a demo reset) → replay from the oldest retained event
        rows = db.execute(q.order_by(DomainEventRow.seq.asc()).limit(limit)).scalars().all()
        return [row_to_event(r) for r in rows]
    rows = db.execute(q.order_by(DomainEventRow.seq.desc()).limit(limit)).scalars().all()
    return [row_to_event(r) for r in reversed(rows)]
