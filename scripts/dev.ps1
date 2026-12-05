# Starts the full local stack: PostgreSQL (55432), backend + voice gateway (8130), Vite (5180).
# Each server runs in its own PowerShell window so logs stay visible. Close the windows to stop.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

& (Join-Path $PSScriptRoot 'dev-postgres.ps1')

$py = Join-Path $root '.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { throw "Python venv missing: run 'python -m venv .venv' and install backend/requirements.txt + services/requirements.txt" }

Push-Location (Join-Path $root 'backend')
& $py -m alembic upgrade head
& $py -m app.seed
Pop-Location

Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\backend'; & '$py' -m uvicorn app.main:app --host 127.0.0.1 --port 8130"
Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\frontend'; npx vite --port 5180"

Write-Host 'Backend: http://127.0.0.1:8130/api/health'
Write-Host 'App:     http://localhost:5180'
