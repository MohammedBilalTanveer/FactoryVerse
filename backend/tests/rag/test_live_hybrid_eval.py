"""LIVE hybrid evaluation against the real Gemini embedding API. Skipped unless RUN_LIVE_GEMINI=1.

    RUN_LIVE_GEMINI=1 pytest tests/rag/test_live_hybrid_eval.py -s

Reads the Gemini settings from the repo-root .env (last occurrence of a duplicated key wins; the file is never
modified) and uses the SAME credential path as the application (embeddings.auth_mode(): GEMINI_AUTH_MODE
when set, else the GOOGLE_GENAI_USE_VERTEXAI flag). It embeds the seeded SOP
chunks, sweeps SEMANTIC_MIN, and writes backend/tests/rag/live_eval_report.md (or $RAG_EVAL_OUT) with the real numbers.
RAG-EVAL label: real embeddings. The threshold is chosen on the dev + baseline cases only; the held-out cases are
reported separately at that threshold.
If any live call fails the report says so and hybrid stays "not operational".
"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

import pytest

from app.core.config import get_settings
from app.db.session import new_session
from app.services.knowledge import embeddings, ingest, search as ks
from tests.rag.evaluator import evaluate, format_table

pytestmark = pytest.mark.skipif(os.environ.get("RUN_LIVE_GEMINI") != "1", reason="set RUN_LIVE_GEMINI=1 for the live run")

REPO = Path(__file__).resolve().parents[3]
OUT = Path(os.environ.get("RAG_EVAL_OUT") or Path(__file__).parent / "live_eval_report.md")
THRESHOLDS = [round(0.50 + 0.025 * i, 3) for i in range(0, 15)]  # 0.50 … 0.85


def _dotenv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip() if not line.strip().startswith("GEMINI_API_KEY") else line.strip()
        if "=" in line:
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def _write(md: str) -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(md, encoding="utf-8")


def test_live_hybrid_eval(database, monkeypatch):
    env = _dotenv(REPO / ".env")
    key, model = env.get("GEMINI_API_KEY", ""), env.get("GEMINI_EMBEDDING_MODEL", "")
    assert model and (key or env.get("GOOGLE_CLOUD_PROJECT")), ".env must define GEMINI_EMBEDDING_MODEL and a credential path"
    monkeypatch.setenv("GEMINI_API_KEY", key)
    monkeypatch.setenv("GEMINI_EMBEDDING_MODEL", model)
    monkeypatch.setenv("GEMINI_AUTH_MODE", env.get("GEMINI_AUTH_MODE", "auto"))
    monkeypatch.setenv("GEMINI_EMBEDDING_LOCATION", env.get("GEMINI_EMBEDDING_LOCATION", ""))
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", env.get("GOOGLE_GENAI_USE_VERTEXAI", "false"))
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", env.get("GOOGLE_CLOUD_PROJECT", ""))
    monkeypatch.setenv("GOOGLE_CLOUD_LOCATION", env.get("GOOGLE_CLOUD_LOCATION", "us-central1"))
    get_settings.cache_clear()
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    db = new_session()
    try:
        ingest.ingest_directory(db)
        db.commit()
        auth = embeddings.auth_mode()
        err = "no chunk was embedded"
        detail = ""
        n, probe = 0, None
        try:
            probe = embeddings.embed_query("spindle vibration")
            n = embeddings.embed_missing_chunks(db)
            db.commit()
        except Exception as exc:  # noqa: BLE001
            err = exc.__class__.__name__
            detail = (getattr(exc, "reason", None) or exc.__class__.__name__)[:200]
        if probe is None or n == 0:
            kwr = evaluate(db, ks.search, use_semantic=False)
            _write(f"""# RAG evaluation

**Run:** {stamp} - embedding model `{model}` - **Result: LIVE HYBRID RUN FAILED ({err}).**

`{detail}`

**Hybrid mode is NOT operational / NOT verified.** No embedding could be created with this credential path, so no hybrid
number exists and `KNOWLEDGE_SEMANTIC_MIN` was **not tuned** (default {ks.SEMANTIC_MIN} is an untuned assumption).
`mode` stays `KEYWORD_ONLY` with `modeReason` `EMBEDDING_FAILED` / `NOT_CONFIGURED` - nothing is faked.

To complete the live run: use a key whose API restrictions allow the Generative Language API embedding method
(`BatchEmbedContents`), or Vertex AI credentials, then run
`RUN_LIVE_GEMINI=1 pytest backend/tests/rag/test_live_hybrid_eval.py -s`; this file is regenerated with real numbers.

## KEYWORD_ONLY baseline (real run, same golden set)

```json
{json.dumps(kwr["metrics"], indent=1)}
```

{format_table(kwr)}
""")
            pytest.fail(f"live embedding call failed: {err}: {detail}")
        dim = len(probe)
        total = db.execute(__import__("sqlalchemy").text("SELECT count(*) FROM sop_chunks")).scalar()
        embedded = db.execute(__import__("sqlalchemy").text(
            "SELECT count(*) FROM sop_chunks WHERE embedding IS NOT NULL AND embedding_model = :m"), {"m": model}).scalar()

        # memoise query embeddings: one live call per distinct query, reused across the threshold sweep
        cache: dict[str, list[float]] = {}
        real = embeddings.embed_query

        def memo(q: str):
            if q not in cache:
                cache[q] = real(q)
            return cache[q]

        monkeypatch.setattr(embeddings, "embed_query", memo)
        kw = evaluate(db, ks.search, use_semantic=False)
        sweep = []
        for thr in THRESHOLDS:
            r = evaluate(db, ks.search, semantic_min=thr)
            assert r["metrics"]["modes"] == ["HYBRID"], f"expected HYBRID at {thr}: {r['metrics']['modes']}"
            sweep.append((thr, r))
        def tune(r):  # choose on dev + baseline cases only; heldout is reported, never optimised
            return [r["metrics"]["subsets"][k] for k in ("baseline20", "dev")]

        ok = [(t, r) for t, r in sweep if r["metrics"]["forbiddenCitations"] == 0
              and r["metrics"]["filterViolations"] == 0
              and int(r["metrics"]["trapsPassed"].split("/")[0]) == int(r["metrics"]["trapsPassed"].split("/")[1])]
        assert ok, "no threshold satisfies the safety criteria (traps / forbidden / filters)"
        best_key = lambda tr: (sum(m["mrr"] for m in tune(tr[1])), sum(m["hit@3"] for m in tune(tr[1])), tr[0])  # noqa: E731 - highest threshold on ties
        chosen_thr, chosen = max(ok, key=best_key)
    finally:
        db.close()
        monkeypatch.undo()
        get_settings.cache_clear()

    km, hm = kw["metrics"], chosen["metrics"]
    subset_rows = "\n".join(
        f"| {n} | {km['subsets'][n]['cases']} | {km['subsets'][n]['hit@3']} / {km['subsets'][n]['mrr']} | "
        f"{hm['subsets'][n]['hit@3']} / {hm['subsets'][n]['mrr']} |" for n in km["subsets"])
    sweep_rows = "\n".join(
        f"| {t} | {r['metrics']['hit@1']} | {r['metrics']['hit@3']} | {r['metrics']['mrr']} | {r['metrics']['trapsPassed']} | "
        f"{r['metrics']['forbiddenCitations']} |" for t, r in sweep)
    _write(f"""# RAG evaluation (real numbers)

**Run:** {stamp} · embedding model `{model}` (auth mode `{auth}`) · vector dimension **{dim}** ·
{embedded}/{total} chunks embedded · golden set `backend/tests/rag/golden.json` ({km['cases']} queries, {km['positiveCases']} with an expected document, 2 negative traps).

**Result: hybrid retrieval ran against the real embedding API.** Chosen `KNOWLEDGE_SEMANTIC_MIN = {chosen_thr}`
(highest threshold with the best MRR among thresholds that pass every trap, with 0 forbidden citations and 0 filter violations).

## Summary

| metric | KEYWORD_ONLY | HYBRID @ {chosen_thr} |
|---|---|---|
| hit@1 | {km['hit@1']} | {hm['hit@1']} |
| hit@3 | {km['hit@3']} | {hm['hit@3']} |
| MRR | {km['mrr']} | {hm['mrr']} |
| section accuracy (first correct citation) | {km['sectionAccuracy']} | {hm['sectionAccuracy']} |
| page accuracy | {km['pageAccuracy']} | {hm['pageAccuracy']} |
| traps passed (draft-only, out-of-scope) | {km['trapsPassed']} | {hm['trapsPassed']} |
| draft/superseded/forbidden citations | {km['forbiddenCitations']} | {hm['forbiddenCitations']} |
| filter violations | {km['filterViolations']} | {hm['filterViolations']} |

## Subsets at the chosen threshold (HYBRID vs KEYWORD_ONLY)

| subset | cases | KEYWORD hit@3 / MRR | HYBRID hit@3 / MRR |
|---|---|---|---|
{subset_rows}

## Threshold sweep (HYBRID)

| SEMANTIC_MIN | hit@1 | hit@3 | MRR | traps | forbidden |
|---|---|---|---|---|---|
{sweep_rows}

## Per-case — KEYWORD_ONLY

{format_table(kw)}

## Per-case — HYBRID @ {chosen_thr}

{format_table(chosen)}

## Caveats (read before trusting the numbers)

* 11 documents, ~65 chunks, {km['cases']} queries: small. The threshold was chosen on the dev + baseline cases;
  the heldout row above is the unbiased check, but the same author wrote queries and lexicon, so re-tune on real documents.
* Query embeddings are computed once per query and reused across the sweep (task type RETRIEVAL_QUERY; chunks
  embedded as RETRIEVAL_DOCUMENT).
* Cosine is computed in Python over JSONB vectors (no pgvector); fine at this scale.
* Raw JSON of this run: see `metrics` below.

```json
{json.dumps({"keyword": km, "hybrid": hm, "threshold": chosen_thr, "dim": dim, "model": model}, indent=1)}
```
""")
    print(f"\nLIVE: model={model} dim={dim} chosen SEMANTIC_MIN={chosen_thr}\nKEYWORD {km}\nHYBRID  {hm}")
    assert hm["forbiddenCitations"] == 0
