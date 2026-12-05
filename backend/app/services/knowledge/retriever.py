"""Retriever interface (spec §5): `keyword()`, `semantic()`, `fuse()` so pgvector can replace Python cosine later.

`fuse()` and `decide_mode()` are pure functions (unit-tested without a database).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

# Why a response is KEYWORD_ONLY (None when HYBRID).
MODE_REASONS = ("NOT_CONFIGURED", "EMBEDDING_FAILED", "NO_EMBEDDED_CHUNKS", "EMBEDDING_MODEL_MISMATCH")


@dataclass
class SemanticResult:
    scores: dict[str, float] = field(default_factory=dict)   # chunkId → cosine
    rows: dict[str, dict] = field(default_factory=dict)      # chunkId → chunk/document row (for citations)
    reason: str | None = None                                # set when semantic search could not run
    model: str | None = None
    detail: str | None = None                                # secret-free failure class (e.g. PERMISSION_DENIED)


@dataclass
class Fused:
    chunk_id: str
    score: float
    keyword_score: float
    semantic_score: float | None
    row: dict


class Retriever(Protocol):
    def keyword(self, db: Any, query: str, filters: Any) -> dict[str, dict]: ...

    def semantic(self, db: Any, query: str, filters: Any) -> SemanticResult: ...

    def fuse(self, keyword: dict[str, dict], semantic: SemanticResult, *, semantic_min: float, rrf_k: int) -> list[Fused]: ...


def decide_mode(sem: SemanticResult) -> tuple[str, str | None]:
    """HYBRID only when the query embedding succeeded and ≥ 1 semantic candidate scored."""
    if sem.reason is None and sem.scores:
        return "HYBRID", None
    return "KEYWORD_ONLY", sem.reason or "NO_EMBEDDED_CHUNKS"


def fuse(keyword: dict[str, dict], sem: SemanticResult, *, semantic_min: float, rrf_k: int) -> list[Fused]:
    """Keyword-only ranking, or reciprocal-rank fusion when the semantic side is usable.

    A chunk is returned when it passes the keyword threshold, or (HYBRID) its cosine ≥ semantic_min.
    """
    mode, _ = decide_mode(sem)
    out: list[Fused] = []
    if mode == "KEYWORD_ONLY":
        for cid, kw in keyword.items():
            if kw["passes"]:
                out.append(Fused(cid, kw["keywordScore"], kw["keywordScore"], None, kw))
        return out
    k_rank = {cid: i for i, cid in enumerate(sorted(keyword, key=lambda c: -keyword[c]["keywordScore"]), 1)}
    s_rank = {cid: i for i, cid in enumerate(sorted(sem.scores, key=lambda c: -sem.scores[c]), 1)}
    for cid in set(keyword) | set(sem.scores):
        kw = keyword.get(cid)
        score = sem.scores.get(cid)
        if not ((kw is not None and kw["passes"]) or (score is not None and score >= semantic_min)):
            continue
        rrf = (1 / (rrf_k + k_rank[cid]) if cid in k_rank else 0) + (1 / (rrf_k + s_rank[cid]) if cid in s_rank else 0)
        out.append(Fused(cid, round(rrf, 5), kw["keywordScore"] if kw else 0.0, score, kw or sem.rows[cid]))
    return out
