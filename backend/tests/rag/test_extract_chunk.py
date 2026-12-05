"""Pure unit tests (no DB): extractors, chunker, fusion/mode rules, embedding compatibility."""
from __future__ import annotations

import io

import pytest

from app.services.knowledge import embeddings
from app.services.knowledge.chunking import chunk_document
from app.services.knowledge.extract import ExtractionError, extract, extract_docx, extract_markdown, extract_pdf
from app.services.knowledge.retriever import SemanticResult, decide_mode, fuse

MD = """---
sopCode: X
---
# Title
## 1. Scope
Scope text here.
<!-- page: 2 -->
## 4. Diagnosis
### 4.2 Spindle
Check the spindle runout.

- step one
- step two
"""


def _pdf(lines_per_page: list[list[str]]) -> bytes:
    """Minimal text PDF written by hand (no extra dependency)."""
    objs: list[str] = []
    page_ids = []
    n = 3
    kids = []
    content_objs = []
    for lines in lines_per_page:
        stream = "BT /F1 11 Tf 50 750 Td 14 TL " + " ".join(f"({ln.replace('(', '[').replace(')', ']')}) Tj T*" for ln in lines) + " ET"
        content_objs.append((n, stream))
        page_ids.append(n + 1)
        kids.append(f"{n + 1} 0 R")
        n += 2
    body = {1: "<< /Type /Catalog /Pages 2 0 R >>", 2: f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"}
    font = n
    for (cid, stream), pid in zip(content_objs, page_ids):
        body[cid] = f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream"
        body[pid] = (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {cid} 0 R "
                     f"/Resources << /Font << /F1 {font} 0 R >> >> >>")
    body[font] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offs = {}
    for i in sorted(body):
        offs[i] = out.tell()
        out.write(f"{i} 0 obj\n{body[i]}\nendobj\n".encode("latin-1"))
    xref = out.tell()
    out.write(f"xref\n0 {len(body) + 1}\n0000000000 65535 f \n".encode())
    for i in sorted(body):
        out.write(f"{offs[i]:010d} 00000 n \n".encode())
    out.write(f"trailer\n<< /Size {len(body) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return out.getvalue()


def test_markdown_sections_pages_and_heading_path():
    doc = extract_markdown(MD.split("---", 2)[2])
    paths = [(s.heading_path, [p for _, p in s.paragraphs]) for s in doc.sections]
    assert paths[0] == ("1. Scope", [None])  # before any page marker
    assert ("4. Diagnosis > 4.2 Spindle", [2, 2, 2]) in paths
    assert doc.page_count == 2


def test_pdf_extraction_headings_pages_and_errors():
    data = _pdf([["1. Scope", "Applies to the press.", "2. Safety", "Lock out first."],
                 ["3. DIAGNOSIS STEPS", "Check relief valve pressure."]])
    doc = extract_pdf(data)
    assert doc.page_count == 2
    got = {s.section: [p for _, p in s.paragraphs] for s in doc.sections}
    assert got["1. Scope"] == [1] and got["2. Safety"] == [1]
    assert any("DIAGNOSIS" in k.upper() for k in got) or "3. DIAGNOSIS STEPS" in got
    chunks = chunk_document(doc)
    assert {c.page for c in chunks} <= {1, 2}
    with pytest.raises(ExtractionError):
        extract_pdf(b"%PDF-1.4 not really a pdf")
    with pytest.raises(ExtractionError):
        extract("x.pdf", b"")


def test_docx_extraction_headings_tables_and_page_flag():
    import docx

    d = docx.Document()
    d.add_paragraph("Preface that is not indexed")
    d.add_heading("1. Scope", 1)
    d.add_paragraph("Hydraulic press scope.")
    d.add_heading("2. Parts", 1)
    d.add_heading("2.1 Seals", 2)
    t = d.add_table(rows=2, cols=2)
    t.cell(0, 0).text, t.cell(0, 1).text = "Part", "Qty"
    t.cell(1, 0).text, t.cell(1, 1).text = "SP-HYD-SEAL-200", "2"
    buf = io.BytesIO()
    d.save(buf)
    doc = extract_docx(buf.getvalue())
    assert doc.page_approximate is True
    by = {s.heading_path: s for s in doc.sections}
    assert "1. Scope" in by and "2. Parts > 2.1 Seals" in by
    assert "SP-HYD-SEAL-200 | 2" in by["2. Parts > 2.1 Seals"].paragraphs[0][0]
    with pytest.raises(ExtractionError):
        extract_docx(b"PK not a docx")


def test_unsupported_and_empty_markdown_rejected():
    with pytest.raises(ExtractionError):
        extract("x.exe", b"MZ")
    with pytest.raises(ExtractionError):
        extract("x.md", b"no headings at all")


def test_chunker_respects_size_overlap_and_headings():
    long_para = " ".join(f"Sentence number {i} about the hydraulic relief valve." for i in range(60))
    body = f"## 1. A\n{long_para}\n## 2. B\nShort text under B.\n"
    doc = extract_markdown(body)
    chunks = chunk_document(doc, max_tokens=100, overlap_tokens=15)
    a = [c for c in chunks if c.section == "1. A"]
    b = [c for c in chunks if c.section == "2. B"]
    assert len(a) > 2 and len(b) == 1
    assert all(c.token_estimate <= 100 + 15 + 5 for c in a)
    assert "Short text" not in " ".join(c.text for c in a)  # never across a heading
    assert b[0].text == "Short text under B."  # no overlap carried over a heading
    # overlap: each following chunk starts with the tail of the previous chunk
    for prev, nxt in zip(a, a[1:]):
        tail = prev.text[-40:].split(" ", 1)[-1]
        assert tail[-15:] in nxt.text[:200]
    assert all(c.char_end >= c.char_start for c in chunks)
    assert all(c.heading_path for c in chunks)


def test_chunker_page_span():
    # a page marker inside a section: both pages land in one chunk with page..page_end
    doc = extract_markdown("<!-- page: 1 -->\n## 1. A\nfirst para.\n<!-- page: 2 -->\nsecond para.\n")
    c = chunk_document(doc)
    assert (c[0].page, c[0].page_end) == (1, 2)


def test_mode_decision_and_reasons():
    assert decide_mode(SemanticResult(reason="NOT_CONFIGURED")) == ("KEYWORD_ONLY", "NOT_CONFIGURED")
    assert decide_mode(SemanticResult(reason="EMBEDDING_FAILED")) == ("KEYWORD_ONLY", "EMBEDDING_FAILED")
    assert decide_mode(SemanticResult()) == ("KEYWORD_ONLY", "NO_EMBEDDED_CHUNKS")  # nothing scored ≠ hybrid
    assert decide_mode(SemanticResult(scores={"a": 0.9})) == ("HYBRID", None)


def _kw(score, passes=True):
    return {"keywordScore": score, "passes": passes}


def test_fuse_keyword_only_and_hybrid_threshold():
    kw = {"a": _kw(0.9), "b": _kw(0.3, passes=False)}
    out = fuse(kw, SemanticResult(reason="NOT_CONFIGURED"), semantic_min=0.7, rrf_k=60)
    assert [f.chunk_id for f in out] == ["a"] and out[0].semantic_score is None
    sem = SemanticResult(scores={"b": 0.5, "c": 0.8, "a": 0.6},
                         rows={"c": {"sop_code": "S"}, "b": {}, "a": {}})
    out = {f.chunk_id: f for f in fuse(kw, sem, semantic_min=0.7, rrf_k=60)}
    assert set(out) == {"a", "c"}  # a passes keyword; c passes semantic; b passes neither
    assert out["a"].score > 1 / 61  # fused from both lists
    assert out["c"].keyword_score == 0.0


def test_embedding_compatibility_rules():
    v = [0.1] * 768
    assert embeddings.is_compatible("m1", v, "m1", 768)
    assert not embeddings.is_compatible("m0", v, "m1", 768)  # model mismatch
    assert not embeddings.is_compatible("m1", v, "m1", 3072)  # dimension mismatch
    assert not embeddings.is_compatible("m1", None, "m1", 768)
    assert embeddings.cosine([1, 0], [1, 0, 0]) == 0.0
    assert embeddings.cosine([1, 0], [1, 0]) == pytest.approx(1.0)
