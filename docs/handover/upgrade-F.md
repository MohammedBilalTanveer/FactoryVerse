# Handover: Session F (security, CI, Docker, observability, QA evidence)

Branch `upgrade/security-qa`, based on `1c1097d`. Not pushed.

## 1. What changed (files)
- Backend core: `core/logging_safe.py`, `core/metrics.py`, `core/http_guard.py`, `core/diagnostics.py` (new); `core/config.py`, `core/security.py`, `main.py` (modified); `realtime/tickets.py` (new), `realtime/ws.py`, `realtime/manager.py` (modified).
- Tests: `backend/tests/security/` (new, 197 passed + 3 xfailed).
- Infra: `docker-compose.yml` (rewritten), `infra/docker/*`, `scripts/docker-entrypoint.sh`, `.dockerignore`.
- Scripts: `scripts/run-all-tests.ps1`, `scripts/docker-verify.ps1`, `scripts/secret-scan.py`.
- CI: `.github/workflows/ci.yml`.
- Browser tests: `frontend/e2e/` (Playwright config, offline workflow, axe, baseline).
- Docs: `docs/security/*`, `docs/evidence/*`, this file.

## 2. Behaviour changes other sessions must know
- Production-like is now fail-closed: any `APP_ENV` other than `development/dev/local/test` disables demo login/reset and API docs, and startup aborts on weak config (default or short JWT secret, short or equal service token, `*` CORS, non-local http CORS, simulator on).
- JWTs now require `exp`, `iat`, `sub` and `typ=access`.
- Rate limits (per IP, in process): login 10/min, demo-login 60, ws-ticket 60, knowledge upload 20, search 120, voice-sessions 60. Body limits: 2 MiB JSON, 21 MiB upload.
- Every response has `X-Request-Id`; error envelopes carry it.
- Legacy `/ws/...?token=` works only in local envs.

## 3. Interface requests (not done: files owned by others)
1. **Frontend `src/services/eventsClient.ts`** (E/orchestrator): call `POST /api/auth/ws-ticket` body `{purpose:"factory-events"}` → `{ticket, purpose, expiresInSeconds}`, open `/ws/factory-events?ticket=…`, fetch a new ticket on every reconnect. Until done, production-like deployments get no live events.
2. **Voice gateway `services/voice/router.py`** (A): accept `?ticket=` (purpose `voice`), and stop putting the JWT in the events URL (SEC-16).
3. Send one `X-Request-Id` per user turn from `apiClient`, gateway and agent tools for end-to-end tracing.
4. B: ingestion budgets (SEC-04), `sopCode` validation (SEC-07). D/B: role check before body validation (SEC-08). Orchestrator: remove or env-gate `/api/demo/reset` in `system.py` (middleware guard exists).
5. E/C: fix 4 serious axe findings (`ACCESSIBILITY_REPORT.md`), then tighten `e2e/a11y-baseline.json`.
6. Metrics other sessions should emit: see `docs/security/OBSERVABILITY.md`.

## 4. Dependencies to add to `frontend/package.json` (orchestrator owns it)
devDependencies `@playwright/test`, `@axe-core/playwright`. Then `npm ci` and `npx playwright install chromium`. I installed them locally with `--no-save`; `package.json` is untouched.

## 5. New environment settings (orchestrator: add to `.env.example`/README)
`JSON_LOGS`, `RATE_LIMIT_ENABLED`, `TRUST_PROXY_HEADERS`, `MAX_REQUEST_BYTES` (2097152), `MAX_UPLOAD_REQUEST_BYTES` (22020096), `WS_ALLOW_QUERY_TOKEN` (unset = local only), `WS_TICKET_TTL_SECONDS` (60), `METRICS_ENABLED`. Compose: `POSTGRES_PASSWORD`, `JWT_SECRET`, `SERVICE_API_TOKEN`, `DEMO_USER_PASSWORD` (all required), `FV_PG_PORT`, `FV_API_PORT`, `FV_WEB_PORT`, `COMPOSE_PROJECT_NAME`.

## 6. New endpoints
`POST /api/auth/ws-ticket`; `GET /api/ready`; `GET /api/diagnostics/metrics` and `/metrics.prom` (SUPERVISOR, MANAGER, PLANT_ADMIN).

## 7. How to run
- All default gates: `pwsh scripts/run-all-tests.ps1` (`-E2E` adds Playwright + axe, `-Docker` adds compose verify). Writes `docs/evidence/TEST_RUN_<ts>.md`.
- Security only: `cd backend; python -m pytest tests/security -q -rxX`.
- Docker: `pwsh scripts/docker-verify.ps1`.
- Browser: `cd frontend; npx playwright test -c e2e/playwright.config.ts` (about 7 min under software WebGL; GPU machine much faster; `E2E_WORLD=1` adds the 3-D axe scan).

## 8. Results
See `docs/evidence/TEST_RESULTS_F.md`: backend 134 + rag 20 (+1 skip) = baseline 154; security 197 (+3 xfail); services 67; vitest 153; tsc clean; build OK; Playwright 3 passed; Docker 19/19.

## 9. Not done / not verified (must not be claimed)
TYPED-LIVE, MIC-LIVE, CLOUD-RUNTIME, live-embedding RAG, PERFORMANCE, factory-world axe, manual accessibility, TLS/WSS, backup/restore drill, malware scanning, DB least-privilege role (SEC-13), multi-replica ticket/rate-limit store (SEC-14), a single combined `-E2E -Docker` run. Open findings: `docs/security/SECURITY_FINDINGS.md`.
