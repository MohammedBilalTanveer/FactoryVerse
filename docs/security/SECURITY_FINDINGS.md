# Security findings

## Current status, 13 December 2026

Use this table. Where it differs from the first audit below, this one is right.

| ID | Status now | Evidence |
|---|---|---|
| SEC-04 | **Fixed.** Uploads have limits on archive entries, unpacked size, PDF pages and paragraphs, plus a 60 s limit on text extraction. The time limit is checked between paragraphs and pages, so it can't stop a single very slow page | `tests/security/test_uploads.py` |
| SEC-07 | **Fixed.** Document codes with path or control characters are refused | `test_uploads.py` |
| SEC-08 | **Fixed** for valid JSON. Broken JSON still returns 400 before the role check | `test_denied_role_gets_403_before_body_validation` |
| SEC-16 | **Fixed.** The voice socket takes the token in its first frame, and the gateway uses a one-time ticket for the events stream. The old address form is still accepted for older clients | `services/tests/test_voice_router_security.py` |
| SEC-21 | **New, fixed.** The voice gateway had no limit on sessions per user, message length, audio frame size or context fields sent to the model | `test_voice_router_security.py` |
| SEC-22 | **New, fixed.** Voice gateway failures sent internal error text to the browser | `test_internal_errors_are_not_shown_to_the_client` |
| SEC-23 | **New, fixed.** An events connection that closed during its first message left its subscription behind | `test_websocket_auth.py` |

Still open:

| ID | Severity | What remains |
|---|---|---|
| SEC-13 | Medium | The Docker database uses one account for both the app and migrations |
| SEC-14 | Medium | WebSocket tickets and rate limits are kept in memory, so they work for one backend instance. Accepted for the demo |
| SEC-15 | Medium | Sign-in tokens last 12 hours and can't be revoked one by one. Accepted for the prototype |
| SEC-17 | Medium | Uploaded files are not scanned for malware, and there is no backup plan |

Dependencies: `pip-audit` on `backend/requirements.txt` and `services/requirements.txt`, and `npm audit`, found no known vulnerabilities on this date. CI fails if one of them does. The service packages were added to CI on this date.

## First audit, 5 December 2026 (history)

This table is kept as it was written. Its **OPEN** entries show the state on 5 December. SEC-04, SEC-07, SEC-08 and SEC-16 have been fixed since.

Scope: backend auth, tokens, WebSocket, uploads, logging, configuration, Docker/deployment, dependencies. Method: code
review + the `SECURITY` suite (`backend/tests/security`, 197 passed / 3 xfailed) + a real `docker compose` run.
Severity: **High** = exploitable or leaks credentials in a realistic deployment; **Medium** = weakens a control or
needs a precondition; **Low** = hygiene. Status: **FIXED** (in Session F files, with a test), **OPEN** (owner
named), **ACCEPTED** (needs an explicit risk acceptance by the orchestrator/owner).

| ID | Sev | Finding | Evidence | Owner | Status / remediation |
|---|---|---|---|---|---|
| SEC-01 | High | WebSocket JWT travels in `?token=`; it was visible to uvicorn's access log (`WebSocket /ws/factory-events?token=...`) and any proxy log | `core/logging_safe.py`; tests `test_hardening.py::test_filter_cleans_message_args_and_uvicorn_style_records`; nginx log format uses `$uri` (docker run: "nginx access log has no query strings" PASS) | F (backend) + orchestrator (client) + A (voice gateway) | **FIXED server-side**: log redaction everywhere, single-use WebSocket tickets (`POST /api/auth/ws-ticket`, `?ticket=`), legacy `?token=` disabled by default outside local envs. **OPEN client side**: `frontend/src/services/eventsClient.ts` and `services/voice` still send `?token=`. Until they adopt tickets, a production-like deployment has no live events (see handover "Interface requests"). |
| SEC-02 | High | `APP_ENV=staging` (or any value other than `production`) left demo login, demo users and demo reset enabled | code: `is_production` was `== "production"`; tests `test_anything_not_local_is_treated_as_production`, `test_demo_endpoints_404_when_not_local` | F | **FIXED**: anything not `development/dev/local/test` is production-like (fail closed). |
| SEC-03 | High | `/api/demo/reset` (wipes workflow data) stayed reachable in production for SUPERVISOR/MANAGER | code `api/routes/system.py`; test `test_demo_reset_is_blocked_by_middleware_when_enabled` | F (guard) / orchestrator (route) | **FIXED** by a 404 guard in `main.py` for production-like envs. Remove the route or gate it by env in `system.py` as the durable fix. |
| SEC-04 | High | Document ingestion has no archive/page/size budget. A 60 KB DOCX that expands >40x (15 000 paragraphs) kept an ingestion worker busy for ~33 s (superlinear); 120 000 paragraphs ran for >10 min. 8 000 zip entries are accepted. No PDF page cap or extraction timeout. | `test_uploads.py::test_docx_zip_bomb_rejected_or_failed`, `::test_docx_with_many_entries_rejected` (xfail = gap is real) | **B** (`services/knowledge/documents.py`, `extract.py`) | **OPEN**. Before extraction: sum of `ZipInfo.file_size` ≤ 50 MB and ratio ≤ 100:1, entries ≤ 1 000, reject `..`/absolute entry names, PDF pages ≤ 500, paragraph count cap, run extraction with a wall-clock timeout (subprocess) and keep it off the request worker. The xfail tests flip to XPASS when fixed; then remove the markers. |
| SEC-05 | Medium | No rate limiting on login, upload or search | tests `test_login_brute_force_is_rate_limited`, `test_upload_rate_limited` | F | **FIXED** (in-process sliding window per client IP; see SEC-14 for the multi-replica caveat). Rules in `main.py::RATE_RULES`. |
| SEC-06 | Medium | No request-size limit before parsing (a 21 MB multipart is read by the framework before the 20 MB check; JSON bodies unbounded) | tests `test_oversized_*` | F | **FIXED**: 2 MiB JSON / 21 MiB upload limit on Content-Length and on streamed/chunked bytes; nginx `client_max_body_size 22m`. |
| SEC-07 | Low | `sopCode` metadata accepts `/` and `..`; echoed in the download filename (header is correctly encoded, disk name is the SHA-256) | `test_sop_code_rejects_path_characters` (xfail) | **B** | **OPEN**: validate `^[A-Za-z0-9._-]{1,64}$`. |
| SEC-08 | Low | Several routes validate the body before the role check, so a denied role sees 400 (schema details) instead of 403: `work-orders/{id}/reject`, `/progress`, `POST /knowledge/documents` | `test_rbac_matrix.py` (BODIES comment) | **D** (workflow routes), **B** (knowledge upload) | **OPEN**: move the role check into a dependency (`Depends(require_roles(...))`) so it runs first. No privilege is gained; information disclosure only. |
| SEC-09 | Medium | Production could start with the default JWT secret, an empty/short service token or `*` CORS | `core/config.py::production_config_problems`; tests `test_production_rejects_unsafe_config` | F | **FIXED**: startup refuses to run (message never echoes a secret). |
| SEC-10 | Medium | JWT decoding did not require `exp`/`iat`/`sub` or check `typ`; a validly signed token without `exp` never expired | tests `test_token_without_exp_rejected`, `test_token_with_wrong_type_rejected` | F | **FIXED**. Residual (SEC-15). |
| SEC-11 | Medium | `/docs`, `/redoc`, `/openapi.json` exposed in production | docker run: "production mode: API docs disabled" PASS | F | **FIXED** (disabled when production-like). |
| SEC-12 | Low | CORS allowed every method and header; no security headers | tests `test_cors_*`, `test_security_headers_present` | F | **FIXED**: method/header allow-lists, nosniff, frame-deny, referrer policy, `no-store` + CSP on API responses, HSTS in production; nginx CSP for the SPA (WebGL-compatible). |
| SEC-13 | Medium | Compose Postgres used `trust` auth and the app connects as the superuser `factoryverse` | old `docker-compose.yml` | F / ops | **PARTLY FIXED**: compose now requires `POSTGRES_PASSWORD` (scram), port bound to 127.0.0.1. **OPEN**: create a non-superuser app role (DML only) and a separate migration role; enable TLS to the DB outside a private network. |
| SEC-14 | Medium | Ticket store and rate limiter are in process memory: with >1 worker/replica a ticket issued by one replica is rejected by another and limits multiply | design | F / ops | **ACCEPTED for a single-instance demo**. For scale: sticky routing for the WS handshake or a shared cache (Redis), and edge rate limits (nginx `limit_req`, cloud WAF). |
| SEC-15 | Medium | HS256 shared secret, 12 h tokens, no revocation list or key rotation (`kid`) | `core/security.py` | F / orchestrator | **ACCEPTED (prototype)**. Recommend: 15-60 min access token + refresh, or `kid`-based rotation; deactivating a user already blocks them on the next request. |
| SEC-16 | Medium | The voice gateway authenticates `/ws/voice?token=<JWT>` and forwards the JWT in the events-socket URL (`factory_events_url(api_base, token)`) | `services/voice/router.py:107,95` | **A** | **OPEN**: accept `?ticket=` (purpose `voice`), and obtain a `factory-events` ticket on behalf of the worker instead of reusing the JWT in a URL. |
| SEC-17 | Medium | Knowledge files live in `.local/knowledge` (local disk) with no backup, retention or malware scanning; scanning is **not implemented** and must not be claimed | `documents.py::storage_dir` | B / ops | **OPEN**: compose mounts a named volume; define backup (pg_dump + volume snapshot), retention, and a scan step (ClamAV) before any public upload endpoint. |
| SEC-18 | Info | Dependencies: `pip-audit -r backend/requirements.txt` → no known vulnerabilities; `npm audit` (all and `--omit=dev`) → 0 vulnerabilities (2026-12-05). `services/requirements.txt` not audited (needs a resolver run). | command output | F | **PASS**; re-run in CI (job `security-scans`, warnings only). |
| SEC-19 | Info | Agent/RBAC: service principal denied every `NEVER_FOR_AGENT` permission, even if it claims a human role; unauthenticated sweep of every OpenAPI route returns 401 | `test_rbac_matrix.py` | F | **PASS**. |
| SEC-20 | Info | Event audiences: `visible_to` verified for 17 event types × 6 roles; REST catch-up and live sockets hide `approval.*`, `knowledge.*`, `factory.draft_updated` from operators/technicians/agent | `test_event_audience.py`, `test_websocket_auth.py::test_event_audience_over_websocket` | F | **PASS**. |

## Not reviewed / not verified

- TLS termination, HSTS, WSS: **not exercised** (plain HTTP inside compose). Requires the real edge.
- Cloud credentials handling for Gemini/Vertex and the deployed Agent Runtime (`infra/agent-runtime`): not reviewed.
- Malware scanning, DLP, penetration testing, load/DoS testing beyond the unit-level limits above: **not performed**.
- Concurrency attacks (double confirm / double approve) are covered by Session D's tests, not duplicated here.
