# Upgrade Final Report: quality pass (2026-12-06)

**Readiness verdict: `hackathon-demo-ready` (offline / typed mode).** It is not `production-ready`. Real Gemini model calls are blocked by project configuration (§4); two upload-hardening findings are open (§5); a valid fps benchmark was not obtained.

Baseline: `docs/UPGRADE_BASELINE.md` (backend 154 / 1 skipped, services 67, frontend 153). Spec: `docs/upgrade/`. Per-session detail: `docs/handover/upgrade-A…F.md`. Security: `docs/security/`. Raw gate runs: `docs/evidence/TEST_RUN_*.md`.

## 1. What changed (six workstreams, integrated in order D → B → A → C → E → F)

| Area | Delivered |
|---|---|
| **Workflow integrity (D)** | The voice correction is now one atomic call (`POST /api/work-orders/proposals` with `supersedesWorkOrderId`): supersede, linked replacement, inherited fault report and audit chain, with 403/409 on stale or foreign requests. A deterministic scenario clock (`scenario_clock.py`) drives repeat-incident windows. Token expiry, an idempotency race, audit redaction and inventory hardening (reservation only on CREATED, never negative) are covered. AGENT and PLANT_ADMIN are denied approve/reject/commit/progress. |
| **Knowledge / RAG (B)** | Query normalisation (Devanagari/Kannada, romanised, paraphrase expansion) and a section prior. The embedding client follows the configured auth mode, with timeouts, bounded retries, vector validation and an honest KEYWORD_ONLY reason. Ingestion limits. The golden set grew from 20 to **74 cases**, with thresholds fixed *before* tuning. Keyword evaluation: **hit@1 0.983, hit@3 1.0, MRR 0.992**, forbidden citations 0, filter violations 0. |
| **Gemini Live + ADK (A)** | Explicit auth resolution (the duplicated `GOOGLE_GENAI_USE_VERTEXAI` is resolved and reported). The voice gateway uses the atomic correction call. Redacted latency diagnostics. Ambiguous assets ask instead of guessing. Lifecycle, reconnect and failure tests. A smoke tool (`services/smoke.py`). Voice results drive the shared 3-D focus. |
| **Configuration Studio + navigation (C)** | Building and zone authoring; route-graph (node/edge) editing with a generated candidate graph; Studio-created stair/lift landings with served-floor checks; **geometry-aware route validation** (`NAV_EDGE_CROSSES_WALL` unless through a door); machine re-homing (space/floor follow a move); persisted `allowOverlap` (migration `0004`); archive of published walls. Browser E2E: a two-floor annex was built and published entirely in the Studio (screenshots in `docs/handover/upgrade-C-e2e/`). |
| **3-D world + accessibility (E)** | Hiding the ground floor also hides the legacy shell. Stair/lift shafts cut matching slab openings. A DOM label layer with culling replaces drei `Html`, which removes the root cause of the "synchronously unmount a root" errors. Floor view moved to the shared store (`setFloorView`/`focusSpace`/`focusAsset`). An accessible floors/rooms/machines navigator (a non-3-D path). Keyboard operation, live-region announcements, reduced motion. |
| **Security / CI / Docker / QA (F)** | Log redaction (WebSocket query tokens); single-use **WebSocket tickets** (`POST /api/auth/ws-ticket`); production fail-closed config; demo endpoints off in production; rate limits; request-size limits; JWT claim checks; CORS allow-lists and security headers; a production Docker image plus nginx. **Docker Compose was actually run: 19/19 checks passed.** CI workflow, `scripts/run-all-tests.ps1`, secret scan, Playwright E2E + axe, evidence matrix. |
| **Orchestrator integration** | Voice room focus resolves zone ids to rooms (a real cross-session gap, now with a test). The events client uses single-use tickets with a dev fallback. Contract additions for wall archive, approach-node asset and the equipment-types response. The test suite resets the rate-limit window per test. Playwright/axe dev dependencies. |

## 2. Test evidence matrix (final code, this checkout)

Command: `scripts/run-all-tests.ps1 -E2E` (E2E on a dedicated database `fv_e2e`).

| Gate | Evidence label | Result |
|---|---|---|
| Secret scan | SECURITY | PASS |
| Backend (incl. migration up/down/up on the test DB) | UNIT + API-INTEGRATION | PASS |
| Backend security suite | SECURITY | PASS (3 expected-fail items = open findings SEC-04 ×2, SEC-07) |
| Backend RAG (keyword evaluation, 74 cases) | RAG-EVAL | PASS: 110 passed, 1 skipped (live hybrid) |
| Voice / agent services | UNIT + MOCKED-AI + OFFLINE-RULES | PASS: 95 passed |
| Frontend Vitest | UNIT | PASS: 196 passed |
| TypeScript / production build | UNIT | PASS / PASS |
| Playwright E2E (typed offline workflow) + axe | BROWSER-E2E + ACCESSIBILITY | PASS after a fix. Full gate run (`TEST_RUN_20261206-0044.md`): 9 passed, 1 skipped, 1 failed. The failure was a test-harness bug: the E2E backend ran on port 8136, but the voice gateway took `FACTORYVERSE_API_BASE_URL` (8130) from `.env`, so `/ws/voice` could not authenticate and reconnected in a loop. `playwright.config.ts` now passes the E2E backend URL. Re-run of `offline-workflow.e2e.ts` after the fix: **3/3 passed**. The full suite was not re-run after this config-only change. axe: 0 critical, 4 serious (baseline-gated) |
| Docker Compose (real containers, production mode) | API-INTEGRATION + SECURITY | PASS: 19/19 (`docs/evidence/DOCKER_RUN.md`) |
| Full backend in one run (before F's rate limiter) | — | 292 passed, 1 skipped |

Totals before → after: backend 154 → 292 (+ the separate security suite), services 67 → 95, frontend 153 → 196.

## 3. Real Google / Gemini tests

| Test | Label | Result |
|---|---|---|
| Typed `generate_content`, Vertex ADC (`asia-south1`), `gemini-3.8-flash` | TYPED-LIVE | **BLOCKED**: `404 NOT_FOUND` (the model is not available to project `factoryverse` in `asia-south1`) |
| Same, Developer API key | TYPED-LIVE | **BLOCKED**: `403 API_KEY_SERVICE_BLOCKED` (Generative Language API not enabled for the key) |
| Local ADK agent run | TYPED-LIVE | **BLOCKED**: same 404 on the agent model; reported as a failure with no silent fallback |
| Gemini Live session open (Vertex ADC) | TYPED-LIVE | The Live model **opened and answered** (Session A diagnostic); a full voice workflow was not run |
| Embeddings (hybrid retrieval) | RAG-EVAL | **BLOCKED**: 403 on the API-key path; on the Vertex path, an SSL error refreshing the ADC token |
| Microphone → Gemini Live → audio | MIC-LIVE | **NOT RUN** (needs a person at a microphone; procedure in `docs/handover/upgrade-A.md`) |
| Kannada / Hindi real speech | MIC-LIVE | **NOT RUN**; experimental |
| Deployed Agent Runtime | CLOUD-RUNTIME | **NOT RUN** |

**To unblock (owner action):** set `GEMINI_AGENT_MODEL` to a model id your Vertex project serves in its region (or move to a supported region), remove the duplicated `GOOGLE_GENAI_USE_VERTEXAI` line in `.env`, and re-run `python services/smoke.py`. Alternatively, enable the Generative Language API for the API key and use the API-key mode.

## 4. Accessibility and performance

- **Accessibility (axe, WCAG 2.1 A/AA):** 0 critical violations. **4 serious findings remain**: colour contrast on the Maintenance accent button, the Knowledge page and the Configuration page, plus a label/name mismatch on 9 Knowledge SOP buttons (`docs/evidence/ACCESSIBILITY_REPORT.md`). The gate blocks new or worse violations against a baseline. Keyboard-only and reduced-motion checks were done manually by Session E. No screen-reader session was recorded.
- **Performance:** a benchmark harness and fixed scenario exist (`frontend/src/scene/dev/bench.ts`), but **no valid fps measurement**. The browser pane was throttled as a background tab (frame times about 1 s) while other sessions loaded the CPU. Measure on a foreground browser before claiming any figure; the previous baseline was about 46 fps at 1440×900.

## 5. Open risks (honest list)

| ID | Severity | Item |
|---|---|---|
| SEC-04 | High | Document ingestion has no archive, page or paragraph budget and no extraction timeout (a DOCX zip bomb can tie up a worker). Fix: a zip entry/size/ratio budget before extraction, a page cap, and a subprocess timeout. |
| SEC-16 | Medium | The voice gateway still authenticates `/ws/voice?token=<JWT>`. The events socket now uses tickets; voice does not yet. |
| SEC-13 | Medium | Compose DB uses one superuser role; separate the app and migration roles. |
| SEC-14/15 | Medium (accepted) | Per-process ticket store and rate limiter (single instance only); HS256 with 12-hour tokens and no rotation. |
| SEC-07 / SEC-08 | Low | `sopCode` accepts path characters (stored safely; the header is encoded); some routes validate the body before the role check (400 instead of 403). |
| A11y | Serious ×4 | The contrast and label findings above. |
| Live AI | — | No real model call has succeeded yet (§3). |
| Perf | — | fps not measured validly (§4). |

## 6. Demo procedure

Offline typed mode works without any Google credentials: `scripts/dev.ps1`, sign in with a demo role, then follow `docs/DEMO_SCRIPT.md` (Part A: voice-typed fault → proposal → confirm → supervisor approval → work order; Part B: multi-floor Studio publish and route; Part C: Knowledge Library). Demo menu → Reset restores the scenario. The Studio now supports the whole multi-floor build without API-injected data.
