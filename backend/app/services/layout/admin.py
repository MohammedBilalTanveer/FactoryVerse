"""Draft → validate → publish → rollback for the factory layout (FACTORY_CONFIGURATION_SPEC.md §3, §7).

Publish applies the draft to the live tables in the caller's transaction, then stores an immutable PUBLISHED
revision whose snapshot is generated from the tables after applying (never copied from the client).
"""
from __future__ import annotations

import copy
import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found
from app.core.timeutil import iso_z, utcnow
from app.models import (
    FactoryLayoutRevision,
    Site,
    User,
)
from app.services import events
from app.services.audit import write_audit
from app.services.context import ActionContext
from app.services.layout import validation
from app.services.layout.apply import apply_document
from app.services.layout.document import build_document
from app.services.layout.read import current_revision, revision_meta

ENTITY_EVENT = {"buildings": ("factory.building_changed", "building"), "floors": ("factory.floor_changed", "floor"),
                "spaces": ("factory.space_changed", "space")}


def _site(db: Session) -> Site:
    s = db.execute(select(Site).order_by(Site.id).limit(1)).scalar_one_or_none()
    if s is None:
        raise AppError(409, "NO_SITE", "No site is configured.")
    return s


def _draft_row(db: Session, site_id: str, *, lock: bool = False) -> FactoryLayoutRevision | None:
    q = select(FactoryLayoutRevision).where(FactoryLayoutRevision.site_id == site_id,
                                            FactoryLayoutRevision.status == "DRAFT")
    if lock:
        q = q.with_for_update()
    return db.execute(q).scalar_one_or_none()


def get_draft(db: Session) -> FactoryLayoutRevision:
    d = _draft_row(db, _site(db).id)
    if d is None:
        raise not_found("NO_DRAFT", "There is no layout draft. Create one first.")
    return d


def draft_out(db: Session, d: FactoryLayoutRevision) -> dict:
    u = db.get(User, d.updated_by) if d.updated_by else None
    return {"draft": d.layout_snapshot, "draftVersion": d.draft_version,
            "basedOnRevisionId": str(d.based_on_revision_id) if d.based_on_revision_id else None,
            "updatedAt": iso_z(d.updated_at),
            "updatedBy": {"id": str(u.id), "displayName": u.display_name, "role": u.role} if u else None}


def _draft_meta(d_based_on: uuid.UUID | None) -> dict:
    return {"id": None, "number": None, "status": "DRAFT", "publishedAt": None,
            "basedOnRevisionId": str(d_based_on) if d_based_on else None}


def create_draft(db: Session, ctx: ActionContext, from_revision_id: str | None = None) -> FactoryLayoutRevision:
    site = _site(db)
    if _draft_row(db, site.id) is not None:
        raise AppError(409, "DRAFT_EXISTS", "A layout draft already exists for this site.")
    cur = current_revision(db, site.id)
    if from_revision_id:
        src = _revision(db, from_revision_id)
        doc = copy.deepcopy(src.layout_snapshot)
    else:
        doc = build_document(db.connection(), site.id, revision=None)
    doc["revision"] = _draft_meta(cur.id if cur else None)
    user = ctx.principal.require_user()
    d = FactoryLayoutRevision(site_id=site.id, status="DRAFT", is_current=False, layout_snapshot=doc,
                              draft_version=1, based_on_revision_id=cur.id if cur else None,
                              created_by=user.id, updated_by=user.id, created_at=utcnow(), updated_at=utcnow())
    db.add(d)
    db.flush()
    write_audit(db, ctx, "factory_layout", str(d.id), "layout.draft_created", None,
                {"basedOnRevisionId": str(d.based_on_revision_id) if d.based_on_revision_id else None,
                 "fromRevisionId": from_revision_id})
    events.emit(db, "factory.draft_updated", "factory_layout", str(d.id), None,
                {"draftVersion": d.draft_version, "updatedBy": str(user.id)})
    return d


def _counts(doc: dict) -> dict:
    w = doc.get("walls") or {}
    return {"buildings": len(doc.get("buildings") or []), "floors": len(doc.get("floors") or []),
            "spaces": len(doc.get("spaces") or []), "structuralElements": len(doc.get("structuralElements") or []),
            "walls": len(w.get("exterior") or []) + len(w.get("interior") or []) if isinstance(w, dict) else len(w),
            "assets": len(doc.get("assetPlacements") or []), "navNodes": len(doc.get("navNodes") or []),
            "navEdges": len(doc.get("navEdges") or [])}


def _diff_summary(before: dict, after: dict) -> dict:
    out = {}
    for key, idk in (("buildings", "id"), ("floors", "id"), ("spaces", "id"), ("structuralElements", "id"),
                     ("assetPlacements", "assetId"), ("navNodes", "id")):
        b = {o.get(idk): o for o in before.get(key) or []}
        a = {o.get(idk): o for o in after.get(key) or []}
        out[key] = {"added": len(set(a) - set(b)), "removed": len(set(b) - set(a)),
                    "changed": sum(1 for k in set(a) & set(b) if a[k] != b[k])}
    return out


def replace_draft(db: Session, ctx: ActionContext, doc: dict, if_match: int) -> FactoryLayoutRevision:
    site = _site(db)
    d = _draft_row(db, site.id, lock=True)
    if d is None:
        raise not_found("NO_DRAFT", "There is no layout draft. Create one first.")
    if d.draft_version != if_match:
        raise AppError(409, "DRAFT_VERSION_CONFLICT", "The draft was changed by someone else; reload it.",
                       {"currentDraftVersion": d.draft_version, "ifMatch": if_match})
    user = ctx.principal.require_user()
    new = copy.deepcopy(doc)
    new["revision"] = _draft_meta(d.based_on_revision_id)
    summary = _diff_summary(d.layout_snapshot, new)
    d.layout_snapshot = new
    d.draft_version += 1
    d.updated_by = user.id
    d.updated_at = utcnow()
    write_audit(db, ctx, "factory_layout", str(d.id), "layout.draft_saved", {"draftVersion": if_match},
                {"draftVersion": d.draft_version, "changes": summary, "counts": _counts(new)})
    events.emit(db, "factory.draft_updated", "factory_layout", str(d.id), None,
                {"draftVersion": d.draft_version, "updatedBy": str(user.id)})
    return d


def discard_draft(db: Session, ctx: ActionContext) -> None:
    d = get_draft(db)
    write_audit(db, ctx, "factory_layout", str(d.id), "layout.draft_discarded", {"draftVersion": d.draft_version}, None)
    db.delete(d)


def validate_draft(db: Session, ctx: ActionContext) -> dict:
    d = get_draft(db)
    res = validation.validate(db, d.layout_snapshot)
    write_audit(db, ctx, "factory_layout", str(d.id), "layout.validated", None,
                {"draftVersion": d.draft_version, "valid": res["valid"], "errors": len(res["errors"]),
                 "warnings": len(res["warnings"])})
    return res


def _revision(db: Session, rid: str) -> FactoryLayoutRevision:
    try:
        uid = uuid.UUID(str(rid))
    except ValueError:
        uid = None
    r = db.get(FactoryLayoutRevision, uid) if uid else None
    if r is None or r.status == "DRAFT":
        raise not_found("REVISION_NOT_FOUND", f"Layout revision {rid} does not exist.", revisionId=rid)
    return r


def revision_snapshot(db: Session, rid: str) -> dict:
    r = _revision(db, rid)
    return {**revision_meta(r), "changeSummary": r.change_summary, "snapshot": r.layout_snapshot}


# ───────────── apply ─────────────


# ───────────── change detection / events ─────────────
def _changes(before: dict | None, after: dict) -> dict:
    before = before or {}
    out: dict[str, Any] = {}
    detail: list[tuple[str, str, str]] = []  # (collection, id, change)
    for key, idk in (("buildings", "id"), ("floors", "id"), ("spaces", "id"), ("assetPlacements", "assetId")):
        b = {o[idk]: o for o in before.get(key) or []}
        a = {o[idk]: o for o in after.get(key) or []}
        ids = []
        for oid, obj in a.items():
            old = b.get(oid)
            if key == "assetPlacements":
                retired_now = obj.get("lifecycleStatus") == "RETIRED"
                if old is None:
                    change = "ADDED"
                elif retired_now and old.get("lifecycleStatus") != "RETIRED":
                    change = "RETIRED"
                elif old != obj:
                    change = "UPDATED"
                else:
                    continue
            else:
                if old is None:
                    change = "ADDED"
                elif old.get("isActive", True) and obj.get("isActive") is False:
                    change = "ARCHIVED"
                elif old != obj:
                    change = "UPDATED"
                else:
                    continue
            ids.append(oid)
            detail.append((key, oid, change))
        out[{"buildings": "buildingIds", "floors": "floorIds", "spaces": "spaceIds",
             "assetPlacements": "assetIds"}[key]] = sorted(ids)
    out["navigation"] = (before.get("navNodes") != after.get("navNodes")
                         or before.get("navEdges") != after.get("navEdges"))
    return {"changed": out, "detail": detail}


def _publish(db: Session, ctx: ActionContext, doc: dict, change_summary: str, *, action: str,
             based_on: uuid.UUID | None, rolled_back_to: FactoryLayoutRevision | None = None,
             extra_warnings: list[dict] | None = None) -> dict:
    site = _site(db)
    cur = current_revision(db, site.id)
    if (cur.id if cur else None) != based_on:
        raise AppError(409, "BASE_REVISION_STALE", "The layout was published since this draft was created.",
                       {"basedOnRevisionId": str(based_on) if based_on else None,
                        "currentRevisionId": str(cur.id) if cur else None})
    result = validation.validate(db, doc, extra_warnings=extra_warnings)
    if not result["valid"]:
        raise AppError(422, "LAYOUT_INVALID", "The layout has validation errors.",
                       {"errors": result["errors"], "warnings": result["warnings"]})
    augmented, generated, _ = validation.plan_approach_nodes(doc)
    apply_document(db, ctx.principal.user_id, site, augmented)

    number = (db.execute(select(func.max(FactoryLayoutRevision.revision_number))
                         .where(FactoryLayoutRevision.site_id == site.id)).scalar() or 0) + 1
    now = utcnow()
    rid = uuid.uuid4()
    if cur is not None:
        cur.is_current = False
        cur.status = "ARCHIVED"
        db.flush()
    meta = {"id": str(rid), "number": number, "status": "PUBLISHED", "publishedAt": iso_z(now),
            "basedOnRevisionId": str(based_on) if based_on else None}
    snapshot = build_document(db.connection(), site.id, revision=meta)
    user_id = ctx.principal.require_user().id
    rev = FactoryLayoutRevision(id=rid, site_id=site.id, revision_number=number, status="PUBLISHED", is_current=True,
                                layout_snapshot=snapshot, draft_version=1, based_on_revision_id=based_on,
                                change_summary=change_summary, created_by=user_id, updated_by=user_id,
                                published_by=user_id, created_at=now, updated_at=now, published_at=now)
    db.add(rev)
    draft = _draft_row(db, site.id)
    if draft is not None:
        db.delete(draft)
    db.flush()

    ch = _changes(cur.layout_snapshot if cur else None, snapshot)
    write_audit(db, ctx, "factory_layout", str(rid), action,
                {"revisionId": str(cur.id), "revisionNumber": cur.revision_number} if cur else None,
                {"revisionId": str(rid), "revisionNumber": number, "changeSummary": change_summary,
                 "changed": ch["changed"], "generatedApproachNodes": generated,
                 **({"rolledBackToRevisionId": str(rolled_back_to.id)} if rolled_back_to else {})})
    before_idx = {(k, o.get("assetId") or o.get("id")): o for k in ("buildings", "floors", "spaces", "assetPlacements")
                  for o in ((cur.layout_snapshot if cur else {}) or {}).get(k) or []}
    after_idx = {(k, o.get("assetId") or o.get("id")): o for k in ("buildings", "floors", "spaces", "assetPlacements")
                 for o in snapshot.get(k) or []}
    for coll, oid, change in ch["detail"]:
        etype = "asset" if coll == "assetPlacements" else ENTITY_EVENT[coll][1]
        write_audit(db, ctx, etype, oid, f"layout.{etype}_{change.lower()}", before_idx.get((coll, oid)),
                    {**after_idx[(coll, oid)], "revisionId": str(rid)})
        if coll == "assetPlacements":
            ev = "factory.asset_retired" if change == "RETIRED" else "factory.asset_configuration_changed"
            events.emit(db, ev, "asset", oid, oid, {"id": oid, "revisionNumber": number, "change": change})
        else:
            events.emit(db, ENTITY_EVENT[coll][0], etype, oid, None,
                        {"id": oid, "revisionNumber": number, "change": change})
    payload = {"revisionId": str(rid), "revisionNumber": number, "siteId": site.id, "publishedAt": iso_z(now),
               "changed": ch["changed"]}
    if rolled_back_to is not None:
        payload["rolledBackToRevisionId"] = str(rolled_back_to.id)
        events.emit(db, "factory.layout_rolled_back", "factory_layout", str(rid), None, payload)
    else:
        events.emit(db, "factory.layout_published", "factory_layout", str(rid), None, payload)
    return {"revisionId": str(rid), "revisionNumber": number, "publishedAt": iso_z(now),
            "warnings": result["warnings"], "generatedApproachNodes": generated}


def publish_draft(db: Session, ctx: ActionContext, change_summary: str) -> dict:
    site = _site(db)
    d = _draft_row(db, site.id, lock=True)
    if d is None:
        raise not_found("NO_DRAFT", "There is no layout draft to publish.")
    return _publish(db, ctx, d.layout_snapshot, change_summary, action="layout.published",
                    based_on=d.based_on_revision_id)


def _carry_parents(doc: dict, live: dict, placement: dict) -> None:
    """A retired asset kept by a rollback needs its zone/space/floor/building rows: copy them from the live
    document (archived, except zones which have no active flag)."""
    def ensure(key: str, oid: str | None, archive: bool) -> dict | None:
        if oid is None:
            return None
        have = next((o for o in doc.get(key) or [] if o.get("id") == oid), None)
        if have is not None:
            return have
        src = next((o for o in live.get(key) or [] if o.get("id") == oid), None)
        if src is not None:
            src = dict(src, **({"isActive": False} if archive else {}))
            doc.setdefault(key, []).append(src)
        return src

    ensure("zones", placement.get("zoneId"), False)
    sp = ensure("spaces", placement.get("spaceId"), True)
    fl = ensure("floors", (sp or {}).get("floorId") or placement.get("floorId"), True)
    ensure("buildings", (fl or {}).get("buildingId"), True)
    z = next((o for o in doc.get("zones") or [] if o.get("id") == placement.get("zoneId")), None)
    if z is not None:
        ensure("buildings", z.get("buildingId"), True)


def rollback(db: Session, ctx: ActionContext, to_revision_id: str, change_summary: str | None) -> dict:
    target = _revision(db, to_revision_id)
    site = _site(db)
    cur = current_revision(db, site.id)
    if cur is None:
        raise AppError(409, "BASE_REVISION_STALE", "There is no published layout to roll back.")
    doc = copy.deepcopy(target.layout_snapshot)
    # assets created after the target revision are kept (they may have history) but retired
    live = build_document(db.connection(), site.id, include_placements=True)
    in_target = {p["assetId"] for p in doc.get("assetPlacements") or []}
    warnings = []
    for p in live.get("assetPlacements") or []:
        if p["assetId"] not in in_target:
            q = dict(p, lifecycleStatus="RETIRED")
            doc.setdefault("assetPlacements", []).append(q)
            if q.get("navNodeId") and q["navNodeId"] not in {n["id"] for n in doc.get("navNodes") or []}:
                node = next((n for n in live.get("navNodes") or [] if n["id"] == q["navNodeId"]), None)
                if node:
                    doc.setdefault("navNodes", []).append(node)
            _carry_parents(doc, live, q)
            warnings.append({"code": "ASSET_RETIRED_BY_ROLLBACK", "severity": "WARNING",
                             "message": f"{p['assetId']} did not exist in r{target.revision_number}; it is kept "
                                        "and marked RETIRED.", "objectType": "asset", "objectId": p["assetId"]})
    # objects created after the target are archived by _apply (absent → is_active=false)
    draft = _draft_row(db, site.id)
    if draft is not None:
        db.delete(draft)
        db.flush()
    summary = change_summary or f"Rollback to r{target.revision_number}"
    return _publish(db, ctx, doc, summary, action="layout.rolled_back", based_on=cur.id, rolled_back_to=target,
                    extra_warnings=warnings)
