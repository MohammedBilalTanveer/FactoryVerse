"""RAG-EVAL: keyword-only golden-set evaluation against the acceptance thresholds in thresholds.json.

The thresholds were fixed before any normalisation or ranking change (see the commit history). Run with -s to see
the numbers; set RAG_EVAL_DUMP=<file> to write metrics and per-case rows as JSON.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from app.db.session import new_session
from app.services.knowledge import search as ks
from tests.rag.evaluator import evaluate, format_table, load_golden

THRESHOLDS = json.loads(Path(__file__).with_name("thresholds.json").read_text(encoding="utf-8"))["keywordOnly"]
HARD = ("forbiddenCitations", "filterViolations")


@pytest.fixture()
def db(database):
    s = new_session()
    try:
        yield s
    finally:
        s.close()


@pytest.fixture()
def result(db):
    res = evaluate(db, ks.search)
    if os.environ.get("RAG_EVAL_DUMP"):
        Path(os.environ["RAG_EVAL_DUMP"]).write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


def _check(metrics: dict, floor: dict, label: str) -> list[str]:
    bad = []
    for key, want in floor.items():
        got = metrics[key]
        ok = got == want if key in HARD else got >= want
        if not ok:
            bad.append(f"{label}.{key}: got {got}, required {'==' if key in HARD else '>='} {want}")
    return bad


def test_golden_set_shape():
    cases = load_golden()
    assert len(cases) >= 50
    tags = {t for c in cases for t in c.get("tags", [])}
    assert {"trap-draft", "trap-superseded", "mixed-language", "native-script", "paraphrase", "filter",
            "out-of-scope", "prompt-injection", "romanised-hindi", "romanised-kannada", "native-hindi",
            "native-kannada", "english"} <= tags
    ids = [c["id"] for c in cases]
    assert len(ids) == len(set(ids))
    held = [c for c in cases if c.get("split") == "heldout"]
    assert len(held) >= 10
    negatives = [c for c in cases if c.get("mustReturnNothing")]
    assert len(negatives) >= 8
    assert sum(1 for c in cases if c.get("split") is None) == 20  # original baseline kept unchanged


def test_keyword_eval_meets_thresholds(result):
    m = result["metrics"]
    print("\nKEYWORD_ONLY metrics:", json.dumps({k: v for k, v in m.items() if k != "subsets"}))
    for name, sub in m["subsets"].items():
        print(f"  [{name}]", json.dumps(sub))
    print(format_table(result))
    assert m["modes"] == ["KEYWORD_ONLY"]
    bad = _check(m, THRESHOLDS["all"], "all")
    bad += _check(m["subsets"]["heldout"], THRESHOLDS["heldout"], "heldout")
    bad += _check(m["subsets"]["baseline20"], THRESHOLDS["baseline20"], "baseline20")
    assert not bad, "; ".join(bad)


def test_no_forbidden_or_filter_violations(result):
    m = result["metrics"]
    assert m["forbiddenCitations"] == 0, "draft/superseded/forbidden documents must never be cited"
    assert m["filterViolations"] == 0
