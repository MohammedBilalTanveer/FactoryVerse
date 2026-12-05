"""API-INTEGRATION + SECURITY: extraction boundaries, malformed/scanned/large files, resource limits,
path handling, re-ingestion and interrupted-ingestion recovery. Real PostgreSQL; ingestion runs in-process."""
from __future__ import annotations

import io
import json
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from app.core.errors import AppError
from app.db.session import new_session
from app.models import MaintenanceSop
from app.services.knowledge import documents as kd, extract as kx
from app.services.knowledge.extract import ExtractionError
from tests.rag.test_extract_chunk import _pdf
from tests.rag.test_knowledge_api import MD_V1, _upload, created, login  # noqa: F401  (fixtures)

pytestmark = pytest.mark.needs_migration_0003


def _doc(client, headers, doc_id):
    return client.get(f"/api/knowledge/documents/{doc_id}", headers=headers).json()


def _md(code, body="## 1. Scope\nZorbulon boundary body text.\n"):
    return f'---\nsopCode: {code}\ntitle: Boundary {code}\nversion: "1.0"\nequipmentTypes: [HYDRAULIC_PRESS]\nfaultCategories: [PRESSURE]\n---\n{body}'.encode()


def _docx_zip(entries: dict[str, bytes], compress=zipfile.ZIP_DEFLATED) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compress) as z:
        for name, data in entries.items():
            z.writestr(name, data)
    return buf.getvalue()


# ───────────── malformed / empty / scanned ─────────────
def test_scanned_pdf_without_text_fails_with_clear_message(client, login, created):
    admin = login("admin.vikram")
    r = _upload(client, admin, "scan.pdf", _pdf([[""]]), {"sopCode": "TST-SCAN-1"})
    created.append(r.json()["id"])
    d = _doc(client, admin, r.json()["id"])
    assert d["ingestionStatus"] == "FAILED" and d["status"] == "PROCESSING"
    assert "no extractable text" in d["ingestionError"] and "OCR is not supported" in d["ingestionError"]
    assert d["chunks"] == []
    assert client.post(f"/api/knowledge/documents/{d['id']}/submit-review", headers=admin).status_code == 409


@pytest.mark.parametrize("name,data,expect", [
    ("trunc.pdf", b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog", "PDF could not be read"),
    ("badxml.docx", None, "DOCX could not be read"),
    ("nohead.md", b"just a paragraph with no headings at all\n", "No `## Heading` sections"),
])
def test_malformed_documents_fail_recorded_not_raised(client, login, created, name, data, expect):
    admin = login("admin.vikram")
    if name == "badxml.docx":
        data = _docx_zip({"word/document.xml": b"<w:document><unclosed"})
    r = _upload(client, admin, name, data, {"sopCode": f"TST-{name.split('.')[0].upper()}"})
    assert r.status_code == 201, r.text
    created.append(r.json()["id"])
    d = _doc(client, admin, r.json()["id"])
    assert d["ingestionStatus"] == "FAILED" and expect in d["ingestionError"], d["ingestionError"]
    assert any(a["action"] == "knowledge.ingestion_failed" for a in d["ingestionLog"])


def test_docx_without_heading_styles_fails_explicitly(client, login, created):
    import docx

    dx = docx.Document()
    dx.add_paragraph("Plain paragraph, no heading style.")
    buf = io.BytesIO()
    dx.save(buf)
    admin = login("admin.vikram")
    r = _upload(client, admin, "plain.docx", buf.getvalue(), {"sopCode": "TST-PLAIN-1"})
    created.append(r.json()["id"])
    d = _doc(client, admin, r.json()["id"])
    assert d["ingestionStatus"] == "FAILED" and "Heading styles" in d["ingestionError"]


def test_spoofed_content_is_rejected_at_upload(client, login):
    admin = login("admin.vikram")
    assert _upload(client, admin, "x.pdf", _docx_zip({"word/document.xml": b"<a/>"})).status_code == 415
    assert _upload(client, admin, "x.docx", b"%PDF-1.4 not a zip").status_code == 415
    assert _upload(client, admin, "x.md", b"## 1. A\n\x00binary").status_code == 415
    assert _upload(client, admin, "x.md", b"\xff\xfe## 1. A\n").status_code == 415
    assert _upload(client, admin, "x.pdf.exe", b"%PDF-1.4").status_code == 415


# ───────────── SECURITY: resource limits and paths ─────────────
def test_zip_bomb_docx_is_rejected_before_parsing(client, login):
    bomb = _docx_zip({"word/document.xml": b"<w:document>" + b" " * (40 * 1024 * 1024) + b"</w:document>"})
    assert len(bomb) < kd.MAX_BYTES  # small upload, huge expansion
    r = _upload(client, login("admin.vikram"), "bomb.docx", bomb)
    assert r.status_code == 415 and "compression ratio" in r.text


def test_docx_with_traversal_entry_is_rejected(client, login):
    evil = _docx_zip({"word/document.xml": b"<w:document/>", "../../evil.xml": b"x"})
    r = _upload(client, login("admin.vikram"), "evil.docx", evil)
    assert r.status_code == 415 and "unsafe entry path" in r.text


def test_zip_limits_unit():
    mk = lambda name, size, comp: SimpleNamespace(filename=name, file_size=size, compress_size=comp)  # noqa: E731
    kd.check_zip_limits([mk("word/document.xml", 1000, 500)])
    with pytest.raises(AppError):
        kd.check_zip_limits([mk("C:/x", 1, 1)])
    with pytest.raises(AppError):
        kd.check_zip_limits([mk("/etc/passwd", 1, 1)])
    with pytest.raises(AppError) as e:
        kd.check_zip_limits([mk(f"w/{i}.xml", 1000, 900) for i in range(kd.MAX_ZIP_ENTRIES + 1)])
    assert e.value.status_code == 415
    with pytest.raises(AppError) as e:   # many moderately compressed entries exceeding the total budget
        kd.check_zip_limits([mk(f"w/{i}.xml", 30 * 1024 * 1024, 20 * 1024 * 1024) for i in range(4)])
    assert e.value.status_code == 413


def test_pdf_page_and_text_limits(monkeypatch):
    pdf = _pdf([["1. A", "text one."], ["2. B", "text two."]])
    monkeypatch.setattr(kx, "MAX_PDF_PAGES", 1)
    with pytest.raises(ExtractionError, match="limit"):
        kx.extract_pdf(pdf)
    monkeypatch.setattr(kx, "MAX_PDF_PAGES", 1000)
    monkeypatch.setattr(kx, "MAX_TEXT_CHARS", 5)
    with pytest.raises(ExtractionError, match="extraction limit"):
        kx.extract_pdf(pdf)


def test_upload_filename_cannot_escape_the_storage_directory(client, login, created, tmp_path, monkeypatch):
    monkeypatch.setenv("KNOWLEDGE_STORAGE_DIR", str(tmp_path / "store"))
    admin = login("admin.vikram")
    r = _upload(client, admin, "../../outside.md", _md("TST-PATH-1"))
    assert r.status_code == 201, r.text
    created.append(r.json()["id"])
    db = new_session()
    try:
        path = Path(db.get(MaintenanceSop, r.json()["id"]).storage_path).resolve()
    finally:
        db.close()
    assert path.parent == (tmp_path / "store").resolve()
    assert path.name.endswith(".md") and ".." not in path.name and path.exists()
    assert not (tmp_path.parent / "outside.md").exists()
    assert _doc(client, admin, r.json()["id"])["ingestionStatus"] == "SUCCEEDED"


def test_too_many_chunks_fails_ingestion(client, login, created, monkeypatch):
    monkeypatch.setattr(kd, "MAX_CHUNKS", 2)
    body = "".join(f"## {i}. Section {i}\nParagraph {i} zorbulon.\n" for i in range(1, 6))
    admin = login("admin.vikram")
    r = _upload(client, admin, "many.md", _md("TST-MANY-1", body))
    created.append(r.json()["id"])
    d = _doc(client, admin, r.json()["id"])
    assert d["ingestionStatus"] == "FAILED" and "too large to index" in d["ingestionError"]


# ───────────── large legitimate file ─────────────
def test_large_markdown_ingests_with_bounded_overlap(client, login, created):
    para = ("Zorbulon manifold inspection step: check seals, record readings, compare with the set point and note "
            "any deviation before closing the work order. ") * 6
    body = "".join(f"## {i}. Part {i}\n{para}\n\n{para}\n" for i in range(1, 121))  # ~220 KB, ~240 paragraphs
    admin = login("admin.vikram")
    r = _upload(client, admin, "large.md", _md("TST-LARGE-1", body))
    created.append(r.json()["id"])
    d = _doc(client, admin, r.json()["id"])
    assert d["ingestionStatus"] == "SUCCEEDED"
    chunks = d["chunks"]
    assert len(chunks) >= 120
    assert all(c["tokenEstimate"] <= 350 * 1.5 for c in chunks)          # chunk size stays bounded
    sections = [c["section"] for c in chunks]
    assert sections == sorted(sections, key=lambda s: int(s.split(".")[0]))  # chunks never cross/reorder sections


# ───────────── re-ingestion and interrupted ingestion ─────────────
def test_reingest_is_idempotent(client, login, created):
    admin = login("admin.vikram")
    r = _upload(client, admin, "re.md", _md("TST-RE-1", "## 1. A\nAlpha zorbulon.\n## 2. B\nBeta zorbulon.\n"))
    created.append(r.json()["id"])
    before = _doc(client, admin, r.json()["id"])
    assert client.post(f"/api/knowledge/documents/{r.json()['id']}/reingest", headers=admin).status_code == 200
    after = _doc(client, admin, r.json()["id"])
    assert [(c["section"], c["excerpt"]) for c in after["chunks"]] == [(c["section"], c["excerpt"]) for c in before["chunks"]]


def test_stalled_ingestion_can_be_retried_and_recovered(client, login, created):
    admin = login("admin.vikram")
    r = _upload(client, admin, "stall.md", _md("TST-STALL-1"))
    did = r.json()["id"]
    created.append(did)
    db = new_session()
    try:
        db.execute(text("UPDATE maintenance_sops SET ingestion_status='PROCESSING' WHERE id = CAST(:i AS uuid)"), {"i": did})
        db.commit()
        # a fresh PROCESSING row is a live worker: re-ingest refused
        assert client.post(f"/api/knowledge/documents/{did}/reingest", headers=admin).status_code == 409
        assert kd.recover_stalled_ingestions(db) == 0
        # a row untouched for longer than the stale window belongs to a dead worker
        old = datetime.now(timezone.utc) - timedelta(minutes=kd.STALE_INGESTION_MINUTES + 5)
        db.execute(text("UPDATE maintenance_sops SET updated_at = :t WHERE id = CAST(:i AS uuid)"), {"t": old, "i": did})
        db.commit()
        assert client.post(f"/api/knowledge/documents/{did}/reingest", headers=admin).status_code == 200
        db.execute(text("UPDATE maintenance_sops SET ingestion_status='PROCESSING', updated_at=:t WHERE id = CAST(:i AS uuid)"),
                   {"t": old, "i": did})
        db.commit()
        assert kd.recover_stalled_ingestions(db) == 1
        row = _doc(client, admin, did)
        assert row["ingestionStatus"] == "FAILED" and row["ingestionError"].startswith("INTERRUPTED")
    finally:
        db.close()
