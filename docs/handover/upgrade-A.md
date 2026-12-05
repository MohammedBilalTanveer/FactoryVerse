# Handover: Session A (Gemini Live + Google ADK agent)

Branch `upgrade/gemini-live-agent`, base `1c1097d`. Commit hash: see the final line of the session report (the hash cannot be embedded in the commit it names).

## 1. Summary

- **Auth ambiguity resolved.** `.env` defines `GOOGLE_GENAI_USE_VERTEXAI` twice (`false`, then `true`); the last one wins, so the effective mode is **Vertex AI + ADC** (project `factoryverse`, `asia-south1`). `services/config.py` now has one resolver, `resolve_auth()`, used by the gateway, invoker and smoke tool. It reports the effective mode, who decided it, duplicate keys and warnings (for example "API key set but not used"), has **no silent fallback** between API key and Vertex, and a new optional `GEMINI_AUTH_MODE=auto|api_key|vertex` overrides the legacy flag. `export_genai_env()` now overwrites the vendor env variables in both directions (it used `setdefault` before, so an ambient value could contradict the resolved mode).
- **Correction chain (SESSION_PLAN 4.3).** The gateway and offline orchestrator no longer call `/supersede` then propose. The replacement proposal is one `POST /api/work-orders/proposals` carrying `supersedesWorkOrderId`. ADK/Agent Runtime get the id through session state (`supersedes_work_order_id`) set by the invoker, never by the model. Only when the replacement never becomes a proposal (clarification, duplicate, failure) does the gateway explicitly supersede the old wrong-asset proposal, so it cannot stay confirmable from the on-screen button.
- **Ambiguous assets ask.** Bug fixed: a machine the worker named but the registry did not know used to fall back silently to the asset selected in the 3-D view. The selection is now used only when the worker named no machine ("this machine", symptom only). Ambiguous still returns `NEEDS_CLARIFICATION` with candidates. Tested with a newly "published" asset resolved through the registry and with a second one that makes the phrase ambiguous.
- **Redacted latency diagnostics.** New marks `t3_firstTranscript` and `t7_workflowComplete` (plus existing t0/t1/t2/t4/t5/t6), per-turn `correlationId` (`<session8>-<turn>`) on the `latency` frame and as `X-Correlation-Id` to the backend, session connect time (`connectMs`), per-tool `{name, ms, ok, errorCode}`. One JSON line per turn on logger `factoryverse.voice.diag`, last 50 records in the voice-session `metrics.diagnostics`. Only ids, tool names, durations and counters; never audio, transcripts, arguments or secrets. `services/voice/diagnostics.py` also has p50/p90/p95/max helpers that carry the sample size.
- **Secret redaction.** `services/redact.py` scrubs API keys (`AIza…`, `key=` URLs), bearer tokens and JWTs from provider errors before they reach logs, WebSocket error frames or tool results.
- **Live lifecycle fixes.** A failed or timed-out Live connect now tears down the half-open bridge (it used to keep reconnecting behind an `OFFLINE_TEXT` label). `voice_live_connect_timeout_seconds` (default 30 s; observed Vertex connect was about 18 s) is wired to the bridge from the router.
- **Spatial focus (SESSION_PLAN 4.5).** `VoiceProvider.tsx` calls `focusAsset(assetId)` / `focusSpace(zoneId)` through optional chaining after `ui.navigate` / `ui.select_asset`, so it is a no-op until Session E's store actions exist. `setFloorView` is not called by voice-ui (focusAsset is documented to select the floor).

## 2. Files changed

| File | Why |
|---|---|
| `services/config.py` | `resolve_auth`, `AuthResolution`, `duplicate_env_keys`, `export_genai_env`, `gemini_auth_mode`, connect-timeout setting |
| `services/redact.py` (new) | redaction helpers |
| `services/voice/gateway.py` | atomic correction, connect timing and teardown, diagnostics marks, redacted errors, `authMode`/`connectMs` on `session.ready` |
| `services/voice/diagnostics.py` (new) | durations, record builder, percentiles |
| `services/voice/live_bridge.py`, `router.py` | redacted bridge errors, connect-timeout wiring |
| `services/agent/invoker.py`, `tools.py`, `schemas.py`, `offline_orchestrator.py` | supersede-via-state, correlation id, forced auth env, no selection fallback for a named machine |
| `services/smoke.py` (new) | manual TYPED-LIVE checks (`auth`, `typed`, `live`, `adk`) |
| `services/tests/fakes.py`, `test_gateway_live.py`, `test_upgrade_a.py` (new) | fake backend honours `supersedesWorkOrderId`; fake Live client can hang/fail/fail on reconnect; 28 new tests |
| `frontend/src/features/voice-ui/VoiceProvider.tsx`, `spatialFocus.test.ts` (new) | guarded spatial focus |

## 3. Commit / branch

Branch `upgrade/gemini-live-agent` (local only, nothing pushed). Hash: reported with the session result.

## 4. Contract changes

- `POST /api/work-orders/proposals` with `supersedesWorkOrderId` is now the only correction path used by the gateway (needs Session D's atomic behaviour; the existing backend already supersedes inside `propose()`).
- `session.ready` gains optional `authMode` ("api_key" | "vertex_adc" | "none") and `connectMs`; `latency` gains optional `correlationId`; latency `marks` gain `t3_firstTranscript`, `t7_workflowComplete`. All additive; the frontend ignores unknown fields.
- Request header `X-Correlation-Id` on gateway/agent calls to the backend (F may log it).
- New optional env `GEMINI_AUTH_MODE`, `VOICE_LIVE_CONNECT_TIMEOUT_SECONDS`.

**Interface requests (orchestrator-owned files)**
- `frontend/src/types/contracts.ts`: add `authMode?: string; connectMs?: number | null` to the `session.ready` server message and `correlationId?: string` to `latency`; optionally the two new marks.
- `.env.example` (proposed, not edited): remove the duplicate-flag risk by documenting one line, and add
  ```
  # auto | api_key | vertex. Explicit wins over GOOGLE_GENAI_USE_VERTEXAI. The API key path is NOT used when Vertex is selected.
  GEMINI_AUTH_MODE=auto
  GOOGLE_GENAI_USE_VERTEXAI=false   # define exactly once
  VOICE_LIVE_CONNECT_TIMEOUT_SECONDS=30
  ```
  and clean the working `.env` so `GOOGLE_GENAI_USE_VERTEXAI` appears once.
- `docs/API_CONTRACTS.md` section 6: the additive frame fields above; section 7: `supersedesWorkOrderId` is the correction path.

## 5. Tests and commands

```
C:\Users\moham\OneDrive\Desktop\FactoryVerse\.venv\Scripts\python.exe -m pytest services/tests -q      # run from the worktree root
cd frontend ; npx vitest run ; npx tsc -b ; npm run build
```

## 6. Results (environment: Windows 11, Python venv shared, Node via `npm ci`)

| Suite | Label | Result |
|---|---|---|
| services pytest | UNIT / MOCKED-AI / OFFLINE-RULES | **95 passed** (baseline 67, +28) |
| frontend vitest (voice-ui folder) | UNIT | 25 passed (3 files) |
| frontend full vitest / `tsc -b` / `npm run build` | UNIT / build | 154 passed, 2 timeouts in files not owned by A; tsc clean; build OK (details at the end) |

New coverage: duplicate `.env` flag, explicit mode and no-fallback, env export, secrets never in resolution output, redaction, durations with missing/negative marks, percentiles with n, turn diagnostics without text, connect timeout to labelled offline with no lingering bridge, redacted connect error, bounded reconnect then `LIVE_FAILED`, `go_away` resumed reconnect with context re-injection, close/idempotent close, restart tears down the previous Live session, barge-in marks the turn interrupted, exact 12-tool ADK set with no confirm/approve/commit/publish tool, service client has no authority methods, agent only touches allowed endpoints with service token, Live declarations cannot approve, model cannot confirm with an invented id or call an unknown tool, ADK failure after partial tools is `FAILED_RETRYABLE` with no second backend and redacted error, supersede id comes from state not the model, single-call correction (live and offline), correction to an unresolvable machine withdraws the old proposal, named-unknown machine never falls back to selection, ambiguous never picks first, newly published asset resolves.

### Real-service checks (run 2026-12-05, `python -m services.smoke`, key never printed)

| Check | Model | Auth mode (effective) | Outcome | Latency |
|---|---|---|---|---|
| TYPED-LIVE `generate_content` | `gemini-3.8-flash` | Vertex ADC, project `factoryverse`, `asia-south1` | **BLOCKED** `404 NOT_FOUND: Publisher model projects/factoryverse/locations/asia-south1/publishers/google/models/gemini-3.8-flash was not found or your project does not have access to it` | 34.0 s to error |
| Same, API-key path (`--auth-mode api_key`) | `gemini-3.8-flash` | Developer API key | **BLOCKED** `403 PERMISSION_DENIED API_KEY_SERVICE_BLOCKED` (GenerateContent blocked for this key); a models list call says the Generative Language API is not enabled for the key's project | 7.4 s to error |
| Diagnostic only: Vertex `gemini-2.5-flash`, `gemini-2.0-flash-001` in `asia-south1` | n/a | Vertex ADC | both `404 NOT_FOUND` (model/publisher not available to this project in this region) | n/a |
| TYPED-LIVE Gemini Live (typed turn, audio reply) | `gemini-3.8-live` | Vertex ADC | **PASS** on both attempts. Second run: connect 18.4 s, first audio 449 ms after the typed turn, 137,762 audio bytes, 40 transcript chars, total 21.6 s. (First run total 18.9 s.) | see left |
| TYPED-LIVE local ADK run | `gemini-3.8-flash` | Vertex ADC | **BLOCKED** (same `404 NOT_FOUND` on the agent model; reported honestly as `FAILED_RETRYABLE`, no fallback) | 28.7 s to error |
| MIC-LIVE | n/a | n/a | **NOT RUN** (needs a human with a microphone) | n/a |
| Kannada / Hindi real speech | n/a | n/a | **NOT RUN**; stay "experimental / validation pending" | n/a |

Interpretation: Vertex ADC works (the Live model opened and answered), but `GEMINI_AGENT_MODEL=gemini-3.8-flash` is not served to project `factoryverse` in `asia-south1`, so the local ADK path cannot run until the owner sets a model id the project can use (or a region that serves it). The developer-API key path is blocked at the Google project level. Nothing in code was changed to hide this: the session mode reports `LOCAL_ADK`, the run reports `FAILED_RETRYABLE` with the exact error.

## 7. Blockers, risks, unverified

- ADK real run and typed `generate_content` blocked on the model/region access above (not a code defect). To retry: fix the model id in `.env`, run `python -m services.smoke adk "CNC Milling Centre A has high spindle vibration"` with the backend running on the configured port.
- Live connect took about 18 s on Vertex `asia-south1`; the default bridge timeout was 20 s (too tight), now 30 s. A demo should open the session early. Measured with n=2, one machine, home network; not a latency claim.
- Mid-session behaviour of a real Live socket drop, `go_away`, and browser audio framing are covered by fakes only, not by a real session.
- The `session.ready` mode is still `LOCAL_ADK` when ADC and an agent model exist but the model is not served; agent availability is only proven by a run. A cheap pre-flight (`smoke typed`) is available.
- Correction when the replacement succeeds relies on the backend superseding the old proposal atomically; the gateway reads the old work order afterwards and says "could not confirm superseded" if it is not.
- The old SUPERSEDED `workflow.update` is no longer sent right before the new proposal (it would have overwritten the new proposal's stage in the UI); the browser learns of it from the factory event or the query cache.

## 8. Manual validation

**MIC-LIVE smoke (English first, NOT RUN).** Needs a human, headset/mic, Chrome or Edge, and the backend and Vite running with real Gemini config.
1. `python -m services.smoke auth`; confirm `authMode` is the one you intend and `warnings` is empty.
2. Run `python -m services.smoke live` first; PASS means Live is reachable from this machine.
3. Start backend (port 8131) and `npm run dev` (5181); sign in as the demo operator; the voice dock should show `GEMINI_LIVE` and the model id (not OFFLINE_TEXT).
4. Push-to-talk: "CNC Milling Centre A has high vibration." Expect: tool activity rows, read-back with SOP/priority, proposal card with a request number from the backend.
5. Say "yes, submit": expect CREATED or pending supervisor approval with the backend's number. Say "no" on another proposal: expect CANCELLED.
6. Correction: report on CNC A, then "wait, not CNC A, I meant the hydraulic press": expect the old request superseded, a new proposal for the press, backend log shows one proposals call with `supersedesWorkOrderId` and no `/supersede` call.
7. Ambiguity: say "the CNC is vibrating": expect a question naming both machines, no proposal.
8. Interrupt (barge-in) while the assistant speaks; audio should stop and the turn marked interrupted.
9. Negative checks: deny the mic permission, unplug the device, kill the gateway socket, set an invalid model id: each must show a labelled error or `OFFLINE_TEXT`, never a false "Gemini Live".
10. Collect the diagnostics lines (logger `factoryverse.voice.diag`) for 10+ turns; use `diagnostics.summarise` for p50/p90/p95/max with n and state browser, network, region and model. Kannada and Hindi code-mixed runs are labelled separately and claimed only after real speech trials.

## 9. Confirmation

No secrets, `.env`, `node_modules`, `dist`, caches or logs are committed; credential values were never printed (the smoke tool and error paths redact keys and tokens). No attribution lines in commits or files.

## Final frontend run

- Full `npx vitest run`: 154 passed, 2 failed (156). Both failures are 5000 ms timeouts in files Session A does not own and did not touch: `src/features/factory-config/ConfigurationPage.test.tsx` (shows the editor layout) and `src/scene/__tests__/floors.test.ts` (builds the first floor). The run took 146 s on a machine shared with five other sessions, so these look load-related; not re-run in isolation. Baseline was 153 passed, so voice-ui adds 3 tests (spatialFocus).
- `npx tsc -b`: clean. `npm run build`: OK (existing chunk-size and dynamic-import warnings only).
