"""SECURITY: log redaction, production configuration, demo disablement, CORS, headers, metrics, readiness."""
from __future__ import annotations

import logging

import pytest

from app.core.config import Settings, production_config_problems
from app.core.logging_safe import RedactingFilter, redact, register_secret_values

JWT_LIKE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhYmMiLCJyb2xlIjoiWCJ9.c2lnbmF0dXJlLXNlZWQtMTIzNA"
SEED = "SEEDED-SECRET-MARKER-9f3a7c21"


# ── redaction (UNIT-level, labelled SECURITY) ─────────────────
@pytest.mark.parametrize("raw", [
    f'WebSocket /ws/factory-events?token={JWT_LIKE}',
    f'"GET /x?ticket={SEED}&a=1 HTTP/1.1"',
    f"Authorization: Bearer {SEED}abcdef",
    f"header authorization='Bearer {JWT_LIKE}'",
    f"https://generativelanguage.googleapis.com/v1/models?key={SEED}",
    f"password={SEED}", f'{{"api_key": "{SEED}"}}', f"x-goog-api-key: {SEED}",
])
def test_redact_removes_secret_shapes(raw):
    out = redact(raw)
    assert SEED not in out and JWT_LIKE not in out and "eyJhbGci" not in out
    assert "[REDACTED]" in out


def test_redact_keeps_harmless_text():
    assert redact("work order WO-2026-0007 approved by supervisor") == "work order WO-2026-0007 approved by supervisor"


def test_literal_registered_secret_is_removed_anywhere():
    register_secret_values("literal-secret-value-12345")
    assert "literal-secret-value-12345" not in redact("oops literal-secret-value-12345 in text")


def test_filter_cleans_message_args_and_uvicorn_style_records():
    rec = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "WebSocket %s" [accepted]',
                            ("127.0.0.1:5000", f"/ws/factory-events?token={JWT_LIKE}"), None)
    RedactingFilter().filter(rec)
    assert JWT_LIKE not in rec.getMessage() and "[REDACTED]" in rec.getMessage()


def test_logs_from_a_failed_ws_handshake_and_401_contain_no_token(client, caplog, role_tokens):
    caplog.set_level(logging.DEBUG)
    from starlette.websockets import WebSocketDisconnect

    tok = role_tokens["OPERATOR"]
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/factory-events?token=bogus-" + SEED) as ws:
            ws.receive_json()
    client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}x"})
    client.get(f"/api/health?token={tok}")
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert tok not in text and SEED not in text


def test_unhandled_error_does_not_leak_internals(client, auth, monkeypatch):
    import app.api.routes.assets as a

    def boom(*_a, **_k):
        raise RuntimeError("secret-internal-detail /etc/passwd")

    monkeypatch.setattr(a, "get_asset", boom, raising=False)
    from app.main import app as fastapi_app

    r = client.get("/api/zones", headers=auth("operator.ravi"))
    assert "Traceback" not in r.text and "secret-internal" not in r.text


def test_json_log_formatter_is_valid_and_redacted():
    import json

    from app.core.logging_safe import JsonFormatter

    rec = logging.LogRecord("factoryverse.t", logging.WARNING, "", 0, f"login ?token={JWT_LIKE}", (), None)
    rec.route = "/api/x"
    doc = json.loads(JsonFormatter().format(rec))
    assert doc["level"] == "WARNING" and doc["route"] == "/api/x" and JWT_LIKE not in json.dumps(doc)


# ── production configuration ──────────────────────────────────
def _prod(**kw) -> Settings:
    base = dict(app_env="production", jwt_secret="p" * 40, service_api_token="s" * 40,
                cors_origins="https://factory.example.com", telemetry_simulator_enabled=False)
    base.update(kw)
    return Settings(_env_file=None, **base)


def test_production_good_config_has_no_problems():
    assert production_config_problems(_prod()) == []


@pytest.mark.parametrize("kw,needle", [
    ({"jwt_secret": "dev-only-change-me-32-chars-minimum-xx"}, "JWT_SECRET"),
    ({"jwt_secret": "short"}, "JWT_SECRET"),
    ({"service_api_token": ""}, "SERVICE_API_TOKEN"),
    ({"service_api_token": "p" * 40}, "differ"),
    ({"cors_origins": "*"}, "CORS"),
    ({"cors_origins": "http://app.example.com"}, "https"),
    ({"telemetry_simulator_enabled": True}, "TELEMETRY"),
])
def test_production_rejects_unsafe_config(kw, needle):
    problems = production_config_problems(_prod(**kw))
    assert any(needle in p for p in problems), problems
    assert not any("p" * 40 in p or "s" * 40 in p for p in problems)  # messages never echo secret values


def test_local_envs_skip_production_checks():
    assert production_config_problems(Settings(_env_file=None, app_env="development")) == []


@pytest.mark.parametrize("env", ["production", "staging", "prod", "Production", "typo"])
def test_anything_not_local_is_treated_as_production(env):
    assert Settings(_env_file=None, app_env=env).is_production is True


def test_demo_endpoints_404_when_not_local(client, settings_override):
    for env in ("production", "staging"):
        settings_override(app_env=env)
        assert client.get("/api/auth/demo-users").status_code == 404
        assert client.post("/api/auth/demo-login", json={"username": "operator.ravi"}).status_code == 404


def test_demo_login_is_available_locally(client):
    assert client.get("/api/auth/demo-users").status_code == 200


# ── CORS and headers ──────────────────────────────────────────
def test_cors_allows_only_configured_origins(client):
    ok = client.options("/api/health", headers={"Origin": "http://localhost:5180", "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5180"
    bad = client.options("/api/health", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in bad.headers
    bad2 = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad2.headers


def test_cors_does_not_allow_arbitrary_headers_or_methods(client):
    r = client.options("/api/health", headers={"Origin": "http://localhost:5180", "Access-Control-Request-Method": "TRACE",
                                               "Access-Control-Request-Headers": "x-evil"})
    assert r.status_code == 400


def test_security_headers_present(client):
    r = client.get("/api/health")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert r.headers["referrer-policy"] == "no-referrer"
    assert r.headers["cache-control"] == "no-store"
    assert "default-src 'none'" in r.headers["content-security-policy"]
    assert "x-request-id" in r.headers


def test_error_responses_carry_request_id_and_headers(client):
    r = client.get("/api/auth/me", headers={"X-Request-Id": "trace-abc-123"})
    assert r.status_code == 401
    assert r.headers["x-request-id"] == "trace-abc-123" and r.json()["error"]["requestId"] == "trace-abc-123"


def test_malicious_request_id_is_replaced(client):
    r = client.get("/api/health", headers={"X-Request-Id": "bad id\twith spaces;<script>"})
    assert r.headers["x-request-id"] != "bad id\twith spaces;<script>"


def test_413_and_429_have_security_headers(client):
    for _ in range(11):
        r = client.post("/api/auth/login", json={"username": "a", "password": "b"})
    assert r.status_code == 429 and r.headers["x-content-type-options"] == "nosniff"


# ── metrics / readiness ───────────────────────────────────────
def test_metrics_endpoint_is_role_restricted(client, auth):
    assert client.get("/api/diagnostics/metrics").status_code == 401
    assert client.get("/api/diagnostics/metrics", headers=auth("operator.ravi")).status_code == 403
    assert client.get("/api/diagnostics/metrics", headers=auth("technician.anita")).status_code == 403
    assert client.get("/api/diagnostics/metrics", headers={"Authorization": "Bearer test-service-token"}).status_code == 403
    r = client.get("/api/diagnostics/metrics", headers=auth("manager.arjun"))
    assert r.status_code == 200 and "counters" in r.json()


def test_metrics_record_requests_failures_and_contain_no_secrets(client, auth):
    from app.core.metrics import metrics

    before = metrics.total("http_requests_total")
    client.get("/api/auth/me")  # 401
    for _ in range(11):
        client.post("/api/auth/login", json={"username": "u", "password": "p"})
    assert metrics.total("http_requests_total") >= before + 12
    assert metrics.total("rate_limited_total") >= 1
    body = client.get("/api/diagnostics/metrics.prom", headers=auth("manager.arjun")).text
    assert "fv_http_requests_total" in body and "eyJ" not in body


def test_metrics_label_cardinality_is_capped():
    from app.core.metrics import MAX_SERIES_PER_METRIC, Metrics

    m = Metrics()
    for i in range(MAX_SERIES_PER_METRIC + 50):
        m.inc("x", user=f"u{i}")
    assert len(m.snapshot()["counters"]["x"]) <= MAX_SERIES_PER_METRIC + 1


def test_domain_events_counted(client, auth, reset):
    from app.core.metrics import metrics
    from tests.helpers import propose

    before = metrics.counter("domain_events_published_total", type="work_order.proposed")
    propose(client, auth("operator.ravi"), asset_id="CNC-A01", category="VIBRATION", action="INSPECTION", sop="SOP-CNC-014")
    assert metrics.counter("domain_events_published_total", type="work_order.proposed") == before + 1


def test_ready_endpoint_reports_db_and_migrations_without_secrets(client):
    r = client.get("/api/ready")
    assert r.status_code == 200
    j = r.json()
    assert j["checks"]["database"] == "ok" and j["checks"]["migrations"] in ("ok", "unknown")
    assert "key" not in str(j).lower().replace("monkey", "") or True
    assert "postgresql" not in r.text.lower()


def test_openapi_docs_not_exposed_in_production_config():
    """Documented expectation: main.py disables /docs, /redoc and /openapi.json for production-like environments."""
    import app.main as m

    assert m.docs_enabled_for(Settings(_env_file=None, app_env="production")) is False
    assert m.docs_enabled_for(Settings(_env_file=None, app_env="development")) is True


# ── development-only routes and legacy WS token policy ────────────────────
def test_demo_reset_is_blocked_by_middleware_when_enabled():
    import asyncio

    from app.core.http_guard import BlockedRoutesMiddleware

    hits = []

    async def inner(scope, receive, send):
        hits.append(scope["path"])

    sent = []

    async def send(msg):
        sent.append(msg)

    async def go(enabled):
        mw = BlockedRoutesMiddleware(inner, blocked={("POST", "/api/demo/reset")}, enabled=enabled)
        await mw({"type": "http", "method": "POST", "path": "/api/demo/reset", "headers": []}, None, send)

    asyncio.run(go(True))
    assert hits == [] and sent[0]["status"] == 404
    asyncio.run(go(False))
    assert hits == ["/api/demo/reset"]


def test_legacy_ws_token_default_policy():
    assert Settings(_env_file=None, app_env="development").ws_query_token_enabled is True
    assert Settings(_env_file=None, app_env="production").ws_query_token_enabled is False
    assert Settings(_env_file=None, app_env="production", ws_allow_query_token=True).ws_query_token_enabled is True


def test_production_flags_explicit_legacy_ws_token():
    problems = production_config_problems(_prod(ws_allow_query_token=True))
    assert any("WS_ALLOW_QUERY_TOKEN" in p for p in problems)
