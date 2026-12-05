"""Optional Gemini embeddings (google-genai SDK, `client.models.embed_content`).

Used only when GEMINI_API_KEY (or Vertex AI project) AND GEMINI_EMBEDDING_MODEL are configured.
Vectors are stored as JSONB float arrays (pgvector is not available); cosine similarity is computed
in Python. Any failure leaves the system in KEYWORD_ONLY mode — nothing is faked.

Compatibility rule (spec §5): a stored chunk vector is comparable with a query vector only when its
`embedding_model` equals the configured model AND its dimension equals the query vector's dimension.
"""
from __future__ import annotations

import logging
import math
import time
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.models import MaintenanceSop, SopChunk

log = logging.getLogger("factoryverse.embeddings")
BATCH = 50
DOC_TASK = "RETRIEVAL_DOCUMENT"
QUERY_TASK = "RETRIEVAL_QUERY"


class EmbeddingError(Exception):
    """Embedding call failed or returned unusable vectors. `reason` is a short, secret-free classification."""

    def __init__(self, reason: str, detail: str = ""):
        super().__init__(reason)
        self.reason = reason
        self.detail = detail


# Process-local counters (failure metrics). Reset with reset_metrics(); exposed via metrics().
_METRICS = {"calls": 0, "ok": 0, "failed": 0, "retries": 0, "reused_vectors": 0, "last_error": None}
EMBED_TIMEOUT_MS = 30_000
MAX_ATTEMPTS = 3
BACKOFF_SECONDS = (0.5, 1.5)


def metrics() -> dict:
    return dict(_METRICS)


def reset_metrics() -> None:
    _METRICS.update(calls=0, ok=0, failed=0, retries=0, reused_vectors=0, last_error=None)


def auth_mode() -> str:
    """Which credential path the embedding client uses. Vertex AI (Application Default Credentials) wins when
    GOOGLE_GENAI_USE_VERTEXAI is true and a project is set; otherwise a Developer API key; otherwise none.
    The same decision is used for chunks and queries, so both always share one model space."""
    s = get_settings()
    if s.google_genai_use_vertexai and s.google_cloud_project:
        return "vertex_adc"
    if s.gemini_api_key:
        return "developer_api_key"
    return "none"


def _client():
    from google import genai  # imported lazily: optional dependency path
    from google.genai import types

    s = get_settings()
    opts = types.HttpOptions(timeout=EMBED_TIMEOUT_MS)
    mode = auth_mode()
    if mode == "vertex_adc":
        return genai.Client(vertexai=True, project=s.google_cloud_project, location=s.google_cloud_location,
                            http_options=opts)
    if mode == "developer_api_key":
        return genai.Client(vertexai=False, api_key=s.gemini_api_key, http_options=opts)
    raise EmbeddingError("NOT_CONFIGURED")


def classify_error(exc: Exception) -> tuple[str, bool]:
    """(reason, retryable). Never includes the message text (it can echo request details)."""
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    status = str(getattr(exc, "status", "") or "").upper()
    name = exc.__class__.__name__
    if isinstance(exc, EmbeddingError):
        return exc.reason, False
    if code in (401, 403) or status in ("PERMISSION_DENIED", "UNAUTHENTICATED"):
        return "PERMISSION_DENIED", False
    if code == 429 or status == "RESOURCE_EXHAUSTED":
        return "RATE_LIMITED", True
    if isinstance(code, int) and code >= 500:
        return "UPSTREAM_ERROR", True
    if isinstance(code, int) and 400 <= code < 500:
        return "BAD_REQUEST", False
    if "timeout" in name.lower() or isinstance(exc, TimeoutError):
        return "TIMEOUT", True
    if isinstance(exc, (ConnectionError, OSError)) or "connect" in name.lower() or "network" in name.lower():
        return "NETWORK", True
    return name, False


def validate_vectors(vectors, expected: int, expected_dim: int | None = None) -> list[list[float]]:
    """Reject empty, short, ragged, non-numeric or non-finite output instead of storing it."""
    if not isinstance(vectors, list) or len(vectors) != expected:
        raise EmbeddingError("MALFORMED_RESPONSE", f"expected {expected} vectors")
    dim = expected_dim or (len(vectors[0]) if vectors and vectors[0] else 0)
    out: list[list[float]] = []
    for v in vectors:
        if not v or len(v) != dim:
            raise EmbeddingError("DIMENSION_MISMATCH", f"expected dimension {dim}")
        try:
            fv = [float(x) for x in v]
        except (TypeError, ValueError):
            raise EmbeddingError("MALFORMED_RESPONSE", "non-numeric value") from None
        if not all(math.isfinite(x) for x in fv):
            raise EmbeddingError("NON_FINITE_VALUES")
        if not any(fv):
            raise EmbeddingError("ZERO_VECTOR")
        out.append(fv)
    return out


def _call_with_retry(fn, sleep=time.sleep):
    last: Exception | None = None
    for attempt in range(MAX_ATTEMPTS):
        _METRICS["calls"] += 1
        try:
            res = fn()
            _METRICS["ok"] += 1
            return res
        except Exception as exc:  # noqa: BLE001
            reason, retryable = classify_error(exc)
            _METRICS["failed"] += 1
            _METRICS["last_error"] = reason
            last = exc
            if not retryable or attempt == MAX_ATTEMPTS - 1:
                raise EmbeddingError(reason) from exc
            _METRICS["retries"] += 1
            sleep(BACKOFF_SECONDS[min(attempt, len(BACKOFF_SECONDS) - 1)])
    raise EmbeddingError("UNKNOWN") from last


def embed_texts(texts: list[str], task_type: str = DOC_TASK) -> list[list[float]]:
    s = get_settings()
    if not s.embeddings_enabled:
        raise AppError(503, "UPSTREAM_UNAVAILABLE", "Embeddings are not configured.")
    from google.genai import types

    client = _client()
    cfg = types.EmbedContentConfig(task_type=task_type)
    out: list[list[float]] = []
    for i in range(0, len(texts), BATCH):
        part = texts[i:i + BATCH]
        resp = _call_with_retry(lambda part=part: client.models.embed_content(
            model=s.gemini_embedding_model, contents=part, config=cfg))
        try:
            raw = [list(e.values) for e in resp.embeddings]
        except Exception:  # noqa: BLE001
            raise EmbeddingError("MALFORMED_RESPONSE") from None
        out.extend(validate_vectors(raw, len(part), len(out[0]) if out else None))
    return out


def embed_query(query: str) -> list[float]:
    return embed_texts([query], QUERY_TASK)[0]


def smoke_test(text: str = "spindle vibration") -> dict:
    """One real call: returns model, auth mode, dimension and latency. Never returns the vector."""
    t0 = time.monotonic()
    v = embed_query(text)
    return {"model": get_settings().gemini_embedding_model, "authMode": auth_mode(), "dimension": len(v),
            "latencyMs": int((time.monotonic() - t0) * 1000), "finite": all(math.isfinite(x) for x in v)}


def chunk_embedding_text(c: SopChunk) -> str:
    return f"{getattr(c, 'heading_path', None) or c.section}\n{c.text}"


def embed_chunks(db: Session, chunks: list[SopChunk]) -> tuple[int, str | None]:
    """Embed the given chunks. Returns (embedded count, reason or None). Never raises.

    Identical embedding text is embedded once per call and, when the same text already has a vector from the
    configured model (e.g. re-ingesting an unchanged document), that stored vector is reused: no repeat API call.
    """
    s = get_settings()
    if not s.embeddings_enabled:
        return 0, "NOT_CONFIGURED"
    if not chunks:
        return 0, None
    model = s.gemini_embedding_model
    texts = [chunk_embedding_text(c) for c in chunks]
    try:
        known: dict[str, list[float]] = {}
        for prev in db.execute(select(SopChunk).where(SopChunk.embedding.is_not(None), SopChunk.embedding_model == model)
                               .where(SopChunk.text.in_([c.text for c in chunks]))).scalars():
            known.setdefault(chunk_embedding_text(prev), prev.embedding)
        todo = list(dict.fromkeys(t for t in texts if t not in known))
        _METRICS["reused_vectors"] += len(set(texts)) - len(todo)
        fresh = dict(zip(todo, embed_texts(todo, DOC_TASK))) if todo else {}
        vectors = [known.get(t) or fresh[t] for t in texts]
        validate_vectors(vectors, len(chunks))
    except Exception as exc:  # noqa: BLE001
        reason = classify_error(exc)[0]
        log.warning("embedding failed, staying KEYWORD_ONLY: %s", reason)
        return 0, reason
    now = datetime.now(timezone.utc)
    for c, v in zip(chunks, vectors):
        c.embedding = v
        c.embedding_model = model
        for attr, val in (("embedding_dim", len(v)), ("embedding_task", DOC_TASK), ("embedded_at", now)):
            if hasattr(SopChunk, attr):
                setattr(c, attr, val)
    db.flush()
    return len(chunks), None


def embed_missing_chunks(db: Session) -> int:
    """Embed APPROVED chunks lacking an embedding for the configured model. Returns count embedded."""
    s = get_settings()
    if not s.embeddings_enabled:
        return 0
    chunks = list(db.execute(
        select(SopChunk).join(MaintenanceSop).where(MaintenanceSop.status == "APPROVED")
        .where((SopChunk.embedding.is_(None)) | (SopChunk.embedding_model != s.gemini_embedding_model))
    ).scalars())
    return embed_chunks(db, chunks)[0]


def is_compatible(chunk_model: str | None, vector: list | None, current_model: str, query_dim: int | None = None) -> bool:
    """Model name must match; dimension must equal the query's (when known)."""
    if not vector or chunk_model != current_model:
        return False
    return query_dim is None or len(vector) == query_dim


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0
