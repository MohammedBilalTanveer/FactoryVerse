"""Knowledge-pipeline tunables, read from the environment (defaults per KNOWLEDGE_RAG_UPGRADE_SPEC §4/§5)."""
from __future__ import annotations

import os


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default


def chunk_tokens() -> int:
    return max(50, _int("KNOWLEDGE_CHUNK_TOKENS", 350))


def chunk_overlap() -> int:
    return max(0, min(_int("KNOWLEDGE_CHUNK_OVERLAP", 40), chunk_tokens() // 2))


def rrf_k() -> int:
    return max(1, _int("KNOWLEDGE_RRF_K", 60))


# Tuned by the live evaluation (backend/tests/rag/test_live_hybrid_eval.py). Until a live run is recorded this is a placeholder.
DEFAULT_SEMANTIC_MIN = 0.75


def semantic_min() -> float:
    return _float("KNOWLEDGE_SEMANTIC_MIN", DEFAULT_SEMANTIC_MIN)
