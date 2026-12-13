from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.deps import action_context
from app.core.enums import FaultCategory
from app.core.errors import forbidden, not_found, validation
from app.core.permissions import has_permission
from app.core.security import Principal, get_principal
from app.db.session import get_db
from app.services import inventory
from app.services import serializers as ser
from app.services.assets import get_asset
from app.services.context import ActionContext
from app.services.knowledge import documents as kd
from app.services.knowledge import search as ks
from app.services.knowledge.schemas import KnowledgeSearchRequest

router = APIRouter(prefix="/api", tags=["knowledge", "inventory"], dependencies=[Depends(get_principal)])
MANAGE = "manageKnowledgeDocuments"
APPROVE = "approveKnowledgeDocuments"


def _need(p: Principal, permission: str) -> None:
    if not has_permission(p, permission):
        raise forbidden(f"Role {p.role} lacks permission {permission}.", role=p.role, requiredPermissions=[permission])


def _permission_gate(permission: str):
    """Dependency form of `_need`: resolved before the multipart body is validated, so a role without the
    permission gets 403 even for a malformed upload."""

    def _dep(p: Principal = Depends(get_principal)) -> Principal:
        _need(p, permission)
        return p

    return _dep


# ───────────── knowledge ─────────────
@router.post("/knowledge/search")
def knowledge_search(body: KnowledgeSearchRequest, db: Session = Depends(get_db)):
    return ks.search(db, body.query, body.asset_id, body.equipment_type, body.fault_category, body.top_k,
                     manufacturer=body.manufacturer, model=body.model, site_id=body.site_id, language=body.language,
                     document_types=body.document_types)


@router.get("/knowledge/documents")
def knowledge_documents(status: str | None = None, equipmentType: str | None = None, q: str | None = None,
                        documentType: str | None = None, limit: int = Query(500, ge=1, le=1000),
                        p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    """Approved documents for everyone; other statuses only with manageKnowledgeDocuments."""
    return kd.list_documents(db, can_manage=has_permission(p, MANAGE), status=status, equipment_type=equipmentType,
                             q=q, document_type=documentType, limit=limit)


@router.post("/knowledge/documents", status_code=201)
async def upload_document(background: BackgroundTasks, file: UploadFile = File(...), metadata: str | None = Form(None),
                          ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db),
                          _: Principal = Depends(_permission_gate(MANAGE))):
    data = await file.read(kd.MAX_BYTES + 1)
    doc = kd.create_upload(db, ctx, file.filename or "upload", data, kd.parse_metadata_field(metadata))
    db.commit()
    background.add_task(kd.ingest_in_background, doc.id, ctx)
    return kd.doc_dict(doc)


def _viewable(db: Session, ref: str, p: Principal):
    """`ref` is a document id (UUID) or, for backwards compatibility, an SOP code (latest APPROVED version)."""
    try:
        uuid.UUID(ref)
    except ValueError:
        return None
    doc = kd.get_by_id(db, ref)
    if doc.status != "APPROVED" and not has_permission(p, MANAGE):
        raise not_found("NOT_FOUND", "Document not found.", documentId=ref)
    return doc


@router.get("/knowledge/documents/{ref}")
def knowledge_document(ref: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    doc = _viewable(db, ref, p)
    if doc is None:
        return ks.get_document(db, ref)
    return kd.doc_dict(doc, detail=True, db=db)


@router.get("/knowledge/documents/{doc_id}/file")
def knowledge_document_file(doc_id: str, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    doc = _viewable(db, doc_id, p)
    if doc is None:
        raise validation("A document id is required.")
    if not doc.storage_path:
        raise not_found("NOT_FOUND", "This document has no stored file.", documentId=doc_id)
    ext = doc.storage_path.rsplit(".", 1)[-1]
    return FileResponse(doc.storage_path, media_type=doc.mime_type or "application/octet-stream",
                        filename=f"{doc.sop_code}_v{doc.version}.{ext}")


def _transition(doc_id: str, ctx: ActionContext, db: Session, permission: str, fn):
    _need(ctx.principal, permission)
    doc = kd.get_by_id(db, doc_id)
    fn(db, ctx, doc)
    db.commit()
    return kd.doc_dict(doc, detail=True, db=db)


@router.post("/knowledge/documents/{doc_id}/reingest")
def reingest_document(doc_id: str, background: BackgroundTasks, ctx: ActionContext = Depends(action_context),
                      db: Session = Depends(get_db)):
    out = _transition(doc_id, ctx, db, MANAGE, kd.reingest)
    background.add_task(kd.ingest_in_background, uuid.UUID(doc_id), ctx)
    return out


@router.post("/knowledge/documents/{doc_id}/submit-review")
def submit_review(doc_id: str, ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    return _transition(doc_id, ctx, db, MANAGE, kd.submit_review)


@router.post("/knowledge/documents/{doc_id}/approve")
def approve_document(doc_id: str, ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    return _transition(doc_id, ctx, db, APPROVE, kd.approve)


@router.post("/knowledge/documents/{doc_id}/supersede")
def supersede_document(doc_id: str, ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    return _transition(doc_id, ctx, db, APPROVE, kd.supersede)


@router.post("/knowledge/documents/{doc_id}/archive")
def archive_document(doc_id: str, ctx: ActionContext = Depends(action_context), db: Session = Depends(get_db)):
    return _transition(doc_id, ctx, db, MANAGE, kd.archive)


# ───────────── inventory ─────────────
@router.get("/inventory/parts")
def parts(query: str | None = None, assetId: str | None = None, faultCategory: FaultCategory | None = None,
          limit: int = Query(500, ge=1, le=1000), db: Session = Depends(get_db)):
    asset = get_asset(db, assetId) if assetId else None
    return [ser.part_dict(p) for p in inventory.list_parts(db, query, asset, faultCategory)[:limit]]


@router.get("/inventory/check")
def inventory_check(assetId: str, faultCategory: FaultCategory, db: Session = Depends(get_db)):
    if not assetId:
        raise validation("assetId is required")
    return inventory.check(db, get_asset(db, assetId), faultCategory)


@router.get("/inventory/parts/{part_number}")
def part(part_number: str, db: Session = Depends(get_db)):
    return ser.part_dict(inventory.get_part(db, part_number))
