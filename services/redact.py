"""Redaction helpers for logs, diagnostics and error frames sent to the browser.

Provider errors can echo request URLs (``?key=...``), bearer tokens or API keys; none of that may
reach logs, the voice-session metrics or a WebSocket error frame.
"""
from __future__ import annotations

import re
from typing import Any

_PATTERNS = [
    (re.compile(r"AIza[0-9A-Za-z_\-]{20,}"), "[REDACTED_KEY]"),
    (re.compile(r"(?i)(key|api[_-]?key|token|access_token|authorization)=([^&\s\"']+)"), r"\1=[REDACTED]"),
    (re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]{8,}"), "Bearer [REDACTED]"),
    (re.compile(r"\bya29\.[0-9A-Za-z_\-]+"), "[REDACTED_TOKEN]"),
    (re.compile(r"\beyJ[0-9A-Za-z_\-]{8,}\.[0-9A-Za-z_\-]{8,}\.[0-9A-Za-z_\-]*"), "[REDACTED_JWT]"),
]


def redact_text(text: Any, *extra_secrets: str, limit: int = 400) -> str:
    out = str(text)
    for secret in extra_secrets:
        if secret and len(secret) >= 6:
            out = out.replace(secret, "[REDACTED]")
    for pat, repl in _PATTERNS:
        out = pat.sub(repl, out)
    return out if len(out) <= limit else out[: limit - 1] + "…"


def describe_exception(exc: BaseException, *extra_secrets: str) -> str:
    return redact_text(f"{type(exc).__name__}: {exc}", *extra_secrets)
