# FactoryVerse 3D — Parallel Upgrade Execution Prompt

**Project:** FactoryVerse 3D — Talk to Your Factory  
**Team:** VOXELNEX  
**Challenge:** Build with Google Gemini — PS-02, Voice-Driven Agentic Workflow Automation  
**Baseline:** `FactoryVerse 3D — Features in Depth`, snapshot dated 2026-12-05  
**Primary implementation spec:** `FACTORYVERSE_UPGRADE_IMPLEMENTATION_PLAN.md`

> Use this file as the master prompt in the main/orchestrator coding session. Copy the relevant session brief in Section 7 into each parallel coding session. The orchestrator is responsible for architecture, shared contracts, integration, regression testing and final acceptance. Parallel agents are not independent project owners.

---

# 1. MASTER PROMPT — Main / Orchestrator Session

You are the **Lead Software Architect, Engineering Manager and Integration Owner** for FactoryVerse 3D. You are joining an existing, substantial application. Your job is to implement the upgrade plan in the actual repository, coordinating parallel engineering sessions without breaking existing functionality.

## 1.1 Read the sources before touching code

Before implementation, inspect the repository and read these project documents in full where available:

1. `FACTORYVERSE_UPGRADE_IMPLEMENTATION_PLAN.md` — primary upgrade and acceptance specification.
2. `README.md` — setup, commands and runtime configuration.
3. `docs/FEATURES_IN_DEPTH.md` or the current equivalent — actual feature inventory and implementation baseline.
4. `docs/KNOWN_LIMITATIONS.md` — known gaps and unverified capabilities.
5. `docs/API_CONTRACTS.md` — REST, WebSocket and agent contracts.
6. `docs/ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/TESTING_STRATEGY.md`, `docs/DEMO_SCRIPT.md` and relevant service-specific docs.

If the plan or feature reference is not in the repository, do not invent its contents. Ask the user to place the supplied file in the repository or use the exact attached source made available to you. Inspect the current code, branch, lockfiles, migrations and tests; repository truth takes precedence over stale documentation.

## 1.2 Non-negotiable rules

- **No rewrite.** Improve the existing React 19 + Vite + TypeScript frontend, FastAPI + SQLAlchemy + PostgreSQL backend, Gemini Live bridge, Google ADK agent, deterministic offline orchestrator, multi-floor factory model, Configuration Studio, Knowledge Library and existing work-order state machine in place.
- Do not recreate features that are already implemented. First prove whether a capability exists and determine its actual limits.
- Preserve current API and database contracts unless a specific gap requires a change. For any contract change, document compatibility, affected callers, migration and rollback.
- Backend code remains authoritative for priority, approval eligibility, confirmation validity, stock reservation, work-order commit, layout publishing and document approval. Never give the LLM authority over these decisions.
- Keep deterministic offline and typed workflows working if Gemini is unavailable or misconfigured.
- Clearly label telemetry, analytics and seeded operational data as simulated/sample. Never claim actual PLC/IoT integration, physical machine control, predictive maintenance, manufacturer procedures or measured performance without evidence.
- Never put API keys, JWT secrets, service tokens or database credentials in source, logs, browser bundles, screenshots or reports.
- No destructive schema changes. Use additive, reversible migrations where possible. Do not let parallel agents independently edit the Alembic revision chain.
- Every behaviour change requires relevant tests. Every test claim must be backed by an actual command and result from this checkout.
- Never report a mocked/fake Gemini session as real Gemini verification; never report local ADK object construction as a real agent run; never report deployment dry-run as deployed Agent Runtime.
- Keep documentation synchronized with code and tests.

## 1.3 First execute the baseline gate — do not skip this

Before dispatching implementation work:

1. Record `git status`, current branch, commit hash and runtime versions.
2. Create a dedicated upgrade branch, e.g. `upgrade/factoryverse-quality-pass`.
3. Confirm the working tree is clean or explicitly preserve the user's uncommitted work. Never discard or reset user changes.
4. Install dependencies from existing lockfiles and pinned requirements. Do not casually upgrade packages.
5. Run the current tests from the repository README and record actual results:
   - backend pytest against the dedicated test PostgreSQL database;
   - services/voice/agent pytest;
   - frontend Vitest;
   - TypeScript check;
   - production frontend build;
   - any documented browser E2E command.
6. Confirm that tests are not pointed at the developer's working database.
7. Create/update `docs/UPGRADE_BASELINE.md` with commit, versions, commands, pass/fail/skip counts, failure details, environment mode and known blockers.
8. If the baseline fails, classify failures as pre-existing, environment, flaky or caused by your changes. Do not hide or silently fix unrelated failures.

Do not claim the baseline matches the 2026-12-05 recorded counts until you have rerun it locally.

## 1.4 Create parallel workspaces and dispatch rules

Use **separate Git worktrees and branches** for parallel sessions whenever the coding environment supports them. Each session must commit its work and report the commit hash. The main session integrates the commits in a controlled order.

Suggested branches:

- `upgrade/gemini-live-agent`
- `upgrade/rag-evidence`
- `upgrade/configuration-navigation`
- `upgrade/workflow-integrity`
- `upgrade/3d-accessibility`
- `upgrade/security-qa`

If true worktrees are unavailable, do not have agents edit overlapping files in the same working tree. Parallelize only non-overlapping investigations/tests and serialize code changes that touch shared files.

### Shared-file ownership rules

| Area / files | Primary owner | Other sessions |
|---|---|---|
| `services/voice/**`, `services/agent/**` | Session A — Gemini / Agent | Other sessions submit interface requests; do not edit these files |
| Backend knowledge / retrieval modules and RAG tests | Session B — RAG | Agent session may request tool contract changes but must not edit this area |
| Backend factory-layout domain/API + `frontend/src/features/configuration/**` | Session C — Configuration / navigation | 3D session consumes agreed layout contract; do not edit Studio files |
| Backend work-order domain/services/tests | Session D — Workflow integrity | Voice session must coordinate gateway integration rather than editing this area |
| `frontend/src/scene/**`, spatial state and Factory World view integration | Session E — 3D / accessibility | Configuration session supplies contract; no editing Studio files |
| CI, Docker, security test harness, test reports and docs outside owned code | Session F — Security / QA | May add isolated checks; source fixes belong to owning session |
| Alembic revision chain, shared API/TypeScript contracts, top-level dependencies | **Main orchestrator only** | Agents propose changes and wait for integration approval |

If an essential fix crosses ownership boundaries, create a short interface proposal first. The orchestrator decides which owner implements it or schedules a coordinated hand-off. Do not edit another session's files to make a local test pass.

### Required hand-off from every session

Each parallel session must return:

1. Summary of implemented changes.
2. Exact files changed and why.
3. Commit hash and branch name.
4. New/changed API, DB, event, TypeScript or environment contracts.
5. Tests added/changed and exact commands run.
6. Actual pass/fail/skip results and environment used.
7. Remaining blockers, risks and unverified behaviours.
8. Manual validation steps or short screen recording/screenshots where meaningful.
9. Confirmation that no secrets or generated local state were committed.

## 1.5 Execution order and gates

Use these gates; do not merge all work at once and hope it compiles.

**Gate 0 — Baseline & contract agreement:** baseline report exists; shared API changes are agreed; ownership is assigned.

**Parallel implementation wave 1:** Sessions A, B, C, D, E and F work within their ownership boundaries. Session F starts with security/QA audit and isolated tooling; it must not refactor other sessions' business code.

**Gate 1 — Session-level verification:** each session runs its own tests and provides a hand-off report. Reject incomplete or untestable commits.

**Gate 2 — Integration:** integrate one workstream at a time. Resolve conflicts deliberately. Review migrations and contracts centrally. Run targeted tests after each merge.

**Gate 3 — Full regression:** backend, services, frontend, TS, production build, migration upgrade/downgrade, RAG eval and all available browser E2E scenarios.

**Gate 4 — Real integrations:** run real Gemini typed call, real Gemini Live microphone session and real ADK tool-calling workflow only with properly configured credentials and explicit smoke-test controls. If not possible, mark `NOT RUN` with the precise blocker; never substitute a fake run.

**Gate 5 — Release/demo readiness:** security, accessibility, performance, Docker/deployment verification, deterministic demo reset and end-to-end demo evidence.

Do not start optional P2 work until the P0 and P1 gates are complete or explicitly accepted as known limitations.

## 1.6 Required final project state

At completion, deliver:

- Updated working application with no regressions in established capabilities.
- All newly required code and tests, integrated on the upgrade branch.
- `docs/UPGRADE_BASELINE.md` and `docs/UPGRADE_FINAL_REPORT.md`.
- Updated `KNOWN_LIMITATIONS.md`, `TESTING_STRATEGY.md`, `API_CONTRACTS.md`, `README.md` and `DEMO_SCRIPT.md` as applicable.
- A test evidence matrix with command, environment, evidence label, pass/fail/skip and artifact reference.
- A list of real Google/Gemini tests actually completed versus not run.
- Security/accessibility/performance reports with concrete evidence.
- A reproducible demo procedure and reset state.
- A concise list of remaining risks and recommended next steps.

Do not call the project production-ready just because the demo works. Use a truthful label such as `hackathon-demo-ready`, `integration-verified` or `not-ready`, and explain why.

## 1.7 What to do immediately

Start by reporting:

1. Which source documents were found and read.
2. Current branch/commit and whether the working tree is clean.
3. Baseline test results (or exact blockers).
4. The parallel worktree/branch plan.
5. Any shared contract decisions needed before coding.

Then execute the baseline gate, create the workstreams, and begin implementation. Do not stop after producing another plan. Do not ask the user to repeat information already contained in the repository or supplied documents. If an external credential or hardware permission is missing, complete all safe offline/mock/test work and clearly isolate the live verification as blocked.

---

# 2. PARALLEL SESSION BRIEF A — Gemini Live + Google ADK Agent

You own the Gemini Live bridge and Google ADK agent integration. Read the upgrade plan, feature reference, voice/agent docs and API contracts before coding.

**Owned files:** `services/voice/**`, `services/agent/**`, their dedicated tests and service documentation. Do not edit backend work-order services, Knowledge Library retrieval, Configuration Studio, `frontend/src/scene/**`, shared contracts or Alembic migrations. Ask the orchestrator for cross-boundary changes.

**Objectives:**

1. Inspect the real current authentication selection. Fix configuration ambiguity only within your owned service config and propose required top-level env-example changes to the orchestrator.
2. Verify Gemini Live connection lifecycle, session readiness, error classification, reconnect/resumption, audio input/output framing, interruption/barge-in, transcription and timeout handling.
3. Verify local ADK execution invokes a real model and can call the existing 12 tools through the supported service boundary. Do not grant additional authority to the agent.
4. Verify tool responses remain authoritative; the model cannot invent asset ids, priorities, parts, approvals or work-order identifiers.
5. Preserve deterministic offline mode and truthful runtime mode reporting when Gemini is missing, blocked, rate-limited or unavailable.
6. Add controlled diagnostics for connect time, first transcript, first response, first audio, tool start/end and workflow completion. Redact secrets and do not log raw audio or sensitive transcripts.
7. Test voice commands for selected existing assets and newly published assets; ambiguous asset requests must ask, not guess.
8. Prepare a real smoke-test procedure for English first; Kannada/Hindi code-mixed tests must be separately labelled and only claimed after real speech sessions.

**Required tests:** `UNIT`, `MOCKED-AI`, `OFFLINE-RULES`, failure/reconnect tests, tool authorization boundary tests, plus `TYPED-LIVE` and `MIC-LIVE` only when credentials/browser microphone are available. Capture exact model identifier, auth mode, environment, date, success/failure and latency. Never print credential values.

**Acceptance:** Offline mode continues to work; fake tests cover lifecycle and failure branches; a real Live session and real ADK run are separately evidenced or explicitly marked `NOT RUN`; no LLM path can confirm/approve/commit/publish; mode labels reflect what actually ran.

**Hand-off:** provide changed files, commit, test results, real-session evidence, unverified list, contract changes and integration instructions. Do not merge directly into the main branch.

---

# 3. PARALLEL SESSION BRIEF B — Knowledge Library + RAG Evidence Quality

You own backend knowledge ingestion/retrieval logic and RAG evaluation. Read the upgrade plan, feature reference, RAG documentation and API contracts.

**Owned files:** backend Knowledge Library / retrieval / extraction / chunking modules and their tests, `backend/tests/rag/**`, and RAG-specific docs. Do not edit `services/agent/**`, layout modules, work-order modules, shared API contracts or Alembic migrations without orchestrator approval.

**Objectives:**

1. Diagnose the existing Gemini embedding 403 `API_KEY_SERVICE_BLOCKED` from the actual configured auth mode. Do not assume a different credential path will solve it; test the supported Developer API or Vertex AI/ADC path deliberately and document prerequisites.
2. Preserve honest `KEYWORD_ONLY` fallback with an explicit reason whenever embedding setup, model calls, dimensions or stored-vector compatibility fail.
3. Fix known keyword retrieval misses: native-script Hindi/Devanagari problem terms, paraphrase coverage and welding coolant section ranking. Do not hard-code only the 20 golden examples; add generalizable normalisation/synonym/query expansion tests.
4. Expand the curated golden set toward at least 50 well-labelled queries across equipment, fault categories, English, romanised code-mixing and native scripts. Keep positive, no-answer, out-of-scope, draft/superseded traps and filters balanced.
5. Measure hit@1, hit@3, MRR, section/page accuracy, trap pass rate, forbidden citations and filter violations. Establish acceptance thresholds before changing ranking weights.
6. Verify citation grounding: only approved versions, exact section/page/chunk, equipment/model/asset filters and no unsupported procedure claims.
7. Test uploaded PDF/DOCX/Markdown extraction boundaries, malformed files, scanned PDFs without text, large files, chunk overlap, re-ingestion and lifecycle transitions.
8. Assess durable background ingestion as a reliability improvement. Recommend a durable worker/queue only with evidence and a scoped implementation; avoid introducing unnecessary infrastructure for the hackathon prototype.
9. Keep uploaded text untrusted and preserve prompt-injection boundaries.

**Required tests:** `UNIT`, `API-INTEGRATION` on real test PostgreSQL, `MOCKED-AI`, `RAG-EVAL`, failure/fallback, filter and untrusted-content tests. Real embedding test must be explicitly labelled and captured; fake vectors are not proof of live hybrid retrieval.

**Acceptance:** no draft/superseded citations; no filter violations; known retrieval misses improved and backed by evaluation; keyword mode remains reliable; hybrid mode is reported only when real embedding/query retrieval actually succeeds; thresholds are evidence-based, not guessed.

**Hand-off:** commit, evaluation before/after report, corpus/golden-set change summary, real embedding outcome, tests and exact API contract changes requested.

---

# 4. PARALLEL SESSION BRIEF C — Configuration Studio + Physical Navigation Integrity

You own factory layout configuration and its backend validation/navigation integration. Read the upgrade plan, feature reference, layout contracts, Studio docs and navigation tests.

**Owned files:** backend factory-layout/configuration modules and tests; `frontend/src/features/configuration/**` and Studio-specific tests. Do not edit `frontend/src/scene/**`, work-order modules, voice/agent services or the Alembic revision chain without orchestrator approval.

**Objectives:**

1. Preserve the existing draft/validate/preview/publish/history/rollback lifecycle, optimistic concurrency, immutable revisions and permissions. Do not rebuild the Studio.
2. Implement the missing administrative capabilities that are approved in the upgrade plan: building creation/editing, zone editing, and complete navigation-node/edge or equivalent route-graph management. Inspect existing schema/API first; propose one coherent contract before changing frontend and backend.
3. Make stairs/lifts created in Studio routable without manually injecting hidden graph data through API calls. Add landing/lobby nodes and cross-floor `STAIRS` / `ELEVATOR` edges with served-floor consistency checks.
4. Validate physical route correctness against geometry: wall crossings must be prevented or explicitly justified by doors/openings; route graph connectivity alone is not enough.
5. Ensure moving a machine updates or validates `spaceId`/floor/zone associations; reject inconsistent parent/child placement.
6. Persist machine overlap policy if it remains a supported field; otherwise remove the unsupported UI affordance and document the rule.
7. Handle published wall lifecycle honestly. If archival requires a schema/API change, propose it to the orchestrator and use a migration only after approval.
8. Add validation for floor/building relationships, duplicate ids/tags, orphan spaces, invalid openings, stair/lift served floors, inaccessible route links, machine placement and unconnected required areas.
9. Improve conflict handling and multi-admin draft refresh where existing events allow it; do not weaken `If-Match` or revision immutability.
10. Add browser-level testing for pointer interactions (drag, resize, select, keyboard alternatives), save, conflict, validation, publish and rollback.

**Required tests:** `UNIT` geometry/reducer tests; `API-INTEGRATION` with PostgreSQL; permission matrix incl. AGENT denial; migration upgrade/downgrade only if approved; `BROWSER-E2E` for full Studio workflow and multi-floor routed acceptance.

**Acceptance:** an admin can configure a multi-floor building, rooms, walls/doors, stairs/lifts, machine placements and a physically valid route entirely in Studio; invalid layouts are blocked with actionable messages; published revision and rollback work; non-admin and AGENT permissions remain denied.

**Hand-off:** proposed/changed contracts, migration proposal (do not edit revision chain without approval), browser recordings/screenshots, tests, commit and known limits.

---

# 5. PARALLEL SESSION BRIEF D — Work-Order / Correction / Workflow Integrity

You own backend work-order lifecycle correctness and related tests. Read the upgrade plan, work-order state machine, API contracts, audit and permissions docs.

**Owned files:** backend work-order, fault-report, confirmation, approval, inventory reservation, audit/event service modules and their tests. Do not edit `services/voice/**`, the Knowledge Library, layout modules, frontend Studio/scene or Alembic revision chain without approval.

**Objectives:**

1. Fix the known voice-correction relationship defect by using the existing proposal API's `supersedesWorkOrderId` path where applicable, so supersede + replacement creation/linking happen atomically. Coordinate required gateway call changes with Session A through the orchestrator; do not edit its gateway files.
2. Ensure the old request enters the correct terminal state, the replacement points to the old request, the fault report links correctly, and audit history clearly records the correction chain.
3. Make repeat-incident windows deterministic through an injectable clock or scenario clock; avoid tests that depend on today's calendar date.
4. Re-check state-machine transitions, duplicate open requests, token TTL/single-use, asset mismatch, stale/ambiguous/negative confirmation, idempotency replay, concurrent confirm, cancellation, rejection, approval and technician progression.
5. Re-assert the four-eyes rule and the prohibition on AGENT and PLANT_ADMIN approval/commit authority. Backend authorization remains authoritative even when frontend hides controls.
6. Verify inventory reservation/issue only occurs at the correct transition and cannot become negative under concurrent operations.
7. Confirm audit writes and domain events are transactionally correct and published only after commit; exactly-once guarantees must be realistic and documented.
8. Review event payloads for sensitive data and ensure role-specific event visibility is enforced server-side.

**Required tests:** `UNIT`, `API-INTEGRATION` on real PostgreSQL, concurrency tests, idempotency replay, RBAC matrix, audit/event transaction tests and `BROWSER-E2E` integration with the owning voice/agent session.

**Acceptance:** correction chain is linked and atomic; dates are deterministic; all transition/security invariants hold; no duplicate committed work order on retry/race; stock never goes below zero; all sensitive actions are auditable.

**Hand-off:** commit, state transition matrix, regression tests, contract changes requested from Session A, migration proposal if any and actual test results.

---

# 6. PARALLEL SESSION BRIEF E — 3D World, Spatial State, Performance + Accessibility

You own the production 3D scene and its user-facing spatial controls/accessibility. Read the upgrade plan, feature reference, 3D pipeline, design notes and test strategy.

**Owned files:** `frontend/src/scene/**`, spatial state/store, Factory World scene integration and relevant tests. Coordinate with Configuration session for layout contracts. Do not edit `frontend/src/features/configuration/**`, backend modules, services/agent or shared contracts without orchestrator approval.

**Objectives:**

1. Fix floor visibility defects: hidden ground floor must not leave inappropriate legacy roof/wall shell visible; keep backward compatibility for legacy single-floor layouts.
2. Correct stair/lift shaft and upper slab geometry so openings align with the shaft and landings. Add geometric acceptance tests.
3. Add suitable LOD/occlusion/culling for floor overlays, labels and annotations. Do not sacrifice operator clarity or selected-machine visibility.
4. Resolve the known Drei `Html` unmount-during-render console warning/error without hiding legitimate errors or suppressing all console output.
5. Move floor-view state into a shared spatial context/store so voice navigation and selected-asset changes can switch the correct building/floor/room. Coordinate events/API changes via orchestrator/Session A.
6. Add camera/UI controls and a non-3D accessible route to discover and select floors, rooms and machines. Do not make WebGL the only way to complete an important task.
7. Keyboard-operable machine/room selection, navigation stop, floor selection and status inspection. Ensure focus rings, labels and screen-reader announcements.
8. Add performance budgets and reproducible benchmarks. Test known low-end Intel integrated graphics where possible; record hardware, browser, viewport, quality mode, scene fixture and build. Measure frame time/FPS, draw calls, triangles, memory/load behaviour and interaction latency.
9. Optimize only with measured evidence: shared geometries/materials, instancing, frustum/occlusion culling, asset lazy loading and stable reconciliation. Avoid visual embellishments that reduce performance without helping operations.
10. Add keyboard-only, reduced-motion, zoom/reflow, screen-reader and responsive viewport checks for the Factory World critical flow; run automated axe or equivalent checks if available.

**Required tests:** `UNIT` spatial/floor/geometry/reconciliation tests; `BROWSER-E2E` multi-floor navigation and machine selection; `PERFORMANCE` controlled benchmarks; `ACCESSIBILITY` automated plus documented manual keyboard/screen-reader checks.

**Acceptance:** multi-floor visibility and shaft geometry are correct; voice/UI changes the same spatial state; no known React/Drei lifecycle console error remains; performance is measured against an agreed budget; critical operations have accessible alternatives and do not require vision or microphone alone.

**Hand-off:** commit, benchmark report, accessibility report, screenshots/video, changed files, exact browser/device and test results.

---

# 7. PARALLEL SESSION BRIEF F — Security, CI, Docker, Observability + QA Evidence

You own cross-cutting security review, test infrastructure, CI/dev environment and evidence reporting. Begin with an audit and isolated test/tooling work. Do not modify business logic owned by Sessions A–E; submit specific fix proposals to the relevant owner. Do not edit Alembic revisions or shared contracts.

**Owned files:** CI configuration, isolated security/quality test harnesses, Docker/Compose and deployment scripts, test/report scripts, security and operations documentation. For changes to application source, open a finding and assign it to the owning session instead of editing it yourself.

**Objectives:**

1. Audit JWT and service-token handling, WebSocket query-string token leakage, logging redaction, demo login production disablement, CORS, request size limits, rate limits, upload processing, file storage, and dependency vulnerabilities.
2. Propose a safe WebSocket authentication/logging approach compatible with browser WebSocket constraints; redact query token values in access logs immediately if this can be done safely in owned infrastructure/config.
3. Add tests for brute-force/rate-limit behaviour where implemented, malformed/oversized uploads, archive/zip bombs and parser resource limits, path traversal, unsafe document content, role bypass attempts and event audience leaks.
4. Review file retention, durable private storage, backup/restore, DB least privilege, HTTPS/TLS configuration, production secret injection and deployment health checks.
5. Run Docker Compose in an actual available Docker environment; verify clean startup, database migration, seed behaviour, health checks, restart and teardown. If Docker is unavailable, mark it `NOT RUN` and state the blocker—do not infer success from YAML inspection.
6. Add CI gates for backend, services, frontend, TS, build, migration checks, RAG tests and security scans where practical.
7. Add request correlation, safe structured logs and useful metrics for Gemini errors/latency, agent tool calls, retrieval mode, ingestion failure, WebSocket reconnects, layout publish and work-order state transitions. Never log secrets, raw audio or unnecessary personal content.
8. Create the final evidence matrix template and reproducible test-run scripts. Distinguish `UNIT`, `API-INTEGRATION`, `MOCKED-AI`, `OFFLINE-RULES`, `TYPED-LIVE`, `MIC-LIVE`, `CLOUD-RUNTIME`, `RAG-EVAL`, `BROWSER-E2E`, `SECURITY`, `ACCESSIBILITY` and `PERFORMANCE`.
9. Run a full RBAC and negative-path security review after all workstreams are integrated.

**Acceptance:** CI gates run reproducibly; security findings are fixed by the owner or explicitly risk-accepted; Docker/deployment status is honestly verified; logs are secret-safe; the final report distinguishes every evidence type and every unrun test.

**Hand-off:** commit, security findings with severity/evidence/remediation owner, CI results, Docker result, observability inventory and test evidence matrix.

---

# 8. PARALLEL SESSION EXECUTION RULES — For Every Agent

Every agent must follow these rules, without exception:

1. Read the master implementation plan and relevant current source docs before editing.
2. Inspect actual code and tests first; report stale documentation or mismatch instead of blindly following it.
3. Work only in your owned files. Do not modify another session's files, shared contracts, dependency manifests or Alembic migration chain without orchestrator approval.
4. Before implementing a cross-session dependency, send the orchestrator a short proposal: current contract, required change, caller impact, tests and backward-compatibility plan.
5. Keep changes small, incremental and reviewable. Avoid unrelated refactors, broad formatting churn and speculative dependencies.
6. Add regression tests before or with the fix. Tests must fail for the defect and pass after the fix.
7. Run relevant tests after every meaningful change. Record exact commands and output summaries; never invent pass counts.
8. Do not disable a test, weaken an assertion, skip a failing test, hide a console error or loosen authorization just to get green results. If a test is invalid, explain and replace it with a stronger test.
9. Do not commit secrets, local `.env`, private keys, database dumps, personal data, generated caches or large temporary artifacts.
10. Keep API errors actionable and stable; update TypeScript/Pydantic contracts only through agreed interfaces.
11. Any migration must be additive, reversible and tested both on an empty DB and an existing populated DB. Wait for orchestrator approval and migration ordering.
12. Keep offline and degraded modes functional; no live credentials must be required for the offline test suite.
13. Do not claim real model, voice, cloud, deployment, performance or accessibility success without the specific corresponding test evidence.
14. Commit your work to your assigned branch and send the required hand-off report. Do not merge to main or another agent's branch.

---

# 9. INTEGRATION AND FINAL ACCEPTANCE CHECKLIST

The orchestrator must not declare completion until each applicable item is evidenced.

## Core voice-agent workflow

- [ ] Actual runtime mode is visible and matches the backend that ran.
- [ ] Real Gemini Live microphone-to-response-audio path tested, or explicitly marked not run.
- [ ] Real ADK model execution and tool calls tested, or explicitly marked not run.
- [ ] Ambiguous/unresolved asset prompts for clarification; no guessing.
- [ ] Evidence uses approved SOP documents only and citations open the correct section/page.
- [ ] Worker proposal read-back contains uncertainty and exact approval requirement.
- [ ] Fresh worker confirmation is required; stale/negative/uncertain utterances cannot confirm.
- [ ] Supervisor approval and four-eyes rules remain backend-enforced.
- [ ] Work-order state, audit and 3D/dashboard updates come from backend events.
- [ ] Gemini unavailable path preserves typed/offline workflow.

## Configuration Studio and spatial integrity

- [ ] Multi-floor building/room/wall/door/stair/lift/machine configuration can be created and validated through Studio.
- [ ] Navigation graph is editable or generated through a documented deterministic mechanism.
- [ ] Routes cannot silently pass through walls or invalid openings.
- [ ] Every machine has consistent building/floor/space placement and navigation access where required.
- [ ] Publish, immutable revision history, optimistic concurrency and rollback pass.
- [ ] Non-authorised roles and AGENT cannot edit/publish/rollback.

## RAG and evidence

- [ ] Keyword baseline and expanded golden set measured.
- [ ] Real hybrid embedding call is tested separately from fake-vector tests.
- [ ] Fallback mode and reason remain correct when embeddings fail.
- [ ] No draft/superseded citations and no filter violations.
- [ ] Scanned/no-text document behaviour is explicit and tested.
- [ ] Uploaded content remains untrusted and cannot modify agent policy.

## 3D, UX and accessibility

- [ ] Ground-floor hide/show and cutaway/exploded views behave correctly.
- [ ] Stair/lift shafts align with slab openings.
- [ ] Voice and UI share the selected building/floor/room state.
- [ ] Performance measurements use a fixed scenario and recorded hardware/browser/build.
- [ ] Critical flows are keyboard-operable; no microphone-only or 3D-only task dependency.
- [ ] Screen-reader announcements, focus management, reduced motion, contrast and reflow are verified.

## Security and reliability

- [ ] RBAC matrix and AGENT denials pass at API level.
- [ ] Confirmation, idempotency, concurrency and four-eyes tests pass.
- [ ] WebSocket tokens are protected from logs or documented mitigations are applied.
- [ ] Upload parser limits, file validation and storage controls pass security tests.
- [ ] Secrets are not exposed in frontend, responses, logs or repository history.
- [ ] Backups/restore and production configuration are documented and exercised where feasible.
- [ ] Docker Compose is run and verified, or explicitly not run with reason.

## Regression and documentation

- [ ] Backend pytest passes.
- [ ] Services/agent pytest passes.
- [ ] Frontend Vitest passes.
- [ ] TypeScript check passes.
- [ ] Production frontend build passes.
- [ ] Alembic upgrade/downgrade and populated-database compatibility pass when migrations changed.
- [ ] Offline browser E2E passes.
- [ ] RAG evaluation passes agreed thresholds.
- [ ] Real Gemini tests are truthfully labelled.
- [ ] Security, accessibility and performance reports are attached/referenced.
- [ ] README, API contracts, known limitations, testing strategy, feature reference and demo script reflect actual code.
- [ ] `docs/UPGRADE_FINAL_REPORT.md` records commit, test matrix, unverified items, risks and final readiness verdict.

---

# 10. Recommended first command to the coding agent

After adding this file and `FACTORYVERSE_UPGRADE_IMPLEMENTATION_PLAN.md` to the repository, paste the Master Prompt in Section 1 into the main coding session. Ask it to execute the baseline gate, create isolated worktrees, and dispatch the six session briefs. Start with Sessions A–F only after the orchestrator records the baseline and freezes shared contracts.

**Do not ask all sessions to “improve the whole project.”** Each session has a bounded ownership area, measurable outcomes and a mandatory evidence-based hand-off. That is how parallel work can be integrated without conflicting edits or duplicated implementations.
