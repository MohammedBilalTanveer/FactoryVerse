"""Spare-parts inventory. Alternatives come ONLY from each part's configured `approved_alternatives`."""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found
from app.models import Asset, InventoryTransaction, SparePart
from app.services import serializers as ser
from app.services.assets import compact


def get_part(db: Session, part_number: str) -> SparePart:
    p = db.get(SparePart, part_number)
    if p is None:
        raise not_found("NOT_FOUND", f"Spare part {part_number} does not exist.", partNumber=part_number)
    return p


def _compatible(p: SparePart, asset: Asset) -> bool:
    return asset.asset_id in (p.compatible_asset_ids or []) or asset.equipment_type in (p.compatible_equipment_types or [])


def list_parts(db: Session, query: str | None = None, asset: Asset | None = None,
               fault_category: str | None = None) -> list[SparePart]:
    parts = list(db.execute(select(SparePart).order_by(SparePart.part_number)).scalars())
    if asset is not None:
        parts = [p for p in parts if _compatible(p, asset)]
    if fault_category:
        parts = [p for p in parts if fault_category in (p.fault_categories or [])]
    if query and query.strip():
        q = compact(query)
        parts = [p for p in parts if q in compact(p.part_number) or q in compact(p.name)
                 or q in compact(p.description or "")]
    return parts


def alternatives(db: Session, p: SparePart) -> list[SparePart]:
    numbers = list(p.approved_alternatives or [])
    if not numbers:
        return []
    found = {x.part_number: x for x in db.execute(select(SparePart).where(SparePart.part_number.in_(numbers))).scalars()}
    return [found[n] for n in numbers if n in found]


def check(db: Session, asset: Asset, fault_category: str) -> dict:
    out = []
    for p in list_parts(db, asset=asset, fault_category=fault_category):
        available = p.quantity_on_hand - p.quantity_reserved
        out.append({
            "part": ser.part_dict(p),
            "recommendedQuantity": p.recommended_quantity,
            "sufficient": available >= p.recommended_quantity,
            "alternatives": [ser.part_dict(a) for a in alternatives(db, p)],
        })
    return {"assetId": asset.asset_id, "faultCategory": fault_category, "parts": out}


def reserve(db: Session, required: list[dict], work_order_id: uuid.UUID, actor_id: uuid.UUID | None) -> None:
    """Lock part rows (sorted, to avoid deadlocks) and reserve; raises 422 INSUFFICIENT_STOCK."""
    if not required:
        return
    merged: dict[str, int] = {}
    for r in required:  # duplicate lines for one part are summed so the stock check sees the true demand
        merged[r["partNumber"]] = merged.get(r["partNumber"], 0) + int(r["quantity"])
    required = [{"partNumber": n, "quantity": q} for n, q in merged.items()]
    numbers = sorted(merged)
    parts = {p.part_number: p for p in db.execute(
        select(SparePart).where(SparePart.part_number.in_(numbers)).order_by(SparePart.part_number).with_for_update()
    ).scalars()}
    short = []
    for r in required:
        p = parts.get(r["partNumber"])
        avail = (p.quantity_on_hand - p.quantity_reserved) if p else 0
        if p is None or avail < int(r["quantity"]):
            short.append({"partNumber": r["partNumber"], "requested": int(r["quantity"]), "available": max(0, avail),
                          "approvedAlternatives": list(p.approved_alternatives or []) if p else []})
    if short:
        raise AppError(422, "INSUFFICIENT_STOCK", "Not enough stock to reserve the required parts.", {"parts": short})
    for r in required:
        p = parts[r["partNumber"]]
        p.quantity_reserved += int(r["quantity"])
        db.add(InventoryTransaction(part_number=p.part_number, work_order_id=work_order_id, kind="RESERVE",
                                    quantity=int(r["quantity"]), actor_id=actor_id))
    db.flush()


def issue_reserved(db: Session, required: list[dict], work_order_id: uuid.UUID, actor_id: uuid.UUID | None) -> None:
    """On completion: reserved stock leaves the warehouse (on_hand and reserved both decrease)."""
    merged: dict[str, int] = {}
    for r in required:
        merged[r["partNumber"]] = merged.get(r["partNumber"], 0) + int(r["quantity"])
    required = [{"partNumber": n, "quantity": q} for n, q in merged.items()]
    numbers = sorted(merged)
    if not numbers:
        return
    parts = {p.part_number: p for p in db.execute(
        select(SparePart).where(SparePart.part_number.in_(numbers)).order_by(SparePart.part_number).with_for_update()
    ).scalars()}
    for r in required:
        p = parts.get(r["partNumber"])
        if p is None:
            continue
        q = max(0, min(int(r["quantity"]), p.quantity_reserved, p.quantity_on_hand))
        p.quantity_reserved -= q
        p.quantity_on_hand -= q
        db.add(InventoryTransaction(part_number=p.part_number, work_order_id=work_order_id, kind="ISSUE",
                                    quantity=q, actor_id=actor_id))
    db.flush()
