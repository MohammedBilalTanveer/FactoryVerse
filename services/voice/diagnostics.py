"""Redacted latency diagnostics for one voice turn.

Only identifiers, tool names, durations (ms) and counters are recorded; never audio, transcript or
assistant text. One JSON line per completed turn is written to the ``factoryverse.voice.diag`` logger
and the last records are kept in the voice-session metrics.

Marks (epoch ms, set by the gateway): ``t0_endOfSpeech``, ``t3_firstTranscript``, ``t1_firstResponse``,
``t2_firstAudio``, ``t4_toolStart``, ``t5_toolEnd``, ``t7_workflowComplete``, ``t6_commit``.
"""
from __future__ import annotations

import json
import logging
from typing import Any, Optional

log = logging.getLogger("factoryverse.voice.diag")

# duration name → (start mark, end mark)
DURATIONS: dict[str, tuple[str, str]] = {
    "speechEndToFirstTranscriptMs": ("t0_endOfSpeech", "t3_firstTranscript"),
    "speechEndToFirstResponseMs": ("t0_endOfSpeech", "t1_firstResponse"),
    "speechEndToFirstSoundMs": ("t0_endOfSpeech", "t2_firstAudio"),
    "speechEndToToolStartMs": ("t0_endOfSpeech", "t4_toolStart"),
    "toolMs": ("t4_toolStart", "t5_toolEnd"),
    "speechEndToWorkflowCompleteMs": ("t0_endOfSpeech", "t7_workflowComplete"),
    "confirmToCommitMs": ("t4_toolStart", "t6_commit"),
}


def compute_durations(marks: dict[str, int]) -> dict[str, Optional[int]]:
    """Differences between marks; ``None`` when a mark is missing or the order is impossible."""
    out: dict[str, Optional[int]] = {}
    for name, (a, b) in DURATIONS.items():
        if a in marks and b in marks and marks[b] >= marks[a]:
            out[name] = int(marks[b] - marks[a])
        else:
            out[name] = None
    return out


def correlation_id(session_id: Optional[str], turn_id: str) -> str:
    return f"{(session_id or 'nosession')[:8]}-{turn_id}"


def build_record(
    *,
    session_id: Optional[str],
    turn_id: str,
    kind: str,
    mode: Optional[str],
    marks: dict[str, int],
    tools: list[dict[str, Any]],
    interrupted: bool = False,
    connect_ms: Optional[int] = None,
) -> dict[str, Any]:
    return {
        "correlationId": correlation_id(session_id, turn_id),
        "turnId": turn_id,
        "kind": kind,
        "mode": mode,
        "connectMs": connect_ms,
        "durations": compute_durations(marks),
        "tools": [{"name": t["name"], "ms": t.get("ms"), "ok": bool(t.get("ok")), "errorCode": t.get("errorCode")} for t in tools],
        "toolErrors": sum(1 for t in tools if not t.get("ok")),
        "interrupted": interrupted,
    }


def emit(record: dict[str, Any]) -> None:
    log.info("voice-turn %s", json.dumps(record, separators=(",", ":"), sort_keys=True))


def percentile(values: list[float], pct: float) -> Optional[float]:
    """Nearest-rank percentile; ``None`` for an empty sample."""
    if not values:
        return None
    ordered = sorted(values)
    rank = max(1, min(len(ordered), int(-(-pct / 100 * len(ordered) // 1))))
    return ordered[rank - 1]


def summarise(records: list[dict[str, Any]], duration: str) -> dict[str, Any]:
    """p50/p90/p95/max with the sample size (no bare percentages without the denominator)."""
    vals = [r["durations"][duration] for r in records if r.get("durations", {}).get(duration) is not None]
    return {
        "metric": duration,
        "n": len(vals),
        "p50": percentile(vals, 50),
        "p90": percentile(vals, 90),
        "p95": percentile(vals, 95),
        "max": max(vals) if vals else None,
    }
