"""Small in-process cache for hot, role-independent read endpoints (factory layout, asset list).

Why: the database can sit in another region than the web service (each round trip ~0.4 s on the hosted demo),
and `/api/factory/layout` needs a dozen queries. Every client loads both on start-up.

Correctness: any SQL write executed through SQLAlchemy in this process (any engine, ORM or Core, including
migrations and seeding) bumps a global data version, both when the write statement runs and when its
transaction commits. A cached value is only served while the version it was computed at is still current,
so nothing written through this process is ever served stale. Writes from *other* processes are bounded by
a short TTL (`READ_CACHE_TTL_SECONDS`, default 120 s; 0 disables the cache).
"""
from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

from sqlalchemy import event
from sqlalchemy.engine import Engine

_WRITE_PREFIXES = ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "ALTER", "DROP", "CREATE", "MERGE", "WITH", "COPY",
                   "GRANT", "REVOKE", "COMMENT", "REFRESH", "VACUUM", "CALL", "DO")

_lock = threading.Lock()
_version = 0
_entries: dict[str, tuple[int, float, Any]] = {}


def _ttl() -> float:
    from app.core.config import get_settings

    return float(getattr(get_settings(), "read_cache_ttl_seconds", 120))


def bump() -> None:
    """Invalidate every cached value."""
    global _version
    with _lock:
        _version += 1
        _entries.clear()


def version() -> int:
    return _version


def get_or_compute(key: str, compute: Callable[[], Any]) -> Any:
    """Cached value for `key`, computing (and caching) it when missing, stale or invalidated."""
    ttl = _ttl()
    if ttl <= 0:
        return compute()
    now = time.monotonic()
    hit = _entries.get(key)
    if hit is not None and hit[0] == _version and now - hit[1] < ttl:
        return hit[2]
    started_at = _version  # a write while computing leaves this entry unusable (tagged with the old version)
    value = compute()
    with _lock:
        if started_at == _version:
            _entries[key] = (started_at, now, value)
    return value


def _is_write(statement: str) -> bool:
    return statement.lstrip(" \t\r\n(").upper().startswith(_WRITE_PREFIXES)


@event.listens_for(Engine, "before_cursor_execute")
def _on_execute(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
    if isinstance(statement, str) and _is_write(statement):
        conn.info["fv_wrote"] = True
        bump()


@event.listens_for(Engine, "commit")
def _on_commit(conn):  # noqa: ANN001
    if conn.info.pop("fv_wrote", False):
        bump()


@event.listens_for(Engine, "rollback")
def _on_rollback(conn):  # noqa: ANN001
    if conn.info.pop("fv_wrote", False):
        bump()
