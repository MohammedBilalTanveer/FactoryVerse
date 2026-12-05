# Observability inventory

## Correlation
- `X-Request-Id` is accepted from the caller when it matches `[A-Za-z0-9._\-:]{1,128}`, otherwise generated; it is returned on every response (including 401/413/429), copied into error envelopes (`error.requestId`), stored on audit rows, and added to every log line (`requestId` in JSON logs, `[id]` in text logs).
- nginx forwards its own `$request_id` as `X-Request-Id`. To follow one workflow end to end the frontend (`apiClient`), the voice gateway and the agent tools should send the same `X-Request-Id` per user turn (interface request in the handover).

## Logs
- `JSON_LOGS=true` → one JSON object per line: `ts, level, logger, msg, requestId` + structured extras (`method, route, status, durationMs`). Text format otherwise.
- Access log line (`factoryverse.http`) is emitted at WARNING for 5xx/401/403/413/429 and DEBUG otherwise. It records the **route template**, never the query string.
- Redaction (`core/logging_safe.py`): `token/ticket/key/secret/password/authorization` query params and `key: value` pairs, `Bearer …`, JWT-shaped strings, and the literal values of `JWT_SECRET`, `SERVICE_API_TOKEN`, `GEMINI_API_KEY`, `DEMO_USER_PASSWORD`. Tests: `backend/tests/security/test_hardening.py`.
- Not logged by design: request/response bodies, audio, transcripts, document text.

## Metrics (`app/core/metrics.py`, in-process; JSON at `GET /api/diagnostics/metrics`, Prometheus text at `/api/diagnostics/metrics.prom`; roles SUPERVISOR, MANAGER, PLANT_ADMIN)

| Metric | Labels | Source | Covers |
|---|---|---|---|
| `http_requests_total`, `http_request_duration` | method, route template, status | AccessLogMiddleware | API latency/errors incl. auth failures (401/403) |
| `rate_limited_total` | route | RateLimitMiddleware | brute force / abuse |
| `request_rejected_total` | reason (`body_too_large`, `blocked_in_production`) | guards | upload/size abuse |
| `ws_connections_total` | result, kind (ticket/token) | `ws.py` | WebSocket accepts/rejects |
| `ws_disconnects_total`, `ws_events_dropped_total` | — | `ws.py`, `manager.py` | reconnect churn, slow clients |
| `ws_ticket_issued_total`, `ws_ticket_rejected_total` | purpose | `tickets.py` | handshake health |
| `domain_events_published_total` | event type | `EventBus.publish` | **work-order state transitions** (`work_order.*`, `approval.*`), **layout publish/rollback** (`factory.layout_published`…), **ingestion success/failure** (`knowledge.ingestion_*`), asset status changes |

Not yet instrumented (needs the owner's code to call `metrics.inc/observe`; the registry is ready):

| Needed metric | Owner | Suggested call |
|---|---|---|
| Gemini connect/session errors and latency | A | `metrics.inc("gemini_errors_total", reason=…)`, `observe("gemini_connect", s)` |
| Agent tool calls and duration, asset resolution outcome (resolved/ambiguous/not found) | A | `inc("agent_tool_calls_total", tool=…, status=…)`, `inc("asset_resolution_total", outcome=…)` |
| Retrieval mode (keyword/hybrid), failure reason, score distribution | B | `inc("retrieval_total", mode=…)`, `observe("retrieval_score", …)` |
| Ingestion duration | B | `observe("ingestion", s, type=…)` |
| Work-order transition *failures*, duplicates, idempotency replays | D | `inc("work_order_transition_failed_total", code=…)`, `inc("idempotency_replay_total")` |
| Studio validation failures / publish conflicts | C | `inc("layout_validation_failed_total")`, `inc("layout_publish_conflict_total")` |
| Voice session duration, reconnects | A (gateway) / frontend | via `PATCH /api/internal/voice-sessions` metrics (already stored per session) |

Rules for labels: low cardinality only (enums, route templates, tool names); never user text, ids of people, tokens or file names. The registry caps 200 series per metric.

## Diagnostics for the evidence pack
`GET /api/diagnostics/metrics` after a demo run + `docs/evidence/TEST_RUN_*.md` + the Playwright report give a reproducible, secret-free record.
