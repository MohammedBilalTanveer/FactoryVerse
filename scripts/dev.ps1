# Starts the full local stack: PostgreSQL (55432), backend + voice gateway (8130), Vite (5180).
# Each server runs in its own PowerShell window so logs stay visible. Close the windows to stop.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

& (Join-Path $PSScriptRoot 'dev-postgres.ps1')

$py = Join-Path $root '.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { throw "Python venv missing: run 'python -m venv .venv' and install backend/requirements.txt + services/requirements.txt" }

function Test-Port([int]$Port) {
  [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

# Seeding while a backend is running can deadlock with its telemetry simulator, so a running backend is left alone.
if (Test-Port 8130) {
  Write-Host 'Backend already running on 8130: skipped migrate, seed and start (stop it first to re-seed).'
} else {
  Push-Location (Join-Path $root 'backend')
  try {
    & $py -m alembic upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed, see the output above.' }
    & $py -m app.seed
    if ($LASTEXITCODE -ne 0) { throw 'Seeding failed, see the output above. Stop any other FactoryVerse backend (e.g. on port 8000) and retry.' }
  } finally { Pop-Location }
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\backend'; & '$py' -m uvicorn app.main:app --host 127.0.0.1 --port 8130"
}

if (Test-Port 5180) {
  Write-Host 'Frontend already running on 5180: not started again.'
} else {
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\frontend'; npx vite --port 5180"
}

Write-Host 'Backend: http://127.0.0.1:8130/api/health'
Write-Host 'App:     http://localhost:5180'
