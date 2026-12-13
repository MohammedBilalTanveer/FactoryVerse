# Agent Runtime deployment (Factory Operations Agent)

Status on 13 December 2026.

| Item | State |
|---|---|
| Agent deployed to Google Agent Runtime | **DONE (CLOUD-RUNTIME, real)** |
| Deployed agent executes with real Gemini and real tool calls to the public FactoryVerse backend | **DONE (5 real runs, 5 succeeded)** |
| `AgentInvoker` in `agent_runtime` mode invokes the deployed agent (from the developer machine) | **DONE** |
| The **public Render backend** invokes the deployed agent | **DONE: two typed runs on 6 December and one spoken run on 7 December 2026 (see §7)** |
| Public mode, read on 13 December from `/api/health` and from a live session | `AGENT_RUNTIME`; `GEMINI_LIVE` with `gemini-3.8-live` |
| A voice fault report on the public site after the 13 December update | **DONE** (`MR-000003`, 23:00 IST; approved at 23:26, `WO-2026-000003` created). Backend rules prepared the proposal, not the deployed agent |
| The deployed agent, called from the public site after the 13 December update | **NOT SEEN in the logs** |
| Browser E2E against the remote runtime | **NOT RUN** |
| Gemini Live in front of the runtime | **DONE once (7 December), with synthesised speech through a virtual microphone** |
| A person at a real microphone | The owner reports a spoken test on 13 December. The log confirms voice input but not the kind of microphone |

**Deployed is not the same as used for every request.** With `VOICE_FAST_PROPOSALS=true` the backend's own rules prepare the proposal when the machine is already clear, and the deployed agent is called only when it is not. The activity feed shows which one did the work. The setting was `false` during the recorded run of 7 December, so the agent did the work there. The voice runs of 8 and 13 December behaved as with `true`.

The server log shows the difference. When the deployed agent works, its tool calls reach the backend from a Google Cloud address. When the rules work, they come from the backend host itself.

## 1. What is deployed

| Field | Value |
|---|---|
| Resource name (from Google's create response) | `projects/937294182605/locations/asia-south1/reasoningEngines/5203882981147541504` |
| Project / runtime region | `factoryverse` / `asia-south1` |
| Display name | `factoryverse-factory-operations-agent` |
| Framework | Google ADK, 13 tools (`services/agent/tools.py`): 12 single-purpose tools and the combined `gather_evidence`. Same agent as local mode |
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
| Agent cannot approve/reject/confirm/commit/publish/roll back | the 13 tools contain none of these (test: `services/tests`, exact tool set); backend refuses role AGENT for these (`backend/tests/security`, RBAC matrix) |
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

## 5. Tests and results (6 December 2026)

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

## 7. The public backend and Google credentials

The first attempts from Render failed because the host had no Google credentials. This was fixed on 6 December 2026 with a key for the invoker service account, stored as a Render secret file and named in `GOOGLE_APPLICATION_CREDENTIALS`. The backend also has `AGENT_BACKEND_MODE` and `AGENT_RUNTIME_RESOURCE_NAME` set. `render.yaml` still starts a new installation in `offline` mode, which needs no Google account.

Runs recorded from the public backend:

| Date | Input | Machine | Report to proposal | Result |
|---|---|---|---|---|
| 6 December | Typed | CNC Milling Centre A | 90.7 s, from a cold start | HIGH priority; operator refused (403), supervisor approved |
| 6 December | Typed | Hydraulic Press Station | 81.1 s | MEDIUM priority; confirmed and approved |
| 7 December | Synthesised speech through Gemini Live | CNC Milling Centre A | 32.6 s | `WO-2026-000001` created after confirmation and approval |

Two later voice runs on the public site used the rules, not the agent:

| Date (IST) | Machine | Start to saved proposal | Result |
|---|---|---|---|
| 8 December, 01:17 | CNC Turning Centre B | about 19 s | MEDIUM priority; confirmed by voice; `WO-2026-000002` created without approval, as the rules allow |
| 13 December, 23:00 | Robotic Welding Cell | about 15 s | HIGH priority; confirmed by voice; approved by the supervisor at 23:26; `WO-2026-000003` created |

A third typed run on 6 December was started, but its result was not captured, so it is not counted.

Still to do by the owner: delete the invoker key after the event, or replace it with an identity that needs no key.

## 8. Remaining limitations

* Only three agent runs from the public backend are recorded (32.6, 81.1 and 90.7 s). That is too few for a success rate or a latency percentile.
* Runtime free-tier-style limits: cold start and ~50 s workflows make voice turns slow; consider reducing model turns (a shorter prompt, parallel tool calls are already used) before relying on it live.
* The deployed Python package is pinned to the exact SDK versions above; a redeploy is needed after any change to `services/agent/*`.
* `SERVICE_API_TOKEN` rotation requires updating the secret and redeploying (`latest` is resolved at deploy time).
* Remote tracing/log review in Cloud Logging was not performed.
