"""THE work-order state machine (API_CONTRACTS §2). This module is the only code that changes
`work_orders.status`.

Every transition: `SELECT … FOR UPDATE` row lock → state check → mutation → `version += 1` →
`audit_logs` row → `domain_events` row, all in the caller's transaction. WebSocket broadcast happens only
after the caller commits (session `after_commit` hook). The caller (API route) owns commit/rollback so the
idempotency record is written atomically with the transition.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app import schemas as S
from app.core.enums import TERMINAL_WO_STATUSES
from app.core.errors import AppError, forbidden, not_found, validation
from app.core.timeutil import iso_z, utcnow
from app.models import (
    AuditLog,
    FaultReport,
    MaintenanceRecord,
    SparePart,
    SupervisorApproval,
    WorkOrder,
)
from app.services import confirmation_validator, events, inventory, maintenance, numbering, rules, telemetry
from app.services import serializers as ser
from app.services.assets import get_asset
from app.services.audit import write_audit
from app.services.context import ActionContext
from app.services.knowledge.search import approved_document, chunk_by_id
from app.services.seed_data import approval_rules

APPROVER_ROLES = ("SUPERVISOR", "MANAGER")
PROGRESS_ROLES = ("TECHNICIAN", "SUPERVISOR", "MANAGER")


# ───────────── helpers ─────────────
def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_token() -> str:
    return secrets.token_urlsafe(32)


def _parse_id(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise not_found("WORK_ORDER_NOT_FOUND", f"Work order {value} does not exist.", workOrderId=value) from exc


def get(db: Session, wo_id: str) -> WorkOrder:
    wo = db.get(WorkOrder, _parse_id(wo_id))
    if wo is None:
        raise not_found("WORK_ORDER_NOT_FOUND", f"Work order {wo_id} does not exist.", workOrderId=wo_id)
    return wo


def lock(db: Session, wo_id: str | uuid.UUID) -> WorkOrder:
    uid = wo_id if isinstance(wo_id, uuid.UUID) else _parse_id(wo_id)
    wo = db.execute(select(WorkOrder).where(WorkOrder.id == uid).with_for_update()
                    .execution_options(populate_existing=True)).scalar_one_or_none()
    if wo is None:
        raise not_found("WORK_ORDER_NOT_FOUND", f"Work order {wo_id} does not exist.", workOrderId=str(wo_id))
    return wo


def _label(wo: WorkOrder) -> str:
    return wo.work_order_number or wo.request_number


def _invalid(wo: WorkOrder, attempted: str) -> AppError:
    return AppError(409, "WORK_ORDER_INVALID_TRANSITION",
                    f"Work order {_label(wo)} is {wo.status} and cannot be {attempted}.",
                    {"currentStatus": wo.status, "attempted": attempted.split()[0]})


def _snap(wo: WorkOrder) -> dict:
    return {"status": wo.status, "version": wo.version, "workOrderNumber": wo.work_order_number}


def _transition(db: Session, ctx: ActionContext | None, wo: WorkOrder, new_status: str, action: str,
                extra: dict | None = None) -> None:
    before = _snap(wo)
    wo.status = new_status
    wo.version += 1
    wo.updated_at = utcnow()
    after = _snap(wo) | (extra or {})
    write_audit(db, ctx, "work_order", str(wo.id), action, before, after)
    db.flush()


def _payload(db: Session, wo: WorkOrder) -> dict:
    return ser.work_order_dict(db, wo)  # never includes the confirmation token


def _is_creator(ctx: ActionContext, wo: WorkOrder) -> bool:
    return ctx.principal.user is not None and ctx.principal.user.id == wo.created_by_id


def _set_fault_report_status(db: Session, wo: WorkOrder, status: str, only_from: tuple[str, ...]) -> None:
    if wo.fault_report_id is None:
        return
    fr = db.get(FaultReport, wo.fault_report_id)
    if fr and fr.status in only_from:
        fr.status = status
        fr.updated_at = utcnow()


# ───────────── proposal ─────────────
def _validate_sop_refs(db: Session, refs: list[S.SopReferenceIO]) -> list[dict]:
    out, seen = [], set()
    for r in refs:
        doc = approved_document(db, r.sop_code)
        if doc is None:
            raise validation(f"{r.sop_code} is not an APPROVED SOP.", sopCode=r.sop_code)
        if r.version and r.version != doc.version:
            raise validation(f"{r.sop_code} v{r.version} is not the approved version (v{doc.version}).",
                             sopCode=r.sop_code, version=r.version, approvedVersion=doc.version)
        chunk_id = None
        if r.chunk_id:
            ch = chunk_by_id(db, r.chunk_id)
            if ch is None or ch.sop_id != doc.id:
                raise validation(f"chunkId {r.chunk_id} does not belong to {r.sop_code} v{doc.version}.",
                                 chunkId=r.chunk_id)
            chunk_id = str(ch.id)
        key = (doc.sop_code, r.section or "", chunk_id)
        if key in seen:
            continue
        seen.add(key)
        out.append({"sopCode": doc.sop_code, "version": doc.version, "title": doc.title, "section": r.section or "",
                    "page": r.page, "chunkId": chunk_id})
    return out


def _validate_parts(db: Session, parts: list[S.RequiredPartIn]) -> tuple[list[dict], float]:
    merged: dict[str, int] = {}
    for p in parts:
        merged[p.part_number] = merged.get(p.part_number, 0) + p.quantity
    out, cost, short = [], 0.0, []
    for number, qty in merged.items():
        sp = db.get(SparePart, number)
        if sp is None:
            raise validation(f"Spare part {number} does not exist.", partNumber=number)
        available = sp.quantity_on_hand - sp.quantity_reserved
        if available < qty:
            short.append({"partNumber": number, "requested": qty, "available": max(0, available),
                          "approvedAlternatives": list(sp.approved_alternatives or [])})
        out.append({"partNumber": number, "name": sp.name, "quantity": qty, "unitCost": float(sp.unit_cost)})
        cost += qty * float(sp.unit_cost)
    if short:
        raise AppError(422, "INSUFFICIENT_STOCK",
                       "Required parts are not available in sufficient quantity; use an approved alternative.",
                       {"parts": short})
    return out, cost


def _validated_citations(db: Session, citations: list[dict] | None) -> list[dict]:
    out = []
    for c in citations or []:
        try:
            cit = S.CitationOut.model_validate(c)
        except ValueError:  # pydantic ValidationError: malformed citation objects are dropped, never trusted
            continue
        doc = approved_document(db, cit.sop_code)
        if doc is None or doc.version != cit.version:
            continue
        out.append(cit.dump())
    return out


def propose(db: Session, ctx: ActionContext, body: S.ProposalIn) -> tuple[WorkOrder, str]:
    user = ctx.principal.require_user()
    asset = get_asset(db, body.asset_id)
    sop_refs = _validate_sop_refs(db, body.sop_references)
    parts, parts_cost = _validate_parts(db, body.required_parts)

    old: WorkOrder | None = None
    if body.supersedes_work_order_id:
        old = lock(db, body.supersedes_work_order_id)
        if old.status == "AWAITING_WORKER_CONFIRMATION":
            _check_creator_or_agent(ctx, old, "supersede")
            _transition(db, ctx, old, "SUPERSEDED", "work_order.superseded", {"reason": "Correction: new proposal"})
            old.confirmation_token_hash = None
            _set_fault_report_status(db, old, "OPEN", ("LINKED",))
        elif old.status == "SUPERSEDED" and old.superseded_by_id is None:
            # already superseded through the standalone endpoint: only its creator may attach the replacement
            _check_creator_or_agent(ctx, old, "link a replacement to")
        else:
            raise AppError(409, "STALE_PROPOSAL",
                           f"Work order {_label(old)} is {old.status}; it cannot be superseded by a new proposal.",
                           {"currentStatus": old.status, "workOrderId": str(old.id)})

    fault_report = None
    if body.fault_report_id:
        try:
            fault_report = db.get(FaultReport, uuid.UUID(body.fault_report_id))
        except ValueError:
            fault_report = None
        if fault_report is None:
            raise validation(f"Fault report {body.fault_report_id} does not exist.", faultReportId=body.fault_report_id)
        if fault_report.asset_id != asset.asset_id:
            raise validation("Fault report belongs to a different asset.", faultReportAssetId=fault_report.asset_id)
    elif old is not None and old.fault_report_id is not None and old.asset_id == asset.asset_id:
        # same machine, corrected details: the replacement keeps the original fault report link
        inherited = db.get(FaultReport, old.fault_report_id)
        if inherited is not None and inherited.status in ("OPEN", "LINKED"):
            fault_report = inherited

    _expire_blocking(db, ctx, asset.asset_id, body.fault_category)
    existing = _open_for(db, asset.asset_id, body.fault_category)
    if existing is not None:
        raise _duplicate(db, existing)

    metrics = telemetry.latest_metrics(db, [asset.asset_id]).get(asset.asset_id, [])
    summary, repeat = maintenance.history_summary(db, asset.asset_id, body.fault_category)
    repeat_detail = None
    if repeat:
        rec = maintenance.recent_same_category(db, asset.asset_id, body.fault_category)[0]
        repeat_detail = f"{rec.record_number} on {rec.occurred_at.date().isoformat()}"
    policy = rules.evaluate(rules.PolicyInput(fault_category=body.fault_category, action_type=body.action_type,
                                              metrics=metrics, repeat_incident=repeat, repeat_detail=repeat_detail,
                                              parts_cost=parts_cost))
    client_ev = body.evidence
    evidence = {
        "telemetry": metrics,
        "historySummary": (client_ev.history_summary if client_ev and client_ev.history_summary else summary),
        "repeatIncident": repeat,
        "citations": _validated_citations(db, client_ev.citations if client_ev else None),
    }
    token = _new_token()
    now = utcnow()
    ttl = int(approval_rules().get("confirmationTokenTtlMinutes", 30))
    wo = WorkOrder(
        id=uuid.uuid4(), request_number=numbering.request_number(db), work_order_number=None,
        status="AWAITING_WORKER_CONFIRMATION", asset_id=asset.asset_id,
        fault_report_id=fault_report.id if fault_report else None, fault_category=body.fault_category,
        symptom=body.symptom, diagnosis_note=body.diagnosis_note, proposed_action=body.proposed_action,
        action_type=body.action_type, priority=policy.priority, priority_reasons=policy.priority_reasons,
        requires_supervisor_approval=policy.requires_approval, approval_reasons=policy.approval_reasons,
        sop_references=sop_refs, required_parts=parts, evidence=evidence, assigned_team="Maintenance",
        source_language=body.source_language, session_id=body.session_id, created_by_id=user.id,
        confirmation_token_hash=hash_token(token), confirmation_expires_at=now + timedelta(minutes=ttl),
        supersedes_id=old.id if old else None, version=1, created_at=now, updated_at=now,
    )
    try:
        with db.begin_nested():
            db.add(wo)
            db.flush()
    except IntegrityError as exc:
        existing = _open_for(db, asset.asset_id, body.fault_category)
        if existing is not None:
            raise _duplicate(db, existing) from exc
        raise
    write_audit(db, ctx, "work_order", str(wo.id), "work_order.proposed", {"status": "DRAFT"},
                _snap(wo) | {"requestNumber": wo.request_number, "priority": wo.priority,
                             "requiresSupervisorApproval": wo.requires_supervisor_approval})
    if fault_report is not None and fault_report.status == "OPEN":
        fault_report.status = "LINKED"
        fault_report.updated_at = now
    db.flush()
    db.refresh(wo)
    if old is not None:
        old.superseded_by_id = wo.id
        db.flush()
        write_audit(db, ctx, "work_order", str(old.id), "work_order.correction_linked", _snap(old),
                    _snap(old) | {"supersededById": str(wo.id), "supersededByRequestNumber": wo.request_number})
        write_audit(db, ctx, "work_order", str(wo.id), "work_order.correction_linked", _snap(wo),
                    _snap(wo) | {"supersedesId": str(old.id), "supersedesRequestNumber": old.request_number})
        events.emit(db, "work_order.superseded", "work_order", str(old.id), old.asset_id,
                    {"workOrder": _payload(db, old), "supersededById": str(wo.id)})
    events.emit(db, "work_order.proposed", "work_order", str(wo.id), wo.asset_id, {"workOrder": _payload(db, wo)})
    return wo, token


def _is_stale(wo: WorkOrder) -> bool:
    if wo.status == "AWAITING_WORKER_CONFIRMATION":
        return wo.confirmation_expires_at is not None and utcnow() > wo.confirmation_expires_at
    if wo.status == "PENDING_SUPERVISOR_APPROVAL":
        return _approval_expired(wo)
    return False


def _expire_blocking(db: Session, ctx: ActionContext, asset_id: str, category: str) -> None:
    """An expired, never-actioned request must not wedge the asset: close it so a fresh proposal can be made."""
    existing = _open_for(db, asset_id, category)
    if existing is None or not _is_stale(existing):
        return
    wo = lock(db, existing.id)
    if not _is_stale(wo):  # someone acted while we waited for the lock
        return
    wo.confirmation_token_hash = None
    wo.cancelled_reason = ("Expired: confirmation window elapsed" if wo.status == "AWAITING_WORKER_CONFIRMATION"
                           else "Expired: approval window elapsed")
    _transition(db, ctx, wo, "CANCELLED", "work_order.expired", {"reason": wo.cancelled_reason})
    _set_fault_report_status(db, wo, "OPEN", ("LINKED",))
    db.refresh(wo)
    events.emit(db, "work_order.cancelled", "work_order", str(wo.id), wo.asset_id, {"workOrder": _payload(db, wo)})


def _open_for(db: Session, asset_id: str, category: str) -> WorkOrder | None:
    return db.execute(select(WorkOrder).where(WorkOrder.asset_id == asset_id, WorkOrder.fault_category == category,
                                              WorkOrder.status.not_in(TERMINAL_WO_STATUSES)).limit(1)).scalar_one_or_none()


def _duplicate(db: Session, existing: WorkOrder) -> AppError:
    return AppError(409, "DUPLICATE_OPEN_WORK_ORDER",
                    f"{existing.asset.display_name} ({existing.asset_id}) already has open request "
                    f"{_label(existing)} for {existing.fault_category}.",
                    {"existingWorkOrder": _payload(db, existing)})


def reissue_token(db: Session, ctx: ActionContext, wo: WorkOrder) -> str | None:
    """Idempotent replay of a proposal: only the hash is stored, so a replay gets a fresh token."""
    wo = lock(db, wo.id)
    if wo.status != "AWAITING_WORKER_CONFIRMATION" or not _is_creator(ctx, wo):
        return None
    token = _new_token()
    ttl = int(approval_rules().get("confirmationTokenTtlMinutes", 30))
    wo.confirmation_token_hash = hash_token(token)
    wo.confirmation_expires_at = utcnow() + timedelta(minutes=ttl)
    write_audit(db, ctx, "work_order", str(wo.id), "work_order.token_reissued", _snap(wo), _snap(wo))
    db.flush()
    return token


# ───────────── confirmation ─────────────
def _check_creator_or_agent(ctx: ActionContext, wo: WorkOrder, attempted: str) -> None:
    if not _is_creator(ctx, wo):
        raise forbidden(f"Only the worker who created {wo.request_number} (or the agent on their behalf) "
                        f"may {attempted} it.")


def confirm(db: Session, ctx: ActionContext, wo_id: str, body: S.ConfirmIn) -> WorkOrder:
    wo = lock(db, wo_id)
    _check_creator_or_agent(ctx, wo, "confirm")
    if wo.status != "AWAITING_WORKER_CONFIRMATION":
        raise _invalid(wo, "confirmed")
    if not wo.confirmation_token_hash or not hmac.compare_digest(wo.confirmation_token_hash,
                                                                 hash_token(body.confirmation_token)):
        raise AppError(409, "CONFIRMATION_TOKEN_INVALID", "The confirmation token does not match this proposal.",
                       {"workOrderId": str(wo.id)})
    if wo.confirmation_expires_at is None or utcnow() > wo.confirmation_expires_at:
        raise AppError(409, "CONFIRMATION_TOKEN_EXPIRED", "The confirmation token has expired; re-propose.",
                       {"expiredAt": iso_z(wo.confirmation_expires_at)})
    if body.expected_asset_id != wo.asset_id:
        raise AppError(409, "ASSET_MISMATCH",
                       f"Confirmation is for {body.expected_asset_id} but the proposal is for "
                       f"{wo.asset.display_name} ({wo.asset_id}).",
                       {"expectedAssetId": body.expected_asset_id, "workOrderAssetId": wo.asset_id})
    if body.method == "VOICE" or ctx.principal.is_service:
        verdict = confirmation_validator.classify(body.utterance)
        if verdict == "NEGATIVE":
            raise AppError(422, "CONFIRMATION_NEGATIVE", "The worker declined; the proposal was not confirmed.",
                           {"utterance": body.utterance, "classification": verdict})
        if verdict != "AFFIRMATIVE":
            raise AppError(422, "CONFIRMATION_AMBIGUOUS",
                           "The reply was not a clear confirmation; ask the worker to confirm explicitly.",
                           {"utterance": body.utterance, "classification": verdict})
    user = ctx.principal.require_user()
    now = utcnow()
    wo.confirmed_by_id = user.id
    wo.confirmed_at = now
    wo.confirmation_method = body.method
    wo.confirmation_token_hash = None  # single use
    if wo.requires_supervisor_approval:
        _transition(db, ctx, wo, "PENDING_SUPERVISOR_APPROVAL", "work_order.confirmed",
                    {"method": body.method, "utterance": body.utterance})
        db.refresh(wo)
        payload = _payload(db, wo)
        events.emit(db, "work_order.confirmed", "work_order", str(wo.id), wo.asset_id, {"workOrder": payload})
        events.emit(db, "approval.requested", "work_order", str(wo.id), wo.asset_id, {"workOrder": payload})
    else:
        write_audit(db, ctx, "work_order", str(wo.id), "work_order.confirmed", _snap(wo),
                    _snap(wo) | {"method": body.method, "utterance": body.utterance})
        _commit(db, ctx, wo, emit_confirmed=True)
    return wo


def _commit(db: Session, ctx: ActionContext, wo: WorkOrder, *, emit_confirmed: bool = False,
            before_created=None) -> None:
    """Assign the WO number, reserve stock, → CREATED. Same transaction as the triggering transition."""
    actor = ctx.principal.user_id
    inventory.reserve(db, wo.required_parts or [], wo.id, actor)
    number = numbering.work_order_number(db)
    wo.work_order_number = number
    wo.committed_at = utcnow()
    _transition(db, ctx, wo, "CREATED", "work_order.created", {"workOrderNumber": number})
    db.refresh(wo)
    payload = _payload(db, wo)
    if emit_confirmed:
        events.emit(db, "work_order.confirmed", "work_order", str(wo.id), wo.asset_id, {"workOrder": payload})
    if before_created is not None:
        before_created(payload)
    events.emit(db, "work_order.created", "work_order", str(wo.id), wo.asset_id, {"workOrder": payload})


# ───────────── supervisor ─────────────
def _require_approver(ctx: ActionContext) -> None:
    if ctx.principal.is_service or ctx.principal.role not in APPROVER_ROLES:
        raise forbidden("Only SUPERVISOR or MANAGER can decide approvals.", role=ctx.principal.role)


def _approval_expired(wo: WorkOrder) -> bool:
    ttl = float(approval_rules().get("pendingApprovalTtlHours", 24))
    since = wo.confirmed_at or wo.updated_at
    return since is not None and utcnow() > since + timedelta(hours=ttl)


def approve(db: Session, ctx: ActionContext, wo_id: str, reason: str | None) -> WorkOrder:
    _require_approver(ctx)
    wo = lock(db, wo_id)
    if wo.status != "PENDING_SUPERVISOR_APPROVAL":
        raise _invalid(wo, "approved")
    if _approval_expired(wo):
        raise AppError(409, "APPROVAL_EXPIRED",
                       f"Request {wo.request_number} has been pending longer than the approval window; "
                       "it must be re-proposed.", {"confirmedAt": str(wo.confirmed_at)})
    user = ctx.principal.require_user()
    if user.id in (wo.created_by_id, wo.confirmed_by_id):
        # Four-eyes rule: the person who raised or confirmed a request cannot approve it.
        raise AppError(403, "SELF_APPROVAL_FORBIDDEN",
                       f"You raised or confirmed {wo.request_number}; another supervisor or manager must approve it.",
                       {"workOrderId": str(wo.id)})
    now = utcnow()
    appr = SupervisorApproval(id=uuid.uuid4(), work_order_id=wo.id, approver_id=user.id, decision="APPROVED",
                              reason=reason, created_at=now)
    db.add(appr)
    wo.approved_by_id = user.id
    wo.approved_at = now
    _transition(db, ctx, wo, "APPROVED", "work_order.approved", {"reason": reason})
    write_audit(db, ctx, "approval", str(appr.id), "approval.decided", None,
                {"decision": "APPROVED", "workOrderId": str(wo.id), "reason": reason})
    db.flush()

    def _decided(payload: dict) -> None:
        db.refresh(appr)
        events.emit(db, "approval.decided", "approval", str(appr.id), wo.asset_id,
                    {"approval": ser.approval_dict(appr), "workOrder": payload})

    _commit(db, ctx, wo, before_created=_decided)
    return wo


def reject(db: Session, ctx: ActionContext, wo_id: str, reason: str) -> WorkOrder:
    _require_approver(ctx)
    wo = lock(db, wo_id)
    if wo.status != "PENDING_SUPERVISOR_APPROVAL":
        raise _invalid(wo, "rejected")
    user = ctx.principal.require_user()
    now = utcnow()
    appr = SupervisorApproval(id=uuid.uuid4(), work_order_id=wo.id, approver_id=user.id, decision="REJECTED",
                              reason=reason, created_at=now)
    db.add(appr)
    wo.rejected_by_id = user.id
    wo.rejection_reason = reason
    _transition(db, ctx, wo, "REJECTED", "work_order.rejected", {"reason": reason})
    write_audit(db, ctx, "approval", str(appr.id), "approval.decided", None,
                {"decision": "REJECTED", "workOrderId": str(wo.id), "reason": reason})
    _set_fault_report_status(db, wo, "OPEN", ("LINKED",))
    db.refresh(wo)
    db.refresh(appr)
    payload = _payload(db, wo)
    events.emit(db, "approval.decided", "approval", str(appr.id), wo.asset_id,
                {"approval": ser.approval_dict(appr), "workOrder": payload})
    events.emit(db, "work_order.rejected", "work_order", str(wo.id), wo.asset_id, {"workOrder": payload})
    return wo


def commit(db: Session, ctx: ActionContext, wo_id: str) -> WorkOrder:
    """Idempotent repair path for an APPROVED order (e.g. a crash between approve and commit)."""
    _require_approver(ctx)
    wo = lock(db, wo_id)
    if wo.status in ("CREATED", "IN_PROGRESS", "COMPLETED") and wo.work_order_number:
        return wo
    if wo.status != "APPROVED":
        raise _invalid(wo, "committed")
    _commit(db, ctx, wo)
    return wo


# ───────────── cancel / supersede ─────────────
def cancel(db: Session, ctx: ActionContext, wo_id: str, reason: str | None) -> WorkOrder:
    wo = lock(db, wo_id)
    p = ctx.principal
    if wo.status not in ("DRAFT", "AWAITING_WORKER_CONFIRMATION", "PENDING_SUPERVISOR_APPROVAL"):
        raise _invalid(wo, "cancelled")
    if p.is_service:
        if wo.status != "AWAITING_WORKER_CONFIRMATION" or not _is_creator(ctx, wo):
            raise forbidden("The agent may only cancel proposals awaiting confirmation, on behalf of their creator.")
    elif not (_is_creator(ctx, wo) or p.role in APPROVER_ROLES):
        raise forbidden("Only the creator, a SUPERVISOR or a MANAGER may cancel this request.")
    user = p.require_user()
    wo.cancelled_reason = (reason or "").strip() or f"Cancelled by {user.display_name}"
    wo.confirmation_token_hash = None
    _transition(db, ctx, wo, "CANCELLED", "work_order.cancelled", {"reason": wo.cancelled_reason})
    _set_fault_report_status(db, wo, "OPEN", ("LINKED",))
    db.refresh(wo)
    events.emit(db, "work_order.cancelled", "work_order", str(wo.id), wo.asset_id, {"workOrder": _payload(db, wo)})
    return wo


def supersede(db: Session, ctx: ActionContext, wo_id: str, reason: str | None) -> WorkOrder:
    wo = lock(db, wo_id)
    if wo.status != "AWAITING_WORKER_CONFIRMATION":
        raise _invalid(wo, "superseded")
    _check_creator_or_agent(ctx, wo, "supersede")
    wo.confirmation_token_hash = None
    _transition(db, ctx, wo, "SUPERSEDED", "work_order.superseded", {"reason": reason})
    _set_fault_report_status(db, wo, "OPEN", ("LINKED",))
    db.refresh(wo)
    events.emit(db, "work_order.superseded", "work_order", str(wo.id), wo.asset_id,
                {"workOrder": _payload(db, wo), "supersededById": None})
    return wo


# ───────────── execution ─────────────
def progress(db: Session, ctx: ActionContext, wo_id: str, status: str, notes: str | None) -> WorkOrder:
    if ctx.principal.is_service or ctx.principal.role not in PROGRESS_ROLES:
        raise forbidden("Only TECHNICIAN, SUPERVISOR or MANAGER can progress work orders.")
    wo = lock(db, wo_id)
    allowed = {"IN_PROGRESS": "CREATED", "COMPLETED": "IN_PROGRESS"}
    if wo.status != allowed[status]:
        raise _invalid(wo, f"moved to {status}")
    user = ctx.principal.require_user()
    previous = wo.status
    _transition(db, ctx, wo, status, f"work_order.{status.lower()}", {"notes": notes})
    if status == "COMPLETED":
        inventory.issue_reserved(db, wo.required_parts or [], wo.id, user.id)
        now = utcnow()
        db.add(MaintenanceRecord(
            id=uuid.uuid4(), record_number=numbering.maintenance_record_number(db), asset_id=wo.asset_id,
            fault_category=wo.fault_category, symptom=wo.symptom,
            action_taken=wo.proposed_action + (f" Notes: {notes}" if notes else ""),
            resolution_notes=notes or "Completed via FactoryVerse work order.", technician_name=user.display_name,
            work_order_number=wo.work_order_number, occurred_at=wo.created_at, closed_at=now, created_at=now,
        ))
        _set_fault_report_status(db, wo, "CLOSED", ("LINKED", "OPEN"))
    db.flush()
    telemetry.refresh_asset_statuses(db, [wo.asset_id])
    db.refresh(wo)
    events.emit(db, "work_order.status_changed", "work_order", str(wo.id), wo.asset_id,
                {"workOrder": _payload(db, wo), "previousStatus": previous})
    return wo


# ───────────── reads ─────────────
# every user/asset the serializer touches, loaded with the list query instead of one lazy load per row
WO_LIST_LOADS = (joinedload(WorkOrder.asset), joinedload(WorkOrder.created_by), joinedload(WorkOrder.confirmed_by),
                 joinedload(WorkOrder.approved_by), joinedload(WorkOrder.rejected_by))


def list_work_orders(db: Session, ctx: ActionContext, status: str | None, asset_id: str | None, mine: bool,
                     limit: int, offset: int) -> list[WorkOrder]:
    q = select(WorkOrder).options(*WO_LIST_LOADS)
    if status:
        statuses = [s.strip().upper() for s in status.split(",") if s.strip()]
        q = q.where(WorkOrder.status.in_(statuses))
    if asset_id:
        q = q.where(WorkOrder.asset_id == asset_id)
    if mine:
        uid = ctx.principal.user_id
        q = q.where(WorkOrder.created_by_id == uid) if uid else q.where(False)
    return list(db.execute(q.order_by(WorkOrder.created_at.desc()).limit(limit).offset(offset)).scalars())


def detail(db: Session, wo: WorkOrder, role: str = "SUPERVISOR") -> dict:
    d = ser.work_order_dict(db, wo)
    appr = db.execute(select(SupervisorApproval).where(SupervisorApproval.work_order_id == wo.id)
                      .order_by(SupervisorApproval.created_at)).scalars().all()
    audit = db.execute(select(AuditLog).where(AuditLog.entity_type == "work_order", AuditLog.entity_id == str(wo.id))
                       .order_by(AuditLog.created_at)).scalars().all()
    d["approvals"] = [ser.approval_dict(a) for a in appr]
    if role in APPROVER_ROLES:
        d["audit"] = [ser.audit_dict(a) for a in audit]
    else:
        # `/api/audit` is SUPERVISOR/MANAGER only; the same rows must not leak through the detail view.
        # Others get the timeline (who/what/when) without payloads, request ids or idempotency keys.
        d["audit"] = [_timeline_entry(a) for a in audit]
    return d


def _timeline_entry(a: AuditLog) -> dict:
    full = ser.audit_dict(a)
    return {"id": full["id"], "actor": full["actor"], "actorRole": full["actorRole"],
            "entityType": full["entityType"], "entityId": full["entityId"], "action": full["action"],
            "requestId": None, "idempotencyKey": None, "before": None, "after": None,
            "createdAt": full["createdAt"]}


def pending_approvals(db: Session) -> list[WorkOrder]:
    return list(db.execute(select(WorkOrder).options(*WO_LIST_LOADS).where(WorkOrder.status == "PENDING_SUPERVISOR_APPROVAL")
                           .order_by(WorkOrder.confirmed_at.asc().nulls_last(), WorkOrder.created_at.asc())).scalars())


def approval_history(db: Session, limit: int) -> list[SupervisorApproval]:
    return list(db.execute(select(SupervisorApproval).options(joinedload(SupervisorApproval.approver),
                                                              joinedload(SupervisorApproval.work_order))
                           .order_by(SupervisorApproval.created_at.desc())
                           .limit(max(1, min(limit, 200)))).scalars())
