# Contributing

Setup is in the [README](../README.md).

## Local addresses

| Service | Address |
|---|---|
| App | http://localhost:5180 |
| Backend | http://127.0.0.1:8130 |
| PostgreSQL | 127.0.0.1:55432 |
| Browser tests | 5186 (app) and 8136 (backend) |

## Checks

Run the part you changed, then everything before you share the change.

| Part | Command | Folder |
|---|---|---|
| Backend | `..\.venv\Scripts\python -m pytest -q` | `backend` |
| Voice and agent | `..\.venv\Scripts\python -m pytest -q` | `services` |
| Frontend | `npm run lint`, `npx tsc -b --noEmit` and `npx vitest run` | `frontend` |
| Python lint | `pip install ruff==0.17.7`, then `ruff check backend services infra scripts` | project root |
| Everything | `.\scripts\run-all-tests.ps1 -E2E` | project root |

## Rules that keep the project safe

- **The backend decides.** Priority, permissions and workflow state never come from the model or the browser.
- **The agent proposes, people decide.** Never give it a tool to confirm, approve or publish.
- **One answer per request.** In the voice gateway, answer all tool calls of one model message together. Anything that can arrive twice needs an ID check.
- **One audio source.** Audio reaches the player through a single port that is replaced when a session ends. Never add a second path.
- **Tokens stay out of addresses.** Use the first frame or a one-time ticket for WebSockets.
- **Tests use their own databases.** Browser tests reset the data they run on.
- **Secrets stay in `.env`.** `scripts/secret-scan.py` checks the files Git tracks.

## 3D assets

After you add or change a file in `frontend/public/assets`, update the [credits](../frontend/public/assets/CREDITS.md) and the manifest:

```powershell
python scripts/asset-manifest.py
```
