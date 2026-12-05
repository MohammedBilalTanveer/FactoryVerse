"""SECURITY: JWT and service-token handling."""
from __future__ import annotations

import base64
import json
import time

import jwt
import pytest

from app.core.config import get_settings

ME = "/api/auth/me"


def _claims(tokens, who="operator.ravi", **over):
    now = int(time.time())
    c = {"sub": tokens[who]["user"]["id"], "username": who, "role": tokens[who]["user"]["role"], "iat": now,
         "exp": now + 600, "typ": "access"}
    c.update(over)
    return {k: v for k, v in c.items() if v is not None}


def _get(client, token, **headers):
    return client.get(ME, headers={"Authorization": f"Bearer {token}", **headers})


def _sign(claims, secret=None, alg="HS256"):
    return jwt.encode(claims, secret or get_settings().jwt_secret, algorithm=alg)


def test_no_header_is_401(client):
    assert client.get(ME).status_code == 401


@pytest.mark.parametrize("hdr", ["", "Bearer", "Bearer ", "Basic abc", "Token abc", "bearer  "])
def test_malformed_authorization_header(client, hdr):
    assert client.get(ME, headers={"Authorization": hdr}).status_code == 401


def test_expired_token_rejected(client, tokens):
    r = _get(client, _sign(_claims(tokens, exp=int(time.time()) - 5)))
    assert r.status_code == 401 and "expired" in r.json()["error"]["message"].lower()


def test_wrong_secret_rejected(client, tokens):
    assert _get(client, _sign(_claims(tokens), secret="x" * 40)).status_code == 401


def test_alg_none_rejected(client, tokens):
    t = jwt.encode(_claims(tokens), None, algorithm="none")
    assert _get(client, t).status_code == 401


def test_alg_confusion_hs512_rejected(client, tokens):
    assert _get(client, _sign(_claims(tokens), alg="HS512")).status_code == 401


def test_token_without_exp_rejected(client, tokens):
    """A correctly signed token with no expiry would otherwise live forever."""
    assert _get(client, _sign(_claims(tokens, exp=None))).status_code == 401


def test_token_with_wrong_type_rejected(client, tokens):
    assert _get(client, _sign(_claims(tokens, typ="refresh"))).status_code == 401


def test_tampered_payload_rejected(client, tokens):
    h, p, s = tokens["operator.ravi"]["token"].split(".")
    body = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))
    body["role"] = "PLANT_ADMIN"
    p2 = base64.urlsafe_b64encode(json.dumps(body).encode()).rstrip(b"=").decode()
    assert _get(client, f"{h}.{p2}.{s}").status_code == 401


def test_role_claim_in_token_is_ignored(client, tokens):
    """Role always comes from the database user, never from the (even validly signed) claim."""
    t = _sign(_claims(tokens, role="PLANT_ADMIN"))
    r = _get(client, t)
    assert r.status_code == 200 and r.json()["role"] == "OPERATOR"
    assert client.get("/api/admin/factory/layout/draft", headers={"Authorization": f"Bearer {t}"}).status_code == 403


def test_unknown_subject_rejected(client, tokens):
    assert _get(client, _sign(_claims(tokens, sub="00000000-0000-0000-0000-000000000001"))).status_code == 401


def test_non_uuid_subject_rejected(client, tokens):
    assert _get(client, _sign(_claims(tokens, sub="1 OR 1=1"))).status_code == 401


# ── service token ─────────────────────────────────────────────
def test_wrong_service_token_is_not_accepted(client):
    assert client.get(ME, headers={"Authorization": "Bearer test-service-tokenX"}).status_code == 401


def test_service_token_without_obo_cannot_write(client):
    r = client.post("/api/fault-reports", headers={"Authorization": "Bearer test-service-token"},
                    json={"assetId": "QC-I01", "symptom": "x", "faultCategory": "NOISE"})
    assert r.status_code in (400, 403, 422)  # never 2xx: writes need a concrete human


def test_obo_unknown_user_forbidden(client):
    r = client.post("/api/work-orders/proposals", json={},
                    headers={"Authorization": "Bearer test-service-token",
                             "X-On-Behalf-Of": "00000000-0000-0000-0000-000000000009"})
    assert r.status_code == 403


def test_obo_header_ignored_for_user_jwt(client, tokens):
    """A normal user cannot impersonate someone else with X-On-Behalf-Of."""
    other = tokens["supervisor.meera"]["user"]["id"]
    r = client.get(ME, headers={"Authorization": f"Bearer {tokens['operator.ravi']['token']}", "X-On-Behalf-Of": other})
    assert r.json()["id"] == tokens["operator.ravi"]["user"]["id"]


def test_user_jwt_cannot_call_internal_endpoints(client, tokens):
    r = client.post("/api/internal/voice-sessions", json={"mode": "OFFLINE"},
                    headers={"Authorization": f"Bearer {tokens['manager.arjun']['token']}"})
    assert r.status_code == 403


def test_login_wrong_password_generic_message(client):
    a = client.post("/api/auth/login", json={"username": "operator.ravi", "password": "wrong-password"})
    b = client.post("/api/auth/login", json={"username": "no.such.user", "password": "wrong-password"})
    assert a.status_code == b.status_code == 401
    assert a.json()["error"]["message"] == b.json()["error"]["message"]  # no user enumeration


def test_login_brute_force_is_rate_limited(client):
    codes = [client.post("/api/auth/login", json={"username": "operator.ravi", "password": f"guess-{i}"}).status_code
             for i in range(14)]
    assert codes[:10] == [401] * 10
    assert 429 in codes[10:]
    r = client.post("/api/auth/login", json={"username": "operator.ravi", "password": "x"})
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    assert r.json()["error"]["code"] == "RATE_LIMITED"


def test_password_hash_not_exposed(client, auth):
    r = client.get("/api/auth/me", headers=auth("operator.ravi"))
    assert "password" not in r.text.lower()
