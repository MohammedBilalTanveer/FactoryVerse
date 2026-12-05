"""RAG evaluator: runs the golden set through `knowledge.search.search` and computes retrieval metrics.

Metrics (positive cases = those with `expect`):
  hit@1, hit@3, MRR           — document hit = (sopCode, version) match, rank among returned citations
  section accuracy, page acc. — of the *first correct-document citation*, cited section/page within the accepted set
  trap_pass                   — cases with mustReturnNothing return found=false
  forbidden_citations         — citations of draft/superseded/forbidden docs anywhere in any result (must be 0)
  filter_violations           — results outside `onlySopCodes`
"""
from __future__ import annotations

import json
from pathlib import Path

GOLDEN = Path(__file__).with_name("golden.json")
TOP_K = 5


def load_golden() -> list[dict]:
    return json.loads(GOLDEN.read_text(encoding="utf-8"))["cases"]


def _doc(c: dict) -> tuple[str, str]:
    return c["sopCode"], str(c["version"])


SUBSETS = {
    "baseline20": lambda r: r["split"] == "baseline",
    "dev": lambda r: r["split"] == "dev",
    "heldout": lambda r: r["split"] == "heldout",
    "native-script": lambda r: "native-script" in r["tags"],
    "mixed-language": lambda r: "mixed-language" in r["tags"],
    "paraphrase": lambda r: "paraphrase" in r["tags"],
    "english": lambda r: "english" in r["tags"],
    "filter": lambda r: "filter" in r["tags"],
}


def compute_metrics(rows: list[dict]) -> dict:
    pos = [r for r in rows if "rank" in r]
    traps = [r for r in rows if "trapOk" in r]
    n = len(pos) or 1
    t_ok = sum(r["trapOk"] for r in traps)
    return {
        "cases": len(rows), "positiveCases": len(pos),
        "hit@1": round(sum(r["hit1"] for r in pos) / n, 3),
        "hit@3": round(sum(r["hit3"] for r in pos) / n, 3),
        "mrr": round(sum(r["rr"] for r in pos) / n, 3),
        "sectionAccuracy": round(sum(r["sectionOk"] for r in pos) / n, 3),
        "pageAccuracy": round(sum(r["pageOk"] for r in pos) / n, 3),
        "trapsPassed": f"{t_ok}/{len(traps)}",
        "trapPassRate": round(t_ok / len(traps), 3) if traps else 1.0,
        "forbiddenCitations": sum(len(r["forbidden"]) for r in rows),
        "filterViolations": sum(len(r.get("filterViolations", [])) for r in rows),
        "modes": sorted({r["mode"] for r in rows}),
    }


def evaluate(db, search_fn, cases: list[dict] | None = None, **search_kwargs) -> dict:
    from app.models import MaintenanceSop
    from sqlalchemy import select

    cases = cases or load_golden()
    not_approved = {(s.sop_code, s.version) for s in db.execute(select(MaintenanceSop)).scalars() if s.status != "APPROVED"}
    rows: list[dict] = []
    for case in cases:
        f = case.get("filters") or {}
        resp = search_fn(db, case["query"], asset_id=f.get("assetId"), equipment_type=f.get("equipmentType"),
                         fault_category=f.get("faultCategory"), top_k=TOP_K,
                         **{k: v for k, v in {"manufacturer": f.get("manufacturer"), "model": f.get("model"),
                                              "site_id": f.get("siteId"), "language": f.get("language"),
                                              "document_types": f.get("documentTypes")}.items() if v}, **search_kwargs)
        docs = [_doc(r) for r in resp["results"]]
        row = {"id": case["id"], "split": case.get("split", "baseline"), "tags": case.get("tags", []), "mode": resp["mode"], "modeReason": resp.get("modeReason"), "found": resp["found"],
               "returned": [f"{r['sopCode']}@{r['version']} §{r['section'][:12]} p{r['page']}" for r in resp["results"]],
               "forbidden": [d for d in docs if d in not_approved or d in {_doc(x) for x in case.get("forbid", [])}]}
        exp = case.get("expect")
        if exp:
            target = _doc(exp)
            rank = next((i for i, d in enumerate(docs, 1) if d == target), None)
            row.update(rank=rank, hit1=rank == 1, hit3=rank is not None and rank <= 3, rr=(1 / rank) if rank else 0.0)
            if rank:
                cit = resp["results"][rank - 1]
                row["sectionOk"] = any(cit["section"].startswith(p) for p in exp["sections"])
                row["pageOk"] = cit["page"] in exp["pages"]
            else:
                row["sectionOk"] = row["pageOk"] = False
        if case.get("mustReturnNothing"):
            row["trapOk"] = not resp["found"]
        if case.get("onlySopCodes") is not None:
            row["filterViolations"] = [r["sopCode"] for r in resp["results"] if r["sopCode"] not in case["onlySopCodes"]]
        rows.append(row)
    metrics = compute_metrics(rows)
    metrics["subsets"] = {
        name: compute_metrics([r for r in rows if pred(r)]) for name, pred in SUBSETS.items()}
    return {"metrics": metrics, "rows": rows}


def format_table(result: dict) -> str:
    lines = ["| case | mode | rank | section | page | returned |", "|---|---|---|---|---|---|"]
    for r in result["rows"]:
        lines.append(f"| {r['id']} | {r['mode']} | {r.get('rank', 'n/a' if 'trapOk' not in r else ('ok' if r['trapOk'] else 'FAIL'))}"
                     f" | {r.get('sectionOk', '')} | {r.get('pageOk', '')} | {'; '.join(r['returned'][:3])} |")
    return "\n".join(lines)
