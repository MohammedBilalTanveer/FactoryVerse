# Deployment security, WebSocket handshake and operations

## 1. WebSocket authentication (proposal, implemented server-side)

Browsers cannot set `Authorization` on a WebSocket, and a JWT in `?token=` is copied into proxy and access logs.

Handshake implemented in `backend/app/realtime/tickets.py` and `ws.py`:

1. The signed-in SPA calls `POST /api/auth/ws-ticket` with `Authorization: Bearer <JWT>` and body `{"purpose":"factory-events"}` (or `"voice"`).
2. Response `{ticket, purpose, expiresInSeconds}`: 32 random bytes (urlsafe), bound to the user and purpose, valid 60 s (`WS_TICKET_TTL_SECONDS`), single use, only its SHA-256 is stored (in memory).
3. The SPA opens `wss://host/ws/factory-events?ticket=<ticket>`. The server consumes the ticket (replay, expiry, wrong purpose and unknown values all close with **4401**; a wrong-purpose ticket is burned).
4. On every reconnect the client requests a **new** ticket; it must not retry with the old URL.
5. The service token is never given to the browser and cannot obtain tickets (403).

Logging: every log record passes `RedactingFilter` (`core/logging_safe.py`), also installed on `uvicorn`, `uvicorn.access`,
`httpx`, `websockets`. nginx logs `$uri` (no query string). The legacy `?token=` still works only in local environments
(`WS_ALLOW_QUERY_TOKEN` unset ⇒ on only when `APP_ENV` is `development/dev/local/test`; setting it explicitly in
production fails startup validation).

Alternative if tickets are rejected: send the JWT as the first WebSocket message after `accept()`; the server closes
after 5 s without it. Drawback: the socket is accepted before authentication.

Residual risk: tickets are per process (SEC-14).

## 2. Environments

| Env | `APP_ENV` | Demo login / reset | API docs | Secrets | CORS | Legacy WS token |
|---|---|---|---|---|---|---|
| local dev, tests | `development`, `dev`, `local`, `test` | on | on | dev defaults allowed | from `.env` | on |
| staging, production, anything else | any other value | **off** (404) | **off** | **required**: `JWT_SECRET` ≥ 32 chars and not the dev default, `SERVICE_API_TOKEN` ≥ 32 chars and different, no `*` origin, `https://` origins except localhost, simulator off; startup aborts otherwise | exact list | off |

Secret injection: environment variables from the platform's secret store (Docker/Compose secrets, cloud secret manager).
Never commit `.env`; `scripts/secret-scan.py` is a CI gate. Rotate by changing the env value and restarting (all JWTs
become invalid; the service token must be updated in the voice gateway/agent at the same time).

## 3. Reverse proxy / TLS checklist (not verified here; no TLS in the compose stack)

- Terminate HTTPS and WSS at the edge; `Strict-Transport-Security` (the API sends it when production-like).
- Proxy `/api` and `/ws` to the backend; set `X-Forwarded-For`; start the backend with `TRUST_PROXY_HEADERS=true` only behind that proxy.
- Body limit `client_max_body_size 22m` (matches the 21 MiB application limit); read/send timeouts 60 s; WS `proxy_read_timeout` ≥ 3600 s.
- Edge rate limits (`limit_req`) in addition to the in-process limits; log format without query strings (see `infra/docker/nginx.conf`).
- CSP in `infra/docker/nginx.conf` allows `blob:` workers/images and same-origin `ws:`/`wss:` for WebGL; tighten `connect-src` to the real host.

## 4. Database

- Today: one superuser role `factoryverse`. Target: `factoryverse_migrator` (DDL, used only by `alembic upgrade`) and `factoryverse_app` (SELECT/INSERT/UPDATE/DELETE on the app schema, no DDL, no `audit_logs` UPDATE/DELETE: the audit table is append-only by contract). **Not implemented** (SEC-13).
- `scram-sha-256` password auth, private network, TLS (`sslmode=verify-full`) outside a single host.
- Never run `python -m app.seed --reset` or `/api/demo/reset` in production (the route is blocked in production-like envs).

## 5. Backup, restore, retention (design; not exercised)

- Postgres: nightly `pg_dump -Fc`, 14-day retention, monthly restore drill into a scratch database followed by `alembic current` and `/api/ready`.
- Knowledge files (`KNOWLEDGE_STORAGE_DIR`, compose volume `factoryverse-knowledge`): snapshot together with the dump (rows reference `<sha256>.<ext>` files); keep superseded versions, delete `FAILED` uploads after 30 days.
- Voice: no audio and no transcripts are stored (verify with each gateway change).

## 6. Health and readiness

`GET /api/health` (liveness, unchanged) and `GET /api/ready` (200 only when the DB answers and Alembic is at head; 503 otherwise; lists optional integrations as `configured/not-configured` without secrets). Container `HEALTHCHECK` uses `/api/ready`; `web` waits for it.

## 7. Release and rollback

1. Take a DB dump; tag the previous image.
2. `docker compose build && docker compose up -d` (the entrypoint runs `alembic upgrade head`, then starts the API).
3. Smoke: `pwsh scripts/docker-verify.ps1` (disposable stack) or `/api/ready` + a login on the real one.
4. App-only rollback: redeploy the previous image tag (migrations are additive, so the old app runs on the new schema).
5. Schema rollback: restore the dump taken in step 1, or `alembic downgrade <rev>` on a disposable copy first (each migration has a tested downgrade in the backend suite).
