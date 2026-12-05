# Evidence matrix (template + Session F results)

Rules: one row per claim; never merge unlike evidence into one count; a result is `PASS`, `FAIL`, `SKIP`, `XFAIL`
(known gap, test documents it) or `NOT RUN` with the exact blocker. A mocked run is never presented as live.
Generate the automated rows with `pwsh scripts/run-all-tests.ps1 [-E2E] [-Docker]`; it writes
`docs/evidence/TEST_RUN_<timestamp>.md`. Copy final numbers here at integration time.

## 1. Automated evidence by label

Baseline = `docs/UPGRADE_BASELINE.md` (commit `1c1097d`). "F" = this branch (`upgrade/security-qa`), measured 2026-12-05
on Windows 11, Python 3.12.5, Node 22.13, PostgreSQL 17 (127.0.0.1:55432), Docker 28.3.3, Playwright 1.x + Chromium headless shell 159.

| Label | What it proves | Command | Baseline | Session F result | Owner of the claim |
|---|---|---|---|---|---|
| UNIT + API-INTEGRATION | Backend rules, API, DB, migration round trip | `cd backend; python -m pytest -q -rs` | 154 passed, 1 skipped | see `docs/evidence/TEST_RESULTS_F.md` | all |
| SECURITY | Auth/JWT, WS tickets, RBAC matrix, event audiences, uploads, log redaction, config | `cd backend; python -m pytest tests/security -q -rxX` | — (did not exist) | **197 passed, 3 xfailed** (xfail = SEC-04 ×2, SEC-07) | F |
| MOCKED-AI + OFFLINE-RULES (+UNIT) | Voice gateway, ADK tools, offline orchestrator with fakes | `cd services; python -m pytest -q` | 67 passed | see TEST_RESULTS_F | A |
| UNIT (frontend) | Components, stores, reducers | `cd frontend; npx vitest run` | 153 passed | see TEST_RESULTS_F | C/E |
| (typecheck / build) | `tsc -b`, `npm run build` | `npx tsc -b`, `npm run build` | clean / OK | see TEST_RESULTS_F | all |
| RAG-EVAL | Retrieval golden set, keyword mode only | `cd backend; python -m pytest tests/rag -q` | included in 154 | included in suite | B |
| BROWSER-E2E (OFFLINE-RULES) | Typed report → proposal → confirm → approval → WO number; duplicate refused; unknown machine creates nothing; request-id echo | `cd frontend; npx playwright test -c e2e/playwright.config.ts offline-workflow` | none | **3 passed** (6.4 min; software WebGL) | F |
| ACCESSIBILITY (automated) | axe-core WCAG 2.0/2.1 A+AA on 7 pages | `... playwright test ... accessibility` | none | **7 scanned**: 0 critical; 4 serious (see `docs/evidence/ACCESSIBILITY_REPORT.md`); `factory-world` **NOT RUN** (axe starves behind software WebGL) | F → E/B fix |
| API-INTEGRATION + SECURITY (Docker) | Compose: clean build, migrate to head, seed, health, prod-mode flags, login, restart, volume persistence, no secrets in logs, teardown | `pwsh scripts/docker-verify.ps1` | NOT RUN | **19 passed, 0 failed** (details: `docs/evidence/DOCKER_RUN.md`) | F |
| PERFORMANCE | Frame time, latency, ingestion duration | — | none | **NOT RUN** (E/A own the measurements; F only recorded that a 60 KB DOCX ingests for ~33 s: SEC-04) | E / A |
| TYPED-LIVE | Real Gemini typed call | `python infra/agent-runtime/smoke_test.py` / A's smoke | NOT RUN | **NOT RUN** — never run by F (credentials/network; key returns 403 for embeddings) | A |
| MIC-LIVE | Real microphone → Gemini Live | manual | NOT RUN | **NOT RUN** — needs a human, microphone, live key | A |
| CLOUD-RUNTIME | Deployed Agent Runtime | `infra/agent-runtime/smoke_test.py` | NOT RUN | **NOT RUN** | A |

## 2. Manual evidence (fill in at the demo rehearsal)

| Check | Who / when | Device + browser | Result | Notes |
|---|---|---|---|---|
| Keyboard-only: sign in → report fault → confirm | | | | `docs/security/ACCESSIBILITY_CHECKLIST.md` |
| Screen reader pass (NVDA/VoiceOver) on Maintenance, Approvals, Knowledge | | | | |
| Reduced motion, 200 % zoom, high contrast | | | | |
| 3-D frame time on the demo laptop | | | | PERFORMANCE |
| Gemini Live microphone scenario (3 attempts) | | | | MIC-LIVE |
| Docker compose on the demo machine | | | | |

## 3. Security checklist (rolls up SECURITY_FINDINGS.md)

| Control | Evidence | State |
|---|---|---|
| Role/permission matrix, all 6 principals, 25 endpoints | `test_rbac_matrix.py` | PASS |
| Every API route requires auth (OpenAPI sweep) | `test_every_api_route_requires_authentication` | PASS |
| Token replay / expiry / alg-confusion / tamper | `test_auth_tokens.py`, `test_websocket_auth.py` | PASS |
| Event audience leaks (REST + WS) | `test_event_audience.py` | PASS |
| Upload hardening (size, malformed, traversal, HTML, duplicate) | `test_uploads.py` | PASS (3 documented gaps: SEC-04, SEC-07) |
| Log redaction (tokens, bearer, JWT, keys, literal secrets) | `test_hardening.py` | PASS |
| Production config validation, demo disabled, docs disabled | `test_hardening.py`, docker run | PASS |
| Rate limits (login, upload) | `test_auth_tokens.py`, `test_uploads.py` | PASS (per process) |
| TLS / WSS, HSTS | — | **NOT RUN** (no TLS in the stack) |
| Malware scanning | — | **Not implemented** |
| DB least privilege, backup/restore drill | — | **Open** (SEC-13, SEC-17) |

## 4. Unrun or unverified: must not be claimed in the demo

TYPED-LIVE, MIC-LIVE, CLOUD-RUNTIME, live-embedding hybrid RAG, PERFORMANCE numbers, factory-world axe scan, manual
accessibility checks, TLS/WSS, backup/restore, malware scanning.
