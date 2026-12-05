# Docker Compose run (Session F, 2026-12-05)

Command: `pwsh scripts/docker-verify.ps1` (disposable project `fvverify`, ports 8186 / 8236 / 55436, random secrets, `APP_ENV=production`).
Docker 28.3.3 on Windows 11. Evidence label: API-INTEGRATION + SECURITY (real containers, no mocks).

## Final result: 19 passed, 0 failed

Steps verified: clean image build; postgres healthy; backend migrates to Alembic head; seed (users, assets, SOPs > 0); `/api/health`; `/api/ready` 200;
production flags (demo login 404, API docs disabled, security headers present); real login with a seeded user using the injected demo password;
authenticated API call through nginx; websocket upgrade path reachable; backend restart returns to ready; Postgres data survives restart (volume);
knowledge volume mounted; no secret values and no query strings in container/nginx logs; `docker compose down -v` leaves no containers or volumes.

## History (honest record)
| Run | Result | Cause |
|---|---|---|
| 1 | 3 failures | my script bugs (seed-count assertion, `APP_ENV=development` inherited from the shell) |
| 2 | fixed script, partial | same root causes iterated |
| 3 | build failed | transient buildkit error `parent snapshot ... does not exist`; retried unchanged |
| 4 | **19 passed, 0 failed** | final code |

Teardown: `docker compose -p fvverify down -v` executed; stack removed.

## Not covered
TLS/WSS (plain HTTP in compose), multi-replica behaviour (tickets and rate limits are per process, SEC-14), restore from backup, images scanning.
Full log kept outside the repo; rerun with `pwsh scripts/docker-verify.ps1 [-Keep]`.
