"""Knowledge document upload, lifecycle and ingestion (KNOWLEDGE_RAG_UPGRADE_SPEC §3–§4).

Requires migration 0003 (columns on maintenance_sops / sop_chunks).

Lifecycle:  UPLOADED → PROCESSING → NEEDS_REVIEW → APPROVED → SUPERSEDED | ARCHIVED
Ingestion failure leaves status PROCESSING with ingestion_status=FAILED (re-ingest allowed).
Approving version N supersedes the previously approved versions of the same sop_code in one transaction;
the uploader cannot approve their own document. Only APPROVED documents are retrievable evidence.
"""
from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import uuid
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.config import SOP_DIR
from app.core import enums as _enums
from app.core.enums import EQUIPMENT_TYPES, FAULT_CATEGORIES
from app.core.errors import AppError, not_found, validation
from app.core.timeutil import utcnow
from app.models import AuditLog, MaintenanceSop, SopChunk
from app.services import events
from app.services.audit import write_audit
from app.services.context import ActionContext
from app.services.knowledge import embeddings
from app.services.knowledge.chunking import chunk_document
from app.services.knowledge.extract import ExtractionError, extract

log = logging.getLogger("factoryverse.knowledge")

DOCUMENT_TYPES = getattr(_enums, "DOCUMENT_TYPES", (
    "MAINTENANCE_SOP", "EQUIPMENT_MANUAL", "TROUBLESHOOTING_GUIDE", "SAFETY_PROCEDURE", "EQUIPMENT_SPEC",
    "INSTALLATION_GUIDE", "OTHER"))

MAX_BYTES = 20 * 1024 * 1024
# Resource limits against decompression bombs and runaway extraction (DOCX is a zip; PDFs can be huge).
MAX_ZIP_UNCOMPRESSED = 100 * 1024 * 1024
MAX_ZIP_ENTRIES = 5000
MAX_ZIP_RATIO = 200          # per-entry compression ratio above this (for entries > 1 MB) is rejected
MAX_CHUNKS = 5000
STALE_INGESTION_MINUTES = 10
ALLOWED_EXT = {"pdf": "application/pdf", "md": "text/markdown", "markdown": "text/markdown",
               "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
ENTITY = "KNOWLEDGE_DOCUMENT"
EVENT_AUDIENCE_PERMISSION = "manageKnowledgeDocuments"


def storage_dir() -> Path:
    d = os.environ.get("KNOWLEDGE_STORAGE_DIR", "").strip()
    return Path(d) if d else SOP_DIR.parents[1] / ".local" / "knowledge"


# ───────────── validation ─────────────
def validate_upload(filename: str, data: bytes) -> str:
    """Extension + magic-byte check. Returns the normalised extension."""
    if not data:
        raise validation("The uploaded file is empty.")
    if len(data) > MAX_BYTES:
        raise AppError(413, "FILE_TOO_LARGE", f"File exceeds {MAX_BYTES // (1024 * 1024)} MB.")
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ALLOWED_EXT:
        raise AppError(415, "UNSUPPORTED_FILE_TYPE", "Only PDF, DOCX and Markdown files are accepted.", {"extension": ext})
    if ext == "pdf" and not data.lstrip()[:5] == b"%PDF-":
        raise AppError(415, "UNSUPPORTED_FILE_TYPE", "File content is not a PDF (missing %PDF- header).")
    if ext == "docx":
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                infos = z.infolist()
                if "word/document.xml" not in {i.filename for i in infos}:
                    raise zipfile.BadZipFile
        except zipfile.BadZipFile:
            raise AppError(415, "UNSUPPORTED_FILE_TYPE", "File content is not a DOCX (word/document.xml missing).") from None
        check_zip_limits(infos)
    if ext in ("md", "markdown"):
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            raise AppError(415, "UNSUPPORTED_FILE_TYPE", "Markdown must be UTF-8 text.") from None
        if b"\x00" in data:
            raise AppError(415, "UNSUPPORTED_FILE_TYPE", "Markdown must be text, not binary.")
    return "md" if ext == "markdown" else ext


def check_zip_limits(infos: list) -> None:
    """Reject archives that would expand abnormally or name entries outside the archive (never extracted to disk)."""
    if len(infos) > MAX_ZIP_ENTRIES:
        raise AppError(415, "UNSUPPORTED_FILE_TYPE", "DOCX archive has too many entries.")
    total = 0
    for i in infos:
        name = i.filename.replace("\\", "/")
        if name.startswith("/") or ".." in name.split("/") or re.match(r"^[A-Za-z]:", name):
            raise AppError(415, "UNSUPPORTED_FILE_TYPE", "DOCX archive contains an unsafe entry path.")
        total += i.file_size
        if i.file_size > 1024 * 1024 and i.compress_size and i.file_size / i.compress_size > MAX_ZIP_RATIO:
            raise AppError(415, "UNSUPPORTED_FILE_TYPE", "DOCX archive has an abnormal compression ratio.")
    if total > MAX_ZIP_UNCOMPRESSED:
        raise AppError(413, "FILE_TOO_LARGE", f"DOCX expands beyond {MAX_ZIP_UNCOMPRESSED // (1024 * 1024)} MB.")


def _front_matter(data: bytes) -> dict:
    raw = data.decode("utf-8", "replace")
    if not raw.startswith("---"):
        return {}
    parts = raw.split("---", 2)
    try:
        meta = yaml.safe_load(parts[1]) if len(parts) == 3 else {}
    except yaml.YAMLError:
        return {}
    return meta if isinstance(meta, dict) else {}


def validate_sop_code(code: str) -> str:
    """sopCode ends up in storage rows and download filenames: no path separators, '..' or control characters."""
    if "/" in code or "\\" in code or ".." in code or any(ord(c) < 32 or ord(c) == 127 for c in code):
        raise validation("sopCode must not contain '/', '\\', '..' or control characters.")
    return code


def _clean_metadata(meta: dict, filename: str, ext: str, data: bytes, sha: str) -> dict:
    fm = _front_matter(data) if ext == "md" else {}
    pick = lambda k: meta.get(k) if meta.get(k) not in (None, "") else fm.get(k)  # noqa: E731
    stem = re.sub(r"[_-]v?\d+(\.\d+)*$", "", filename.rsplit(".", 1)[0])
    out = {
        "sop_code": validate_sop_code(str(pick("sopCode") or f"DOC-{sha[:8].upper()}"))[:32],
        "title": str(pick("title") or stem.replace("_", " "))[:300],
        "version": str(pick("version") or "1.0")[:16],
        "document_type": pick("documentType") or "MAINTENANCE_SOP",
        "equipment_types": list(pick("equipmentTypes") or []),
        "fault_categories": list(pick("faultCategories") or []),
        "manufacturer": pick("manufacturer"),
        "model": pick("model"),
        "applicable_asset_ids": list(pick("applicableAssetIds") or []),
        "language": str(pick("language") or "en")[:16],
        "site_id": pick("siteId"),
        "effective_date": str(pick("effectiveDate") or date.today().isoformat())[:10],
    }
    if out["document_type"] not in DOCUMENT_TYPES:
        raise validation(f"documentType must be one of {', '.join(DOCUMENT_TYPES)}.")
    bad = [e for e in out["equipment_types"] if e not in EQUIPMENT_TYPES] + \
          [f for f in out["fault_categories"] if f not in FAULT_CATEGORIES]
    if bad:
        raise validation(f"Unknown equipment/fault values: {bad}")
    return out


# ───────────── audit / events ─────────────
def _log(db: Session, ctx: ActionContext | None, doc: MaintenanceSop, action: str, **after: Any) -> None:
    write_audit(db, ctx, ENTITY, str(doc.id), action, None, after or None)


def _emit(db: Session, type_: str, doc: MaintenanceSop, **extra: Any) -> None:
    """Audience: roles with manageKnowledgeDocuments (filter lives in the events layer — see handover)."""
    events.emit(db, type_, ENTITY, str(doc.id), None,
                {"sopCode": doc.sop_code, "version": doc.version, "title": doc.title, "status": doc.status,
                 "audiencePermission": EVENT_AUDIENCE_PERMISSION, **extra})


# ───────────── upload ─────────────
def create_upload(db: Session, ctx: ActionContext, filename: str, data: bytes, meta: dict) -> MaintenanceSop:
    ext = validate_upload(filename, data)
    sha = hashlib.sha256(data).hexdigest()
    dup = db.execute(select(MaintenanceSop).where(MaintenanceSop.file_checksum == sha)).scalar_one_or_none()
    if dup is not None:
        raise AppError(409, "DOCUMENT_DUPLICATE", "An identical file was already uploaded.",
                       {"documentId": str(dup.id), "sopCode": dup.sop_code, "version": dup.version})
    m = _clean_metadata(meta, filename, ext, data, sha)
    clash = db.execute(select(MaintenanceSop).where(MaintenanceSop.sop_code == m["sop_code"],
                                                    MaintenanceSop.version == m["version"])).scalar_one_or_none()
    if clash is not None:
        raise AppError(409, "DOCUMENT_VERSION_EXISTS", f"{m['sop_code']} version {m['version']} already exists.",
                       {"documentId": str(clash.id)})
    d = storage_dir()
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"{sha}.{ext}"
    path.write_bytes(data)
    doc = MaintenanceSop(
        status="UPLOADED", ingestion_status="PENDING", mime_type=ALLOWED_EXT[ext], file_checksum=sha,
        content_hash=sha, source_path=f"knowledge/{sha}.{ext}", storage_path=str(path),
        uploaded_by=ctx.principal.user_id, **m)
    db.add(doc)
    db.flush()
    _log(db, ctx, doc, "knowledge.document_uploaded", filename=filename, bytes=len(data), checksum=sha)
    _emit(db, "knowledge.document_uploaded", doc, filename=filename)
    return doc


# ───────────── ingestion ─────────────
def ingest_document(db: Session, doc_id: uuid.UUID, ctx: ActionContext | None = None) -> MaintenanceSop:
    """Extract → chunk → embed (best effort). Idempotent: rebuilds chunks from the stored file."""
    doc = db.get(MaintenanceSop, doc_id)
    if doc is None:
        raise not_found("NOT_FOUND", "Document not found.", documentId=str(doc_id))
    doc.status = "PROCESSING"
    doc.ingestion_status = "PROCESSING"
    doc.ingestion_error = None
    _log(db, ctx, doc, "knowledge.ingestion_started")
    db.commit()
    try:
        if not doc.storage_path or not Path(doc.storage_path).exists():
            raise ExtractionError("Stored file is missing; upload the document again.")
        data = Path(doc.storage_path).read_bytes()
        ext = doc.storage_path.rsplit(".", 1)[-1]
        extracted = extract(f"x.{ext}", data)
        pieces = chunk_document(extracted)
        if not pieces:
            raise ExtractionError("No indexable text was found in the document.")
        if len(pieces) > MAX_CHUNKS:
            raise ExtractionError(f"Document is too large to index ({len(pieces)} chunks; limit {MAX_CHUNKS}).")
        doc.chunks.clear()
        db.flush()
        for i, c in enumerate(pieces):
            doc.chunks.append(SopChunk(
                chunk_index=i, section=c.section[:300], heading_path=c.heading_path[:500], page=c.page,
                page_end=c.page_end, char_start=c.char_start, char_end=c.char_end,
                token_estimate=c.token_estimate, text=c.text))
        doc.page_count = extracted.page_count
        db.flush()
        embedded, emb_err = embeddings.embed_chunks(db, list(doc.chunks))
        doc.ingestion_status = "SUCCEEDED"
        doc.ingestion_error = f"EMBEDDING_FAILED: {emb_err}" if emb_err and emb_err != "NOT_CONFIGURED" else None
        doc.status = "NEEDS_REVIEW"
        _log(db, ctx, doc, "knowledge.ingestion_completed", chunks=len(pieces), embedded=embedded,
             pageCount=doc.page_count, pageApproximate=extracted.page_approximate, embeddingError=emb_err)
        _emit(db, "knowledge.ingestion_completed", doc, chunks=len(pieces), embedded=embedded)
        db.commit()
    except Exception as exc:  # noqa: BLE001 - recorded on the row, never raised into the worker thread
        db.rollback()
        doc = db.get(MaintenanceSop, doc_id)
        doc.ingestion_status = "FAILED"
        doc.ingestion_error = (str(exc) if isinstance(exc, ExtractionError) else f"{exc.__class__.__name__}: {exc}")[:1000]
        doc.status = "PROCESSING"
        log.warning("knowledge ingestion failed for %s: %s", doc_id, exc.__class__.__name__)
        _log(db, ctx, doc, "knowledge.ingestion_failed", error=doc.ingestion_error)
        _emit(db, "knowledge.ingestion_failed", doc, error=doc.ingestion_error)
        db.commit()
    return doc


def ingest_in_background(doc_id: uuid.UUID, ctx: ActionContext | None = None) -> None:
    """Run with a fresh session (called from a FastAPI background task / thread)."""
    from app.db.session import new_session

    db = new_session()
    try:
        ingest_document(db, doc_id, ctx)
    finally:
        db.close()


def _is_stalled(doc: MaintenanceSop) -> bool:
    """A PROCESSING ingestion whose row has not changed for STALE_INGESTION_MINUTES belongs to a worker that died
    (the in-process background task does not survive a restart), so it may be re-ingested."""
    ts = getattr(doc, "updated_at", None)
    if ts is None:
        return False
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - ts).total_seconds() > STALE_INGESTION_MINUTES * 60


def recover_stalled_ingestions(db: Session) -> int:
    """Mark stalled PROCESSING ingestions FAILED with an explicit reason so they show up and can be re-ingested.
    Call once at application start-up. Returns the number of documents recovered."""
    n = 0
    for doc in db.execute(select(MaintenanceSop).where(MaintenanceSop.ingestion_status == "PROCESSING")).scalars():
        if _is_stalled(doc):
            doc.ingestion_status = "FAILED"
            doc.ingestion_error = "INTERRUPTED: ingestion did not finish (the server restarted?). Re-ingest to retry."
            n += 1
    if n:
        db.commit()
    return n


def reingest(db: Session, ctx: ActionContext, doc: MaintenanceSop) -> MaintenanceSop:
    if doc.status in ("APPROVED", "SUPERSEDED", "ARCHIVED"):
        raise AppError(409, "INVALID_STATE", f"A {doc.status} document cannot be re-ingested; upload a new version.")
    if doc.ingestion_status == "PROCESSING" and not _is_stalled(doc):
        raise AppError(409, "INVALID_STATE", "Ingestion is already running.")
    if not doc.storage_path:
        raise AppError(409, "NO_SOURCE_FILE", "This document has no stored file to re-ingest.")
    doc.ingestion_status = "PENDING"
    doc.ingestion_error = None
    _log(db, ctx, doc, "knowledge.reingest_requested")
    return doc


# ───────────── lifecycle ─────────────
def _need(doc: MaintenanceSop, *statuses: str, action: str) -> None:
    if doc.status not in statuses:
        raise AppError(409, "INVALID_STATE", f"Cannot {action} a document in status {doc.status}.",
                       {"status": doc.status, "allowed": list(statuses)})


def submit_review(db: Session, ctx: ActionContext, doc: MaintenanceSop) -> MaintenanceSop:
    _need(doc, "UPLOADED", "PROCESSING", "DRAFT", "NEEDS_REVIEW", action="submit for review")
    if doc.ingestion_status != "SUCCEEDED":
        raise AppError(409, "INGESTION_NOT_COMPLETE", "Ingestion must succeed before review.",
                       {"ingestionStatus": doc.ingestion_status})
    doc.status = "NEEDS_REVIEW"
    doc.reviewed_by = ctx.principal.user_id
    _log(db, ctx, doc, "knowledge.submitted_for_review")
    return doc


def approve(db: Session, ctx: ActionContext, doc: MaintenanceSop) -> MaintenanceSop:
    _need(doc, "NEEDS_REVIEW", action="approve")
    if doc.ingestion_status != "SUCCEEDED":
        raise AppError(409, "INGESTION_NOT_COMPLETE", "Ingestion must succeed before approval.")
    uid = ctx.principal.user_id
    if uid is not None and doc.uploaded_by == uid:
        raise AppError(403, "SELF_APPROVAL_FORBIDDEN", "The uploader cannot approve their own document.")
    previous = db.execute(select(MaintenanceSop).where(
        MaintenanceSop.sop_code == doc.sop_code, MaintenanceSop.status == "APPROVED",
        MaintenanceSop.id != doc.id)).scalars().all()
    for p in previous:
        p.status = "SUPERSEDED"
        _log(db, ctx, p, "knowledge.document_superseded", supersededBy=doc.version)
    doc.status = "APPROVED"
    doc.approved_by = uid
    doc.approved_at = utcnow()
    _log(db, ctx, doc, "knowledge.document_approved", superseded=[p.version for p in previous])
    _emit(db, "knowledge.document_approved", doc, superseded=[p.version for p in previous])
    return doc


def supersede(db: Session, ctx: ActionContext, doc: MaintenanceSop) -> MaintenanceSop:
    _need(doc, "APPROVED", action="supersede")
    doc.status = "SUPERSEDED"
    _log(db, ctx, doc, "knowledge.document_superseded")
    return doc


def archive(db: Session, ctx: ActionContext, doc: MaintenanceSop) -> MaintenanceSop:
    _need(doc, "UPLOADED", "PROCESSING", "NEEDS_REVIEW", "APPROVED", "SUPERSEDED", "DRAFT", action="archive")
    doc.status = "ARCHIVED"
    _log(db, ctx, doc, "knowledge.document_archived")
    return doc


# ───────────── queries / serialisation ─────────────
def get_by_id(db: Session, doc_id: str) -> MaintenanceSop:
    try:
        doc = db.get(MaintenanceSop, uuid.UUID(doc_id))
    except ValueError:
        doc = None
    if doc is None:
        raise not_found("NOT_FOUND", "Document not found.", documentId=doc_id)
    return doc


def embedding_status(doc: MaintenanceSop) -> str:
    from app.core.config import get_settings

    chunks = list(doc.chunks)
    if not chunks or getattr(doc, "ingestion_status", "SUCCEEDED") != "SUCCEEDED":
        return "PENDING"
    n = sum(1 for c in chunks if c.embedding is not None)
    if n == len(chunks):
        return "SUCCEEDED"
    if not get_settings().embeddings_enabled:
        return "NOT_CONFIGURED"
    if (getattr(doc, "ingestion_error", None) or "").startswith("EMBEDDING_FAILED"):
        return "FAILED"
    return "PARTIAL" if n else "PENDING"


def doc_dict(doc: MaintenanceSop, *, detail: bool = False, db: Session | None = None) -> dict:
    g = lambda name, default=None: getattr(doc, name, default)  # noqa: E731 - tolerate the pre-0003 ORM model
    approved_at, created_at = g("approved_at"), g("created_at")
    d = {
        "id": str(doc.id), "sopCode": doc.sop_code, "title": doc.title, "version": doc.version, "status": doc.status,
        "documentType": g("document_type", "MAINTENANCE_SOP"), "effectiveDate": doc.effective_date,
        "equipmentTypes": list(doc.equipment_types), "faultCategories": list(doc.fault_categories),
        "manufacturer": g("manufacturer"), "model": g("model"), "applicableAssetIds": list(g("applicable_asset_ids") or []),
        "language": g("language", "en"), "siteId": g("site_id"), "mimeType": g("mime_type"),
        "pageCount": g("page_count"), "pageApproximate": (g("mime_type") or "").endswith("wordprocessingml.document"),
        "ingestionStatus": g("ingestion_status", "SUCCEEDED"), "ingestionError": g("ingestion_error"),
        "embeddingStatus": embedding_status(doc), "chunkCount": len(doc.chunks), "hasFile": bool(g("storage_path")),
        "uploadedBy": str(g("uploaded_by")) if g("uploaded_by") else None,
        "reviewedBy": str(g("reviewed_by")) if g("reviewed_by") else None,
        "approvedBy": str(g("approved_by")) if g("approved_by") else None,
        "approvedAt": approved_at.isoformat() if approved_at else None,
        "createdAt": created_at.isoformat() if created_at else None,
        # provenance (additive)
        "sourceType": "UPLOADED_FILE" if g("storage_path") else "SEEDED",
        "fileChecksum": g("file_checksum") or g("content_hash"),
        "embeddingModel": next((c.embedding_model for c in doc.chunks if c.embedding_model), None),
        "updatedAt": g("updated_at").isoformat() if g("updated_at") else None,
    }
    if detail:
        d["chunks"] = [{
            "id": str(c.id), "index": c.chunk_index, "section": c.section,
            "headingPath": getattr(c, "heading_path", None) or c.section,
            "page": c.page, "pageEnd": getattr(c, "page_end", None) or c.page, "tokenEstimate": getattr(c, "token_estimate", None),
            "embedded": c.embedding is not None, "excerpt": re.sub(r"\s+", " ", c.text)[:240]}
            for c in doc.chunks[:300]]
        if db is not None:
            rows = db.execute(select(AuditLog).where(AuditLog.entity_type == ENTITY, AuditLog.entity_id == str(doc.id))
                              .order_by(AuditLog.created_at)).scalars().all()
            d["ingestionLog"] = [{"at": r.created_at.isoformat(), "action": r.action, "role": r.actor_role,
                                  "details": r.after} for r in rows]
            d["sourceFileName"] = next((str((r.after or {}).get("filename"))[:200] for r in rows
                                        if r.action == "knowledge.document_uploaded" and (r.after or {}).get("filename")), None)
    return d


def list_documents(db: Session, *, can_manage: bool, status: str | None = None, equipment_type: str | None = None,
                   q: str | None = None, document_type: str | None = None, limit: int = 1000) -> list[dict]:
    # chunks are read for the count / embedding status only: one batched query instead of one per document
    stmt = (select(MaintenanceSop).options(selectinload(MaintenanceSop.chunks).load_only(
        SopChunk.id, SopChunk.chunk_index, SopChunk.embedding, SopChunk.embedding_model))
            .order_by(MaintenanceSop.sop_code, MaintenanceSop.version))
    if not can_manage:
        stmt = stmt.where(MaintenanceSop.status == "APPROVED")
    elif status:
        stmt = stmt.where(MaintenanceSop.status == status)
    if equipment_type:
        stmt = stmt.where(MaintenanceSop.equipment_types.contains([equipment_type]))
    if document_type:
        stmt = stmt.where(MaintenanceSop.document_type == document_type)
    if q:
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(MaintenanceSop.title).like(like), func.lower(MaintenanceSop.sop_code).like(like),
                              func.lower(func.coalesce(MaintenanceSop.manufacturer, "")).like(like)))
    if not can_manage and status and status != "APPROVED":
        return []
    return [doc_dict(s) for s in db.execute(stmt.limit(limit)).scalars()]


def parse_metadata_field(raw: str | None) -> dict:
    if not raw:
        return {}
    try:
        v = json.loads(raw)
    except json.JSONDecodeError:
        raise validation("metadata must be a JSON object.") from None
    if not isinstance(v, dict):
        raise validation("metadata must be a JSON object.")
    return v
