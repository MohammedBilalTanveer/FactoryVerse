# FactoryVerse: Talk to Your Factory

A 3D factory where a worker reports a machine problem by voice or text, and the report becomes an approved, traceable work order.

Team **VOXELNEX** · Build with Google Gemini · PS-02 Voice-Driven Agentic Workflow Automation · [Live demo](https://factory-verse.vercel.app)

![Overview of the 3D factory with machine status labels](docs/images/factory-world.webp)

## What it does

1. The worker says *"CNC Milling Centre A is vibrating badly"*, by voice or in the text box.
2. The agent finds the machine and gathers evidence: sensor readings, maintenance history, the approved procedure and spare parts.
3. It proposes a work order with citations. Nothing is submitted until the worker confirms.
4. High-risk work goes to a supervisor, who can't approve their own request.
5. The work order is created, and the 3D factory updates for everyone.

The worker can interrupt, correct the machine ("no, the hydraulic press"), or use the screen without the microphone. The backend decides priority, permissions and state changes, not the AI model.

| Report and evidence | Supervisor approval |
|---|---|
| ![A fault report in the assistant panel with the proposed work order](docs/images/voice-report.webp) | ![Approval queue showing the reasons and evidence for a request](docs/images/approvals.webp) |
| **Knowledge library** | **Analytics** |
| ![List of approved maintenance procedures](docs/images/knowledge.webp) | ![Plant analytics with simulated figures](docs/images/analytics.webp) |

The factory is a prototype: all telemetry is simulated and it doesn't control real machines.

## How it works

```
Browser (React, Three.js)
   │  REST + live events              │  voice: audio and text
   ▼                                  ▼
FastAPI backend ◄──── tools ──── Voice gateway ◄──► Gemini Live
   │                                  │
   ▼                                  ▼
PostgreSQL                       Operations agent (Google ADK)
workflow, audit, procedures      local, Google Agent Runtime, or offline rules
```

Without Google credentials the app runs in offline mode: typed input and fixed rules, with the same workflow and approvals. The assistant panel always shows which mode is active.

## Run it locally

You need Windows with PowerShell, Python 3.12, Node 22 and PostgreSQL 17.

Install once:

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r backend\requirements.txt -r services\requirements.txt
npm ci --prefix frontend
Copy-Item .env.example .env
```

Set `JWT_SECRET` and `SERVICE_API_TOKEN` in `.env` to long random values. Then start everything:

```powershell
.\scripts\dev.ps1
```

Open http://localhost:5180 and choose a demo person. **Demo → Reset** restores the sample data. To use Docker instead, see [docker-compose.yml](docker-compose.yml).

To turn on Gemini voice, add your credentials and model names to `.env`. The settings are explained in [.env.example](.env.example).

## Test it

```powershell
.\scripts\run-all-tests.ps1 -E2E
```

This runs the secret scan, backend, voice and frontend tests, type check, build, and browser tests with accessibility checks. Browser tests use their own database.

## Project structure

| Folder | Contents |
|---|---|
| `frontend/` | React app and 3D factory |
| `backend/` | API, workflow, permissions, knowledge search, database |
| `services/` | Voice gateway and operations agent |
| `data/` | Sample machines, layout, rules and procedures |
| `blender/` | Script that generates the outdoor models |
| `infra/` | Docker and Google Agent Runtime deployment |
| `docs/` | Documentation |

## Documentation

- [How it meets the challenge](docs/PROBLEM_STATEMENT_ALIGNMENT.md)
- [Demo script](docs/DEMO_SCRIPT.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md)
- [All documentation](docs/README.md)

Third-party assets are CC0; see the [credits](frontend/public/assets/CREDITS.md).
