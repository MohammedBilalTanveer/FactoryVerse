# FactoryVerse 3D — Known Limitations (as of 2026-12-05)

Categories: what was **verified**, what is **simulated**, what is **built but not run**, and the **known gaps**. Test types are labelled UNIT, API-INTEGRATION (real PostgreSQL), MOCKED-AI, OFFLINE-RULES, BROWSER-E2E; results are never merged across types. The full description of the system is in `FEATURES_IN_DEPTH.md`.

## Built but not run (needs credentials or hardware not present on the dev machine)
| Capability | State |
|---|---|
| Gemini Live voice (MIC-LIVE / TYPED-LIVE) | Gateway written against google-genai 2.34 and checked with a fake Live session only. A Gemini key is present in `.env` but no real Live session or ADK model run has been done; the UI shows the mode that is actually running (offline rules, no LLM, unless Live is configured and reachable). `.env` also defines `GOOGLE_GENAI_USE_VERTEXAI` twice (the last value wins, `true`); clean that up before a live run. |
| Local ADK agent with a real model | `root_agent` constructs; never executed against a model. |
| Agent Runtime deployment | `infra/agent-runtime/deploy.py` dry-run only. **Not deployed.** Needs a GCP project, staging bucket, IAM and a public backend URL (`FACTORYVERSE_PUBLIC_API_URL`). |
| HYBRID retrieval (Gemini embeddings) | The live evaluation **failed**: every embedding call returns `403 PERMISSION_DENIED` / `API_KEY_SERVICE_BLOCKED` (the key's API restrictions block `BatchEmbedContents`). No hybrid score exists, `KNOWLEDGE_SEMANTIC_MIN` (0.75) was never tuned, and all retrieval is `KEYWORD_ONLY` with an honest `modeReason`. Hybrid logic is covered only with synthetic vectors. To finish: use a key or Vertex credentials that allow embeddings and run `RUN_LIVE_GEMINI=1 pytest backend/tests/rag/test_live_hybrid_eval.py -s`. |
| Kannada-English / Hindi-English voice | Only the offline keyword classifier, the confirmation lexicon and machine aliases (typed text) are tested. Not validated with Gemini Live; the UI labels it "validation pending". Native-script Kannada/Hindi problem words are not translated for keyword retrieval (only transliterated words are). |
| Voice navigation to a machine on another floor | The alias resolution (`/api/assets/resolve`) and the guided route from the UI are tested; the voice path was not run live. |
| Latency / noise measurements | None recorded: they require live audio. No latency figure may be claimed. |
| Docker Compose | Written; not run (Docker daemon was off). |
| Blender GLB pipeline | Blender 5.3 portable runs `blender/scripts/build_env_assets.py` to generate the outdoor vegetation and rock GLBs. Machines and buildings are procedural Three.js geometry; a `public/assets/models/<modelKey>.glb` replaces a machine automatically (none are shipped). |

## Simulated
- All telemetry (deterministic simulator, seed 20261204, `source: SIMULATED`) and analytics trends.
- Maintenance history, spare parts and SOP documents are sample data written for the prototype, not manufacturer procedures.
- The worker's position is the camera position; there is no indoor positioning.

## Verified (2026-12-05, integrated tree)
- Backend pytest **154 passed, 1 skipped** (the skip is the live Gemini evaluation): API-INTEGRATION against real PostgreSQL 17, including migrations up/down, the RBAC matrix for every layout-admin route across all roles, all validation rule codes, multi-floor A*, publish/rollback, the knowledge upload and lifecycle API.
- Voice/agent pytest **67 passed** (UNIT, MOCKED-AI, OFFLINE-RULES). Frontend vitest **153 passed**; `tsc -b --noEmit` clean; production build OK.
- Populated-database upgrade `0001 -> 0003` and back preserved every business table (fingerprints identical).
- Keyword retrieval golden set (20 cases): hit@1 = hit@3 = MRR 0.889, section and page accuracy 0.833, traps 2/2, 0 forbidden citations, 0 filter violations. Misses: the Hindi-mix conveyor query and the paraphrase "shaking head" (both need semantic search).
- BROWSER-E2E (offline rules, typed input): report "CNC Milling Centre A alli vibration jaasti ide" -> guided navigation and proposal MR-000001 (SOP-CNC-014 v3.2) -> correction to the hydraulic press -> MR-000001 SUPERSEDED, MR-000002 for HYD-P01 -> "yes, submit it" -> supervisor approval -> WO-2026-000001; a separate request MR-000003 rejected (no work-order number).
- Multi-floor acceptance (dev server): admin.vikram published revision 2 (First Floor, Testing Room, CNC-C03) through the API, an operator's publish was refused with 403, the route visits ground floor -> Stair A -> First Floor, and guided navigation was shown in the browser. admin.vikram also created a draft in the `/configuration` page in a browser.

## Known gaps
**3-D**
- Performance: the multi-floor work was not re-measured; the 40 fps target is **not verified** after integration. Earlier single-floor readings (about 53 fps at medium, 34 fps at low, Intel integrated graphics, in-app browser) are not controlled benchmarks. Two floors cost about +65 draw calls and +3 % triangles in the harness (relative numbers on a loaded machine). Labels are not occlusion-culled.
- Hiding the ground floor hides its machines, labels and routes, but the legacy roof/ground shell stays (one merged build). Stair and lift shafts do not cut a hole in the upper slab. Floor-level overlays are not LOD-culled beyond low detail.
- Floor-view state is local to the Factory World page, so the voice agent cannot switch floors.
- drei `Html` logs many "synchronously unmount a root" console errors (pre-existing, not fixed).
- The expanded voice panel stays open across pages and can cover page content until collapsed.

**Configuration Studio and layout**
- Rectangles only (spaces, floor footprints); building rotation must be 0; no building creation, no zone editing.
- **No navigation-node/edge editing.** Stairs and lifts can be drawn with their served floors, and machine approach nodes are generated at publish, but the landing nodes and STAIRS/ELEVATOR edges that make a stair routable have no UI. The multi-floor acceptance scenario used a draft supplied through the API for that part, so it was **not** a Studio-only workflow.
- Published walls cannot be archived (the contract has no active flag for walls); only walls created in the current session can be removed.
- Moving a machine across rooms does not reassign its space (change Space in the panel; otherwise `ASSET_OUTSIDE_SPACE`).
- `allowOverlap` on machine placements is not persisted by the contract. The route graph is independent of the drawn walls; the validator checks connectivity, not wall crossing.
- The Studio does not react live to `factory.draft_updated`; conflicts surface at save time. Pointer drag/resize was verified with pure helper and component tests, not in a full real-browser run against the live backend.
- `SUPPORTED_MODEL_KEYS` is a hand copy of the renderer's nine model keys; other keys render a generic labelled model (warning `MODEL_KEY_UNSUPPORTED`). The migration helpers `document.py` and `bootstrap.py` are imported by migration 0002 (freeze a copy before renaming columns they read).

**Knowledge Library and retrieval**
- No OCR (scanned PDFs are rejected); PDF heading detection is heuristic; DOCX page numbers are approximate; DOCX requires Heading styles.
- Seeded documents have no stored file (`GET .../file` is 404; re-ingest is 409 `NO_SOURCE_FILE`).
- Embeddings are created at ingestion, before approval; an embedding failure leaves ingestion `SUCCEEDED` with `ingestion_error = EMBEDDING_FAILED: ...`. A failed ingestion keeps the document status `PROCESSING` with `ingestionStatus = FAILED`.
- The golden set is small (20 cases); any threshold tuned on it would be optimistic.
- `submit-review` and `archive` need `manageKnowledgeDocuments`; `approve` and `supersede` need `approveKnowledgeDocuments` (the specification was ambiguous; this is what the code does).

**Workflow and platform**
- `/work-orders/{id}/supersede` does not link the replacement proposal (`supersedesId` is empty after a voice correction).
- Repeat-incident detection relies on seeded history dates staying within 90 days of "today".
- Demo auth (`/api/auth/demo-login`) is for development only and is disabled when `APP_ENV=production`. WebSocket tokens travel in the query string and can appear in access logs. The local PostgreSQL cluster uses trust authentication on loopback.
- `test_zz_layout_publish.py` runs last on purpose: CNC-C03 stays RETIRED with history afterwards.

## After the quality-pass upgrade (2026-12-06)

The authoritative and current list is `docs/UPGRADE_FINAL_REPORT.md` §3–§5. In short:

- **Real Gemini:** typed and ADK calls are BLOCKED (Vertex `404` for `gemini-3.8-flash` in `asia-south1`; the API key has `403 API_KEY_SERVICE_BLOCKED`). MIC-LIVE and Agent Runtime were not run. Offline/typed mode is fully tested.
- **Security (open):** SEC-04 (no ingestion budget or timeout for uploads, High), SEC-16 (the voice socket still uses `?token=`), SEC-13 (single DB superuser in compose), SEC-07/SEC-08 (Low). See `docs/security/SECURITY_FINDINGS.md`.
- **Accessibility:** 4 serious axe findings (contrast ×3, label/name mismatch ×1); 0 critical.
- **Performance:** no valid fps measurement after the multi-floor and label-layer changes.
- Resolved by this upgrade, so no longer limitations: Studio building/zone/route-graph authoring, stair/lift landings, wall-crossing route validation, machine re-homing, wall archive, persisted `allowOverlap`, ground-shell visibility, shaft slab openings, the drei `Html` unmount error, shared voice/3-D floor state, the atomic voice correction chain, the deterministic repeat-incident clock, events-socket token leakage (tickets), and Docker Compose not having been run.


## Agent Runtime (2026-12-06)

* The Factory Operations Agent **is deployed** to Google Agent Runtime and works end to end when called from a machine with Google credentials (real model, real tool calls, proposal -> confirm -> approve -> work order -> audit). Details and exact resource: `docs/AGENT_RUNTIME_DEPLOYMENT.md`.
* The **public Render backend does not use it yet**: Render has no Google credentials and service-account key creation is blocked by project policy. Keep `AGENT_BACKEND_MODE=offline` there until that is resolved (`docs/AGENT_RUNTIME_DEPLOYMENT.md` section 7).
* A deployed-agent workflow takes about 50 s (n = 5, measured), far slower than offline rules; user-turn-to-first-spoken-response was not measured.
* Not run against the remote runtime: browser E2E, microphone/Gemini Live, a remote duplicate-work-order test, Cloud Logging review.
