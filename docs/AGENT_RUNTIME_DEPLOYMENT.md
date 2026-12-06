# Agent Runtime deployment (Factory Operations Agent)

Status on 2026-12-06 — evidence labels as in `docs/UPGRADE_FINAL_REPORT.md`.

| Item | State |
|---|---|
| Agent deployed to Google Agent Runtime | **DONE (CLOUD-RUNTIME, real)** |
| Deployed agent executes with real Gemini and real tool calls to the public FactoryVerse backend | **DONE (5 real runs, 5 succeeded)** |
| `AgentInvoker` in `agent_runtime` mode invokes the deployed agent (from the developer machine) | **DONE** |
| The **public Render backend** invokes the deployed agent | **NOT DONE: blocked, Render has no Google credentials (see §7)** |
| Browser E2E against the remote runtime | **NOT RUN** |
| Real microphone / Gemini Live in front of the runtime | **NOT RUN** |

Do not describe the public app as "using the deployed agent" until §7 is resolved and §8 is repeated from Render.

## 1. What is deployed

| Field | Value |
|---|---|
| Resource name (from Google's create response) | `projects/937294182605/locations/asia-south1/reasoningEngines/5203882981147541504` |
| Project / runtime region | `factoryverse` / `asia-south1` |
| Display name | `factoryverse-factory-operations-agent` |
| Framework | Google ADK, 12 tools (`services/agent/tools.py`), same agent as local mode |
| Model / model location | `gemini-3.8-flash` called from location **`global`** (it returns 404 in `asia-south1` and `us-central1` for this project) |
| Runtime identity | dedicated service account `factoryverse-agent-runtime@factoryverse.iam.gserviceaccount.com` (roles: `aiplatform.user`, `logging.logWriter` only) |
| Secret | `SERVICE_API_TOKEN` is a Secret Manager reference (`factoryverse-service-api-token`, `latest`); the value is never in code, Git or logs |
| Scaling | min 0, max 3 instances, 1 vCPU / 2 GiB, concurrency 3 |
| Staging bucket | `gs://factoryverse-agent-staging-937294182605` |
| SDKs | google-cloud-aiplatform 2.11.0, google-adk 2.16.0, google-genai 2.34.0, cloudpickle 3.1.3; Python 3.12 |
| Recorded in | `infra/agent-runtime/deployment.json` |

Package contents (staged to `infra/agent-runtime/.build`, nothing else): `services/__init__.py`, `services/agent/{__init__,agent,schemas,tools}.py`. No frontend, no FastAPI backend, no voice gateway, no tests, **no database connection**: every tool is an HTTPS call to the FactoryVerse API.

## 2. How the remote agent gets identity and calls FastAPI

* The gateway/invoker creates one runtime **session per workflow run** with `user_id = the authenticated worker's id` (from the JWT the gateway already validated). Session state carries `voice_session_id`, `correlation_id` and, for a correction, `supersedes_work_order_id` (set by the gateway, never by the model).
* Each tool builds a `BackendClient` with `Authorization: Bearer $SERVICE_API_TOKEN` (role AGENT) and `X-On-Behalf-Of: <tool_context.user_id>`. The id comes from the session, not from model output.
* FastAPI stays the authority. Measured guard: a probe with a nonexistent user id was answered `FORBIDDEN: X-On-Behalf-Of does not name an active user`. The service token is only on the runtime (Secret Manager) and the gateway host; the browser never receives it.
* API contract changes: **none** (`docs/API_CONTRACTS.md` unchanged).

## 3. Security properties (what was verified, and how)

| Property | Evidence |
|---|---|
| Agent cannot approve/reject/confirm/commit/publish/roll back | the 12 tools contain none of these (test: `services/tests`, exact tool set); backend refuses role AGENT for these (`backend/tests/security`, RBAC matrix) |
| Operator cannot approve | real call to the hosted API: `POST /api/work-orders/{id}/approve` as OPERATOR → **403** (2026-12-06) |
| `X-On-Behalf-Of` cannot impersonate arbitrary users | real call: unknown user → FORBIDDEN (above); backend tests for the service token |
| Credentials never in the browser | the browser only holds its own JWT; the service token is server-side only |
| Idempotency across retries | the stream is **never retried** (tools write); session creation is retried only on transient errors; the backend duplicate guard (`DUPLICATE_OPEN_WORK_ORDER`) and `Idempotency-Key` on every write remain (backend suite) |
| No silent fallback | a remote failure returns `FAILED_RETRYABLE` with `agentBackend: AGENT_RUNTIME` and "Nothing was submitted" (`test_remote_runtime.py`) |

## 4. Commands (exact)

One-time Google Cloud setup (idempotent): enable Secret Manager, create the service accounts, secret container and access bindings.

```powershell
gcloud services enable secretmanager.googleapis.com --project factoryverse
powershell -NoProfile -ExecutionPolicy Bypass -File infra/agent-runtime/setup_gcloud.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File infra/agent-runtime/store_service_token.ps1   # hidden prompt; must equal the backend's SERVICE_API_TOKEN
```

Deploy or update (never creates a duplicate: an existing runtime with the display name is updated; more than one aborts):

```powershell
$env:FACTORYVERSE_PUBLIC_API_URL='https://factoryverse.onrender.com'
$env:AGENT_RUNTIME_SERVICE_ACCOUNT='factoryverse-agent-runtime@factoryverse.iam.gserviceaccount.com'
$env:AGENT_RUNTIME_SERVICE_TOKEN_SECRET='factoryverse-service-api-token'
$env:GEMINI_MODEL_LOCATION='global'; $env:AGENT_RUNTIME_LOCATION='asia-south1'
.venv\Scripts\python.exe infra\agent-runtime\deploy.py --dry-run   # validate
.venv\Scripts\python.exe infra\agent-runtime\deploy.py --status    # list (read-only)
.venv\Scripts\python.exe infra\agent-runtime\deploy.py             # create or update
```

Remote smoke test (real model, real tool calls; creates a proposal on the target backend, so run Demo → Reset afterwards):

```powershell
$env:AGENT_RUNTIME_RESOURCE_NAME='projects/937294182605/locations/asia-south1/reasoningEngines/5203882981147541504'
.venv\Scripts\python.exe infra\agent-runtime\smoke_test.py --user-id <active userId> --message "CNC Milling Centre A is vibrating"
```

Notes: the old `vertexai.agent_engines.create()` style is obsolete; this SDK version needs `vertexai.Client(...).agent_engines.create(agent=AdkApp(...), config=...)` (it prints a deprecation notice; `agentplatform.Client` has no `agent_engines` yet). The backend calls the runtime over plain HTTPS (`services/agent/remote_runtime.py`) because importing the SDK costs about 220 MB (measured 14 → 305 MB working set), which does not fit a 512 MB host.

## 5. Tests and results

| Test | Label | Result |
|---|---|---|
| `services/tests` (incl. 10 remote-client + 8 deploy tests) | UNIT + MOCKED-AI | **113 passed** |
| Remote smoke test, CNC Milling Centre A, English, first call | CLOUD-RUNTIME | PASS, 11 events, 10 tool calls, proposal `AWAITING_WORKER_CONFIRMATION` |
| Remote smoke test, hydraulic press, Kannada phrase | CLOUD-RUNTIME | PASS, proposal for `HYD-P01` |
| Remote smoke test, welding cell | CLOUD-RUNTIME | PASS |
| `AgentInvoker(agent_runtime)` → air compressor | CLOUD-RUNTIME | PASS: `UTIL-C01`, HIGH priority and supervisor approval decided by the backend |
| Full chain: invoker → worker confirm → supervisor approve → audit | CLOUD-RUNTIME + API-INTEGRATION | PASS: `WO-2026-000001`, audit `work_order.proposed / confirmed / approved / created`, operator approve → 403 |
| Tool authorization, session isolation, timeouts, retries | MOCKED-AI | PASS (`test_remote_runtime.py`) |
| Duplicate work order against the remote runtime | — | NOT re-run remotely; the backend guard is covered by the backend suite |
| Browser E2E against the remote runtime | — | **NOT RUN** |

Failure rate: 5 real runs, 5 succeeded (n = 5; too small for a rate).

## 6. Measured latency (this laptop → Google → Render, 2026-12-06; n = 5)

| Measure | Result |
|---|---|
| Agent run (create session → final answer) | **~41–56 s**, typical ~50 s |
| Cold vs warm | indistinguishable at this n (stream 52 s cold, 49 s warm); min instances is 0 |
| Model turns | ~5–7 s each; the final structured answer ~12 s |
| Tool calls to the Render backend | ~1.5–5 s each (free-tier Render + external database) |
| First event | 3.8–6.3 s |
| `agent_engines.get()` (SDK, not used by the backend any more) | 7–40 s |
| User turn → first *spoken* response | **NOT MEASURED** (needs the Live audio path) |

This is **not** sub-second and is slow for a voice conversation. Offline rules mode answers in about a second. The gateway timeout for this backend is 150 s (`VOICE_AGENT_RUNTIME_TIMEOUT_SECONDS`).

## 7. Open blocker: the Render backend cannot authenticate to Google

The public backend must call `…-aiplatform.googleapis.com` with Google credentials. Creating a service-account JSON key is **blocked by the project policy** `constraints/iam.disableServiceAccountKeyCreation` (enforced). The invoker service account `factoryverse-agent-invoker@factoryverse.iam.gserviceaccount.com` (role `aiplatform.user`) exists. Options (owner decision):

1. Allow key creation for this project only, create one key for the invoker account, upload it to Render as a Secret File and set `GOOGLE_APPLICATION_CREDENTIALS`; delete the key after the event.
2. A small Cloud Run relay that holds the identity (no keys).

Then set on Render: `AGENT_BACKEND_MODE=agent_runtime`, `AGENT_RUNTIME_RESOURCE_NAME=<§1>`, `GOOGLE_APPLICATION_CREDENTIALS=<path>`, and repeat §5's full chain **from the Render backend** (the voice gateway's `session.ready` must report `agentBackend: AGENT_RUNTIME`). Until then keep `AGENT_BACKEND_MODE=offline`.

## 8. Remaining limitations

* The public backend does not yet invoke the runtime (§7).
* Runtime free-tier-style limits: cold start and ~50 s workflows make voice turns slow; consider reducing model turns (a shorter prompt, parallel tool calls are already used) before relying on it live.
* The deployed Python package is pinned to the exact SDK versions above; a redeploy is needed after any change to `services/agent/*`.
* `SERVICE_API_TOKEN` rotation requires updating the secret and redeploying (`latest` is resolved at deploy time).
* Remote tracing/log review in Cloud Logging was not performed.
