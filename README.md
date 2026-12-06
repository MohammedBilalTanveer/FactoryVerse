# FactoryVerse — *Talk to Your Factory*

Team **VOXELNEX** · Build with Google Gemini — PS-02 Voice-Driven Agentic Workflow Automation

A digital-twin-style factory prototype with **simulated telemetry**. Walk a 3D plant, reach a named machine, report its problem by voice or typed input, and complete an authorised, auditable maintenance workflow: grounded evidence → worker confirmation → supervisor approval → work order persisted in PostgreSQL → live 3D update. It does not control real machinery.

**Current mode on this machine:** a Gemini API key is present in `.env`, but it has not been exercised for Live voice or the ADK agent, and the embeddings call is rejected by Google (`403 API_KEY_SERVICE_BLOCKED`, the key's restrictions block `BatchEmbedContents`). Retrieval therefore runs `KEYWORD_ONLY` and the voice dock reports the mode that is actually running (*typed input · offline rules, no LLM* unless a Live model is configured and reachable). Use a key (or Vertex credentials) that allows embeddings and Live to enable them; see below. Honest status: `docs/KNOWN_LIMITATIONS.md`.

Beyond the maintenance workflow the app has a multi-floor plant, a **Configuration Studio** (`/configuration`, PLANT_ADMIN edits and publishes the layout; supervisors and managers view it read-only) and a **Knowledge Library** (`/knowledge`, upload, review and approve SOPs; the agent cites only approved documents).

## Run it (Windows, PowerShell)
Prerequisites: PostgreSQL 17 binaries at `C:\Program Files\PostgreSQL\17\bin`, Python 3.12, Node 22.

First time only:
```powershell
python -m venv .venv
```
```powershell
.venv\Scripts\python -m pip install -r backend\requirements.txt -r services\requirements.txt
```
```powershell
cd frontend; npm install; cd ..
```
```powershell
Copy-Item .env.example .env
```
(then set `JWT_SECRET` and `SERVICE_API_TOKEN` in `.env` to random strings)

Every time:
```powershell
.\scripts\dev.ps1
```
This starts the project-local PostgreSQL (127.0.0.1:55432), migrates + seeds, and opens the backend (http://127.0.0.1:8130) and the app (http://localhost:5180) in their own windows. Sign in with a demo role: operator (`operator.ravi`), technician (`technician.anita`), supervisor (`supervisor.meera`), manager (`manager.arjun`) or plant admin (`admin.vikram`, the only role that can edit and publish the factory layout). Demo menu → Reset restores the deterministic scenario. Demo walkthrough: `docs/DEMO_SCRIPT.md`.

Tests:
```powershell
cd backend; ..\.venv\Scripts\python -m pytest; cd ..
```
```powershell
.venv\Scripts\python -m pytest services
```
```powershell
cd frontend; npx vitest run; npx tsc -b --noEmit; cd ..
```

## Enabling Gemini (when you have credentials)
In `.env`: `GEMINI_API_KEY` (or `GOOGLE_GENAI_USE_VERTEXAI=true` + `GOOGLE_CLOUD_PROJECT` + ADC), and the model IDs `GEMINI_LIVE_MODEL`, `GEMINI_AGENT_MODEL`, `GEMINI_EMBEDDING_MODEL` (verify current IDs in Google's docs; none are hard-coded). Re-run `python -m app.seed` in `backend/` to embed approved SOP chunks (uploaded documents are embedded at ingestion). Check that `GOOGLE_GENAI_USE_VERTEXAI` is defined once in `.env`. The agent can also be deployed to Google Agent Runtime with `infra/agent-runtime/deploy.py` (not deployed; needs a GCP project, a staging bucket and a public `FACTORYVERSE_PUBLIC_API_URL`).

## Repository layout
```
docs/            features in depth, API contracts, known limitations, demo script
data/seed/       asset registry (single source of machine identity), factory layout, approval rules, demo data
data/sops/       sample SOPs (approved / superseded / draft)
backend/         FastAPI + SQLAlchemy + Alembic: workflow state machine, RAG retrieval, telemetry sim, events
services/voice/  Gemini Live gateway, mounted at /ws/voice
services/agent/  Factory Operations Agent (Google ADK) + offline rules orchestrator
infra/agent-runtime/  Agent Runtime deploy + smoke test (not yet deployed)
frontend/        React + Vite + TypeScript + Tailwind + React Three Fiber (3D in src/scene)
blender/scripts/ headless Blender generator for the outdoor GLBs
scripts/         dev.ps1, dev-postgres.ps1, stop-postgres.ps1
```

## Docs
* `docs/FEATURES_IN_DEPTH.md`: the complete description of everything implemented (frontend, backend, database, voice and agent, 3-D, multi-floor configuration, Knowledge Library and RAG, security, tests, honest status).
* `docs/API_CONTRACTS.md`: REST, WebSocket and agent-tool contracts.
* `docs/KNOWN_LIMITATIONS.md`: what is verified, simulated or not run.
* `docs/DEMO_SCRIPT.md`: the walkthrough, including the multi-floor and Knowledge Library scenarios.

## Quality-pass upgrade (2026-12-06)

- Run every gate locally: `powershell -ExecutionPolicy Bypass -File scripts/run-all-tests.ps1 [-E2E] [-Docker]`. It writes `docs/evidence/TEST_RUN_*.md`.
- Results, real-Gemini status, open risks and the readiness verdict: `docs/UPGRADE_FINAL_REPORT.md`. Security: `docs/security/`. Production Docker: `docker-compose.yml` + `infra/docker/` (verified with `scripts/docker-verify.ps1`).
- Production-like envs (`APP_ENV` other than development/local/test) disable demo login and reset, require real secrets and a CORS list, and accept WebSocket auth only through single-use tickets (`POST /api/auth/ws-ticket`).


## Agent Runtime (Google)

The Factory Operations Agent is deployed to Google Agent Runtime (see `docs/AGENT_RUNTIME_DEPLOYMENT.md` for the resource name, the exact commands, measured latency and the open blocker for the public backend). Deploy or update with `infra/agent-runtime/deploy.py` (idempotent); smoke-test with `infra/agent-runtime/smoke_test.py`. Select it with `AGENT_BACKEND_MODE=agent_runtime` and `AGENT_RUNTIME_RESOURCE_NAME`; the offline and local ADK modes are unchanged.
