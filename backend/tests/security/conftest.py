"""SECURITY suite fixtures. Evidence label: SECURITY (API-INTEGRATION against the real test PostgreSQL)."""
from __future__ import annotations

import pytest

from app.core.config import get_settings
from app.core.http_guard import RateLimitMiddleware
from app.realtime import tickets


@pytest.fixture(autouse=True)
def _clean_security_state():
    RateLimitMiddleware.reset_all()
    tickets.clear()
    yield
    RateLimitMiddleware.reset_all()
    tickets.clear()


@pytest.fixture()
def settings_override():
    """Temporarily change fields on the cached Settings object."""
    s = get_settings()
    saved: dict[str, object] = {}

    def _set(**kw):
        for k, v in kw.items():
            saved.setdefault(k, getattr(s, k))
            setattr(s, k, v)

    yield _set
    for k, v in saved.items():
        setattr(s, k, v)


@pytest.fixture(scope="session")
def demo_password():
    pw = get_settings().demo_user_password
    if not pw:
        pytest.skip("DEMO_USER_PASSWORD is not set")
    return pw


@pytest.fixture(scope="session")
def role_tokens(client, tokens):
    """One JWT per human role (PLANT_ADMIN is added here; the parent fixture covers the other four)."""
    out = {"OPERATOR": tokens["operator.ravi"]["token"], "TECHNICIAN": tokens["technician.anita"]["token"],
           "SUPERVISOR": tokens["supervisor.meera"]["token"], "MANAGER": tokens["manager.arjun"]["token"]}
    r = client.post("/api/auth/demo-login", json={"username": "admin.vikram"})
    assert r.status_code == 200, r.text
    out["PLANT_ADMIN"] = r.json()["accessToken"]
    return out
