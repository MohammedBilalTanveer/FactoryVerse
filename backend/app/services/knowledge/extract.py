"""Format extractors → a neutral `ExtractedDoc` of sections made of (text, page) paragraphs.

Markdown: `## n. Section` / `### n.m Sub` headings + `<!-- page: N -->` markers.
PDF (pypdf): page-by-page; numbered-heading and ALL-CAPS-line heading detection; table rows stay as text.
DOCX (python-docx): Heading styles → sections; tables → pipe-separated rows; page is an estimate
(explicit/rendered page breaks) so `page_approximate` is True.
"""
from __future__ import annotations

import io
import re
import time
from dataclasses import dataclass, field

PAGE_RE = re.compile(r"<!--\s*page:\s*(\d+)\s*-->")
MD_HEADING_RE = re.compile(r"^(#{2,4})\s+(.+?)\s*$")
NUM_HEADING_RE = re.compile(r"^(\d+(?:\.\d+){0,3})\.?\s+([A-Z][^\n]{2,78})$")
LIST_ITEM_RE = re.compile(r"^(?:[-•*]\s+|\d+[.)]\s+)")


# Extraction runs inline in a background thread: bound its wall-clock time and paragraph count.
EXTRACT_TIME_BUDGET_SECONDS = 60.0
MAX_PARAGRAPHS = 200_000


class ExtractionError(ValueError):
    """The file could not be parsed (corrupt, encrypted, empty, or no extractable text)."""


def _check_budget(deadline: float) -> None:
    if time.monotonic() > deadline:
        raise ExtractionError(f"Extraction exceeded the {EXTRACT_TIME_BUDGET_SECONDS:g}s time budget.")


@dataclass
class Section:
    heading_path: str
    section: str
    paragraphs: list[tuple[str, int | None]] = field(default_factory=list)


@dataclass
class ExtractedDoc:
    sections: list[Section]
    page_count: int | None = None
    page_approximate: bool = False
    title: str | None = None


class _Builder:
    """Maintains the heading stack and collects paragraphs per section."""

    def __init__(self) -> None:
        self.sections: list[Section] = []
        self._stack: list[tuple[int, str]] = []
        self._cur: Section | None = None
        self._deadline = time.monotonic() + EXTRACT_TIME_BUDGET_SECONDS
        self._count = 0

    def heading(self, level: int, title: str) -> None:
        title = re.sub(r"\s+", " ", title).strip()
        while self._stack and self._stack[-1][0] >= level:
            self._stack.pop()
        self._stack.append((level, title))
        self._cur = Section(" > ".join(t for _, t in self._stack), title)
        self.sections.append(self._cur)

    def para(self, text: str, page: int | None) -> None:
        _check_budget(self._deadline)
        text = text.strip()
        if text and self._cur is not None:  # text before the first heading (title block) is not indexed
            self._count += 1
            if self._count > MAX_PARAGRAPHS:
                raise ExtractionError(f"Document has more than {MAX_PARAGRAPHS} paragraphs.")
            self._cur.paragraphs.append((text, page))

    def done(self) -> list[Section]:
        return [s for s in self.sections if s.paragraphs]


def _paragraphs(lines: list[str]) -> list[str]:
    """Group consecutive lines into paragraphs; blank lines and list items start a new paragraph."""
    out: list[str] = []
    cur: list[str] = []
    for ln in lines:
        s = ln.rstrip()
        if not s.strip():
            if cur:
                out.append("\n".join(cur))
                cur = []
        elif LIST_ITEM_RE.match(s.strip()) and cur:
            out.append("\n".join(cur))
            cur = [s.strip()]
        else:
            cur.append(s.strip())
    if cur:
        out.append("\n".join(cur))
    return out


# ───────────── markdown ─────────────
def extract_markdown(body: str) -> ExtractedDoc:
    b = _Builder()
    page: int | None = None
    max_page = 0
    buf: list[str] = []

    def flush() -> None:
        for p in _paragraphs(buf):
            b.para(p, page)
        buf.clear()

    for line in body.splitlines():
        m = PAGE_RE.search(line)
        if m:
            flush()
            page = int(m.group(1))
            max_page = max(max_page, page)
            continue
        h = MD_HEADING_RE.match(line)
        if h:
            flush()
            b.heading(len(h.group(1)) - 1, h.group(2))
            continue
        buf.append(line)
    flush()
    return ExtractedDoc(b.done(), page_count=max_page or None)


def extract_markdown_text(raw: str) -> ExtractedDoc:
    """Markdown with optional YAML front matter (stripped; metadata is parsed by the caller)."""
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) == 3:
            raw = parts[2]
    return extract_markdown(raw)


# ───────────── pdf ─────────────
def _is_caps_heading(line: str) -> bool:
    letters = [c for c in line if c.isalpha()]
    return len(letters) >= 4 and len(line) <= 70 and line == line.upper() and not line.endswith(".")


MAX_PDF_PAGES = 1000
MAX_TEXT_CHARS = 5_000_000


def extract_pdf(data: bytes) -> ExtractedDoc:
    try:
        from pypdf import PdfReader
    except ImportError as exc:  # pragma: no cover
        raise ExtractionError("pypdf is not installed") from exc
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ExtractionError("PDF is encrypted")
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ExtractionError(f"PDF has {len(reader.pages)} pages; the limit is {MAX_PDF_PAGES}.")
        pages = []
        total = 0
        deadline = time.monotonic() + EXTRACT_TIME_BUDGET_SECONDS
        for p in reader.pages:
            _check_budget(deadline)
            t = p.extract_text() or ""
            total += len(t)
            if total > MAX_TEXT_CHARS:
                raise ExtractionError("PDF text exceeds the extraction limit.")
            pages.append(t)
    except ExtractionError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ExtractionError(f"PDF could not be read: {exc.__class__.__name__}") from exc
    if not any(t.strip() for t in pages):
        raise ExtractionError("PDF has no extractable text (scanned image? OCR is not supported)")
    b = _Builder()
    for pno, text in enumerate(pages, 1):
        buf: list[str] = []

        def flush() -> None:
            for p in _paragraphs(buf):
                b.para(p, pno)
            buf.clear()

        for line in text.splitlines():
            s = line.strip()
            m = NUM_HEADING_RE.match(s)
            if m and not s.endswith(".") and len(s.split()) <= 12:
                flush()
                b.heading(m.group(1).count(".") + 1, s)
            elif s and _is_caps_heading(s):
                flush()
                b.heading(1, s.title())
            else:
                buf.append(line)
        flush()
    sections = b.done()
    if not sections:
        # No headings detected: index the text under one generic section.
        b2 = _Builder()
        b2.heading(1, "Document")
        for pno, text in enumerate(pages, 1):
            for p in _paragraphs(text.splitlines()):
                b2.para(p, pno)
        sections = b2.done()
    return ExtractedDoc(sections, page_count=len(pages))


# ───────────── docx ─────────────
def extract_docx(data: bytes) -> ExtractedDoc:
    try:
        import docx  # python-docx
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError as exc:  # pragma: no cover
        raise ExtractionError("python-docx is not installed") from exc
    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001
        raise ExtractionError(f"DOCX could not be read: {exc.__class__.__name__}") from exc
    b = _Builder()
    page = 1
    W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    started = False
    for child in document.element.body.iterchildren():
        tag = child.tag.replace(W, "")
        if tag == "p":
            par = Paragraph(child, document)
            page += sum(1 for _ in child.iter(W + "lastRenderedPageBreak"))
            page += sum(1 for br in child.iter(W + "br") if br.get(W + "type") == "page")
            text = par.text.strip()
            style = (par.style.name if par.style is not None else "") or ""
            m = re.match(r"Heading\s*(\d)", style)
            if m and text:
                b.heading(int(m.group(1)), text)
                started = True
            elif text and started and style != "Title":
                b.para(text, page)
        elif tag == "tbl" and started:
            table = Table(child, document)
            rows = []
            for row in table.rows:
                cells: list[str] = []
                for c in row.cells:
                    t = re.sub(r"\s+", " ", c.text).strip()
                    if not cells or cells[-1] != t:  # merged cells repeat their text
                        cells.append(t)
                rows.append(" | ".join(cells))
            b.para("\n".join(rows), page)
    sections = b.done()
    if not sections:
        raise ExtractionError("DOCX has no headed text content (use Heading styles)")
    return ExtractedDoc(sections, page_count=page, page_approximate=True)


def extract(filename: str, data: bytes) -> ExtractedDoc:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext == "pdf":
        return extract_pdf(data)
    if ext == "docx":
        return extract_docx(data)
    if ext in ("md", "markdown"):
        try:
            doc = extract_markdown_text(data.decode("utf-8"))
        except UnicodeDecodeError as exc:
            raise ExtractionError("Markdown must be UTF-8 text") from exc
        if not doc.sections:
            raise ExtractionError("No `## Heading` sections with text found")
        return doc
    raise ExtractionError(f"Unsupported file type .{ext}")
