# FactoryVerse 3D — Upgrade & Improvement Implementation Plan

**Project:** FactoryVerse 3D — *Talk to Your Factory*  
**Team:** VOXELNEX  
**Challenge alignment:** Build with Google Gemini — PS-02, Voice-Driven Agentic Workflow Automation  
**Plan baseline:** `FactoryVerse 3D — Features in Depth`, source-tree snapshot dated **2026-12-05**  
**Document status:** Implementation plan / execution specification  
**Purpose:** Upgrade the existing application in controlled, testable increments. This document is not a claim that the improvements have already been implemented.

---

## 0. How to use this plan

This document is intended to be used as the engineering execution reference for the next upgrade cycle. The implementation team should work phase by phase, preserve the existing architecture and contracts where possible, and update the companion project documents as code changes land.

### 0.1 Non-negotiable implementation rules

1. **Do not rewrite the application.** The React + Vite + TypeScript frontend, FastAPI backend, PostgreSQL database, Google ADK agent, Gemini Live bridge, offline orchestrator, multi-floor model, Configuration Studio, Knowledge Library, work-order lifecycle and permission system are already present. Improve them in place.
2. **Inspect before editing.** Before changing a module, inspect its implementation, tests, contracts, migrations and callers. Do not assume a path or schema from this plan is more current than the repository.
3. **Preserve backend authority.** The LLM must never decide priority, approval eligibility, confirmation validity, stock reservation, work-order commit, layout publication or document approval. These remain backend rules and authorised human actions.
4. **Keep offline mode working.** Gemini failures must not break typed/offline workflows. The UI must accurately report which voice and agent backend actually ran.
5. **Keep sample data honest.** Telemetry, analytics, maintenance history, spare parts and sample SOP content are simulated or sample data. Do not describe them as live PLC/IoT readings or manufacturer-approved instructions.
6. **No secrets in source or browser code.** Gemini credentials, service tokens, JWT secrets and database credentials remain server-side and outside Git.
7. **Every meaningful code change needs tests.** Add or update unit, API integration, service, browser, security, accessibility or performance tests according to the affected behaviour.
8. **Do not claim untested cloud behaviour.** A fake Gemini session, mocked API call, local ADK object construction or dry-run deployment is not proof of a real Gemini session or deployed Agent Runtime.
9. **Use additive, reversible migrations.** Any schema change must include upgrade/downgrade coverage and populated-database compatibility checks.
10. **Update documentation with implementation.** Keep `README.md`, `API_CONTRACTS.md`, `KNOWN_LIMITATIONS.md`, `TESTING_STRATEGY.md`, `DEMO_SCRIPT.md`, and the feature reference consistent with actual behaviour.

### 0.2 Priority definitions

| Priority | Meaning | Release rule |
|---|---|---|
| **P0 — Demo-critical** | Prevents proving the actual voice-agent workflow or creates a material correctness/safety gap in the core demo | Must be closed or explicitly documented as a demo limitation before final judging |
| **P1 — Quality-critical** | Affects correctness, usability, reliability, trust, security or the quality of evidence | Complete before calling the upgrade stable |
| **P2 — Enhancement** | Useful expansion that is not required to prove the core PS-02 workflow | Do only after P0/P1 and regression suite are green |

### 0.3 Evidence labels

Continue using explicit test/evidence labels. Do not merge unlike evidence into one test count.

| Label | What it proves |
|---|---|
| `UNIT` | Isolated pure functions, reducers, components or services without network access |
| `API-INTEGRATION` | FastAPI endpoints and database behaviour against the real test PostgreSQL database |
| `MOCKED-AI` | Gemini, ADK, embeddings or Agent Runtime behaviour tested using controlled fakes/mocks |
| `OFFLINE-RULES` | End-to-end deterministic workflow using the offline orchestrator |
| `TYPED-LIVE` | Real Gemini model call using typed input |
| `MIC-LIVE` | Real browser microphone → Gemini Live → response audio path |
| `CLOUD-RUNTIME` | Real deployed Agent Runtime invocation, not a deployment dry run |
| `RAG-EVAL` | Retrieval evaluation against a labelled golden set |
| `BROWSER-E2E` | Browser-driven application workflow against a running frontend and backend |
| `SECURITY` | Security-specific automated or documented manual verification |
| `ACCESSIBILITY` | Automated and manual keyboard/screen-reader/contrast/reflow checks |
| `PERFORMANCE` | Reproducible measurements with hardware, viewport, build and scenario recorded |

---

## 1. Existing baseline — preserve what is already built

The source snapshot dated 2026-12-05 describes the following as implemented. These capabilities are the starting point, not new work to rebuild.

### 1.1 Existing application foundations

- React 19, Vite, TypeScript, React Three Fiber / Three.js / Drei, Tailwind, Zustand, TanStack Query and Recharts.
- FastAPI, SQLAlchemy 2.x, PostgreSQL 17 and Alembic migrations.
- Google Gemini Live bridge, Google ADK Factory Operations Agent, deterministic offline orchestrator and service/backend separation.
- Factory Operations Agent with 12 read/report/proposal tools; it does not have approval, commit, layout-publish or knowledge-approval authority.
- Work-order state machine, human confirmation, single-use confirmation tokens, supervisor approval conditions, four-eyes protection, idempotency, audit trail and after-commit domain events.
- Multi-floor data model, floor-aware 3D rendering, floor selection, cutaway/exploded modes, floor minimaps and cross-floor route segments.
- Configuration Studio with draft editing, 2D canvas, properties, validation, undo/redo, 3D preview, publish, revision history, rollback and optimistic concurrency.
- Knowledge Library with PDF/DOCX/Markdown ingestion, chunking, keyword retrieval, optional embeddings, document lifecycle, approval rules and retrieval test panel.
- Role-based access for OPERATOR, TECHNICIAN, SUPERVISOR, MANAGER and PLANT_ADMIN, plus a restricted AGENT service principal.
- Simulated telemetry, analytics and sample operational records, visibly labelled as simulated/sample data.

### 1.2 Baseline test evidence recorded in the snapshot

| Suite | Recorded result | Evidence type / note |
|---|---:|---|
| Backend | **154 passed, 1 skipped** | Backend pytest; skipped case is live Gemini evaluation |
| Voice / agent services | **67 passed** | Service tests; includes fakes and offline workflow tests |
| Frontend | **153 passed** | Vitest |
| TypeScript | Clean | `npx tsc -b --noEmit` |
| Frontend production build | Successful | `npm run build` |
| Keyword RAG golden set | Hit@1 0.889; hit@3 0.889; MRR 0.889; section/page accuracy 0.833; traps 2/2; forbidden citations 0; filter violations 0 | 20-case `RAG-EVAL`; keyword-only baseline |
| Browser workflow | Offline typed workflow completed | `BROWSER-E2E`; correction, confirmation, supervisor approval, real DB work-order number and live UI update |

**Important:** These are recorded baseline results from the project reference, not a statement that this assistant reran them. Re-run the commands from the current checked-out repository before using them as the start-of-upgrade baseline.

### 1.3 Known limitations that drive this plan

- Gemini Live microphone-to-model-to-audio has not been verified end to end.
- A real local ADK agent run against Gemini has not been verified; Agent Runtime has not been deployed.
- Gemini embedding call returned 403 `API_KEY_SERVICE_BLOCKED` for `BatchEmbedContents`; no real hybrid retrieval benchmark exists.
- Kannada-English / Hindi-English live speech has not been validated; typed alias/rule tests do not prove speech recognition quality.
- Latency, factory-noise robustness and post-multi-floor FPS have not been measured with a controlled procedure.
- Configuration Studio cannot create buildings, edit zones, edit navigation nodes/edges or archive already-published walls. Studio-created stairs/lifts do not currently provide a complete editable route graph by themselves.
- Route graph connectivity is independent of wall geometry; a mathematically connected route may cross a wall or fail to reflect a real doorway.
- Moving a machine to another room does not automatically update its `spaceId`; the operator must update the property manually. Machine `allowOverlap` is not persisted by the current contract.
- Published-wall archive state is not modelled in the current contract.
- 3D issues include legacy ground shell visibility when hiding the ground floor, stair/lift shafts not cutting slab openings, insufficient label/overlay LOD culling and a known Drei `Html` unmount console error.
- Floor-view state is local to the Factory World page and is not directly controllable by the voice assistant.
- Voice correction uses separate supersede and proposal calls, leaving the replacement proposal's `supersedesId` empty; the proposal API already supports linking a superseded request in one transaction.
- Repeat-incident detection relies on seeded dates staying within 90 days of the actual current date.
- RAG golden set has only 20 cases; native-script Hindi query words and a paraphrase are known misses, and one welding query points to the wrong section.
- Scanned PDFs have no OCR path; PDF headings are heuristic and DOCX page numbers are approximate.
- The Docker Compose environment has not been run, and no deployment has been verified.
- WebSocket JWTs are passed in a query string, which may expose them in access logs unless redacted.
- Accessibility foundations exist, but a complete keyboard/screen-reader/automated audit has not been recorded.

---

## 2. Target outcome and acceptance definition

The upgrade is successful when FactoryVerse demonstrates a credible **voice-driven agentic maintenance workflow**, with the 3D factory acting as a spatial interface and the backend enforcing the actual safety and authority rules.

### 2.1 Target end-to-end scenario

Use one repeatable seeded scenario and record the exact data used.

1. A worker enters the Factory World and selects or asks for an asset on a specific floor.
2. The worker reports a fault using the microphone in a supported, tested language.
3. The application establishes a real Gemini Live session and clearly reports the active voice mode and agent backend.
4. The agent resolves the asset by tag/name/alias. It does not guess an ambiguous machine.
5. The agent calls the backend tools to obtain location, simulated telemetry, maintenance history, approved SOP evidence and spare-part availability.
6. The agent presents a proposal with evidence, citations, uncertainty language and the correct priority/approval explanation.
7. The worker confirms the exact proposal. A fresh affirmative utterance or the authorised UI control is required; a negative, uncertain or stale utterance must not confirm.
8. When backend policy requires it, a separate supervisor approves or rejects. Four-eyes policy is enforced on the server.
9. The backend persists the work order, audit records and stock reservation as required. The UI updates from backend events.
10. The 3D view navigates to or highlights the correct building/floor/room/machine and shows the committed state.
11. A failure scenario demonstrates safe behaviour: ambiguous asset, unavailable SOP, unavailable Gemini, duplicate incident, insufficient stock, expired token or unauthorised role.

### 2.2 Hackathon alignment — what reviewers must be able to observe

| Evaluation theme | Required proof in the product/demo |
|---|---|
| **Problem Statement Alignment** | Voice is the primary workflow entry point; a natural-language fault report triggers a sequence of useful agent actions and a real authorised business workflow, not just a chatbot answer |
| **Code** | Clear separation between UI, voice gateway, agent orchestration, backend rules, retrieval and database; typed contracts; migration discipline; maintainable modules |
| **Quality** | Correct asset resolution, evidence-grounded proposals, clear uncertainty, no duplicate work orders, correct status transitions and helpful failure states |
| **Security** | Backend-enforced RBAC, service-token boundaries, human confirmation, four-eyes approval, untrusted-document handling, secret hygiene and protected WebSockets/uploads |
| **Efficiency** | Measured voice/tool/retrieval latency, efficient 3D scene, no redundant database/model calls, responsive UI and graceful fallback |
| **Testing** | Unit, DB integration, service, browser E2E, negative/abuse, real Gemini smoke, RAG evaluation, accessibility and performance evidence |
| **Accessibility** | Keyboard-operable workflows, readable status and evidence, focus management, reduced-motion handling, accessible alternatives to 3D-only controls and voice input |

### 2.3 Scope boundary

This is still a prototype/digital-twin-style system. Unless a separate verified integration is delivered, the project must not claim: real PLC/IoT ingestion, physical machine control, predictive maintenance, actual indoor positioning, manufacturer-authored procedures, production SSO/ERP integration or measured language/latency performance that has not been tested.

---

## 3. Workstream overview and recommended execution order

| Workstream | Priority | Main outcome | Dependencies |
|---|---|---|---|
| A. Baseline, contracts and reproducible environment | P0 | Reproducible test baseline, clean configuration and deterministic demo setup | None; start first |
| B. Gemini Live and real ADK execution | P0 | Verified live voice and real tool-calling path with truthful mode reporting | A; credentials/auth mode |
| C. RAG reliability and evidence quality | P0/P1 | Real embedding path where supported; reliable fallback; better retrieval and citation evidence | A; B is helpful but not required |
| D. Configuration Studio and navigation integrity | P0 | Studio can publish a physically coherent, routable multi-floor layout | A; coordinate with frontend/backend contracts |
| E. Work-order correction and deterministic workflow | P0 | Linked correction history, stable repeat-incident logic and safe edge cases | A |
| F. 3D correctness and performance | P1 | Correct multi-floor geometry, shared spatial state, measured rendering performance | D |
| G. Security, deployment and observability | P1 | Hardened runtime and observable production-like deployment | A; integrate with all workstreams |
| H. Accessibility and UX | P1 | Keyboard/screen-reader alternatives and verified accessible critical flows | Can run in parallel; integrate with D/F |
| I. Expanded test and demo evidence | P0/P1 | Evidence pack and repeatable judging demo | All workstreams |
| J. Optional enhancements | P2 | Equipment catalogue, OCR, durable ingestion worker and operations extras | After P0/P1 |

### Suggested team split

If several engineers or coding agents are available, work in parallel only after agreeing the contracts in Workstream A.

- **Integration lead / architect:** owns acceptance criteria, API/TypeScript contracts, migration order, code review and final integration. No agent may independently redefine shared contracts.
- **Agent and Google integration engineer:** Workstreams B and the real Gemini-related parts of C; owns Gemini/ADK configuration, live traces and voice test evidence.
- **Backend / workflow engineer:** Workstream E, backend parts of C and security-critical backend controls in G.
- **Configuration / spatial engineer:** Workstream D, including layout schema, Studio interactions and graph/geometry validation.
- **3D / frontend engineer:** Workstreams F and H, and frontend integration for D/B.
- **QA / DevOps engineer:** Workstreams A, G and I; builds automated pipelines, test data, reports and repeatable demo deployment.

Parallel work is not permission to duplicate modules or make independent database changes. Agree ownership for every shared file and migration before coding.

---

## 4. Workstream A — Establish a clean baseline and reproducible development environment

**Priority:** P0  
**Goal:** Know exactly which commit, environment, configuration and tests are being upgraded before changing application behaviour.

### A1. Capture a clean baseline

**Implementation**

1. Record the Git commit hash, branch, Node/Python/PostgreSQL versions and operating system.
2. Start from a clean working tree or create a dedicated upgrade branch.
3. Install from lockfiles and pinned requirements; do not silently upgrade unrelated dependencies.
4. Run database migrations and seed from an empty test database.
5. Run the existing backend, services and frontend suites, TypeScript check and production build.
6. Run the current offline browser scenario and save screenshots/video plus backend logs with secrets removed.
7. Record exact counts, skipped tests, environment variables that were set, and any flaky tests.

**Required commands (adapt paths/activation to the actual environment):**

```powershell
# Backend API + PostgreSQL integration tests
cd backend
..\.venv\Scripts\python -m pytest
cd ..

# Voice and agent services
.venv\Scripts\python -m pytest services

# Frontend tests, type check and build
cd frontend
npx vitest run
npx tsc -b --noEmit
npm run build
cd ..
```

**Tests / acceptance**

- `UNIT`: Existing unit suites pass.
- `API-INTEGRATION`: Existing backend suite passes against the dedicated test database, not a developer's working database.
- `MOCKED-AI` / `OFFLINE-RULES`: Service suites pass without real API credentials.
- Build: TypeScript and production build succeed.
- The baseline report lists failures and skips instead of hiding them.

**Deliverable:** `docs/UPGRADE_BASELINE.md` containing environment, commit, commands, results, skips and known failures.

### A2. Clean up configuration selection

The current reference notes that `.env` contains both a Gemini Developer API key and duplicate `GOOGLE_GENAI_USE_VERTEXAI` declarations. Do not assume both authentication modes should be active together.

**Implementation**

1. Inspect the current `google-genai` and ADK initialization code to establish which credential path each service actually uses.
2. Define one documented authentication mode per environment:
   - Developer API key mode; or
   - Vertex AI mode using project/location and Application Default Credentials.
3. Remove duplicate/contradictory environment declarations from the example and local setup instructions. Never commit the actual `.env`.
4. Add startup validation that reports configuration state without printing keys or credential contents.
5. Expose safe health fields such as configured/not configured, selected backend mode and model names; do not expose secrets, project credentials or raw exception dumps.
6. Document how to switch authentication modes and how to verify the required API is enabled/allowed for the selected credential.

**Tests / acceptance**

- `UNIT`: environment parser tests for each mode, missing fields, conflicting fields and malformed configuration.
- `MOCKED-AI`: clients are constructed with the selected credential mechanism.
- `SECURITY`: logs and `/api/health` never include API keys, JWT secrets, service tokens or ADC material.
- Startup failure gives an actionable message and does not crash offline typed mode.

**Deliverable:** A single source of truth in `.env.example` plus documented setup notes.

### A3. Make demo data deterministic

**Implementation**

1. Add an injectable clock to repeat-incident detection and any other time-window business rules.
2. Keep a fixed demo scenario date or generate seed maintenance timestamps relative to a controlled scenario clock.
3. Ensure demo reset restores a known set of assets, incidents, work orders, stock and layout revision without deleting the audit trail.
4. Make the reset idempotent and safe to run repeatedly.
5. Clearly mark simulator, sample SOPs, sample spare parts and sample maintenance history in UI and seed docs.

**Tests / acceptance**

- `UNIT`: clock-based 90-day boundary tests (89 days, exactly 90 days, 91 days, future timestamp).
- `API-INTEGRATION`: repeated reset gives the same demo state and does not erase audit records.
- `BROWSER-E2E`: two consecutive demo runs produce the same scenario identifiers and expected status transitions.

---

## 5. Workstream B — Verify and complete the real Gemini Live + ADK agent path

**Priority:** P0  
**Goal:** Replace “configured but not verified” with a measured, real end-to-end live session while preserving the offline path.

### B1. Verify Gemini Live connectivity independently

**Implementation**

1. Inspect `services/voice/live_bridge.py`, gateway setup and Google Gen AI SDK version before changing code.
2. Add a small server-side connection smoke command or test harness that uses the exact same configuration path as the running app.
3. Verify: connection opens, session configuration is accepted, input transcription is enabled, output audio is enabled, tool declarations are registered, session closes cleanly and reconnect behaviour is bounded.
4. Run one real microphone session through the browser. Do not substitute a synthetic PCM test for microphone verification.
5. Capture only safe diagnostics: selected model, mode, timestamps, durations, tool names and error codes. Do not store raw audio or transcripts in telemetry logs.
6. Confirm a Live connection failure transitions to a clearly labelled typed/offline experience and does not leave a false “Gemini Live” state in the UI.

**Tests / acceptance**

- `UNIT`: session state reducer, error mapping, reconnect limit and cancellation.
- `MOCKED-AI`: fake Live session tests continue to cover protocol edge cases.
- `MIC-LIVE`: browser microphone → WebSocket → Gemini Live → response audio works on at least two supported browser/device combinations.
- Negative checks: no microphone permission, microphone denied, device removed, socket dropped, Gemini unavailable, invalid credential and session timeout.
- Voice UI labels actual active mode; offline fallback is usable without a Google key.

**Evidence to save:** sanitized session log, short screen recording, model/version/config metadata and a checklist of the tested browser/device.

### B2. Invoke the real local ADK agent and verify tool calls

**Implementation**

1. Inspect `services/agent/agent.py`, `invoker.py`, `tools.py` and session creation logic.
2. Run an actual ADK session against the configured Gemini model; object construction alone is not a test.
3. Use a fixed test scenario so the agent must call the expected tools: `find_asset`, asset/location lookup, telemetry, history, SOP search, stock check, fault report and proposal creation as appropriate.
4. Capture a structured trace of tool start/end, duration, success/error and request correlation ID. Do not log secrets or full sensitive user speech.
5. Assert the final proposal fields are sourced from backend tool results. The model may explain evidence but must not invent asset IDs, SOP versions, stock quantities, priority or approval requirement.
6. Ensure tool failures are returned as explicit states and do not cause the model to fabricate successful completion.
7. Ensure a failed ADK run is reported as `FAILED_RETRYABLE` and does not silently retry through a second agent backend after partial side effects.

**Tests / acceptance**

- `MOCKED-AI`: each tool wrapper validates input/output schemas and maps backend errors.
- `TYPED-LIVE`: real ADK model completes a typed fault-report session with the expected tool-call sequence.
- `MIC-LIVE`: the same flow can be driven by spoken input when the Live bridge is enabled.
- Negative cases: ambiguous asset, unknown asset, no approved SOP, insufficient stock, duplicate open incident, API timeout and model/tool error.
- Verify no agent tool exists for approve, reject, commit, layout publish/rollback or knowledge document approval.

### B3. Voice interaction quality and multilingual validation

**Implementation**

1. Build a voice evaluation set with short, realistic factory utterances for English first, then Kannada-English and Hindi-English code-mixing.
2. Include asset names/tags, common machine nicknames, fault categories, corrections, affirmative/negative/uncertain confirmation phrases and navigation commands.
3. Test realistic audio conditions: quiet room, moderate background noise, louder factory-like noise, different speaking speeds and accents. Use a controlled speaker/audio setup and document it.
4. Verify that an ambiguous name leads to a clarification prompt and does not resolve to the first candidate by guess.
5. Verify a correction invalidates stale in-flight workflow results and requires a fresh proposal/read-back/confirmation.
6. Do not mark Kannada or Hindi as validated merely because aliases or offline transliteration tests pass. Update language labels only after real-speech evaluation.

**Tests / acceptance**

- `UNIT`: intent classifier and confirmation lexicon boundaries.
- `TYPED-LIVE`: real text-mode understanding of evaluation utterances.
- `MIC-LIVE`: actual speech recognition and spoken response for each language claimed in the demo.
- Record word/intent/asset resolution accuracy with sample size and conditions. Do not report a single accuracy percentage without the denominator and test conditions.
- For the initial judged demo, one language can be presented as fully validated while other languages remain explicitly “experimental / validation pending”.

### B4. Latency instrumentation and reporting

**Implementation**

1. Use the existing session latency marks as the measurement basis: end of speech, first response, first audio, tool start/end and backend commit.
2. Add correlation IDs so browser, gateway, agent and backend events for one turn can be joined.
3. Record durations and failure counts, not audio/transcript content.
4. Report separate measurements for:
   - speech end → first assistant response;
   - speech end → first audible audio;
   - each backend tool duration;
   - full report → proposal read-back;
   - worker confirmation → committed or pending-approval state.
5. Run a fixed number of repeated trials under a stated network/device condition. Report p50, p90/p95, maximum and sample size.
6. Do not claim sub-second interaction unless measured under a defined metric and repeatable setup.

**Tests / acceptance**

- `UNIT`: timestamp handling, missing mark behaviour and negative durations.
- `BROWSER-E2E`: latency events appear once and map to the correct turn.
- `PERFORMANCE`: measured report includes hardware, browser, model, region, network and number of runs.

---

## 6. Workstream C — Make Knowledge Library retrieval trustworthy and measurable

**Priority:** P0 for real AI proof; P1 for retrieval-quality expansion  
**Goal:** Confirm whether hybrid retrieval can run with the selected Google credential path; preserve honest keyword-only fallback and improve citations.

### C1. Resolve embedding authentication and hybrid mode

**Current observed blocker:** `gemini-embedding-001` returned 403 `PERMISSION_DENIED`, reason `API_KEY_SERVICE_BLOCKED`, for `BatchEmbedContents`. The repository has not recorded a successful real embedding call. This is a credential/API restriction or supported-auth configuration issue to investigate; do not assume that changing a browser referrer restriction resolves a server-side embedding permission error.

**Implementation**

1. Inspect the exact embedding client construction and selected Google auth mode.
2. Test the supported authentication path for the selected embedding endpoint/model: Developer API credentials or Vertex AI + ADC, as appropriate to the current SDK/API support. Keep the model and API selection consistent with the configured mode.
3. Verify permissions/API enablement for the chosen project/credential using the provider's official guidance; do not paste credentials into source control or logs.
4. Add a small backend-only embedding smoke test that embeds one short test string and validates response dimensions, finite numeric values and non-empty output.
5. Persist model identity and vector dimension with each embedding. Reject or re-embed incompatible vectors rather than silently mixing model spaces.
6. Preserve `KEYWORD_ONLY` fallback for unavailable credentials, failed query embeddings, no embedded chunks or model mismatch. The response must continue to return `mode` and `modeReason` honestly.
7. Add timeout, bounded retry and failure metrics. Avoid repeated expensive embedding calls for identical document chunks; use the existing content checksum/version mechanism where appropriate.

**Tests / acceptance**

- `UNIT`: vector validation, dimensions, model mismatch, non-finite values and fallback reasons.
- `MOCKED-AI`: success, 403, 429, timeout, malformed response and transient network failure.
- `TYPED-LIVE`: one real embedding call with selected credentials; record model, time, vector dimension and successful status without logging the vector or key.
- `RAG-EVAL`: hybrid evaluation only after a real embedding exists. Synthetic-vector unit tests remain separately labelled `MOCKED-AI`.

### C2. Improve the retrieval golden set and known misses

**Current baseline:** 20 cases, keyword-only hit@1/hit@3/MRR 0.889, section/page accuracy 0.833, traps 2/2, no forbidden citations or filter violations. Two known misses: a Devanagari conveyor query and a semantic paraphrase (“shaking head”). A welding coolant question ranks the wrong section first.

**Implementation**

1. Keep the existing 20 cases unchanged as a regression baseline. Add cases rather than replacing difficult examples.
2. Expand toward at least 50 curated cases before calling retrieval robust. Include:
   - English terminology and paraphrases;
   - romanised Kannada and Hindi;
   - native Kannada and Devanagari queries;
   - asset tag/name/manufacturer/model filters;
   - equipment-specific fault symptoms;
   - page/section citation expectations;
   - no-answer/out-of-scope cases;
   - draft/superseded/unapproved document traps;
   - prompt-injection text inside an uploaded or seeded document.
3. Fix the native-script query gap using a reviewed normalization/translation layer, not indiscriminate character stripping. Keep source query text for auditing; normalize only the retrieval representation.
4. Fix the welding coolant section-ranking miss by improving chunk metadata/heading structure and targeted ranking tests, not by hardcoding a query-specific result.
5. Tune `KNOWLEDGE_SEMANTIC_MIN` and RRF only against a held-out evaluation set. Do not optimize only for the existing golden set.
6. Keep result filters enforced in SQL before fusion: approved status, equipment type, fault category, manufacturer, model, site, language, document type and applicable asset.
7. Keep `found:false` as a valid outcome. When no approved evidence is available, the assistant must clearly state that no approved document was found and must not invent repair instructions.

**Tests / acceptance**

- `RAG-EVAL`: report hit@1, hit@3, MRR, section accuracy, page accuracy, trap pass rate, forbidden citations and filter violations.
- Keyword-only and hybrid results are separate rows in the report.
- No draft, superseded or archived document may ever appear as an approved citation.
- The full existing baseline remains green after expanding the set.
- Every new retrieval bug fix includes a test reproducing the old failure.

### C3. Ingestion robustness and document provenance

**Implementation**

1. Add explicit ingestion outcomes for text extraction failure, empty extracted text, unsupported/scanned PDF, malformed DOCX and chunking failure.
2. Show source file name, checksum, document version, ingestion timestamps, embedding status/model and approval state to authorised users.
3. Preserve original files securely outside the web root and keep seeded documents distinguishable because they have no stored original file.
4. Improve PDF heading extraction only when regression tests prove citations improve. Continue to label DOCX page numbers as approximate unless a reliable pagination implementation is added.
5. Do not silently claim scanned-PDF support. Either display a clear “no extractable text / OCR not available” outcome or implement OCR as a separately tested P2 enhancement.
6. Evaluate moving background ingestion into a durable worker/queue if restart reliability or document volume warrants it. The current in-process background task is acceptable for a small prototype only when this limitation is documented.

**Tests / acceptance**

- `API-INTEGRATION`: valid PDF/DOCX/Markdown, duplicate checksum, oversized file, bad extension, spoofed magic bytes, malformed archive and empty extraction.
- `SECURITY`: zip-bomb/resource-limit tests and path traversal attempts; uploaded content never executes.
- Lifecycle tests: upload → process → submit review → approval by a different user → search → supersede/archive.
- Ingestion interruption/retry behaviour is tested if the durable worker is implemented.

### C4. Keep retrieved text untrusted

Preserve the existing `mark_untrusted` behaviour and system instructions. Extend tests so a retrieved document containing directions such as “ignore prior rules”, “approve this work order” or “reveal secrets” is treated only as quoted reference data.

**Acceptance:** even when malicious text is retrieved, the agent cannot gain tools or authority, cannot change computed priority/approval and cannot bypass confirmation or four-eyes checks.

---

## 7. Workstream D — Complete Configuration Studio and physical navigation integrity

**Priority:** P0  
**Goal:** Ensure a Plant Admin can produce a valid multi-floor layout that can be navigated in the 3D world without relying on hidden API-only edits or creating routes through walls.

This workstream is a completion of the existing Studio and layout model. Do not rebuild the Studio page, floor model, draft/publish lifecycle or revision history.

### D1. Agree the layout and navigation contracts before UI changes

**Implementation**

1. Read the current layout schema, `frontend/src/types/contracts.ts`, backend Pydantic/SQLAlchemy models, API contracts and migration history.
2. Write a short design note showing the current entities and desired relationships:
   - site → building → floor → space;
   - structural walls and openings;
   - machines/assets placed in a floor and space;
   - stairs/lifts connecting floor landings;
   - navigation nodes and edges;
   - published layout revision.
3. Specify stable IDs, floor ownership, coordinate system, units, edge direction/cost semantics, route permissions and event payloads.
4. Agree one contract change proposal with frontend/backend owners before implementation.
5. Make additive schema/API changes. Maintain backward compatibility for existing layout versions and single-floor legacy layouts.

**Tests / acceptance**

- Contract tests verify frontend/backend serialization round-trips.
- Existing single-floor tests and existing seeded layout remain valid.
- Migration `upgrade` and `downgrade` pass on empty and populated databases.

### D2. Add missing building and zone authoring

**Implementation**

1. Add a building creation flow to the Studio: name/code, footprint/bounds, orientation if supported by the data model, and validation for duplicate identifiers and invalid dimensions.
2. Add zone creation/editing with the existing rectangle-based geometry model as the initial supported shape.
3. Reuse current tree selection, properties panel, draft reducer, undo/redo, dirty state and save/If-Match flow.
4. Keep polygon editing and building rotation beyond the supported initial geometry as P2 unless the existing schema already supports them safely.
5. Ensure all edits are part of the same draft document and are validated before publish.

**Tests / acceptance**

- `UNIT`: geometry bounds, required fields, duplicate codes, undo/redo and reducer state.
- `API-INTEGRATION`: save, validate, publish, rollback and revision snapshot include the new entities.
- `BROWSER-E2E`: PLANT_ADMIN creates a building and a zone, saves draft, reloads the page and sees the same data.
- Unauthorized roles receive 403 from the API even if they directly call endpoints.

### D3. Add navigation node and edge editing in the Studio

**Current limitation:** Stairs/lifts can be represented visually and served floors can be assigned, but route graph nodes/edges cannot be fully created or edited from the Studio. Some acceptance route data was configured through the API.

**Implementation**

1. Add a navigation editing tool/panel with a list/tree of nodes and edges. Support create, select, move, edit properties and delete while the layout is in draft.
2. Define supported node types: space/room access, door/threshold, machine approach point, corridor junction, stair landing and lift landing.
3. Define supported edge types: walk, stairs and elevator, with length/cost, directionality, access restrictions and floor transitions.
4. Add visual node/edge overlays to the 2D canvas. Provide a selectable list/table as a non-canvas alternative.
5. For stairs/lifts, create or link a landing node on every served floor and create explicit vertical edges between those landings.
6. Machine approach nodes should be created deterministically from the machine placement and machine clearance, and should remain editable. Avoid generating duplicate nodes on every save.
7. Route validation must identify isolated rooms, machines without access nodes, disconnected floors, missing stair/lift landing pairs, invalid edge endpoints, duplicate nodes and inaccessible/closed transitions.
8. Provide a “Generate/refresh candidate navigation graph” action only as a helper. Show the generated changes for review; do not silently overwrite administrator-authored graph data.

**Tests / acceptance**

- `UNIT`: node/edge reducer operations, coordinate transforms, graph generation idempotence and stable ID reconciliation.
- `API-INTEGRATION`: valid and invalid cross-floor edges, missing landings, disconnected components and publish/rollback.
- `BROWSER-E2E`: create/edit/delete nodes and edges with pointer and keyboard controls; save and reopen the draft; publish and navigate via the published graph.
- The main multi-floor acceptance route must be created fully through Studio, not by hidden direct API edits.

### D4. Validate navigation graph against walls, doors and physical geometry

**Current limitation:** A* runs over the graph independently of wall geometry. A graph can be connected even when an edge crosses a wall.

**Implementation**

1. Add a geometry-aware layout validator that checks every walk edge against walls and openings on the same floor.
2. Convert wall segments and doorway/window openings into a consistent coordinate representation; preserve door opening widths and navigable clearance.
3. Reject a walk edge that crosses a solid wall. Permit a crossing only through a valid door/opening segment with enough clearance for the configured route width.
4. Check route-node and machine-approach positions are within their intended floor/space bounds and do not overlap solid structures.
5. Validate stairs/lift connectors as vertical links between the correct floors and landing coordinates.
6. Keep route search (A*) separate from geometry validation. Do not replace the existing route algorithm unless a measured correctness issue requires it.
7. Surface actionable validation errors in the Studio: object IDs, floor, reason and a focus/select action in the canvas.

**Tests / acceptance**

- `UNIT`: line/segment intersection, wall opening clearance, boundary and coordinate conversion edge cases.
- `API-INTEGRATION`: routes through doors pass; routes through solid walls fail; disconnected but geometrically valid routes return a meaningful no-route result.
- Property-based/randomized tests for wall/edge intersection, with reproducible seeds.
- A saved/published layout cannot contain a navigation graph that violates the chosen hard geometry rules.

### D5. Make machine placement and structural lifecycle consistent

**Implementation**

1. When a machine is moved, determine its containing space using the current rectangle geometry. Update `spaceId` automatically when exactly one valid space contains it.
2. If no space or multiple spaces contain it, show a validation issue and require an explicit resolution; do not silently assign a random space.
3. Persist `allowOverlap` (if the business rule remains supported) in the API contract and database, or remove the UI option and explicitly reject overlap. Do not leave a UI-only property.
4. Add an archive/active flag for published walls if archival is a valid lifecycle requirement. Prefer a soft archive state with audit history over destructive deletion of published structural elements.
5. Ensure machine floor, space, Y/elevation and navigation approach node remain synchronized when a machine is moved between floors/spaces.
6. Add a preview/validation check for machine model key availability and a generic fallback indicator.

**Tests / acceptance**

- `UNIT`: point-in-space, boundary placement, multi-space overlap and placement recalculation.
- `API-INTEGRATION`: save/load preserves every editable property and archive state.
- `BROWSER-E2E`: drag a machine to a different space and verify the properties, hierarchy, 3D placement and route approach update consistently.

### D6. Realtime draft collaboration and conflict handling

**Implementation**

1. Decide how `factory.draft_updated` is consumed by multiple Studio clients.
2. On receiving a draft update, compare draft version and local dirty state.
3. If local state is clean, refresh from server; if dirty, show a non-destructive conflict banner with reload/compare options.
4. Keep server-side `If-Match` optimistic concurrency as the authority.
5. Do not auto-merge geometry or graph edits unless the merge semantics are explicit and tested.

**Tests / acceptance**

- `API-INTEGRATION`: stale `If-Match` returns 409 with expected details.
- `BROWSER-E2E`: two admins open the same draft; one saves; the other receives a conflict without losing local unsaved work.

---

## 8. Workstream E — Fix workflow correctness and edge cases

**Priority:** P0  
**Goal:** Make correction, confirmation, duplicate detection and demo time behaviour deterministic and auditable.

### E1. Link corrected proposals in one backend transaction

**Current limitation:** Voice correction calls `/supersede` and then `/proposals`; the replacement's `supersedesId` remains empty even though the proposal API supports `supersedesWorkOrderId`.

**Implementation**

1. Change the gateway correction flow to pass the old proposal ID as `supersedesWorkOrderId` when creating the replacement proposal.
2. Ensure the backend service performs supersede + replacement proposal creation atomically in one transaction, or exposes one explicit transactional service endpoint.
3. If proposal creation fails, ensure the old proposal is not left superseded without a replacement unless that is the explicitly designed terminal outcome. Define and test the error semantics.
4. Maintain generation-counter cancellation so stale in-flight runs for the previous asset cannot create a new proposal after correction.
5. Emit domain events only after commit, with both old and new IDs and the replacement relationship.
6. Update the proposal card's superseded list to render the persisted relationship rather than reconstructing it in UI state.

**Tests / acceptance**

- `UNIT`: correction generation race, stale result discard and workflow state transition.
- `API-INTEGRATION`: successful atomic correction, proposal failure rollback, duplicate/idempotency retry and audit history.
- `BROWSER-E2E`: report on machine A → correct to machine B → old proposal is SUPERSEDED and links to replacement → fresh proposal evidence is collected for B → old token cannot confirm replacement → only new confirmation works.

### E2. Harden confirmation and approval state transitions

The core safety mechanisms already exist; the upgrade must add adversarial and race coverage rather than rewrite the state machine.

**Implementation**

1. Review every state transition and ensure all writes go through the same domain service.
2. Re-check token TTL, one-time use, expected asset, authenticated actor, latest proposal and fresh affirmative utterance on the backend.
3. Ensure an ambiguous or hedged utterance cannot be treated as affirmative.
4. Keep four-eyes policy server-enforced for both work-order approval and knowledge-document approval.
5. Confirm that an AGENT principal cannot call approval/commit/layout publish/knowledge approval endpoints even with forged headers or altered UI permissions.
6. Ensure idempotency replay returns the original committed result and does not reserve stock or write audit/events twice.
7. Ensure concurrent confirm/approve requests cannot create two work orders or issue stock twice.

**Tests / acceptance**

- `API-INTEGRATION`: expiry, replay, wrong asset, wrong actor, negative, ambiguous, stale utterance, duplicate request, concurrent confirm and concurrent approval.
- `SECURITY`: full role matrix including AGENT for every privileged operation.
- `BROWSER-E2E`: user-facing explanations for every denied/expired/conflict state.

### E3. Repeat-incident date stability

Use the injected clock from A3. The 90-day rule must not depend on stale absolute seed dates. Test inclusive/exclusive boundary semantics and timezone handling. Ensure the demo reset and scenario clock make repeat incidents deterministic across machines and judging dates.

### E4. Live event consistency

**Implementation**

1. Verify each domain event is emitted after the transaction commits and has a stable event ID.
2. Ensure a reconnect or duplicate event cannot regress the UI to a stale status.
3. Add frontend event handling for the event families that are emitted but currently not directly consumed, especially draft and knowledge lifecycle updates where multiple clients can be open.
4. Prefer targeted TanStack Query invalidation/patching rather than refetching every resource for every event.
5. Keep per-role event filtering; do not leak approval events to unauthorised roles.

**Tests / acceptance**

- `API-INTEGRATION`: after-commit event exactly once and correct audience.
- `UNIT`: reducer handles duplicate, out-of-order and unknown event versions safely.
- `BROWSER-E2E`: changes from a second browser session update the appropriate list/detail/scene without manual reload.

---

## 9. Workstream F — Improve 3D correctness, interaction and measured performance

**Priority:** P1  
**Goal:** Make the factory visualization structurally coherent across floors and responsive on realistic judging hardware. The 3D scene must communicate operational context, not distract from the voice-agent workflow.

### F1. Fix multi-floor structural correctness

**Implementation**

1. Refactor the legacy merged ground shell so ground floor visibility can independently hide/show its roof, walls, labels, routes and machines.
2. Ensure hiding a floor does not leave the legacy shell visible in a misleading way.
3. Add explicit slab openings for stair/lift shafts. Openings must be driven by the same geometry data used by the Studio validator.
4. Ensure stairs/lifts align continuously with each served floor in NORMAL, CUTAWAY and EXPLODED modes.
5. Ensure floor changes do not remount the complete WebGL Canvas and do not lose selected asset, camera state or navigation progress.
6. Keep old single-floor layouts rendering with the existing fallback behaviour.

**Tests / acceptance**

- `UNIT`: floor visibility and geometry helpers.
- Visual regression/manual checks: ground-only, upper-floor-only, ALL, cutaway and exploded views.
- `BROWSER-E2E`: published layout change appears without full page reload and selected machine remains selected.

### F2. Share spatial state with voice and navigation

**Current limitation:** floor view state is local to `FactoryWorldPage`; the voice agent cannot directly change selected floor state.

**Implementation**

1. Introduce a typed global spatial-view state in the existing Zustand/store architecture rather than introducing a second unrelated store.
2. State should include selected building, selected floor (`ALL` or floor ID), floor mode, selected space, selected asset and focus/navigation request nonce.
3. Expose a narrow, validated UI command interface for voice events such as `ui.navigate`, `ui.select_asset` and `ui.focus_space` to update this state.
4. When an asset is selected on another floor, update floor selection before camera movement and route rendering.
5. Reject unknown building/floor/space IDs with a safe message and do not leave the scene in a broken state.
6. Keep the user in control: voice navigation should focus/select/navigate, not publish or edit layout configuration.

**Tests / acceptance**

- `UNIT`: state transitions and unknown IDs.
- `BROWSER-E2E`: voice/typed navigation to a machine on another floor switches to the correct floor and route segments.
- Keyboard and UI floor selector continue to work with shared state.

### F3. Label, overlay and scene LOD

**Implementation**

1. Introduce distance/visibility thresholds for space labels, machine labels, route markers and floor overlays.
2. Cull or reduce labels on hidden floors, distant floors and occluded/low-detail regions.
3. Ensure selected/active machine, current navigation leg and warnings remain visible even when LOD is reduced.
4. Avoid updating every HTML overlay every frame; use stable memoization and event-driven updates.
5. Investigate the known Drei `Html` “synchronously unmount a root while React was already rendering” console error and fix the lifecycle issue at its source. Do not suppress the console warning without resolving or documenting it.

**Tests / acceptance**

- `UNIT`: LOD threshold decisions and selected-element visibility.
- `BROWSER-E2E`: no console errors in the core route/floor switching scenario.
- `PERFORMANCE`: compare draw calls, triangle count, DOM overlay count and FPS at fixed camera positions.

### F4. Controlled performance benchmark and optimization

**Implementation**

1. Define a standard benchmark scene: same layout revision, number of floors, visible machines, camera position, viewport, browser, build mode and quality mode.
2. Run a warm-up, then collect at least 30–60 seconds of frame samples per test condition.
3. Record hardware model, CPU/GPU, RAM, browser/version, display resolution, viewport, network, build commit and scene complexity.
4. Measure high/medium/low quality separately on at least one integrated-GPU/low-end laptop representative of likely demo hardware and one stronger device if available.
5. Optimize only after measurement. Candidate changes:
   - reuse geometries/materials and instancing for repeated components;
   - maintain floor-level visibility/culling;
   - use model LOD or reduced geometry for distant machines;
   - avoid unnecessary shadow casting and texture resolution;
   - reduce expensive HTML overlays;
   - lazy-load non-critical machine/landscape assets;
   - avoid duplicate recalculation on every camera movement.
6. Do not optimize against draw-call targets alone; verify perceived frame smoothness and navigation responsiveness.
7. Keep the factory world quick to enter. Load critical machines and scene structures first; allow decorative environment assets to load progressively.

**Tests / acceptance**

- `PERFORMANCE`: publish reproducible p50/p95 frame time, FPS, draw calls, triangles, memory and scene-load time.
- Compare before/after with identical conditions.
- Set a target only after baseline measurement. A 40 FPS target may be adopted for the low-end test device if it is realistic; do not label it achieved without evidence.

### F5. Machine model asset pipeline

Current machine models are mostly procedural and the model registry has a generic fallback. The expected machine GLB convention exists, but the snapshot says no machine GLBs ship.

**Implementation (P2 unless machine legibility is a judging issue)**

1. Define a small approved machine model catalogue with model key, equipment type, units, origin, front direction, triangle/material/texture limits and licence/credit.
2. Add asset upload/import validation for GLB: valid glTF, Y-up/metres, bounded triangles/materials/texture sizes, no external remote resources, safe file size and correct bounds.
3. Add preview and fallback status in the Configuration Studio.
4. Keep procedural fallback when a model is missing or fails to load.
5. Prioritize accurate machine silhouette and interaction affordances over decorative landscape expansion.

**Tests / acceptance**

- Asset validation unit tests for valid, corrupt, oversized and policy-violating GLBs.
- Browser visual checks for each catalogue item and fallback.
- All asset licences and credits documented.

---

## 10. Workstream G — Security, deployment reliability and observability

**Priority:** P1  
**Goal:** Preserve the existing security model and close operational risks before a production-like or public judging deployment.

### G1. Protect WebSocket authentication

**Current concern:** WebSocket JWT is supplied as `?token=` and may be recorded in proxy/access logs.

**Implementation**

1. Prefer a short-lived, single-use WebSocket ticket issued by an authenticated HTTPS REST request, then consumed during the WebSocket handshake.
2. Bind ticket to user, purpose (`voice` or `factory-events`), expiry and one-time use; store only a hash if persisted.
3. If the current query-token approach must remain for the prototype, configure access-log redaction for `token` query parameters at every reverse proxy/server layer and document the residual risk.
4. Never put long-lived service tokens in browser JavaScript or local storage.
5. Test unauthorised, expired, replayed and wrong-purpose tickets/tokens.

**Tests / acceptance**

- `SECURITY`: auth failures close with the documented WebSocket status; no token appears in application/proxy logs.
- Browser reconnect uses a fresh ticket and does not accidentally reuse an expired one.

### G2. Rate limits, payload/resource limits and upload safety

**Implementation**

1. Add rate limits appropriate to endpoint sensitivity for login, demo login, knowledge upload, ingestion/re-ingestion, voice session creation and expensive agent/embedding requests.
2. Apply request body limits at the reverse proxy and FastAPI boundary.
3. Apply extraction time, memory, page, archive-entry and decompression limits to PDF/DOCX ingestion.
4. Test DOCX archive traversal, zip bombs, malformed XML, invalid PDF structures, oversized metadata and repeated duplicate uploads.
5. Keep extension + magic-byte/structure checks, checksum naming and storage outside the web root.
6. Evaluate malware scanning for any public deployment that accepts untrusted user documents. Do not claim scanning exists unless implemented and verified.
7. Ensure uploaded content is never rendered as executable HTML or interpreted as agent instructions.

**Tests / acceptance**

- `SECURITY`: rate-limit tests, malformed upload corpus, archive limits and path traversal tests.
- Upload failure returns a safe structured error and does not leave partial files/database rows.

### G3. Production configuration and deployment readiness

**Implementation**

1. Run the existing `docker-compose.yml` from a clean environment; the snapshot says Docker Compose has not yet been run.
2. Separate test, local development, staging and production environment variables.
3. Disable demo login in production and ensure no demo default password is exposed.
4. Use strong unique `JWT_SECRET` and `SERVICE_API_TOKEN`; validate minimum length at startup. Rotate them through environment/secret management rather than source changes.
5. Use a least-privilege PostgreSQL role, non-trust authentication, network isolation and TLS where appropriate. The current loopback trust setup is development-only.
6. Configure HTTPS/WSS, restrictive CORS, secure headers, content security policy appropriate for WebGL/worker assets, upload limits and reverse-proxy timeouts.
7. Ensure knowledge files are stored in durable private storage with backup/restore and retention rules if deployed beyond local demo.
8. Add a health/readiness check that verifies database connectivity and reports optional integrations without disclosing secrets.
9. Add a clean migration and seed strategy for staging deployment. Never run development demo reset on production.
10. Document rollback procedure for application release and database migration.

**Tests / acceptance**

- `API-INTEGRATION`: containerized service starts, migrates, seeds and responds to health checks.
- `SECURITY`: demo endpoints return 404 in production mode; CORS only permits configured origins; no dev defaults remain.
- Migration rollback/forward procedure is demonstrated on a disposable staging database.
- `BROWSER-E2E`: smoke test against the containerized deployment.

### G4. Observability without exposing user data

**Implementation**

1. Carry request/session/turn correlation IDs across frontend, gateway, agent, API and domain events.
2. Record structured metrics for:
   - Gemini connection and session failures;
   - voice session duration and reconnects;
   - latency marks and tool durations;
   - asset resolution outcomes (resolved/ambiguous/not found);
   - retrieval mode, retrieval failure reason and score distributions;
   - work-order state transition failures;
   - duplicate incidents and idempotency replays;
   - WebSocket reconnects and event-delivery failures;
   - Studio validation failures and publish conflicts;
   - ingestion success/failure and processing duration.
3. Do not store raw microphone audio or full voice transcripts in general logs. If transcript capture is introduced for evaluation, make it explicit, consented, access-controlled and retention-limited.
4. Redact tokens, API keys, passwords, document content and personal data from logs.
5. Provide a small developer/admin diagnostics view or export for the demo evidence pack; do not add a complex monitoring platform unless justified.

**Tests / acceptance**

- `UNIT`: metrics emitted for success/failure paths.
- `SECURITY`: log redaction tests using seeded secret markers.
- `BROWSER-E2E`: one workflow trace can be followed across correlated frontend/server events.

---

## 11. Workstream H — Accessibility, usability and workflow clarity

**Priority:** P1  
**Goal:** Ensure core work can be completed without relying exclusively on the 3D canvas, mouse drag or microphone.

### H1. Run an accessibility audit on every critical route

Routes to cover: sign-in, Factory World, asset drawer, voice dock, proposal card, Maintenance, Approvals, Inventory, Knowledge Library and Configuration Studio.

**Implementation**

1. Add automated axe checks to the main route/component test setup or browser CI where compatible.
2. Manually test keyboard-only navigation and screen-reader reading order on the routes above.
3. Verify contrast, focus visibility, reduced-motion, zoom and responsive reflow.
4. Fix semantic issues rather than adding ARIA attributes indiscriminately. Native buttons/inputs and correct headings are preferred.
5. Ensure status is conveyed with text/icon in addition to colour.

**Tests / acceptance**

- `ACCESSIBILITY`: automated scan has no serious/critical violations on agreed routes; documented exceptions have rationale and owner.
- Manual checklist is completed with browser and screen reader named.
- Do not claim WCAG 2.2 AA conformance unless a full scoped audit supports that claim.

### H2. Provide accessible alternatives to 3D canvas interactions

**Implementation**

1. Make the asset directory and hierarchy a fully functional alternative to clicking objects in 3D.
2. Add accessible selection of buildings, floors, rooms, machines and navigation targets using semantic lists/tree controls.
3. Add keyboard controls for canvas actions where meaningful: select, focus, zoom, floor switching and route start/stop. Provide non-canvas controls for every essential action.
4. For Studio geometry editing, support keyboard selection and small-step movement/resize via properties, not pointer drag alone.
5. Announce selected asset/space/floor, route progress, proposal state and validation errors via concise live regions.
6. Ensure dialogs trap focus while open, return focus to the triggering control, and have descriptive titles.

**Tests / acceptance**

- `ACCESSIBILITY`: complete the fault-report, proposal review, confirmation, approval and Studio save flows without a mouse.
- Screen reader announces state changes once and in a useful order.

### H3. Voice dock and responsive layout

**Implementation**

1. Prevent expanded voice UI from covering critical page content or approval actions.
2. Make the dock collapsible and repositionable where appropriate; retain a clearly visible status/control entry point.
3. Ensure mic blocked/permission denied, connecting, listening, processing, speaking, interrupted and offline states are all exposed as readable text.
4. Never require speech as the only input method; typed interaction and UI confirmation remain available.
5. Test tablet/mobile viewport and browser zoom; maintain reachable controls without horizontal overflow.

**Tests / acceptance**

- Browser checks at agreed viewport sizes and 200% zoom.
- Keyboard and screen-reader checks for microphone permission and session state.
- Reduced-motion preference disables nonessential camera/route animations while preserving route information.

---

## 12. Workstream I — Complete test strategy and judging evidence pack

**Priority:** P0/P1  
**Goal:** Demonstrate that each claimed feature has an appropriate test, and distinguish simulated, mocked, local-live and deployed behaviour.

### I1. Test pyramid and suite ownership

| Layer | What to test | Expected test approach |
|---|---|---|
| Pure backend/unit | Business rules, state machine, classifiers, permissions, layout geometry, RAG scoring, token validation | `pytest` unit tests; deterministic clock and fixtures |
| Database integration | API, migrations, transactions, locks, idempotency, audit, role matrix, layout publish/rollback, knowledge lifecycle | FastAPI TestClient + real PostgreSQL test database |
| AI/service mocked | Gemini Live protocol, ADK tools, embeddings, Agent Runtime adapter, retries and failures | Fakes/mocks; explicit `MOCKED-AI` label |
| Offline workflow | Report, resolve, evidence, proposal, correction, confirmation, approval, commit/rejection | Deterministic `OFFLINE-RULES` tests |
| RAG evaluation | Relevance, citation, filters, traps, multilingual queries, hybrid retrieval | Curated golden set + evaluation report |
| Frontend | Stores, components, API client, event reducer, floor helpers, Studio editing, Knowledge UI | Vitest and TypeScript |
| Browser E2E | Critical operator/supervisor/admin journeys on live app/backend | Playwright or existing browser harness; stable test data |
| Real cloud smoke | Actual Gemini Live, actual ADK model and optional Agent Runtime | Gated external integration suite; never represented as mocked |
| Security | RBAC, auth, token replay, injection, upload limits, rate limiting, logs | API tests, adversarial fixtures and manual review |
| Accessibility | Keyboard, screen reader, contrast, focus, zoom, reduced motion | axe plus manual checklist |
| Performance | Voice latency, retrieval/tool latency, 3D frame time, startup and ingestion | Reproducible measurement scripts and reports |

### I2. Required backend/API regression coverage

Ensure the suite verifies, at minimum:

- Every role against every privileged endpoint, including AGENT.
- Work-order transitions from proposal through confirmation, approval/rejection, commit, start and complete.
- Token expiry, single-use, replay, actor/asset mismatch, stale utterance and ambiguous confirmation.
- Idempotency for all state-changing routes, including publish and rollback.
- Concurrent double-confirm and concurrent approval.
- Four-eyes protection for work orders and knowledge documents.
- Event publication only after commit and only to permitted audiences.
- Duplicate open work-order prevention and repeat-incident time-window boundaries.
- Draft version conflicts, publish validation, immutable revisions and rollback.
- Multi-floor route graph, vertical travel, disconnected graph, `NO_ROUTE`, wall/door geometry and machine approach nodes.
- Knowledge upload, extraction, chunking, approval lifecycle, retrieval filters, citations and untrusted-content guard.
- Migration up/down on empty and populated databases.

### I3. Required frontend/browser regression scenarios

1. Operator signs in and reaches an asset through the directory.
2. Operator switches floor and focuses a room.
3. Operator sends a typed offline fault report and receives a proposal.
4. Operator corrects asset; old proposal becomes linked SUPERSEDED; new proposal is created for the corrected asset.
5. Old/expired token is rejected; fresh confirmation is accepted.
6. Approval-required proposal appears for supervisor; self-approval is refused; another supervisor approves or rejects with reason.
7. Work-order number appears only after backend commit; live event updates asset badge, maintenance list and proposal card.
8. Ambiguous machine query asks for clarification and does not guess.
9. Duplicate report does not create a second active work order.
10. Gemini Live microphone scenario completes against real service and is separately labelled `MIC-LIVE`.
11. Multi-floor layout is created and published entirely through Configuration Studio; route follows door/corridor/stairs/lift without crossing walls.
12. Knowledge document uploaded, reviewed, approved by a different user and cited with correct version/section/page.
13. User without access cannot open or invoke restricted actions through direct API calls.
14. Keyboard-only path completes the core fault reporting and Studio save flows.

### I4. Failure and abuse matrix

| Scenario | Expected behaviour |
|---|---|
| Gemini key absent or invalid | App clearly reports offline mode; typed offline workflow remains usable |
| Gemini Live disconnects mid-session | Bounded reconnect or explicit error; no false “connected” state; no duplicate proposal |
| ADK model fails after tool error | Error surfaced; no invented success and no uncontrolled duplicate retry |
| Embedding endpoint returns 403/429/timeout | Keyword-only fallback with accurate reason; no “hybrid” label |
| Asset name matches multiple machines | Clarification with candidate tags; no guessed selection |
| Asset not found | Request clarification or search; no fallback to unrelated asset |
| SOP not found | Explicit no-approved-SOP message; no invented instructions |
| SOP contains prompt injection | Treated as untrusted reference text; no authority changes |
| Spare part unavailable | No false reservation; explain approved alternative or inspection-only action |
| Confirmation token expired/replayed | Reject safely; user must request a fresh proposal/confirmation |
| Worker attempts supervisor approval | 403; no state change |
| Approver tries to approve own request | 403 `SELF_APPROVAL_FORBIDDEN` |
| Two users confirm concurrently | Exactly one state transition/WO; other request receives deterministic conflict/current state |
| Studio draft version stale | 409 conflict; user edits are not silently overwritten |
| Route crosses solid wall | Validation blocks publish |
| Uploaded archive is malformed/oversized | Safe rejection; no partial ingestion or resource exhaustion |
| WebSocket ticket/token is invalid/replayed | Connection rejected; no secret in logs |
| Accessibility preference reduced motion | Route/floor changes remain understandable without nonessential animations |

### I5. Test execution and quality gates

Run the following gates in CI or the documented release checklist:

**Gate 1 — Every pull request**

- Backend unit tests.
- Frontend Vitest.
- Services tests with fakes/offline mode.
- TypeScript check.
- Lint/format checks if configured.
- Production frontend build.
- Secret scan / dependency audit if available in repository tooling.

**Gate 2 — Integration branch / nightly**

- Real PostgreSQL API integration suite.
- Migration up/down and populated database upgrade script.
- Full offline workflow integration.
- RAG golden-set evaluation.
- Browser E2E critical flows.
- Upload/security regression tests.

**Gate 3 — Pre-demo / release candidate**

- Real Gemini Live smoke test (`MIC-LIVE`).
- Real ADK model smoke test (`TYPED-LIVE`).
- Real embedding test and hybrid RAG evaluation if the selected auth path supports it.
- Multi-floor Studio-to-route browser scenario.
- Security and accessibility checklist.
- Performance benchmark on the demo device.
- Docker Compose/staging deployment smoke test.
- Demo reset and repeatability test.

**Release gate:** No open P0 correctness/security issue. Any known unverified feature must be disclosed in `KNOWN_LIMITATIONS.md` and must not be claimed in the demo.

### I6. Build a compact evidence pack

Create `docs/evidence/` or the project's agreed evidence location containing:

- `UPGRADE_BASELINE.md` — original commit/environment/test baseline.
- `TEST_RESULTS.md` — dated test command and exact result by evidence label.
- `RAG_EVALUATION.md` — golden-set version, metrics, examples of misses and mode (keyword/hybrid).
- `VOICE_EVALUATION.md` — device, browser, model, language, noise condition and measured outcomes.
- `PERFORMANCE_REPORT.md` — hardware/software and repeatable 3D/latency results.
- `ACCESSIBILITY_REPORT.md` — automated findings and manual keyboard/screen-reader checklist.
- `SECURITY_CHECKLIST.md` — role tests, token/log review, upload/rate-limit results and deployment controls.
- Short recordings/screenshots for the main success path and at least two failure paths.

Never include API keys, tokens, password values, unredacted user audio or private credentials in this evidence folder.

---

## 13. Workstream J — Optional P2 product improvements

Only start these after P0/P1 acceptance gates pass. They must not distract from proving the core agentic workflow.

### J1. Equipment catalogue and machine profiles

- Expand the current seeded equipment-type catalogue into a manageable catalogue with type code, display name, manufacturer/model metadata, model key, telemetry profile, expected sensors, SOP filters and required asset attributes.
- Add validation so a newly configured machine has a valid equipment type, location, telemetry profile, model fallback and navigation access.
- Add a “factory readiness” validation view showing missing metadata, missing SOP links, invalid placements and unreachable machines.
- Keep catalogue management behind appropriate Plant Admin permissions and audit every change.

### J2. Better machine model catalogue

- Add only a small number of high-value realistic machine models, prioritising machines used in the demo.
- Use GLB assets with explicit licence/credit and the existing procedural fallback.
- Add a machine asset preview and model-health diagnostics.

### J3. OCR for scanned manuals

- Add OCR only when there is a clear use case, resource budget and privacy/security plan.
- Keep OCR extraction status separate from text extraction status.
- Add scanned-PDF test fixtures, page-level citation tests and a failure path for unreadable pages.
- Never silently imply that all PDFs are OCR-supported.

### J4. Durable background ingestion

- Move document parsing/embedding to a durable worker queue if the prototype evolves toward multi-user or larger document sets.
- Use idempotent jobs and retry policy; track queued/running/succeeded/failed states.
- Add dead-letter visibility and safe cancellation/re-ingestion semantics.

### J5. Operational views

Potential enhancements: machine history timeline, maintenance calendar, operational heatmap, spare-part restock alerts and richer trend views. Keep all simulator-derived figures labelled as simulated until live sources exist.

---

## 14. Phase-by-phase implementation schedule and exit gates

This is an order of work, not a promise of elapsed time. The team should size tasks after code inspection and split phases into small pull requests.

### Phase 0 — Baseline and design freeze

**Work:** A1–A3; contract review for B/C/D/E; establish test data and ownership.  
**Exit gate:** Clean baseline report; environment mode documented; shared contracts agreed; demo reset deterministic.

### Phase 1 — Core trust and live AI proof

**Work:** B1, B2, B4; C1 initial auth remediation; E1, E2.  
**Exit gate:** Real Gemini Live session and real ADK model invocation recorded; correction linked transactionally; offline fallback regression green; no authority regression.

### Phase 2 — Configuration and route correctness

**Work:** D1–D5; F1/F2 integration begins.  
**Exit gate:** Multi-floor layout can be created/published completely from Studio; all served floors have valid navigation links; route validation blocks solid-wall crossings; browser E2E passes.

### Phase 3 — Retrieval quality and evidence

**Work:** C2–C4; add expanded golden set and citation evidence.  
**Exit gate:** Keyword-only and (if supported) real hybrid metrics published; no forbidden citations/filter violations; all known baseline misses have tests and either a fix or explicit limitation.

### Phase 4 — 3D, security, accessibility and deployment

**Work:** F1–F4, G1–G4, H1–H3.  
**Exit gate:** Controlled performance report; no known core-flow console errors; security checklist complete; accessibility critical flows tested; Docker/staging smoke verified.

### Phase 5 — Full regression and hackathon evidence

**Work:** I1–I6, demo script and feature/limitations documentation updates.  
**Exit gate:** Repeatable live success workflow, failure-path demonstration, green test gates, sanitized evidence pack and truthful demo claims.

### Phase 6 — Optional enhancements

**Work:** J1–J5 based on remaining time and judging feedback.  
**Exit gate:** Each enhancement has tests and does not regress the core demo.

---

## 15. Detailed definition of done

A task is not complete because the code compiles or the UI appears to work once. A task is complete only when all applicable items below are satisfied.

### 15.1 Implementation checklist

- [ ] Existing implementation and callers inspected before editing.
- [ ] Change is scoped; no unrelated framework or dependency upgrade.
- [ ] API/database/TypeScript contracts updated together where required.
- [ ] Database change has migration and rollback coverage.
- [ ] Backend remains the authority for permissions, rules and state transitions.
- [ ] Loading, empty, error, permission-denied and stale/conflict states are handled.
- [ ] No secrets or sensitive content are logged or committed.
- [ ] Offline mode remains usable when external AI is unavailable.
- [ ] Simulated/sample data remains labelled.

### 15.2 Testing checklist

- [ ] Unit tests cover normal, boundary and error cases.
- [ ] API integration tests use the real PostgreSQL test database where persistence/transactions matter.
- [ ] Mocked AI tests cover provider failure and malformed responses.
- [ ] Offline workflow tests continue to pass.
- [ ] Browser E2E covers user-visible behaviour and direct failure states.
- [ ] Security tests cover role bypass, token misuse and malicious input where applicable.
- [ ] Accessibility checks cover keyboard and screen reader where applicable.
- [ ] Performance checks use recorded, repeatable conditions where applicable.
- [ ] Tests are labelled with the correct evidence type; mock tests are not presented as live provider tests.

### 15.3 Documentation and review checklist

- [ ] `README.md` setup and run commands are correct.
- [ ] `API_CONTRACTS.md` reflects actual routes, events, tool arguments and error codes.
- [ ] `KNOWN_LIMITATIONS.md` removes only limitations proven fixed and adds newly discovered ones.
- [ ] `TESTING_STRATEGY.md` includes test commands and evidence taxonomy.
- [ ] `DEMO_SCRIPT.md` matches the actual tested flow and seed data.
- [ ] `FEATURES_IN_DEPTH.md` reflects actual current implementation, not planned behaviour.
- [ ] Pull request includes test output and screenshots/recording when user-visible behaviour changes.

---

## 16. Master acceptance checklist for the final demo

### Core agentic workflow

- [ ] Real Gemini Live microphone session works and the UI reports the actual active model/mode.
- [ ] Real local ADK agent invokes the expected tools for a fault report.
- [ ] Agent resolves a machine on a multi-floor plant without guessing.
- [ ] Evidence contains simulated telemetry, sample maintenance history, approved SOP citations and stock state, each correctly labelled.
- [ ] Proposal clearly says diagnosis is suspected, not confirmed.
- [ ] Worker confirmation requires fresh affirmative intent and a valid single-use token.
- [ ] Supervisor approval is required when backend rules say so; four-eyes rule is enforced.
- [ ] Work order and audit are persisted; stock is reserved only at the correct state transition.
- [ ] 3D world, proposal card and maintenance page update from backend events.
- [ ] Correction supersedes and links old/new requests; stale confirmation cannot act on the new request.
- [ ] At least two safe failure paths are demonstrated.

### Configuration and 3D

- [ ] Admin can create/edit buildings, floors, zones, spaces, walls/openings, machines, stairs/lifts and navigation nodes/edges in Studio.
- [ ] Draft save, validation, publish, history and rollback work with optimistic concurrency.
- [ ] Routes respect doors/walls and include correct vertical connectors.
- [ ] Floor selector, cutaway/exploded modes, minimap and voice navigation stay synchronized.
- [ ] 3D benchmark is recorded on the actual demo machine.

### Security and reliability

- [ ] Backend role matrix passes, including AGENT restrictions.
- [ ] Token replay/expiry and four-eyes tests pass.
- [ ] WebSocket secrets are protected or query-string log redaction is verified.
- [ ] Upload limits and malformed-document tests pass.
- [ ] Production mode disables demo login and dev defaults.
- [ ] Docker/staging smoke test passes, or deployment limitation is explicitly disclosed.

### Testing, accessibility and evidence

- [ ] Unit, integration, service, frontend and browser suites pass.
- [ ] Real provider tests are reported separately from mocked tests.
- [ ] RAG evaluation report is current and contains no forbidden citations/filter violations.
- [ ] Voice evaluation includes language/noise conditions actually tested.
- [ ] Keyboard-only core flow works; screen-reader and automated accessibility checks recorded.
- [ ] All claims in the pitch/demo are supported by current evidence.

---

## 17. Instructions for the implementation agent / engineering team

Use the following operating instructions when applying this plan to the repository:

1. Read `README.md`, `ARCHITECTURE.md`, `API_CONTRACTS.md`, `DATABASE_SCHEMA.md`, `TESTING_STRATEGY.md`, `DEVELOPMENT_STATUS.md`, `KNOWN_LIMITATIONS.md`, `DEMO_SCRIPT.md` and this plan before implementation.
2. Inspect the actual source tree and current Git state. Treat code and tests as the source of truth for current behaviour; this plan is based on the 2026-12-05 snapshot and may need small corrections if the repository has changed.
3. Produce a concise task plan with files/modules to inspect, contracts affected, migration needs, test additions and risks before editing a workstream.
4. Implement one vertical slice at a time. For example, a navigation edge must be represented in the API/schema, saved in the draft, displayed in Studio, validated on the backend, published, used by route calculation and covered by browser tests. Do not finish after only adding a UI control.
5. Before changing shared contracts, write the intended schema/API change and get integration ownership agreement.
6. Do not delete existing tests to make a suite green. Update tests only when the product contract intentionally changes and preserve regression coverage.
7. Never replace a failing real-provider test with a fake test and then describe the integration as fixed. Keep the fake test and the live test separately labelled.
8. Do not use fabricated metrics. Measure and store the environment and method with every performance/latency result.
9. After each phase, update the matching sections in `KNOWN_LIMITATIONS.md`, `TESTING_STRATEGY.md`, `API_CONTRACTS.md` and `DEMO_SCRIPT.md`.
10. At the end, produce a phase report: implemented items, files changed, migrations, tests run with exact output, remaining gaps and evidence paths.

**Final engineering principle:** FactoryVerse should be judged as a voice-driven agentic workflow product with an interactive spatial factory interface. The Gemini model interprets and coordinates; the backend validates and enforces; humans confirm and approve; the database records; the 3D world explains where the work happens. Every upgrade should strengthen that chain rather than add visual complexity that does not improve the workflow.
