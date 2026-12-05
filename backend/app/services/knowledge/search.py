"""Hybrid SOP retrieval: PostgreSQL full-text (`ts_rank_cd`) + optional Gemini embeddings, fused with
reciprocal-rank fusion (k from KNOWLEDGE_RRF_K, default 60). Only APPROVED documents are ever searched.

`found` threshold (deterministic): a chunk passes the keyword threshold when it matches at least half of the
query's *problem* terms (query terms that are not equipment/context words such as "CNC", "press",
"conveyor"). Equipment words still contribute to ranking. In HYBRID mode a chunk also passes with cosine
similarity ≥ the semantic threshold (KNOWLEDGE_SEMANTIC_MIN, tuned by the live evaluation).

Columns added by migration 0003 (heading_path, page_end, document_type, manufacturer, …) are used when
present; the code degrades gracefully on the pre-0003 schema.
"""
from __future__ import annotations

import json
import re
import uuid

from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import not_found
from app.models import MaintenanceSop, SopChunk
from app.services.knowledge import embeddings, settings as ksettings
from app.services.knowledge.normalize import NormalizedQuery, normalize_query
from app.services.knowledge.retriever import Fused, SemanticResult, decide_mode, fuse

RRF_K = 60  # default; effective value comes from settings.rrf_k()
MIN_COVERAGE = 0.5
SEMANTIC_MIN = ksettings.DEFAULT_SEMANTIC_MIN  # default; effective value comes from settings.semantic_min()
EXCERPT_CHARS = 320

# Equipment / context words: rank but do not count towards the found threshold.
CONTEXT_WORDS = {"cnc", "milling", "mill", "turning", "lathe", "machine", "machines", "centre", "center", "press",
                 "hydraulic", "station", "conveyor", "line", "main", "robot", "robotic", "welding", "welder",
                 "cell", "compressor", "air", "unit", "packaging", "packing", "palletiser", "palletizer", "cmm",
                 "inspection", "quality", "truck", "forklift", "reach", "material", "handling", "equipment", "vmc",
                 "a", "b", "a01", "b02", "p01", "w01", "c01", "r01", "i01", "h01"}


def _stems(db: Session, words: list[str]) -> dict[str, list[str]]:
    if not words:
        return {}
    rows = db.execute(text("SELECT w, to_tsvector('english', w)::text AS v FROM unnest(CAST(:ws AS text[])) AS w"),
                      {"ws": words}).all()
    return {w: re.findall(r"'([^']+)'", v) for w, v in rows}


def _excerpt(t: str) -> str:
    t = re.sub(r"\s+", " ", t).strip()
    if len(t) <= EXCERPT_CHARS:
        return t
    return t[:EXCERPT_CHARS].rsplit(" ", 1)[0] + " …"


# ───────────── schema capabilities (migration 0003) ─────────────
_CAPS: dict[str, bool] = {}


def schema_caps(db: Session) -> dict[str, bool]:
    """{'chunk': heading_path column present, 'doc': document_type column present}. Positive results are cached."""
    if _CAPS.get("chunk") and _CAPS.get("doc"):
        return dict(_CAPS)
    insp = inspect(db.get_bind())
    chunk_cols = {c["name"] for c in insp.get_columns("sop_chunks")}
    doc_cols = {c["name"] for c in insp.get_columns("maintenance_sops")}
    caps = {"chunk": "heading_path" in chunk_cols, "doc": "document_type" in doc_cols}
    _CAPS.update({k: True for k, v in caps.items() if v})
    return caps


def _filters(db: Session, asset_id: str | None, equipment_type: str | None, fault_category: str | None,
             manufacturer: str | None = None, model: str | None = None, site_id: str | None = None,
             language: str | None = None, document_types: list[str] | None = None) -> dict:
    applied: dict = {"status": "APPROVED"}
    if asset_id:
        from app.services.assets import get_asset

        a = get_asset(db, asset_id)
        applied["assetId"] = a.asset_id
        equipment_type = equipment_type or a.equipment_type
    if equipment_type:
        applied["equipmentType"] = equipment_type
    if fault_category:
        applied["faultCategory"] = fault_category
    if schema_caps(db)["doc"]:
        for key, val in (("manufacturer", manufacturer), ("model", model), ("siteId", site_id), ("language", language)):
            if val:
                applied[key] = val
        if document_types:
            applied["documentTypes"] = list(document_types)
    return applied


def _where(applied: dict) -> tuple[list[str], dict]:
    where = ["s.status = 'APPROVED'"]
    params: dict = {}
    if "equipmentType" in applied:
        if "assetId" in applied and schema_caps_cached():
            where.append("(s.equipment_types @> CAST(:eq AS jsonb) OR s.applicable_asset_ids @> CAST(:aid AS jsonb))")
            params["aid"] = json.dumps([applied["assetId"]])
        else:
            where.append("s.equipment_types @> CAST(:eq AS jsonb)")
        params["eq"] = json.dumps([applied["equipmentType"]])
    if "faultCategory" in applied:
        where.append("s.fault_categories @> CAST(:fc AS jsonb)")
        params["fc"] = json.dumps([applied["faultCategory"]])
    for key, col in (("manufacturer", "manufacturer"), ("model", "model"), ("siteId", "site_id"), ("language", "language")):
        if key in applied:
            where.append(f"lower(s.{col}) = lower(:{col})")
            params[col] = applied[key]
    if "documentTypes" in applied:
        where.append("s.document_type = ANY(CAST(:dtypes AS text[]))")
        params["dtypes"] = applied["documentTypes"]
    return where, params


def schema_caps_cached() -> bool:
    return bool(_CAPS.get("doc"))


def _select_cols(caps: dict[str, bool]) -> str:
    hp = "c.heading_path" if caps["chunk"] else "NULL::text AS heading_path"
    pe = "c.page_end" if caps["chunk"] else "NULL::int AS page_end"
    dt = "s.document_type" if caps["doc"] else "NULL::text AS document_type"
    return f"c.id, c.chunk_index, c.section, c.page, c.text, {hp}, {pe}, s.sop_code, s.title, s.version, {dt}"


# ───────────── section-intent prior ─────────────
# A problem report is best answered by the diagnostic / procedure sections. Scope, safety, parts lists,
# acceptance criteria and escalation text legitimately mention the same words, so they get a small penalty
# unless the query itself asks for that kind of content.
_SECTION_CLASSES = (
    ("procedure", re.compile(r"diagnos|troubleshoot|procedure|steps|inspection|measurement|check", re.I)),
    ("safety", re.compile(r"safety|lockout|loto|isolation|responsib", re.I)),
    ("tools", re.compile(r"tools|parts|materials|equipment required|required", re.I)),
    ("acceptance", re.compile(r"acceptance|criteria|verification", re.I)),
    ("escalation", re.compile(r"escalat", re.I)),
    ("scope", re.compile(r"scope|purpose|overview|introduction", re.I)),
)
_INTENT_WORDS = {
    "safety": {"lockout", "tagout", "loto", "safety", "ppe", "gloves", "isolate", "isolation", "interlock", "lock"},
    "tools": {"tool", "tools", "spare", "part", "parts", "kit", "cartridge", "required"},
    "acceptance": {"acceptance", "criteria", "accept", "pass", "limit", "limits", "below", "within"},
    "escalation": {"escalate", "escalation", "supervisor", "approval", "inform", "manager"},
}
PRIOR_PROCEDURE = 1.12
PRIOR_OFF_TOPIC = 0.90


def section_class(section: str) -> str:
    for name, rx in _SECTION_CLASSES:
        if rx.search(section or ""):
            return name
    return "other"


def section_intent(nq: NormalizedQuery) -> set[str]:
    words = {g.source for g in nq.groups} | {w for g in nq.groups for w in g.words}
    return {name for name, kws in _INTENT_WORDS.items() if words & kws}


def section_prior(section: str, intent: set[str]) -> float:
    cls = section_class(section)
    if cls in intent:
        return PRIOR_PROCEDURE
    if cls == "procedure":
        return PRIOR_PROCEDURE
    if cls in ("safety", "tools", "acceptance", "escalation", "scope"):
        return PRIOR_OFF_TOPIC
    return 1.0


class PostgresRetriever:
    """FTS keyword scorer + Python-cosine semantic scorer over JSONB embeddings."""

    def keyword(self, db: Session, query: str, applied: dict) -> dict[str, dict]:
        nq = normalize_query(query)
        words = sorted({w for g in nq.groups for w in g.words})
        stems_by_word = _stems(db, words)
        # one entry per concept: the set of index stems any of whose alternatives satisfies it
        groups: list[dict] = []
        for g in nq.groups:
            stems = {st for w in g.words for st in stems_by_word.get(w, [])}
            if not stems and not g.unmapped:
                continue  # stop word / no index term: carries no signal
            context = bool(g.words) and all(w in CONTEXT_WORDS for w in g.words)
            groups.append({"stems": stems, "context": context})
        all_stems = sorted({st for g in groups for st in g["stems"]})
        basis = [g for g in groups if not g["context"]] or groups
        out: dict[str, dict] = {}
        if not all_stems:
            return out
        where, params = _where(applied)
        params["q"] = " | ".join(f"'{st}'" for st in all_stems)
        intent = section_intent(nq)
        rows = db.execute(text(
            f"SELECT {_select_cols(schema_caps(db))}, c.tsv::text AS lex, ts_rank_cd(c.tsv, q, 32) AS rank "
            "FROM sop_chunks c JOIN maintenance_sops s ON s.id = c.sop_id, to_tsquery('simple', :q) AS q "
            f"WHERE c.tsv @@ q AND {' AND '.join(where)}"
        ), params).mappings().all()
        for r in rows:
            lex = set(re.findall(r"'([^']+)':", r["lex"]))
            matched = [g for g in basis if g["stems"] & lex]
            coverage = len(matched) / len(basis) if basis else 0.0
            prior = section_prior(r["section"], intent)
            kscore = round((0.6 * coverage + 0.4 * float(r["rank"])) * prior, 4)
            out[str(r["id"])] = {**r, "coverage": coverage, "keywordScore": kscore, "sectionPrior": prior,
                                 "passes": coverage >= MIN_COVERAGE and len(matched) >= 1}
        return out

    def semantic(self, db: Session, query: str, applied: dict) -> SemanticResult:
        s = get_settings()
        if not s.embeddings_enabled:
            return SemanticResult(reason="NOT_CONFIGURED")
        model = s.gemini_embedding_model
        where, params = _where(applied)
        rows = db.execute(text(
            f"SELECT {_select_cols(schema_caps(db))}, c.embedding, c.embedding_model "
            "FROM sop_chunks c JOIN maintenance_sops s ON s.id = c.sop_id "
            f"WHERE c.embedding IS NOT NULL AND {' AND '.join(where)}"
        ), params).mappings().all()
        if not rows:
            return SemanticResult(reason="NO_EMBEDDED_CHUNKS", model=model)
        same = [r for r in rows if r["embedding_model"] == model]
        if not same:
            return SemanticResult(reason="EMBEDDING_MODEL_MISMATCH", model=model)
        try:
            qv = embeddings.embed_query(query)
        except Exception as exc:  # noqa: BLE001  - fall back honestly to keyword-only
            return SemanticResult(reason="EMBEDDING_FAILED", model=model, detail=embeddings.classify_error(exc)[0])
        comparable = [r for r in same if embeddings.is_compatible(r["embedding_model"], r["embedding"], model, len(qv))]
        if not comparable:
            return SemanticResult(reason="EMBEDDING_MODEL_MISMATCH", model=model)
        res = SemanticResult(model=model)
        for r in comparable:
            res.scores[str(r["id"])] = round(embeddings.cosine(qv, r["embedding"]), 4)
            res.rows[str(r["id"])] = dict(r)
        return res

    def fuse(self, keyword: dict[str, dict], semantic: SemanticResult, *, semantic_min: float, rrf_k: int) -> list[Fused]:
        return fuse(keyword, semantic, semantic_min=semantic_min, rrf_k=rrf_k)


def search(db: Session, query: str, asset_id: str | None = None, equipment_type: str | None = None,
           fault_category: str | None = None, top_k: int = 4, *, manufacturer: str | None = None,
           model: str | None = None, site_id: str | None = None, language: str | None = None,
           document_types: list[str] | None = None, semantic_min: float | None = None,
           retriever: PostgresRetriever | None = None, use_semantic: bool = True) -> dict:
    s = get_settings()
    r = retriever or PostgresRetriever()
    thr = ksettings.semantic_min() if semantic_min is None else semantic_min
    applied = _filters(db, asset_id, equipment_type, fault_category, manufacturer, model, site_id, language, document_types)
    keyword = r.keyword(db, query, applied)
    sem = r.semantic(db, query, applied) if use_semantic else SemanticResult(reason="NOT_CONFIGURED")
    mode, reason = decide_mode(sem)
    fused = r.fuse(keyword, sem, semantic_min=thr, rrf_k=ksettings.rrf_k())
    results = [_citation(f) for f in fused]
    results.sort(key=lambda x: (-x["score"], x["sopCode"], x["_idx"]))
    results = results[: max(1, top_k)]
    for x in results:
        x.pop("_idx", None)
    return {"query": query, "mode": mode, "modeReason": reason, "modeDetail": sem.detail if mode != "HYBRID" else None,
            "queryNormalization": normalize_query(query).audit(), "found": bool(results), "results": results,
            "filtersApplied": applied, "embeddingModel": s.gemini_embedding_model or None if s.embeddings_enabled else None,
            "semanticThreshold": thr if mode == "HYBRID" else None}


def _citation(f: Fused) -> dict:
    row = f.row
    page = row["page"]
    return {"chunkId": f.chunk_id, "sopCode": row["sop_code"], "title": row["title"], "version": row["version"],
            "section": row["section"], "headingPath": row.get("heading_path") or row["section"], "page": page,
            "pageEnd": row.get("page_end") or page, "documentType": row.get("document_type"),
            "excerpt": _excerpt(row["text"]), "score": f.score, "keywordScore": f.keyword_score,
            "semanticScore": f.semantic_score, "_idx": row["chunk_index"]}


# ───────────── documents ─────────────
def list_documents(db: Session) -> list[dict]:
    sops = db.execute(select(MaintenanceSop).order_by(MaintenanceSop.sop_code, MaintenanceSop.version)).scalars()
    return [_doc_summary(s) for s in sops]


def _doc_summary(s: MaintenanceSop) -> dict:
    return {"sopCode": s.sop_code, "title": s.title, "version": s.version, "status": s.status,
            "effectiveDate": s.effective_date, "equipmentTypes": list(s.equipment_types),
            "faultCategories": list(s.fault_categories), "chunkCount": len(s.chunks)}


def _version_key(v: str):
    return tuple(int(p) if p.isdigit() else 0 for p in v.split("."))


def approved_document(db: Session, sop_code: str) -> MaintenanceSop | None:
    docs = db.execute(select(MaintenanceSop).where(MaintenanceSop.sop_code == sop_code,
                                                   MaintenanceSop.status == "APPROVED")).scalars().all()
    return max(docs, key=lambda d: _version_key(d.version)) if docs else None


def get_document(db: Session, sop_code: str) -> dict:
    doc = approved_document(db, sop_code)
    if doc is None:
        raise not_found("NOT_FOUND", f"No APPROVED version of {sop_code} exists.", sopCode=sop_code)
    out = _doc_summary(doc)
    out["sections"] = [{"section": c.section, "page": c.page, "text": c.text} for c in doc.chunks]
    return out


def chunk_by_id(db: Session, chunk_id: str) -> SopChunk | None:
    try:
        return db.get(SopChunk, uuid.UUID(chunk_id))
    except (ValueError, TypeError):
        return None
