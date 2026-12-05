# Upgrade Baseline (Gate 0)

Recorded 2026-12-05 from this checkout, before any upgrade-cycle change.

## Repository state

- Version control: **none.** The folder is not a git repository. The owner removed `.git` on request and will initialise and commit the repository personally. There is no branch, commit hash or remote.
- Working tree: the integrated multi-floor, Configuration Studio and Knowledge Library work, in the state described in `docs/FEATURES_IN_DEPTH.md`.

## Runtime versions

| Component | Version |
|---|---|
| Python (shared `.venv`) | 3.12.5 |
| Node / npm | 22.13.0 / 11.7.0 |
| React / Vite / TypeScript / Vitest (package.json ranges) | ^19.3.1 / ^8.4.1 / ^7.0.2 / ^5.1.2 |
| PostgreSQL | 17, project-local cluster on 127.0.0.1:55432 |
| Docker | 28.3.3 installed; Compose stack **not run** yet |

## Database isolation

`DATABASE_URL` points at `factoryverse` (the developer database). `TEST_DATABASE_URL` points at `factoryverse_test`. Backend pytest uses only the test database. The two are separate.

## Results

| Suite | Command | Label | Result |
|---|---|---|---|
| Backend | `cd backend; ..\.venv\Scripts\python -m pytest -q -rs` | UNIT + API-INTEGRATION | **154 passed, 1 skipped** (53 s). The skip is `tests/rag/test_live_hybrid_eval.py`, which needs `RUN_LIVE_GEMINI=1`. |
| Voice / agent services | `cd services; ..\.venv\Scripts\python -m pytest -q` | UNIT + MOCKED-AI + OFFLINE-RULES | **67 passed** (3.7 s) |
| Frontend | `cd frontend; npx vitest run` | UNIT | **153 passed** in 15 files |
| TypeScript | `npx tsc -b` | — | clean |
| Production build | `npm run build` | — | OK (chunk-size warnings only) |
| Browser E2E | manual, in-app browser (2026-12-05) | BROWSER-E2E | Configuration Studio draft, guided route to CNC-C03 and Knowledge Library load. No automated browser suite exists yet. |

All failures: none. The recorded 2026-12-05 counts are reproduced exactly.

## Known blockers

- The Gemini key returns 403 `API_KEY_SERVICE_BLOCKED` for embeddings.
- `.env` defines `GOOGLE_GENAI_USE_VERTEXAI` twice (false, then true; the last one wins).
- Gemini Live (microphone) and a real ADK run have never been executed.
- The Docker Compose stack has not been run.
