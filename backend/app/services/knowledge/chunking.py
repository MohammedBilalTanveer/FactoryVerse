"""Structure-aware chunking: never crosses a heading; packs paragraphs up to N tokens (chars/4) with overlap."""
from __future__ import annotations

import re
from dataclasses import dataclass

from app.services.knowledge import settings
from app.services.knowledge.extract import ExtractedDoc

SENT_RE = re.compile(r"(?<=[.!?])\s+")


@dataclass
class Chunk:
    section: str
    heading_path: str
    page: int | None
    page_end: int | None
    text: str
    char_start: int
    char_end: int
    token_estimate: int


def estimate_tokens(text: str) -> int:
    return max(1, (len(text) + 3) // 4)


def _split_oversize(text: str, max_chars: int) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    pieces: list[str] = []
    cur = ""
    for sent in SENT_RE.split(text):
        while len(sent) > max_chars:  # no sentence boundary: hard cut on whitespace
            cut = sent.rfind(" ", 0, max_chars)
            cut = cut if cut > max_chars // 2 else max_chars
            if cur:
                pieces.append(cur)
                cur = ""
            pieces.append(sent[:cut].strip())
            sent = sent[cut:].strip()
        if cur and len(cur) + 1 + len(sent) > max_chars:
            pieces.append(cur)
            cur = ""
        cur = f"{cur} {sent}".strip() if cur else sent
    if cur:
        pieces.append(cur)
    return pieces


def _tail(text: str, overlap_chars: int) -> str:
    if overlap_chars <= 0 or len(text) <= overlap_chars:
        return ""
    t = text[-overlap_chars:]
    sp = t.find(" ")
    return t[sp + 1:] if 0 <= sp < len(t) - 1 else t


def chunk_document(doc: ExtractedDoc, max_tokens: int | None = None, overlap_tokens: int | None = None) -> list[Chunk]:
    """Overlap is carried only between chunks of the same section (never across a heading)."""
    max_chars = (max_tokens or settings.chunk_tokens()) * 4
    ov = settings.chunk_overlap() if overlap_tokens is None else overlap_tokens
    overlap_chars = min(ov * 4, max_chars // 2)
    chunks: list[Chunk] = []
    offset = 0
    for sec in doc.sections:
        units: list[tuple[str, int | None]] = []
        for text, page in sec.paragraphs:
            for piece in _split_oversize(text, max_chars):
                units.append((piece, page))
        cur: list[str] = []
        pages: list[int | None] = []
        cur_len = 0
        carry = ""
        start = offset
        pos = offset

        def emit(end_off: int) -> None:
            nonlocal carry, start
            body = "\n".join(cur).strip()
            text = f"{carry}\n{body}".strip() if carry else body
            ps = [p for p in pages if p is not None]
            chunks.append(Chunk(sec.section, sec.heading_path, min(ps) if ps else None, max(ps) if ps else None,
                                text, start, end_off, estimate_tokens(text)))
            carry = _tail(body, overlap_chars)
            start = end_off

        for text, page in units:
            add = len(text) + 1
            if cur and cur_len + len(carry) + add > max_chars:
                emit(pos)
                cur, pages, cur_len = [], [], 0
            cur.append(text)
            pages.append(page)
            cur_len += add
            pos += add
        if cur:
            emit(pos)
        offset = pos
    return chunks
