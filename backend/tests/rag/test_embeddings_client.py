"""MOCKED-AI tests for the embedding client: auth-mode choice, vector validation, retry/timeout/error
classification, fallback reasons and no-repeat-call behaviour. A fake client stands in for Gemini; nothing here
proves the real API works (see test_live_hybrid_eval.py / test_live_embedding_smoke for that)."""
from __future__ import annotations

import math

import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import new_session
from app.models import SopChunk
from app.services.knowledge import embeddings as emb, search as ks


class _Err(Exception):
    def __init__(self, code=None, status=""):
        super().__init__("provider message that must never be surfaced")
        self.code, self.status = code, status


class _Resp:
    def __init__(self, vectors):
        self.embeddings = [type("E", (), {"values": v})() for v in vectors]


class FakeClient:
    """script: list of callables/exceptions/vector-lists consumed one per embed_content call."""

    def __init__(self, script, dim=4):
        self.script, self.dim, self.calls, self.texts = list(script), dim, 0, []
        self.models = self

    def embed_content(self, model, contents, config):
        self.calls += 1
        self.texts.extend(contents)
        step = self.script.pop(0) if self.script else "ok"
        if isinstance(step, Exception):
            raise step
        if step == "ok":
            return _Resp([[1.0] + [0.1 * (i + 1) for i in range(self.dim - 1)] for _ in contents])
        return step


@pytest.fixture()
def configured(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key-for-tests")
    monkeypatch.setenv("GEMINI_EMBEDDING_MODEL", "fake-embed-1")
    monkeypatch.setattr(emb.time, "sleep", lambda s: None)
    get_settings.cache_clear()
    emb.reset_metrics()
    yield
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.fixture()
def db(database):
    s = new_session()
    try:
        yield s
    finally:
        s.execute(text("UPDATE sop_chunks SET embedding = NULL, embedding_model = NULL"))
        s.commit()
        s.close()
        get_settings.cache_clear()


def _use(monkeypatch, client):
    monkeypatch.setattr(emb, "_client", lambda: client)
    return client


# ── auth mode ──
@pytest.mark.parametrize("vertex,project,key,expected", [
    ("true", "proj", "k", "vertex_adc"),        # the configured Vertex flag wins over a present API key
    ("false", "proj", "k", "developer_api_key"),
    ("true", "", "k", "developer_api_key"),     # Vertex without a project cannot work
    ("false", "", "", "none"),
])
def test_auth_mode_follows_configuration(monkeypatch, vertex, project, key, expected):
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", vertex)
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", project)
    monkeypatch.setenv("GEMINI_API_KEY", key)
    get_settings.cache_clear()
    try:
        assert emb.auth_mode() == expected
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


@pytest.mark.parametrize("requested,vertex,project,key,expected", [
    ("vertex", "false", "proj", "k", "vertex_adc"),        # an explicit mode wins over the legacy flag and the key
    ("vertex", "false", "", "k", "none"),                  # ... and never falls back to the other path
    ("api_key", "true", "proj", "k", "developer_api_key"),
    ("api_key", "true", "proj", "", "none"),
    ("auto", "true", "proj", "k", "vertex_adc"),
])
def test_explicit_auth_mode_wins(monkeypatch, requested, vertex, project, key, expected):
    monkeypatch.setenv("GEMINI_AUTH_MODE", requested)
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", vertex)
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", project)
    monkeypatch.setenv("GEMINI_API_KEY", key)
    get_settings.cache_clear()
    try:
        assert emb.auth_mode() == expected
        assert get_settings().gemini_configured is (expected != "none")
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


# ── validation ──
def test_validate_vectors_accepts_good_output():
    assert emb.validate_vectors([[0.1, 0.2], [0.3, 0.4]], 2) == [[0.1, 0.2], [0.3, 0.4]]


@pytest.mark.parametrize("bad,reason", [
    ([], "MALFORMED_RESPONSE"),
    ([[1.0, 2.0]], "MALFORMED_RESPONSE"),                      # wrong count (expected 2)
    ([[1.0, 2.0], [1.0]], "DIMENSION_MISMATCH"),               # ragged
    ([[1.0, 2.0], []], "DIMENSION_MISMATCH"),                  # empty vector
    ([[1.0, math.nan], [1.0, 2.0]], "NON_FINITE_VALUES"),
    ([[1.0, math.inf], [1.0, 2.0]], "NON_FINITE_VALUES"),
    ([[1.0, "x"], [1.0, 2.0]], "MALFORMED_RESPONSE"),
    ([[0.0, 0.0], [1.0, 2.0]], "ZERO_VECTOR"),
])
def test_validate_vectors_rejects_bad_output(bad, reason):
    with pytest.raises(emb.EmbeddingError) as e:
        emb.validate_vectors(bad, 2)
    assert e.value.reason == reason


def test_validate_vectors_enforces_expected_dimension():
    with pytest.raises(emb.EmbeddingError) as e:
        emb.validate_vectors([[1.0, 2.0]], 1, expected_dim=3)
    assert e.value.reason == "DIMENSION_MISMATCH"


# ── error classification ──
@pytest.mark.parametrize("exc,reason,retry", [
    (_Err(403, "PERMISSION_DENIED"), "PERMISSION_DENIED", False),
    (_Err(429, "RESOURCE_EXHAUSTED"), "RATE_LIMITED", True),
    (_Err(503), "UPSTREAM_ERROR", True),
    (_Err(400), "BAD_REQUEST", False),
    (TimeoutError(), "TIMEOUT", True),
    (ConnectionError(), "NETWORK", True),
])
def test_classify_error(exc, reason, retry):
    assert emb.classify_error(exc) == (reason, retry)


# ── embed_texts: success, retry, failure ──
def test_embed_texts_success(configured, monkeypatch):
    c = _use(monkeypatch, FakeClient(["ok"]))
    out = emb.embed_texts(["a", "b"])
    assert len(out) == 2 and len(out[0]) == 4 and c.calls == 1
    assert emb.metrics()["ok"] == 1 and emb.metrics()["failed"] == 0


def test_403_is_not_retried_and_reason_has_no_provider_text(configured, monkeypatch):
    c = _use(monkeypatch, FakeClient([_Err(403, "PERMISSION_DENIED")] * 3))
    with pytest.raises(emb.EmbeddingError) as e:
        emb.embed_texts(["a"])
    assert e.value.reason == "PERMISSION_DENIED" and c.calls == 1
    assert "provider message" not in str(e.value) and "fake-key" not in str(e.value)
    assert emb.metrics()["last_error"] == "PERMISSION_DENIED"


def test_429_is_retried_then_succeeds(configured, monkeypatch):
    c = _use(monkeypatch, FakeClient([_Err(429, "RESOURCE_EXHAUSTED"), "ok"]))
    assert len(emb.embed_texts(["a"])) == 1
    assert c.calls == 2 and emb.metrics()["retries"] == 1


def test_retries_are_bounded(configured, monkeypatch):
    c = _use(monkeypatch, FakeClient([TimeoutError()] * 10))
    with pytest.raises(emb.EmbeddingError) as e:
        emb.embed_texts(["a"])
    assert e.value.reason == "TIMEOUT" and c.calls == emb.MAX_ATTEMPTS


def test_malformed_response_is_rejected(configured, monkeypatch):
    _use(monkeypatch, FakeClient([object()]))  # no .embeddings
    with pytest.raises(emb.EmbeddingError) as e:
        emb.embed_texts(["a"])
    assert e.value.reason == "MALFORMED_RESPONSE"


def test_non_finite_vectors_are_rejected(configured, monkeypatch):
    _use(monkeypatch, FakeClient([_Resp([[1.0, math.nan]])]))
    with pytest.raises(emb.EmbeddingError) as e:
        emb.embed_texts(["a"])
    assert e.value.reason == "NON_FINITE_VALUES"


def test_not_configured_raises_app_error(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GEMINI_EMBEDDING_MODEL", "")
    get_settings.cache_clear()
    try:
        from app.core.errors import AppError
        with pytest.raises(AppError):
            emb.embed_texts(["a"])
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_smoke_test_reports_shape_without_vector(configured, monkeypatch):
    _use(monkeypatch, FakeClient(["ok"], dim=8))
    r = emb.smoke_test()
    assert r["dimension"] == 8 and r["finite"] is True and r["model"] == "fake-embed-1"
    assert set(r) == {"model", "authMode", "dimension", "latencyMs", "finite"}


# ── embed_chunks: persistence, fallback, no repeated calls ──
def _some_chunks(db, n=3):
    return list(db.query(SopChunk).order_by(SopChunk.sop_id, SopChunk.chunk_index).limit(n))


def test_embed_chunks_persists_model_and_dimension(configured, monkeypatch, db):
    _use(monkeypatch, FakeClient(["ok"], dim=4))
    chunks = _some_chunks(db)
    n, err = emb.embed_chunks(db, chunks)
    assert (n, err) == (3, None)
    assert all(c.embedding_model == "fake-embed-1" and c.embedding_dim == 4 and c.embedded_at for c in chunks)
    db.rollback()


def test_embed_chunks_failure_leaves_chunks_unembedded(configured, monkeypatch, db):
    _use(monkeypatch, FakeClient([_Err(403, "PERMISSION_DENIED")]))
    chunks = _some_chunks(db)
    assert emb.embed_chunks(db, chunks) == (0, "PERMISSION_DENIED")
    assert all(c.embedding is None for c in chunks)
    db.rollback()


def test_embed_chunks_does_not_re_embed_identical_text(configured, monkeypatch, db):
    c = _use(monkeypatch, FakeClient(["ok"], dim=4))
    chunks = _some_chunks(db, 3)
    emb.embed_chunks(db, chunks)
    first = c.calls
    emb.embed_chunks(db, chunks)                      # unchanged text, same model: reuse stored vectors
    assert c.calls == first and emb.metrics()["reused_vectors"] >= 3
    db.rollback()


def test_embed_chunks_embeds_duplicate_text_once(configured, monkeypatch, db):
    c = _use(monkeypatch, FakeClient(["ok"], dim=4))
    chunks = _some_chunks(db, 1)
    emb.embed_chunks(db, chunks * 3)
    assert len(c.texts) == 1
    db.rollback()


# ── retrieval falls back honestly with the failure class ──
def test_search_reports_failure_class_not_message(configured, monkeypatch, db):
    db.execute(text("UPDATE sop_chunks SET embedding = CAST('[1,0,0,0]' AS jsonb), embedding_model = 'fake-embed-1'"))
    db.commit()

    def boom(q):
        raise emb.EmbeddingError("PERMISSION_DENIED")

    monkeypatch.setattr(emb, "embed_query", boom)
    r = ks.search(db, "spindle vibration", asset_id="CNC-A01")
    assert (r["mode"], r["modeReason"], r["modeDetail"]) == ("KEYWORD_ONLY", "EMBEDDING_FAILED", "PERMISSION_DENIED")
    assert r["found"]  # keyword retrieval still answers
