# Runs every local quality gate that .github/workflows/ci.yml runs, prints a PASS/FAIL/SKIP table with the
# evidence label of each gate, and writes docs/evidence/TEST_RUN_<timestamp>.md (no secrets, no tokens).
#
#   pwsh scripts/run-all-tests.ps1                 # Gate 1 + Gate 2 (everything that needs no cloud)
#   pwsh scripts/run-all-tests.ps1 -Quick          # skip RAG/E2E/Docker
#   pwsh scripts/run-all-tests.ps1 -Docker         # also run scripts/docker-verify.ps1 (needs a Docker daemon)
#   pwsh scripts/run-all-tests.ps1 -E2E            # also run Playwright (browser E2E + axe) on this worktree's ports
#
# Environment: reads the repo-root .env for DATABASE_URL / TEST_DATABASE_URL like the app does.
# Cloud gates (TYPED-LIVE, MIC-LIVE, CLOUD-RUNTIME, live embeddings) are NEVER run here and are reported NOT RUN.
param([switch]$Quick, [switch]$Docker, [switch]$E2E, [string]$Python = '')
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if (-not $Python) {
    $candidates = @("$root\.venv\Scripts\python.exe", "$root\..\FactoryVerse\.venv\Scripts\python.exe")
    $Python = ($candidates | Where-Object { Test-Path $_ } | Select-Object -First 1)
    if (-not $Python) { $Python = 'python' }
}
$rows = New-Object System.Collections.Generic.List[object]
function Gate([string]$Name, [string]$Label, [string]$Dir, [scriptblock]$Cmd, [switch]$Skip, [string]$Why = '') {
    if ($Skip) { $rows.Add([pscustomobject]@{ Gate = $Name; Label = $Label; Result = 'SKIP'; Detail = $Why; Seconds = 0 }); Write-Host "SKIP $Name ($Why)"; return }
    Write-Host "`n=== $Name [$Label] ===" -ForegroundColor Cyan
    $sw = [Diagnostics.Stopwatch]::StartNew()
    Push-Location (Join-Path $root $Dir)
    $out = & $Cmd 2>&1 | Tee-Object -Variable captured | Out-Host
    $code = $LASTEXITCODE
    Pop-Location
    $sw.Stop()
    $tail = ($captured | Out-String).Trim().Split("`n") | Where-Object { $_ -match 'passed|failed|error|Tests |ok|built in|OK' } | Select-Object -Last 1
    $rows.Add([pscustomobject]@{ Gate = $Name; Label = $Label; Result = $(if ($code -eq 0) { 'PASS' } else { 'FAIL' }); Detail = "$tail".Trim(); Seconds = [int]$sw.Elapsed.TotalSeconds })
}

Gate 'secret scan'            'SECURITY'        '.'        { & $Python scripts/secret-scan.py }
Gate 'asset manifest'         'UNIT'            '.'        { & $Python scripts/asset-manifest.py --check }
Gate 'backend (all; includes the migration up/down/up round trip on the test DB)' 'UNIT + API-INTEGRATION' 'backend' { & $Python -m pytest -q -rsxX --ignore=tests/security --ignore=tests/rag }
Gate 'backend security'       'SECURITY'        'backend'  { & $Python -m pytest tests/security -q -rxX }
Gate 'backend rag'            'RAG-EVAL'        'backend'  { & $Python -m pytest tests/rag -q -rs } -Skip:$Quick -Why 'Quick'
Gate 'services'               'UNIT + MOCKED-AI + OFFLINE-RULES' 'services' { & $Python -m pytest -q -rs }
Gate 'frontend vitest'        'UNIT'            'frontend' { npx vitest run }
Gate 'typescript'             'UNIT'            'frontend' { npx tsc -b }
Gate 'frontend lint'          'UNIT'            'frontend' { npm run lint }
Gate 'frontend build'         'UNIT'            'frontend' { npm run build }
# Browser tests reset the demo data: they get their own database, never the development one.
$devDatabase = $env:DATABASE_URL; $devEmbedding = $env:GEMINI_EMBEDDING_MODEL
if ($E2E) {
    $e2eDatabase = & $Python scripts/e2e-database.py
    if ($LASTEXITCODE -ne 0) { Write-Error 'No database for the browser tests; skipping them.'; $E2E = $false }
    else { $env:DATABASE_URL = $e2eDatabase; $env:GEMINI_EMBEDDING_MODEL = ' ' }
}
Gate 'e2e database: migrate + seed (factoryverse_e2e)' 'API-INTEGRATION' 'backend' { & $Python -m alembic upgrade head; if ($LASTEXITCODE -eq 0) { & $Python -m app.seed --reset } } -Skip:(-not $E2E) -Why 'pass -E2E'
Gate 'playwright E2E + axe'   'BROWSER-E2E + ACCESSIBILITY' 'frontend' { $env:E2E_PYTHON = $Python; npx playwright test -c e2e/playwright.config.ts } -Skip:(-not $E2E) -Why 'pass -E2E (needs migrated + seeded DB and Chromium)'
$env:DATABASE_URL = $devDatabase; $env:GEMINI_EMBEDDING_MODEL = $devEmbedding
Gate 'docker compose verify'  'API-INTEGRATION + SECURITY' '.' { pwsh -NoProfile -File scripts/docker-verify.ps1 } -Skip:(-not $Docker) -Why 'pass -Docker (needs a Docker daemon)'
foreach ($n in 'TYPED-LIVE (real Gemini typed call)', 'MIC-LIVE (browser microphone -> Gemini Live)', 'CLOUD-RUNTIME (deployed Agent Runtime)', 'RAG-EVAL hybrid with live embeddings') {
    $rows.Add([pscustomobject]@{ Gate = $n; Label = ($n -split ' ')[0]; Result = 'NOT RUN'; Detail = 'needs real cloud credentials and a human; never run by this script'; Seconds = 0 })
}

Write-Host "`n==== SUMMARY ====" -ForegroundColor Green
$rows | Format-Table Gate, Label, Result, Seconds, Detail -AutoSize -Wrap | Out-Host
$dir = Join-Path $root 'docs\evidence'; New-Item -ItemType Directory -Force $dir | Out-Null
$file = Join-Path $dir ("TEST_RUN_{0}.md" -f (Get-Date -Format 'yyyyMMdd-HHmm'))
$md = @("# Test run $(Get-Date -Format 'yyyy-MM-dd HH:mm')", '', "Commit: $(git rev-parse --short HEAD 2>$null)  Branch: $(git branch --show-current 2>$null)", '',
        '| Gate | Evidence label | Result | Seconds | Detail |', '|---|---|---|---|---|')
foreach ($r in $rows) { $md += "| $($r.Gate) | $($r.Label) | **$($r.Result)** | $($r.Seconds) | $($r.Detail -replace '\|','/') |" }
Set-Content -Path $file -Value $md -Encoding utf8
Write-Host "Report: $file"
$failed = @($rows | Where-Object Result -eq 'FAIL').Count
exit $(if ($failed) { 1 } else { 0 })
