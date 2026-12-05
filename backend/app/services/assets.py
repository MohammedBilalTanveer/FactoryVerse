"""Asset lookup and deterministic alias resolution (API_CONTRACTS §4.2)."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.errors import not_found
from app.models import Asset, Zone

SPOKEN_DIGITS = {"zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
                 "six": "6", "seven": "7", "eight": "8", "nine": "9"}
# Filler words ignored for token-overlap scoring (English + common Kannada/Hindi transliterations).
FILLER = {"the", "this", "that", "my", "our", "near", "at", "on", "in", "of", "please", "to", "take", "me", "go",
          "show", "find", "where", "is", "its", "it", "with", "for", "wala", "waala", "wali", "alli", "nalli",
          "illi", "ge", "ka", "ki", "ke", "ko", "mein", "hai", "ide", "jaasti", "bahut", "problem", "issue"}
RESOLVE_MIN = 0.6
RESOLVE_GAP = 0.2
CANDIDATE_MIN = 0.45


def normalize(text: str) -> str:
    """lowercase, '-'/'_' → space, strip punctuation, spoken digits → digits, join digit runs, collapse spaces."""
    s = text.lower().replace("-", " ").replace("_", " ")
    # Keep letters, digits and combining marks (Kannada/Devanagari vowel signs, virama); drop format
    # characters such as ZWNJ; everything else (punctuation) becomes a space.
    s = "".join(ch if (ch.isalnum() or ch.isspace() or unicodedata.category(ch).startswith("M"))
                else ("" if unicodedata.category(ch) == "Cf" else " ") for ch in s)
    toks = [SPOKEN_DIGITS.get(t, t) for t in s.split()]
    out: list[str] = []
    for t in toks:  # "a 0 1" → "a 01" ; keep digit groups together
        if out and t.isdigit() and out[-1].isdigit():
            out[-1] += t
        else:
            out.append(t)
    return " ".join(out)


def compact(text: str) -> str:
    """Space-free form with leading zeros removed from digit runs ('cnc a01' == 'cnca1')."""
    s = normalize(text).replace(" ", "")
    return re.sub(r"\d+", lambda m: str(int(m.group(0))), s)


def tokens(text: str) -> list[str]:
    return normalize(text).split()


def content_tokens(text: str) -> list[str]:
    return [t for t in tokens(text) if t not in FILLER]


def _tag_forms(tag: str) -> list[str]:
    # "CNC-A01" → also "cnc a 01" so a spoken "CNC A zero one" overlaps on tokens
    n = normalize(tag)
    split = re.sub(r"([a-z])(\d)", r"\1 \2", n)
    return [n, split] if split != n else [n]


@dataclass
class Candidate:
    asset: Asset
    score: float
    matched_on: str


def load_assets(db: Session, *, include_retired: bool = False) -> list[Asset]:
    """All assets with their relations; RETIRED assets only when asked (history readers use get_asset)."""
    q = select(Asset).options(selectinload(Asset.aliases), selectinload(Asset.sop_links),
                              selectinload(Asset.zone).selectinload(Zone.building), selectinload(Asset.floor),
                              selectinload(Asset.space)).order_by(Asset.asset_id)
    if not include_retired:
        q = q.where(Asset.lifecycle_status != "RETIRED")
    return list(db.execute(q).scalars())


def get_asset(db: Session, asset_id: str) -> Asset:
    a = db.get(Asset, asset_id)
    if a is None:
        # tolerate case / spacing differences in tags ("cnc-a01")
        target = compact(asset_id)
        a = next((x for x in load_assets(db, include_retired=True) if compact(x.asset_id) == target), None)
    if a is None:
        raise not_found("ASSET_NOT_FOUND", f"Asset {asset_id} does not exist.", assetId=asset_id)
    return a


def _strings(a: Asset) -> list[tuple[str, str]]:
    out = [(f, "tag") for f in _tag_forms(a.asset_id)]
    out.append((normalize(a.display_name), "name"))
    out += [(normalize(al.alias), f"alias:{al.alias}") for al in a.aliases]
    return out


def _overlap(q: list[str], s: list[str]) -> float:
    if not q or not s:
        return 0.0
    qs, ss = set(q), set(s)
    inter = len(qs & ss)
    if inter == 0:
        return 0.0
    return 0.7 * inter / len(qs) + 0.3 * inter / len(ss)


def score_assets(db: Session, query: str) -> list[Candidate]:
    assets = load_assets(db)
    qc_full = compact(query)
    qc_content = compact(" ".join(content_tokens(query)))
    q_tokens = content_tokens(query)
    cands: list[Candidate] = []
    for a in assets:
        best = Candidate(a, 0.0, "")
        for s, label in _strings(a):
            sc = compact(s)
            if sc and sc in (qc_full, qc_content):
                best = Candidate(a, 1.0, label)
                break
            sc_score = _overlap(q_tokens, s.split())
            if sc_score > best.score:
                best = Candidate(a, round(sc_score, 4), label)
        cands.append(best)
    cands.sort(key=lambda c: (-c.score, c.asset.asset_id))
    return cands


def resolve(db: Session, query: str) -> dict:
    """→ {status, asset, candidates[]} using the contract's thresholds."""
    cands = score_assets(db, query)
    top = cands[0] if cands else None
    second = cands[1].score if len(cands) > 1 else 0.0
    status = "NOT_FOUND"
    chosen = None
    if top and top.score >= 1.0 and second < 1.0:
        status, chosen = "RESOLVED", top
    elif top and top.score >= RESOLVE_MIN and top.score - second >= RESOLVE_GAP:
        status, chosen = "RESOLVED", top
    elif sum(1 for c in cands if c.score >= CANDIDATE_MIN) >= 2:
        status = "AMBIGUOUS"
    shortlist = [c for c in cands if c.score >= CANDIDATE_MIN][:5]
    if status == "RESOLVED":
        shortlist = [chosen] + [c for c in shortlist if c is not chosen][:4]
    elif status == "NOT_FOUND":
        shortlist = [c for c in cands if c.score > 0][:3]
    return {"status": status, "chosen": chosen, "candidates": shortlist}


def filter_assets(db: Session, query: str | None, zone_id: str | None, status: str | None,
                  floor_id: str | None = None, space_id: str | None = None,
                  include_retired: bool = False) -> list[Asset]:
    assets = load_assets(db, include_retired=include_retired)
    if floor_id:
        assets = [a for a in assets if a.floor_id == floor_id]
    if space_id:
        assets = [a for a in assets if a.space_id == space_id]
    if zone_id:
        assets = [a for a in assets if a.zone_id == zone_id]
    if status:
        assets = [a for a in assets if a.status == status.upper()]
    if query and query.strip():
        q = compact(query)
        if q:
            assets = [a for a in assets if any(q in compact(s) for s, _ in _strings(a))]
    return assets
