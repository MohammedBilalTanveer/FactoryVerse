"""Injectable scenario clock for business-date logic (repeat-incident window, work-order number year).

Resolution order: an active `override()` (tests) → the `SCENARIO_NOW` environment variable (an ISO-8601
instant such as `2026-12-04T09:00:00Z`, read on every call so it can be changed without restart) → the real
UTC time. Token / approval expiry deliberately keep using real time (`app.core.timeutil.utcnow`), because
those are wall-clock security windows, not scenario dates.
"""
from __future__ import annotations

import os
import threading
from contextlib import contextmanager
from datetime import datetime, timezone

from app.core.timeutil import parse_dt

ENV_NAME = "SCENARIO_NOW"
_lock = threading.Lock()
_override: datetime | None = None


def now() -> datetime:
    with _lock:
        if _override is not None:
            return _override
    raw = (os.environ.get(ENV_NAME) or "").strip()
    if raw:
        parsed = parse_dt(raw)  # raises ValueError on garbage: a bad scenario clock must fail loudly
        return parsed.astimezone(timezone.utc)
    return datetime.now(timezone.utc)


@contextmanager
def override(at: datetime):
    """Pin the scenario clock inside the block (process-wide, so request threads see it too)."""
    global _override
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    with _lock:
        previous, _override = _override, at.astimezone(timezone.utc)
    try:
        yield
    finally:
        with _lock:
            _override = previous
