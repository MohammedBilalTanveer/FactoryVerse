"""Test harness: real PostgreSQL (`TEST_DATABASE_URL`, default factoryverse_test).

Per test session the `public` schema is dropped and recreated, then Alembic runs
upgrade head → downgrade base → upgrade head (migration round-trip), then the seed loads.
The telemetry simulator and Gemini embeddings are disabled so results are deterministic.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.core.config import get_settings  # noqa: E402

_TEST_URL = os.environ.get("TEST_DATABASE_URL") or get_settings().test_database_url
os.environ.update({
    "DATABASE_URL": _TEST_URL,
    "TELEMETRY_SIMULATOR_ENABLED": "false",
    "GEMINI_API_KEY": "",
    "GEMINI_AUTH_MODE": "auto",
    "GEMINI_EMBEDDING_MODEL": "",
    "GOOGLE_GENAI_USE_VERTEXAI": "false",
    "APP_ENV": "development",
    "AUTO_SEED": "false",
    "SERVICE_API_TOKEN": "test-service-token",
})
get_settings.cache_clear()

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

MIGRATION_LOG: list[str] = []


def _alembic_cfg() -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.attributes["sqlalchemy.url"] = _TEST_URL
    cfg.attributes["configure_logger"] = False
    return cfg


@pytest.fixture(autouse=True)
def _fresh_rate_limit_window():
    """The rate limiter stays enabled in tests; each test starts with an empty window so suites that upload or
    sign in many times (RAG, layout) are not throttled by earlier tests. tests/security asserts the limits."""
    from app.core.http_guard import RateLimitMiddleware
    RateLimitMiddleware.reset_all()
    yield


@pytest.fixture(scope="session", autouse=True)
def database():
    eng = create_engine(_TEST_URL, isolation_level="AUTOCOMMIT")
    with eng.connect() as c:
        c.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        c.execute(text("CREATE SCHEMA public"))
    eng.dispose()
    cfg = _alembic_cfg()
    command.upgrade(cfg, "head")
    MIGRATION_LOG.append("upgrade")
    command.downgrade(cfg, "base")
    MIGRATION_LOG.append("downgrade")
    command.upgrade(cfg, "head")
    MIGRATION_LOG.append("upgrade")

    from app.db.session import configure_engine, new_session
    from app.services import demo

    configure_engine(_TEST_URL)
    db = new_session()
    try:
        demo.seed_all(db)
        demo.reset_demo(db, None)
    finally:
        db.close()
    yield _TEST_URL


@pytest.fixture(scope="session")
def app(database):
    from app.main import app as fastapi_app

    return fastapi_app


@pytest.fixture(scope="session")
def client(app):
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def reset(client):
    """Restore the deterministic demo scenario before a test."""
    from app.db.session import new_session
    from app.services import demo

    db = new_session()
    try:
        demo.reset_demo(db, None)
    finally:
        db.close()


@pytest.fixture(scope="session")
def tokens(client):
    out = {}
    for u in ("operator.ravi", "technician.anita", "supervisor.meera", "manager.arjun"):
        r = client.post("/api/auth/demo-login", json={"username": u})
        assert r.status_code == 200, r.text
        out[u] = {"token": r.json()["accessToken"], "user": r.json()["user"]}
    return out


@pytest.fixture(scope="session")
def auth(tokens):
    def _h(username: str, **extra) -> dict:
        return {"Authorization": f"Bearer {tokens[username]['token']}", **extra}

    return _h


@pytest.fixture(scope="session")
def service_headers(tokens):
    def _h(on_behalf_of: str | None = None, **extra) -> dict:
        h = {"Authorization": "Bearer test-service-token", **extra}
        if on_behalf_of:
            h["X-On-Behalf-Of"] = tokens[on_behalf_of]["user"]["id"]
        return h

    return _h


@pytest.fixture()
def db_session():
    from app.db.session import new_session

    db = new_session()
    try:
        yield db
    finally:
        db.close()
