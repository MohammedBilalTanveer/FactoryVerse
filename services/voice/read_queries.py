"""Read-only factory questions ("show me all fault reports", "only the unresolved ones").

Kept deliberately separate from the Agent Runtime workflow: these answers come straight from backend
aggregate APIs (counts are computed in SQL by the backend, never by a model), take well under a second,
and never write anything. The spoken/typed text is built from the structured data here.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Optional

TOPICS = ("fault_reports", "work_orders", "approvals")

_TOPIC_PATTERNS: dict[str, re.Pattern[str]] = {
    "fault_reports": re.compile(
        r"fault\s*reports?|complaints?|shikayat|\bfaults\b|रिपोर्ट|शिकायत|ದೂರು|ವರದಿ", re.I),
    "work_orders": re.compile(
        r"work\s*orders?|workorders?|maintenance\s+requests?|\brequests\b|वर्क\s*ऑर्डर|ಕೆಲಸದ\s*ಆದೇಶ", re.I),
    "approvals": re.compile(r"approvals?|\bapprove\b|मंजूरी|अनुमोदन|ಅನುಮೋದನೆ", re.I),
}
_QUERY_WORDS = re.compile(
    r"show|list|display|give me|see|view|open|how many|count|tell me|what.*(are|is)|kitne|dikhao|dikha|batao|बताओ|दिखाओ|कितने|ತೋರಿಸು|ಎಷ್ಟು|ತೋರಿಸಿ|\bso far\b|\ball\b",
    re.I,
)
_WRITE_WORDS = re.compile(r"\b(file|create|raise|submit|make|new|log|register|confirm|cancel|approve it|reject)\b", re.I)
_UNRESOLVED = re.compile(
    r"unresolved|not\s+resolved|still\s+open|still\s+pending|outstanding|baaki|बाकी|अनसुलझ|ಬಾಕಿ|ಬಗೆಹರಿಯದ|ಪರಿಹಾರವಾಗದ|\bopen\b|\bpending\b",
    re.I,
)
_HAS_NUMBER = re.compile(r"\b(?:MR|WO|FR)-?\s?\d+", re.I)


def classify_read_query(text: str, last_topic: Optional[dict[str, Any]] = None) -> Optional[dict[str, Any]]:
    """Return {"topic", "unresolved"} for a read-only overview question, else None."""
    if not text or _HAS_NUMBER.search(text) or _WRITE_WORDS.search(text):
        return None
    topic = next((t for t in TOPICS if _TOPIC_PATTERNS[t].search(text)), None)
    unresolved = bool(_UNRESOLVED.search(text))
    if topic is None:
        # follow-up such as "only the unresolved ones" builds on the previous answer
        if last_topic and unresolved and last_topic.get("topic") in TOPICS:
            return {"topic": last_topic["topic"], "unresolved": True}
        return None
    if topic == "approvals":
        return {"topic": topic, "unresolved": False}
    if not (_QUERY_WORDS.search(text) or unresolved):
        return None
    return {"topic": topic, "unresolved": unresolved}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def build_fault_report_summary(data: dict[str, Any], unresolved_only: bool) -> dict[str, Any]:
    total, unres = int(data.get("total", 0)), int(data.get("unresolved", 0))
    resolved = total - unres
    if unresolved_only:
        headline = f"{unres} of {total} fault reports are still unresolved." if unres else "There are no unresolved fault reports."
    else:
        headline = f"There are {total} fault reports so far: {unres} unresolved and {resolved} resolved."
    items = [{"primary": f"{t['name']} — {t['unresolved']} unresolved", "secondary": t["assetId"]} for t in data.get("topAssets", [])[:5]]
    old = data.get("oldestUnresolved")
    if old:
        items.append({"primary": f"Oldest unresolved: {old['reportNumber']} on {old['assetName']}", "secondary": old.get("symptom")})
    spoken = headline
    if data.get("topAssets"):
        top = data["topAssets"][0]
        spoken += f" Most unresolved: {top['name']} with {top['unresolved']}."
    params = {"tab": "fault-reports"}
    if unresolved_only:
        params["unresolved"] = "true"
    return {
        "page": "maintenance",
        "params": params,
        "say": spoken,
        "summary": {
            "id": f"fault-reports-{'unresolved' if unresolved_only else 'all'}",
            "title": "Unresolved fault reports" if unresolved_only else "Fault reports",
            "headline": headline,
            "counts": [
                {"label": "Total", "value": total, "tone": "info"},
                {"label": "Unresolved", "value": unres, "tone": "warn" if unres else "ok"},
                {"label": "Resolved", "value": resolved, "tone": "ok"},
            ],
            "items": items,
            "source": "GET /api/fault-reports/summary",
            "generatedAt": data.get("generatedAt") or _now(),
            "simulated": False,
            "page": "maintenance",
            "params": params,
        },
    }


_TERMINAL = {"COMPLETED", "REJECTED", "CANCELLED", "SUPERSEDED"}


def build_work_order_summary(rows: list[dict[str, Any]], approvals_only: bool) -> dict[str, Any]:
    pending = [r for r in rows if r.get("status") == "PENDING_SUPERVISOR_APPROVAL"]
    active = [r for r in rows if r.get("status") not in _TERMINAL]
    if approvals_only:
        headline = f"{len(pending)} work orders are waiting for supervisor approval." if pending else "Nothing is waiting for approval."
        shown = pending
        title = "Pending approvals"
        page, params = "approvals", {}
    else:
        headline = f"There are {len(rows)} work orders: {len(active)} active, {len(pending)} waiting for approval."
        shown = active
        title = "Work orders"
        page, params = "maintenance", {"tab": "work-orders"}
    items = [
        {"primary": f"{r.get('requestNumber') or r.get('workOrderNumber')} — {r.get('assetName') or r.get('assetId')}", "secondary": f"{r.get('status')} · {r.get('priority')}"}
        for r in shown[:5]
    ]
    return {
        "page": page,
        "params": params,
        "say": headline,
        "summary": {
            "id": "approvals" if approvals_only else "work-orders",
            "title": title,
            "headline": headline,
            "counts": [
                {"label": "Total", "value": len(rows), "tone": "info"},
                {"label": "Active", "value": len(active), "tone": "info"},
                {"label": "Awaiting approval", "value": len(pending), "tone": "warn" if pending else "ok"},
            ],
            "items": items,
            "source": "GET /api/work-orders",
            "generatedAt": _now(),
            "simulated": False,
            "page": page,
            "params": params,
        },
    }
