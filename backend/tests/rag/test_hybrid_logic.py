"""Hybrid/keyword mode logic against the database with SYNTHETIC vectors and a fake embedder.

This verifies the retriever's mode/modeReason/threshold behaviour offline. It does NOT prove that hybrid works with
a real embedding model — that needs the live run (test_live_hybrid_eval.py, RUN_LIVE_GEMINI=1).
"""
from __future__ import annotations

import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import new_session
from app.services.knowledge import embeddings, search as ks

PARAPHRASE = "the unit keeps behaving strangely lately"  # no keyword overlap with the SOPs and no lexicon synonym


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


@pytest.fixture()
def configured(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key-for-tests")
    monkeypatch.setenv("GEMINI_EMBEDDING_MODEL", "fake-embed-1")
    get_settings.cache_clear()
    yield
    monkeypatch.undo()
    get_settings.cache_clear()


def _embed_all(db, model="fake-embed-1", dim=4):
    rows = db.execute(text("SELECT c.id, s.sop_code FROM sop_chunks c JOIN maintenance_sops s ON s.id = c.sop_id")).all()
    for cid, code in rows:
        vec = [1.0] + [0.0] * (dim - 1) if code == "SOP-CNC-014" else [0.0, 1.0] + [0.0] * (dim - 2)
        db.execute(text("UPDATE sop_chunks SET embedding = CAST(:v AS jsonb), embedding_model = :m WHERE id = :i"),
                   {"v": str(vec).replace("'", ""), "m": model, "i": cid})
    db.commit()


def _search(db, q=PARAPHRASE, **kw):
    return ks.search(db, q, asset_id="CNC-A01", **kw)


def test_not_configured(db):
    r = _search(db)
    assert (r["mode"], r["modeReason"], r["embeddingModel"], r["semanticThreshold"]) == ("KEYWORD_ONLY", "NOT_CONFIGURED", None, None)
    assert r["found"] is False  # the paraphrase has no keyword overlap


def test_configured_but_nothing_embedded(db, configured):
    r = _search(db)
    assert (r["mode"], r["modeReason"]) == ("KEYWORD_ONLY", "NO_EMBEDDED_CHUNKS")


def test_model_and_dimension_mismatch(db, configured, monkeypatch):
    _embed_all(db, model="some-other-model")
    assert _search(db)["modeReason"] == "EMBEDDING_MODEL_MISMATCH"
    db.execute(text("UPDATE sop_chunks SET embedding = NULL, embedding_model = NULL"))
    db.commit()
    _embed_all(db, dim=4)
    monkeypatch.setattr(embeddings, "embed_query", lambda q: [1.0, 0.0, 0.0])  # 3-d query vs 4-d chunks
    r = _search(db)
    assert (r["mode"], r["modeReason"]) == ("KEYWORD_ONLY", "EMBEDDING_MODEL_MISMATCH")


def test_query_embedding_failure_falls_back_honestly(db, configured, monkeypatch):
    _embed_all(db)

    def boom(q):
        raise RuntimeError("quota")

    monkeypatch.setattr(embeddings, "embed_query", boom)
    r = _search(db)
    assert (r["mode"], r["modeReason"], r["found"]) == ("KEYWORD_ONLY", "EMBEDDING_FAILED", False)


def test_hybrid_finds_paraphrase_and_threshold_applies(db, configured, monkeypatch):
    _embed_all(db)
    monkeypatch.setattr(embeddings, "embed_query", lambda q: [1.0, 0.0, 0.0, 0.0])
    r = _search(db, semantic_min=0.7)
    assert (r["mode"], r["modeReason"], r["embeddingModel"], r["semanticThreshold"]) == ("HYBRID", None, "fake-embed-1", 0.7)
    assert r["found"] and {x["sopCode"] for x in r["results"]} == {"SOP-CNC-014"}
    assert r["results"][0]["semanticScore"] == pytest.approx(1.0)
    assert _search(db, use_semantic=False)["found"] is False  # keyword alone does not pass the threshold
    # filters still apply: draft/superseded versions never appear
    assert {x["version"] for x in r["results"]} == {"3.2"}
    # an orthogonal query vector scores 0 for CNC chunks -> below threshold -> not found
    monkeypatch.setattr(embeddings, "embed_query", lambda q: [0.0, 0.0, 1.0, 0.0])
    assert _search(db, semantic_min=0.7)["found"] is False


def test_shaking_head_paraphrase_is_now_found_without_embeddings(db):
    """Regression: this paraphrase used to need embeddings. Synonym normalisation maps it to the index terms."""
    r = _search(db, "machine head is shaking and humming loudly while cutting metal")
    assert (r["mode"], r["modeReason"]) == ("KEYWORD_ONLY", "NOT_CONFIGURED")
    assert r["found"] and r["results"][0]["sopCode"] == "SOP-CNC-014" and r["results"][0]["version"] == "3.2"
