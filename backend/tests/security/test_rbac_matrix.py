"""SECURITY: API-level RBAC / AGENT denial matrix.

Every privileged endpoint is called with each of the six principals (five human roles + the service token acting
for an OPERATOR). Denied roles must get 403 (the guard runs before body validation, so empty bodies and dummy ids
are enough). Allowed roles must get anything except 401/403 and never a 5xx. Endpoints that would mutate state when
reached by an allowed role are checked for denial only (`allowed_check=False`).
Source of truth: docs/FEATURES_IN_DEPTH.md §2.4.
"""
from __future__ import annotations

import pytest

DUMMY = "00000000-0000-0000-0000-000000000000"
ALL = {"OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "PLANT_ADMIN", "AGENT"}
SM = {"SUPERVISOR", "MANAGER"}
SMA = {"SUPERVISOR", "MANAGER", "PLANT_ADMIN"}
ADMIN = {"PLANT_ADMIN"}

# (method, path, allowed roles, allowed_check)
MATRIX = [
    ("GET", "/api/admin/factory/layout/draft", SMA, True),
    ("POST", "/api/admin/factory/layout/draft", ADMIN, False),
    ("PUT", "/api/admin/factory/layout/draft", ADMIN, False),
    ("DELETE", "/api/admin/factory/layout/draft", ADMIN, False),
    ("POST", "/api/admin/factory/layout/draft/validate", ADMIN, False),
    ("POST", "/api/admin/factory/layout/draft/publish", ADMIN, False),
    ("POST", "/api/admin/factory/layout/rollback", ADMIN, False),
    ("GET", f"/api/admin/factory/layout/versions/{DUMMY}", SMA, True),
    ("GET", "/api/factory/layout/versions", SMA, True),
    ("GET", "/api/analytics/overview", {"MANAGER", "PLANT_ADMIN"}, True),
    ("GET", "/api/approvals/pending", SM, True),
    ("GET", "/api/approvals/history", SM, True),
    ("GET", "/api/audit", SM, True),
    ("POST", f"/api/work-orders/{DUMMY}/approve", SM, True),
    ("POST", f"/api/work-orders/{DUMMY}/reject", SM, True),
    ("POST", f"/api/work-orders/{DUMMY}/commit", SM, True),
    ("POST", f"/api/work-orders/{DUMMY}/progress", {"TECHNICIAN", "SUPERVISOR", "MANAGER"}, True),
    ("POST", "/api/internal/voice-sessions", {"AGENT"}, False),
    ("PATCH", f"/api/internal/voice-sessions/{DUMMY}", {"AGENT"}, True),
    ("POST", "/api/knowledge/documents", SMA, False),
    ("POST", f"/api/knowledge/documents/{DUMMY}/reingest", SMA, True),
    ("POST", f"/api/knowledge/documents/{DUMMY}/submit-review", SMA, True),
    ("POST", f"/api/knowledge/documents/{DUMMY}/approve", SMA, True),
    ("POST", f"/api/knowledge/documents/{DUMMY}/supersede", SMA, True),
    ("POST", f"/api/knowledge/documents/{DUMMY}/archive", SMA, True),
]
ROLE_LIST = ["OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "PLANT_ADMIN", "AGENT"]


@pytest.fixture(scope="module")
def headers_for(role_tokens, tokens):
    op_id = tokens["operator.ravi"]["user"]["id"]

    def _h(role: str) -> dict:
        if role == "AGENT":
            return {"Authorization": "Bearer test-service-token", "X-On-Behalf-Of": op_id}
        return {"Authorization": f"Bearer {role_tokens[role]}"}

    return _h


@pytest.fixture(autouse=True, scope="module")
def _remove_probe_documents(database):
    """The matrix really uploads a document when an allowed role calls POST /api/knowledge/documents; remove what it
    created so later tests (test_platform.test_knowledge_documents counts documents) are not order-dependent."""
    from sqlalchemy import text

    from app.db.session import new_session

    def _ids(db):
        return {str(r[0]) for r in db.execute(text("SELECT id FROM maintenance_sops"))}

    db = new_session()
    try:
        before = _ids(db)
    finally:
        db.close()
    yield
    db = new_session()
    try:
        for i in _ids(db) - before:
            db.execute(text("DELETE FROM audit_logs WHERE entity_id = :i"), {"i": i})
            db.execute(text("DELETE FROM maintenance_sops WHERE id = CAST(:i AS uuid)"), {"i": i})
        db.commit()
    finally:
        db.close()


# Role gates are dependencies, resolved before body validation (SEC-08), so denial does not need a well-formed body.
# BODIES is kept for the allowed-role probes.
BODIES = {"/reject": {"reason": "security probe"}, "/progress": {"status": "IN_PROGRESS"}}


def _call(client, method, path, headers):
    kw = {"headers": headers}
    if method in ("POST", "PUT", "PATCH"):
        if path == "/api/knowledge/documents":
            kw["files"] = {"file": ("probe.md", b"# probe\n## 1. Scope\ntext\n")}
            kw["data"] = {"metadata": "{}"}
        else:
            kw["json"] = next((b for suffix, b in BODIES.items() if path.endswith(suffix)), {})
    return client.request(method, path, **kw)


@pytest.mark.parametrize("method,path,allowed,allowed_check", MATRIX, ids=[f"{m} {p}" for m, p, _, _ in MATRIX])
def test_role_matrix(client, headers_for, method, path, allowed, allowed_check):
    for role in ROLE_LIST:
        r = _call(client, method, path, headers_for(role))
        if role in allowed:
            if allowed_check:
                assert r.status_code not in (401, 403) and r.status_code < 500, (role, r.status_code, r.text[:200])
        else:
            assert r.status_code == 403, f"{role} must be denied on {method} {path}, got {r.status_code}"
            assert r.json()["error"]["code"] in ("FORBIDDEN",)


@pytest.mark.parametrize("method,path,allowed,allowed_check", MATRIX, ids=[f"{m} {p}" for m, p, _, _ in MATRIX])
def test_unauthenticated_is_401(client, method, path, allowed, allowed_check):
    assert _call(client, method, path, {}).status_code == 401


def test_agent_never_holds_privileged_permissions():
    """Hard rule: the service principal is denied layout and document management even if the role map changes."""
    from app.core.permissions import NEVER_FOR_AGENT, ROLE_PERMISSIONS, has_permission
    from app.core.security import Principal

    agent = Principal(role="AGENT", user=None, is_service=True)
    for perm in NEVER_FOR_AGENT:
        assert has_permission(agent, perm) is False
    assert not (ROLE_PERMISSIONS["AGENT"] & NEVER_FOR_AGENT)
    # even a service principal that claims a privileged role string stays denied
    spoof = Principal(role="PLANT_ADMIN", user=None, is_service=True)
    for perm in NEVER_FOR_AGENT:
        assert has_permission(spoof, perm) is False


PUBLIC = {("POST", "/api/auth/login"), ("POST", "/api/auth/demo-login"), ("GET", "/api/auth/demo-users"),
          ("GET", "/api/health"), ("GET", "/api/ready")}


def test_every_api_route_requires_authentication(client, app):
    """Sweep the OpenAPI document: every route outside the explicit public list must answer 401 without credentials."""
    unprotected = []
    for path, ops in app.openapi()["paths"].items():
        url = path.replace("{", "").replace("}", "")
        for param in ("asset_id", "floor_id", "space_id", "zone_id", "wo_id", "doc_id", "ref", "session_id",
                      "revision_id", "part_number"):
            url = url.replace(param, DUMMY)
        for method in ops:
            if (method.upper(), path) in PUBLIC:
                continue
            kw = {"json": {}} if method in ("post", "put", "patch") else {}
            r = client.request(method.upper(), url, **kw)
            if r.status_code != 401:
                unprotected.append((method.upper(), path, r.status_code))
    assert not unprotected, f"routes reachable without credentials: {unprotected}"


def test_operator_cannot_reach_any_admin_or_agent_route(client, headers_for):
    for method, path, allowed, _ in MATRIX:
        if "OPERATOR" not in allowed:
            assert _call(client, method, path, headers_for("OPERATOR")).status_code == 403


def test_worker_cannot_approve_even_own_request(client, auth, reset):
    from tests.helpers import confirm, propose

    wo = propose(client, auth("operator.ravi"), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION",
                 sop="SOP-CNC-014")
    confirm(client, auth("operator.ravi"), wo)
    r = client.post(f"/api/work-orders/{wo['id']}/approve", json={}, headers=auth("operator.ravi"))
    assert r.status_code == 403


def test_plant_admin_cannot_approve(client, role_tokens):
    r = client.post(f"/api/work-orders/{DUMMY}/approve", json={}, headers={"Authorization": f"Bearer {role_tokens['PLANT_ADMIN']}"})
    assert r.status_code == 403


def test_agent_cannot_confirm_without_worker_obo(client):
    r = client.post(f"/api/work-orders/{DUMMY}/confirm", json={}, headers={"Authorization": "Bearer test-service-token"})
    assert r.status_code in (400, 403)


# SEC-08: a role without access gets 403 even when the body is empty or malformed (never 400/422).
BAD_BODY_DENIED = [
    ("POST", f"/api/work-orders/{DUMMY}/reject", {"OPERATOR", "TECHNICIAN", "PLANT_ADMIN", "AGENT"}),
    ("POST", f"/api/work-orders/{DUMMY}/progress", {"OPERATOR", "PLANT_ADMIN", "AGENT"}),
    ("POST", "/api/knowledge/documents", {"OPERATOR", "TECHNICIAN", "AGENT"}),
]


@pytest.mark.parametrize("method,path,denied", BAD_BODY_DENIED, ids=[f"{m} {p}" for m, p, _ in BAD_BODY_DENIED])
def test_denied_role_gets_403_before_body_validation(client, headers_for, method, path, denied):
    for role in sorted(denied):
        # (syntactically broken JSON is rejected by Starlette before any dependency runs; schema errors are not)
        for kw in ({}, {"json": {"unexpected": [1, 2]}}, {"json": [1, 2]}):
            if path == "/api/knowledge/documents" and kw:
                continue  # multipart route: a missing file part is the malformed case
            h = {**headers_for(role), **kw.get("headers", {})}
            r = client.request(method, path, **{**kw, "headers": h})
            assert r.status_code == 403, (role, path, kw, r.status_code, r.text[:200])
            assert r.json()["error"]["code"] == "FORBIDDEN"
