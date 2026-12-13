"""Fault reports, work orders, approvals, audit, events, analytics."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api.deps import Page, action_context
from app.core.enums import FAULT_REPORT_STATUSES
from app.core.errors import AppError, forbidden
from app.core.permissions import require_permission
from app.core.security import Principal, get_principal, require_roles
from app.core.timeutil import iso_z
from app.db.session import get_db
from app.models import AuditLog
from app.services import analytics, events, fault_reports, idempotency
from app.services import serializers as ser
from app.services import work_order_service as wos
from app.services.context import ActionContext

router = APIRouter(prefix="/api", tags=["workflow"])

REPORTER_ROLES = ("OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "PLANT_ADMIN", "AGENT")
APPROVERS = ("SUPERVISOR", "MANAGER")


def _require(ctx: ActionContext, *roles: str) -> None:
    if ctx.principal.role not in roles:
        raise forbidden(f"Role {ctx.principal.role} is not allowed; requires one of {', '.join(roles)}.",
                        role=ctx.principal.role, allowed=list(roles))


def _role_gate(*roles: str):
    """Dependency form of `_require`: FastAPI resolves dependencies before validating the body, so a caller
    without the role gets 403 even when the body is malformed (never a 400/422 that reveals the schema)."""

    def _dep(p: Principal = Depends(get_principal)) -> None:
        if p.role not in roles:
            raise forbidden(f"Role {p.role} is not allowed; requires one of {', '.join(roles)}.",
                            role=p.role, allowed=list(roles))

    return _dep


def _body(model) -> dict:
    return model.model_dump(by_alias=True, mode="json")


# ───────────── fault reports ─────────────
def _status_filter(status: str | None) -> str | None:
    if status and status.upper() not in FAULT_REPORT_STATUSES:
        raise AppError(422, "VALIDATION_ERROR", f"status must be one of {', '.join(FAULT_REPORT_STATUSES)}.")
    return status


@router.get("/fault-reports")
def list_fault_reports(assetId: str | None = None, status: str | None = None, unresolved: bool | None = None,
                       page: Page = Depends(), db: Session = Depends(get_db), _: Principal = Depends(get_principal)):
    return [ser.fault_report_dict(f)
            for f in fault_reports.list_reports(db, assetId, _status_filter(status), page.limit, page.offset, unresolved)]


@router.get("/fault-reports/summary")
def fault_report_summary(assetId: str | None = None, status: str | None = None, unresolved: bool | None = None,
                         db: Session = Depends(get_db), _: Principal = Depends(get_principal)):
    """Authoritative counts (same filter semantics as the list). Defined once in services/fault_reports.py."""
    return fault_reports.summary(db, assetId, _status_filter(status), unresolved)


@router.post("/fault-reports", status_code=201)
def create_fault_report(request: Request, body: S.FaultReportIn, ctx: ActionContext = Depends(action_context),
                        db: Session = Depends(get_db), _: None = Depends(_role_gate(*REPORTER_ROLES))):

    def handler():
        fr, dup, open_wos = fault_reports.create(db, ctx, body)
        return 201, {"faultReport": ser.fault_report_dict(fr),
                     "duplicateOf": ser.fault_report_dict(dup) if dup else None,
                     "openWorkOrders": [ser.work_order_dict(db, w) for w in open_wos]}

    return idempotency.run(db, ctx, request.url.path, _body(body), handler)


# ───────────── work orders ─────────────
@router.post("/work-orders/proposals", status_code=201)
def propose(request: Request, body: S.ProposalIn, ctx: ActionContext = Depends(action_context),
            db: Session = Depends(get_db), _: None = Depends(_role_gate(*REPORTER_ROLES))):

    def handler():
        wo, token = wos.propose(db, ctx, body)
        return 201, ser.work_order_dict(db, wo, token=token)

    def on_replay(status: int, resp: dict):
        wo = wos.get(db, resp["id"])
        token = wos.reissue_token(db, ctx, wo)
        resp = dict(resp)
        if token:
            resp["confirmationToken"] = token
            resp["confirmationExpiresAt"] = iso_z(wo.confirmation_expires_at)
        return status, resp

    return idempotency.run(db, ctx, request.url.path, _body(body), handler,
                           store_transform=ser.strip_private, on_replay=on_replay)


def _transition_route(request: Request, ctx: ActionContext, db: Session, body: dict, fn):
    def handler():
        wo = fn()
        return 200, ser.work_order_dict(db, wo)

    return idempotency.run(db, ctx, request.url.path, body, handler)


@router.post("/work-orders/{wo_id}/confirm")
def confirm(wo_id: str, request: Request, body: S.ConfirmIn, ctx: ActionContext = Depends(action_context),
            db: Session = Depends(get_db)):
    return _transition_route(request, ctx, db, _body(body), lambda: wos.confirm(db, ctx, wo_id, body))


@router.post("/work-orders/{wo_id}/cancel")
def cancel(wo_id: str, request: Request, body: S.ReasonIn | None = None,
           ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    body = body or S.ReasonIn()
    return _transition_route(request, ctx, db, _body(body), lambda: wos.cancel(db, ctx, wo_id, body.reason))


@router.post("/work-orders/{wo_id}/supersede")
def supersede(wo_id: str, request: Request, body: S.ReasonIn | None = None,
              ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    body = body or S.ReasonIn()
    return _transition_route(request, ctx, db, _body(body), lambda: wos.supersede(db, ctx, wo_id, body.reason))


@router.post("/work-orders/{wo_id}/approve")
def approve(wo_id: str, request: Request, body: S.ReasonIn | None = None,
            ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    _require(ctx, *APPROVERS)
    body = body or S.ReasonIn()
    return _transition_route(request, ctx, db, _body(body), lambda: wos.approve(db, ctx, wo_id, body.reason))


@router.post("/work-orders/{wo_id}/reject")
def reject(wo_id: str, request: Request, body: S.RequiredReasonIn, ctx: ActionContext = Depends(action_context),
           db: Session = Depends(get_db), _: None = Depends(_role_gate(*APPROVERS))):
    return _transition_route(request, ctx, db, _body(body), lambda: wos.reject(db, ctx, wo_id, body.reason))


@router.post("/work-orders/{wo_id}/commit")
def commit(wo_id: str, request: Request, ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    _require(ctx, *APPROVERS)
    return _transition_route(request, ctx, db, {}, lambda: wos.commit(db, ctx, wo_id))


@router.post("/work-orders/{wo_id}/progress")
def progress(wo_id: str, request: Request, body: S.ProgressIn, ctx: ActionContext = Depends(action_context),
             db: Session = Depends(get_db), _: None = Depends(_role_gate("TECHNICIAN", "SUPERVISOR", "MANAGER"))):
    return _transition_route(request, ctx, db, _body(body),
                             lambda: wos.progress(db, ctx, wo_id, body.status, body.notes))


@router.get("/work-orders")
def list_work_orders(status: str | None = None, assetId: str | None = None, mine: bool = False,
                     page: Page = Depends(), ctx: ActionContext = Depends(action_context),
                     db: Session = Depends(get_db)):
    return ser.work_order_dicts(db, wos.list_work_orders(db, ctx, status, assetId, mine, page.limit, page.offset))


@router.get("/work-orders/{wo_id}")
def work_order_detail(wo_id: str, db: Session = Depends(get_db), principal: Principal = Depends(get_principal)):
    return wos.detail(db, wos.get(db, wo_id), principal.role)


# ───────────── approvals / audit / events / analytics ─────────────
@router.get("/approvals/pending")
def approvals_pending(db: Session = Depends(get_db), _: Principal = Depends(require_roles(*APPROVERS))):
    return ser.work_order_dicts(db, wos.pending_approvals(db))


@router.get("/approvals/history")
def approvals_history(limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db),
                      _: Principal = Depends(require_roles(*APPROVERS))):
    return [ser.approval_dict(a, with_badge=True) for a in wos.approval_history(db, limit)]


@router.get("/audit")
def audit(entityId: str | None = None, entityType: str | None = None, limit: int = Query(50, ge=1, le=200),
          db: Session = Depends(get_db), _: Principal = Depends(require_roles(*APPROVERS))):
    q = select(AuditLog)
    if entityId:
        q = q.where(AuditLog.entity_id == entityId)
    if entityType:
        q = q.where(AuditLog.entity_type == entityType)
    rows = db.execute(q.order_by(AuditLog.created_at.desc()).limit(limit)).scalars().all()
    return [ser.audit_dict(a) for a in rows]


@router.get("/events")
def events_since(sinceEventId: str | None = None, db: Session = Depends(get_db),
                 principal: Principal = Depends(get_principal)):
    return [e for e in events.events_since(db, sinceEventId) if events.visible_to(e, principal.role)]


@router.get("/analytics/overview")
def analytics_overview(db: Session = Depends(get_db), _: Principal = Depends(require_permission("viewAnalytics"))):
    return analytics.overview(db)
