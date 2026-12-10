"""Engine / session factory.

Domain events produced inside a transaction are queued on `session.info["pending_events"]`
and handed to the realtime bus only from the `after_commit` hook, so nothing is broadcast
for a transaction that rolls back (API_CONTRACTS §2 rule 2, §5).
"""
from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.db import read_cache

_engine: Engine | None = None
SessionLocal = sessionmaker(autoflush=False, expire_on_commit=False)


def make_engine(url: str) -> Engine:
    return create_engine(url, pool_pre_ping=True, pool_size=10, max_overflow=20, future=True)


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = make_engine(get_settings().database_url)
        SessionLocal.configure(bind=_engine)
    return _engine


def configure_engine(url: str) -> Engine:
    """Re-point the app at another database (tests / scripts)."""
    global _engine
    if _engine is not None:
        _engine.dispose()
    read_cache.bump()
    _engine = make_engine(url)
    SessionLocal.configure(bind=_engine)
    return _engine


def new_session() -> Session:
    get_engine()
    return SessionLocal()


def get_db() -> Iterator[Session]:
    db = new_session()
    try:
        yield db
    finally:
        db.close()


@event.listens_for(SessionLocal, "after_commit")
def _after_commit(session: Session) -> None:
    pending = session.info.pop("pending_events", None)
    if pending:
        from app.realtime.manager import bus

        bus.publish(pending)


@event.listens_for(SessionLocal, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop("pending_events", None)
