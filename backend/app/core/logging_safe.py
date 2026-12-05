"""Secret-safe logging: redaction filter, request-id enrichment and an optional JSON formatter.

Everything that reaches a log handler passes through `RedactingFilter`, which removes
 * `token=`, `ticket=`, `access_token=`, `api_key=`, `key=`, `password=` ... values in URLs / query strings,
 * `Authorization: Bearer ...` values,
 * anything shaped like a JWT (three base64url segments starting with `eyJ`),
 * the literal values of the configured JWT_SECRET / SERVICE_API_TOKEN / GEMINI_API_KEY (if set).

The filter is attached to the handlers (so records from every logger, including uvicorn's access log
`WebSocket /ws/factory-events?token=...`, are cleaned) and to the uvicorn loggers directly (uvicorn
configures its own handlers before the app is imported).
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any

from app.core.request_context import get_request_id

REDACTED = "[REDACTED]"
_SENSITIVE_KEYS = r"(?:token|ticket|access_token|id_token|refresh_token|api[_-]?key|apikey|key|secret|password|passwd|authorization|x-goog-api-key)"
_QUERY_RE = re.compile(rf"(?i)([?&;\s\"']{_SENSITIVE_KEYS}=)([^&\s\"']+)")
_BEARER_RE = re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=\-]{8,}")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]*")
_KV_RE = re.compile(rf"(?i)(\b{_SENSITIVE_KEYS}\b['\"]?\s*[:=]\s*['\"]?)([^\s,'\"&}}]+)")

_literal_secrets: list[str] = []


def register_secret_values(*values: str | None) -> None:
    """Literal strings (>= 8 chars) that must never appear in logs, whatever their surrounding format."""
    for v in values:
        if v and len(v) >= 8 and v not in _literal_secrets:
            _literal_secrets.append(v)


def redact(text: str) -> str:
    if not text:
        return text
    out = _QUERY_RE.sub(lambda m: m.group(1) + REDACTED, text)
    out = _BEARER_RE.sub(lambda m: f"{m.group(1)} {REDACTED}", out)
    out = _JWT_RE.sub(REDACTED, out)
    out = _KV_RE.sub(lambda m: m.group(1) + REDACTED, out)
    for s in _literal_secrets:
        if s in out:
            out = out.replace(s, REDACTED)
    return out


def _clean_arg(a: Any) -> Any:
    if isinstance(a, str):
        return redact(a)
    if isinstance(a, tuple):
        return tuple(_clean_arg(x) for x in a)
    if isinstance(a, dict):
        return {k: _clean_arg(v) for k, v in a.items()}
    return a


class RedactingFilter(logging.Filter):
    """Mutates the record in place (never drops it) so every handler sees the clean text."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            if isinstance(record.msg, str):
                record.msg = redact(record.msg)
            if record.args:
                record.args = _clean_arg(record.args)
            if record.exc_text:
                record.exc_text = redact(record.exc_text)
        except Exception:  # noqa: BLE001 - logging must never raise
            pass
        return True


class RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id"):
            record.request_id = get_request_id() or "-"
        return True


class JsonFormatter(logging.Formatter):
    """One JSON object per line: ts, level, logger, msg, requestId (+ `extra` fields, redacted)."""

    _RESERVED = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {"message", "asctime", "request_id"}

    def format(self, record: logging.LogRecord) -> str:
        doc: dict[str, Any] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S") + f".{int(record.msecs):03d}Z",
            "level": record.levelname,
            "logger": record.name,
            "msg": redact(record.getMessage()),
            "requestId": getattr(record, "request_id", None) or get_request_id(),
        }
        for k, v in record.__dict__.items():
            if k not in self._RESERVED and not k.startswith("_"):
                doc[k] = redact(v) if isinstance(v, str) else v
        if record.exc_info:
            doc["exc"] = redact(self.formatException(record.exc_info))
        return json.dumps(doc, default=str)


_TEXT_FORMAT = "%(asctime)s %(levelname)s %(name)s [%(request_id)s]: %(message)s"


def configure_logging(level: str = "INFO", json_logs: bool = False) -> None:
    """Idempotent. Installs redaction on root handlers and on uvicorn's own loggers."""
    root = logging.getLogger()
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    if not root.handlers:
        root.addHandler(logging.StreamHandler())
    redactor, rid = RedactingFilter(), RequestIdFilter()
    for h in root.handlers:
        if not any(isinstance(f, RedactingFilter) for f in h.filters):
            h.addFilter(rid)
            h.addFilter(redactor)
        h.setFormatter(JsonFormatter() if json_logs else logging.Formatter(_TEXT_FORMAT))
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "websockets", "websockets.server", "httpx", "httpx2", "httpcore", "websockets.client"):
        lg = logging.getLogger(name)
        if not any(isinstance(f, RedactingFilter) for f in lg.filters):
            lg.addFilter(redactor)
        for h in lg.handlers:  # uvicorn installs its own handlers on these loggers
            if not any(isinstance(f, RedactingFilter) for f in h.filters):
                h.addFilter(redactor)
    # httpx logs full request URLs at INFO (incl. api keys in query strings): keep them out of the log
    for n in ("httpx", "httpx2"):
        logging.getLogger(n).setLevel(logging.WARNING)
