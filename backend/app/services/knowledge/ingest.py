"""SOP markdown ingestion: YAML front matter, `## n. Section` headings, `<!-- page: N -->` markers."""
from __future__ import annotations

import hashlib
import logging
from pathlib import Path

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import SOP_DIR
from app.core.enums import EQUIPMENT_TYPES, FAULT_CATEGORIES, SOP_STATUSES
from app.models import MaintenanceSop, SopChunk

log = logging.getLogger("factoryverse.knowledge")


def parse_sop(path: Path) -> tuple[dict, str]:
    raw = path.read_text(encoding="utf-8")
    if not raw.startswith("---"):
        raise ValueError(f"{path.name}: missing YAML front matter")
    _, fm, body = raw.split("---", 2)
    meta = yaml.safe_load(fm) or {}
    for key in ("sopCode", "title", "version", "status", "effectiveDate", "equipmentTypes", "faultCategories"):
        if key not in meta:
            raise ValueError(f"{path.name}: front matter missing {key}")
    meta["version"] = str(meta["version"])
    meta["effectiveDate"] = str(meta["effectiveDate"])
    if meta["status"] not in SOP_STATUSES:
        raise ValueError(f"{path.name}: invalid status {meta['status']}")
    bad = [e for e in meta["equipmentTypes"] if e not in EQUIPMENT_TYPES] + \
          [f for f in meta["faultCategories"] if f not in FAULT_CATEGORIES]
    if bad:
        raise ValueError(f"{path.name}: unknown enum values {bad}")
    return meta, body


def chunk_body(body: str) -> list[dict]:
    """Markdown body → [{section, headingPath, page, pageEnd, text, ...}] via the structure-aware chunker."""
    from app.services.knowledge.chunking import chunk_document
    from app.services.knowledge.extract import extract_markdown

    return [c.__dict__ for c in chunk_document(extract_markdown(body))]


def chunk_orm_kwargs(c: dict) -> dict:
    """SopChunk kwargs; columns added by migration 0003 are only set when the ORM model has them."""
    kw = {"section": c["section"], "page": c["page"], "text": c["text"]}
    extra = {"heading_path": c["heading_path"], "page_end": c["page_end"], "char_start": c["char_start"],
             "char_end": c["char_end"], "token_estimate": c["token_estimate"]}
    kw.update({k: v for k, v in extra.items() if hasattr(SopChunk, k)})
    return kw


def ingest_directory(db: Session, directory: Path = SOP_DIR) -> dict:
    """Idempotent upsert keyed by (sopCode, version); chunks rebuilt only when the file hash changes."""
    stats = {"documents": 0, "updated": 0, "chunks": 0}
    for path in sorted(directory.glob("*.md")):
        meta, body = parse_sop(path)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        sop = db.execute(select(MaintenanceSop).where(MaintenanceSop.sop_code == meta["sopCode"],
                                                      MaintenanceSop.version == meta["version"])).scalar_one_or_none()
        stats["documents"] += 1
        if sop is not None and sop.content_hash == digest:
            if sop.ingestion_status == "PENDING" and sop.chunks:
                sop.ingestion_status = "SUCCEEDED"  # seeded before the status was recorded
            stats["chunks"] += len(sop.chunks)
            continue
        if sop is None:
            sop = MaintenanceSop(sop_code=meta["sopCode"], version=meta["version"])
            db.add(sop)
        sop.title = meta["title"]
        sop.status = meta["status"]
        sop.effective_date = meta["effectiveDate"]
        sop.equipment_types = list(meta["equipmentTypes"])
        sop.fault_categories = list(meta["faultCategories"])
        sop.source_path = f"data/sops/{path.name}"
        sop.content_hash = digest
        sop.chunks.clear()
        sop.ingestion_status = "SUCCEEDED"  # parsed right here; only uploads are processed later
        db.flush()
        for i, c in enumerate(chunk_body(body)):
            sop.chunks.append(SopChunk(chunk_index=i, **chunk_orm_kwargs(c)))
        db.flush()
        stats["updated"] += 1
        stats["chunks"] += len(sop.chunks)
    return stats
