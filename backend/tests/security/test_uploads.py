"""SECURITY: knowledge-document upload hardening (malformed/oversized files, zip bombs, traversal, unsafe content).

Limits covered: zip entry count / uncompressed size / ratio, PDF page cap, paragraph cap, extraction time budget,
sopCode path characters.
"""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest
from sqlalchemy import text

from app.db.session import new_session

MD = """---
sopCode: SEC-UP-{n}
title: Security upload {n}
version: "1.0"
documentType: MAINTENANCE_SOP
equipmentTypes: [HYDRAULIC_PRESS]
---
# SEC-UP-{n}
## 1. Scope
Harmless text {n}.
"""
_UNUSED = (b'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Scope</w:t></w:r></w:p>'
        b'<w:p><w:r><w:t>real content</w:t></w:r></w:p>')
NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


@pytest.fixture()
def storage(tmp_path, monkeypatch):
    d = tmp_path / "knowledge"
    monkeypatch.setenv("KNOWLEDGE_STORAGE_DIR", str(d))
    return d


@pytest.fixture()
def sup(client, auth):
    return auth("supervisor.meera")


@pytest.fixture()
def created():
    ids: list[str] = []
    yield ids
    db = new_session()
    try:
        for i in ids:
            db.execute(text("DELETE FROM audit_logs WHERE entity_id = :i"), {"i": i})
            db.execute(text("DELETE FROM maintenance_sops WHERE id = CAST(:i AS uuid)"), {"i": i})
        db.commit()
    finally:
        db.close()


def _count_docs() -> int:
    db = new_session()
    try:
        return db.execute(text("SELECT count(*) FROM maintenance_sops")).scalar_one()
    finally:
        db.close()


def _files(storage: Path) -> list[Path]:
    return [p for p in storage.rglob("*") if p.is_file()] if storage.exists() else []


def _up(client, headers, name, data, meta=None, created=None):
    r = client.post("/api/knowledge/documents", headers=headers, files={"file": (name, data)},
                    data={"metadata": json.dumps(meta or {})})
    if created is not None and r.status_code == 201:
        created.append(r.json()["id"])
    return r


def _docx(document_xml: bytes, extra: dict[str, bytes] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        z.writestr("word/document.xml", document_xml)
        for k, v in (extra or {}).items():
            z.writestr(k, v)
    return buf.getvalue()


def _real_docx(extra_paras: int = 0, extra_entries: int = 0, extra_files: dict[str, bytes] | None = None) -> bytes:
    """A genuine DOCX (built by python-docx) whose document.xml / package is then inflated."""
    import docx

    d = docx.Document()
    d.add_heading("Scope", level=1)
    d.add_paragraph("real content that must be ingested when limits are absent")
    buf = io.BytesIO()
    d.save(buf)
    if not (extra_paras or extra_entries or extra_files):
        return buf.getvalue()
    src = zipfile.ZipFile(io.BytesIO(buf.getvalue()))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for item in src.infolist():
            data = src.read(item.filename)
            if item.filename == "word/document.xml":
                para = (b"<w:p><w:r><w:t>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                        b"</w:t></w:r></w:p>")
                data = data.replace(b"</w:body>", para * extra_paras + b"</w:body>")
            z.writestr(item.filename, data)
        for i in range(extra_entries):
            z.writestr(f"word/media/f{i}.bin", b"")
        for k, v in (extra_files or {}).items():
            z.writestr(k, v)
    return out.getvalue()


def _status(client, headers, doc_id) -> dict:
    return client.get(f"/api/knowledge/documents/{doc_id}", headers=headers).json()


# ── size limits ────────────────────────────────────────────────
def test_oversized_upload_rejected_without_side_effects(client, sup, storage):
    before = _count_docs()
    r = _up(client, sup, "big.md", b"# x\n" + b"a" * (21 * 1024 * 1024))
    assert r.status_code == 413
    assert r.json()["error"]["code"] in ("PAYLOAD_TOO_LARGE", "FILE_TOO_LARGE")
    assert _count_docs() == before and _files(storage) == []


def test_oversized_json_body_rejected(client, auth):
    r = client.post("/api/work-orders/proposals", headers=auth("operator.ravi"),
                    content=b'{"symptom":"' + b"A" * (3 * 1024 * 1024) + b'"}')
    assert r.status_code == 413 and r.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_oversized_chunked_body_rejected(client, auth):
    def gen():
        for _ in range(40):
            yield b"A" * 100_000  # 4 MB, no Content-Length

    r = client.post("/api/work-orders/proposals", headers={**auth("operator.ravi"), "Content-Type": "application/json"},
                    content=gen())
    assert r.status_code == 413


def test_upload_rate_limited(client, sup, storage, created):
    codes = [_up(client, sup, "e.md", b"", created=created).status_code for _ in range(22)]
    assert 429 in codes and codes[0] in (400, 415)


# ── malformed content ──────────────────────────────────────────
@pytest.mark.parametrize("name,data", [
    ("empty.pdf", b""), ("fake.pdf", b"MZ\x90\x00 not a pdf"), ("fake.docx", b"PK\x03\x04junk"),
    ("fake.docx", b"%PDF-1.4"), ("bin.md", b"\x00\x01\x02binary"), ("latin.md", "caf\xe9".encode("latin-1")),
    ("run.exe", b"MZ"), ("run.html", b"<script>alert(1)</script>"), ("noext", b"abc"), ("x.pdf.exe", b"%PDF-1.4"),
    ("x.svg", b"<svg onload=alert(1)/>"), ("x.docx", b""),
])
def test_malformed_files_rejected_cleanly(client, sup, storage, name, data):
    before = _count_docs()
    r = _up(client, sup, name, data)
    assert r.status_code in (400, 415), (name, r.status_code, r.text[:200])
    assert r.json()["error"]["code"] in ("VALIDATION_ERROR", "UNSUPPORTED_FILE_TYPE")
    assert _count_docs() == before and _files(storage) == []  # no partial row, no partial file


def test_zip_without_document_xml_rejected(client, sup, storage):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("other.txt", "x")
    assert _up(client, sup, "a.docx", buf.getvalue()).status_code == 415
    assert _files(storage) == []


def test_corrupt_pdf_fails_ingestion_safely(client, sup, storage, created):
    r = _up(client, sup, "broken.pdf", b"%PDF-1.4\n" + b"garbage " * 50, {"sopCode": "SEC-BAD-PDF"}, created)
    assert r.status_code == 201
    d = _status(client, sup, r.json()["id"])
    assert d["ingestionStatus"] == "FAILED" and d["status"] != "APPROVED"
    assert "Traceback" not in json.dumps(d)


def test_malformed_xml_docx_fails_ingestion_safely(client, sup, storage, created):
    r = _up(client, sup, "bad.docx", _docx(b"<w:document <<< not xml"), {"sopCode": "SEC-BAD-XML"}, created)
    assert r.status_code in (201, 415)
    if r.status_code == 201:
        d = _status(client, sup, r.json()["id"])
        assert d["ingestionStatus"] == "FAILED" and "Traceback" not in json.dumps(d)


def test_xml_entity_expansion_docx_does_not_crash(client, sup, storage, created):
    laughs = ('<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">'
              '<!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;">]>'
              f'<w:document {NS}><w:body><w:p><w:r><w:t>&d;</w:t></w:r></w:p></w:body></w:document>').encode()
    r = _up(client, sup, "laughs.docx", _docx(laughs), {"sopCode": "SEC-LAUGH"}, created)
    assert r.status_code in (201, 415)  # never a 5xx
    if r.status_code == 201:
        assert _status(client, sup, r.json()["id"])["ingestionStatus"] in ("FAILED", "SUCCEEDED")


# ── archive bombs and parser limits ────────────────────────────
def test_docx_zip_bomb_rejected_or_failed(client, sup, storage, created):
    data = _real_docx(extra_paras=15_000)
    assert len(data) < 60_000
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert sum(i.file_size for i in z.infolist()) > 1_000_000  # >20x expansion
    r = _up(client, sup, "bomb.docx", data, {"sopCode": "SEC-BOMB"}, created)
    if r.status_code == 201:
        d = _status(client, sup, r.json()["id"])
        assert d["ingestionStatus"] == "FAILED", "a >20x-compression DOCX must not be ingested"
    else:
        assert r.status_code in (400, 413, 415)


def test_docx_with_many_entries_rejected(client, sup, storage, created):
    data = _real_docx(extra_entries=8_000)
    r = _up(client, sup, "many.docx", data, {"sopCode": "SEC-MANY"}, created)
    if r.status_code == 201:
        assert _status(client, sup, r.json()["id"])["ingestionStatus"] == "FAILED"
    else:
        assert r.status_code in (400, 413, 415)


def test_docx_with_traversal_entry_names_writes_nothing_outside_storage(client, sup, storage, created, tmp_path):
    body = (f'<?xml version="1.0"?><w:document {NS}><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r>'
            '<w:t>Scope</w:t></w:r></w:p><w:p><w:r><w:t>text</w:t></w:r></w:p></w:body></w:document>').encode()
    data = _docx(body, {"../../evil.txt": b"pwned", "..\\..\\evil2.txt": b"pwned", "/abs/evil3.txt": b"pwned"})
    r = _up(client, sup, "trav.docx", data, {"sopCode": "SEC-TRAV-ZIP"}, created)
    assert r.status_code in (201, 415)
    for p in (tmp_path.parent / "evil.txt", tmp_path / "evil.txt", Path("/abs/evil3.txt")):
        assert not p.exists()
    assert all(f.parent == storage for f in _files(storage))  # flat storage, nothing extracted


# ── path traversal and name handling ───────────────────────────
@pytest.mark.parametrize("name", ["../../../evil.md", "..\\..\\evil.md", "a/b/../../../c.md", "/etc/passwd.md",
                                  "C:\\Windows\\win.md", "ok\x00.exe.md", "x.md\r\nSet-Cookie: a=b"])
def test_traversal_filenames_never_control_storage_path(client, sup, storage, created, name):
    r = _up(client, sup, name, MD.format(n=abs(hash(name)) % 10_000).encode(), created=created)
    assert r.status_code in (201, 400, 415, 422), (name, r.status_code, r.text[:200])
    for f in _files(storage):
        assert f.parent == storage and f.name == f"{f.stem}{f.suffix}" and len(f.stem) == 64  # <sha256>.<ext>
    assert not (storage.parent / "evil.md").exists()
    assert not (storage.parent.parent / "evil.md").exists()


def test_stored_name_is_checksum_not_user_input(client, sup, storage, created):
    r = _up(client, sup, "My Manual (final).md", MD.format(n=1).encode(), created=created)
    assert r.status_code == 201
    names = [f.name for f in _files(storage)]
    assert len(names) == 1 and names[0].endswith(".md") and "Manual" not in names[0]


def test_malicious_metadata_cannot_inject_headers_or_paths(client, sup, storage, created):
    meta = {"sopCode": "../../x\r\nSet-Cookie: pwn=1", "title": "<img src=x onerror=alert(1)>"}
    r = _up(client, sup, "m.md", MD.format(n=2).encode(), meta, created)
    if r.status_code == 201:
        f = client.get(f"/api/knowledge/documents/{r.json()['id']}/file", headers=sup)
        cd = f.headers.get("content-disposition", "")
        assert "\r" not in cd and "\n" not in cd and "set-cookie" not in f.headers
    else:
        assert r.status_code in (400, 422)


@pytest.mark.parametrize("code", ["../../x", "a/b", "a\\b", "x..y", "bad\x07code", "line\nbreak"])
def test_sop_code_rejects_path_characters(client, sup, storage, created, code):
    r = _up(client, sup, "p.md", MD.format(n=7).encode(), {"sopCode": code}, created)
    assert r.status_code == 400 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert _files(storage) == []


def test_sop_code_accepts_seed_style_codes(client, sup, storage, created):
    r = _up(client, sup, "p.md", MD.format(n=8).encode(), {"sopCode": "SOP-HYD-003.A_1"}, created)
    assert r.status_code == 201


def test_extraction_time_budget_is_enforced(monkeypatch):
    from app.services.knowledge import extract as ex

    monkeypatch.setattr(ex, "EXTRACT_TIME_BUDGET_SECONDS", -1.0)
    with pytest.raises(ex.ExtractionError, match="time budget"):
        ex.extract("a.md", b"## Scope\ntext\n")
    with pytest.raises(ex.ExtractionError, match="time budget"):
        ex.extract("a.docx", _real_docx())


def test_extraction_paragraph_cap_is_enforced(monkeypatch):
    from app.services.knowledge import extract as ex

    monkeypatch.setattr(ex, "MAX_PARAGRAPHS", 2)
    with pytest.raises(ex.ExtractionError, match="paragraphs"):
        ex.extract("a.md", b"## Scope\n- a\n- b\n- c\n")


def test_pdf_page_cap_is_enforced(monkeypatch):
    from app.services.knowledge import extract as ex

    monkeypatch.setattr(ex, "MAX_PDF_PAGES", 0)
    from pypdf import PdfWriter

    w = PdfWriter()
    w.add_blank_page(width=10, height=10)
    buf = io.BytesIO()
    w.write(buf)
    pdf = buf.getvalue()
    with pytest.raises(ex.ExtractionError, match="the limit is"):
        ex.extract_pdf(pdf)


def test_duplicate_upload_is_409_and_stores_once(client, sup, storage, created):
    data = MD.format(n=3).encode()
    a = _up(client, sup, "d1.md", data, created=created)
    b = _up(client, sup, "d2.md", data, created=created)
    assert a.status_code == 201 and b.status_code == 409
    assert len(_files(storage)) == 1


# ── unsafe content is data, never markup or instructions ────────────────
def test_html_in_markdown_is_never_served_as_html(client, sup, storage, created):
    body = MD.format(n=4) + "\n<script>alert(1)</script>\n<iframe src=//evil></iframe>\n"
    r = _up(client, sup, "x.md", body.encode(), created=created)
    assert r.status_code == 201
    f = client.get(f"/api/knowledge/documents/{r.json()['id']}/file", headers=sup)
    assert f.status_code == 200
    assert "html" not in f.headers["content-type"].lower()
    assert f.headers["x-content-type-options"] == "nosniff"
    assert client.get(f"/api/knowledge/documents/{r.json()['id']}", headers=sup).headers["content-type"].startswith("application/json")


def test_unapproved_document_and_file_hidden_from_operators(client, sup, auth, storage, created):
    r = _up(client, sup, "h.md", MD.format(n=5).encode(), created=created)
    doc_id = r.json()["id"]
    op = auth("operator.ravi")
    assert client.get(f"/api/knowledge/documents/{doc_id}", headers=op).status_code == 404
    assert client.get(f"/api/knowledge/documents/{doc_id}/file", headers=op).status_code == 404
    listed = client.get("/api/knowledge/documents", headers=op).json()
    assert doc_id not in json.dumps(listed)


def test_uploader_cannot_approve_own_document(client, sup, storage, created):
    r = _up(client, sup, "s.md", MD.format(n=6).encode(), created=created)
    doc_id = r.json()["id"]
    client.post(f"/api/knowledge/documents/{doc_id}/submit-review", headers=sup)
    a = client.post(f"/api/knowledge/documents/{doc_id}/approve", headers=sup)
    assert a.status_code in (403, 409)
    if a.status_code == 403:
        assert a.json()["error"]["code"] == "SELF_APPROVAL_FORBIDDEN"
    assert _status(client, sup, doc_id)["status"] != "APPROVED"


def test_error_responses_do_not_leak_server_paths(client, sup, storage):
    r = _up(client, sup, "broken.pdf", b"not-a-pdf")
    assert str(storage) not in r.text and "Traceback" not in r.text and "site-packages" not in r.text
