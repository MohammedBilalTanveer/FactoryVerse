# Verifies the Docker Compose stack end to end and prints a PASS/FAIL line per step.
#   clean build -> up -> health -> migrations at head -> seed -> login (production mode) -> restart (data kept)
#   -> down -v (teardown). Uses throw-away random secrets (never printed) and isolated ports/project name.
# Usage:  pwsh scripts/docker-verify.ps1 [-WebPort 8186] [-ApiPort 8236] [-PgPort 55436] [-Keep]
param([int]$WebPort = 8186, [int]$ApiPort = 8236, [int]$PgPort = 55436, [switch]$Keep)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
function Secret([int]$n = 40) { -join ((48..57) + (65..90) + (97..122) | Get-Random -Count $n | ForEach-Object { [char]$_ }) }
$demoPw = Secret 20
$env:POSTGRES_PASSWORD = Secret 24
$env:JWT_SECRET = Secret 48
$env:SERVICE_API_TOKEN = Secret 48
$env:DEMO_USER_PASSWORD = $demoPw
$env:COMPOSE_PROJECT_NAME = 'fvverify'
$env:APP_ENV = 'production'      # never inherit a developer shell's APP_ENV
$env:LOG_LEVEL = 'INFO'
$env:GEMINI_API_KEY = ''
$env:FV_WEB_PORT = "$WebPort"; $env:FV_API_PORT = "$ApiPort"; $env:FV_PG_PORT = "$PgPort"
$env:CORS_ORIGINS = "http://localhost:$WebPort"
$results = [ordered]@{}
function Step($name, [scriptblock]$body) {
    try { $ok = & $body } catch { $ok = $false; Write-Host "  error: $($_.Exception.Message)" }
    $results[$name] = [bool]$ok
    Write-Host ("{0,-4} {1}" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name)
}
function WaitHttp($url, $seconds = 120) {
    $end = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $end) {
        try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5; if ($r.StatusCode -eq 200) { return $true } } catch {}
        Start-Sleep -Seconds 3
    }
    return $false
}
$api = "http://127.0.0.1:$ApiPort"; $web = "http://127.0.0.1:$WebPort"

Step 'docker daemon reachable' { (docker version --format '{{.Server.Version}}' 2>$null) -match '^\d' }
Step 'compose config refuses missing secrets' {
    $saved = $env:JWT_SECRET; $env:JWT_SECRET = ''
    $out = docker compose config 2>&1 | Out-String; $env:JWT_SECRET = $saved
    $out -match 'JWT_SECRET'
}
Step 'compose build + up (clean volumes)' {
    docker compose down -v --remove-orphans 2>&1 | Out-Null
    docker compose up --build -d 2>&1 | Out-Host
    $LASTEXITCODE -eq 0
}
Step 'backend /api/ready = 200 (db + migrations at head)' { WaitHttp "$api/api/ready" 180 }
Step 'readiness body reports migrations ok' { ((Invoke-RestMethod "$api/api/ready").checks.migrations) -eq 'ok' }
Step 'web /healthz and SPA index served' { (WaitHttp "$web/healthz" 60) -and ((Invoke-WebRequest "$web/" -UseBasicParsing).Content -match '<div id="root"') }
Step 'API reachable through web proxy' { (Invoke-RestMethod "$web/api/health").status -eq 'ok' }
Step 'alembic revision is head' {
    $rev = (docker compose exec -T backend python -m alembic current 2>&1 | Out-String)
    $head = (docker compose exec -T backend python -m alembic heads 2>&1 | Out-String)
    $m = [regex]::Match($head, '^(\w+)'); $rev -match $m.Groups[1].Value
}
Step 'seed applied (assets present)' { [int](docker compose exec -T postgres psql -U factoryverse -d factoryverse -tAc 'select count(*) from assets' | Out-String).Trim() -gt 0 }
Step 'production mode: demo login is 404' {
    try { Invoke-WebRequest "$api/api/auth/demo-users" -UseBasicParsing | Out-Null; $false } catch { $_.Exception.Response.StatusCode.value__ -eq 404 }
}
Step 'production mode: API docs disabled' {
    try { Invoke-WebRequest "$api/openapi.json" -UseBasicParsing | Out-Null; $false } catch { $_.Exception.Response.StatusCode.value__ -eq 404 }
}
$token = $null
Step 'real login works (password auth)' {
    $body = @{ username = 'operator.ravi'; password = $demoPw } | ConvertTo-Json
    $r = Invoke-RestMethod -Method Post -Uri "$web/api/auth/login" -ContentType 'application/json' -Body $body
    $script:token = $r.accessToken; [bool]$script:token
}
Step 'wrong password rejected (401)' {
    try { Invoke-RestMethod -Method Post -Uri "$web/api/auth/login" -ContentType 'application/json' -Body (@{username='operator.ravi';password='nope'}|ConvertTo-Json) | Out-Null; $false } catch { $_.Exception.Response.StatusCode.value__ -eq 401 }
}
Step 'ws ticket issued (HTTPS-style handshake prerequisite)' {
    $r = Invoke-RestMethod -Method Post -Uri "$web/api/auth/ws-ticket" -Headers @{Authorization="Bearer $script:token"} -ContentType 'application/json' -Body '{}'
    [bool]$r.ticket
}
Step 'persistence across backend restart' {
    $before = (docker compose exec -T postgres psql -U factoryverse -d factoryverse -tAc 'select count(*) from assets' | Out-String).Trim()
    docker compose restart backend 2>&1 | Out-Null
    $ok = WaitHttp "$api/api/ready" 120
    $after = (docker compose exec -T postgres psql -U factoryverse -d factoryverse -tAc 'select count(*) from assets' | Out-String).Trim()
    $ok -and $before -eq $after
}
Step 'persistence across full stop/start (volume kept)' {
    docker compose stop 2>&1 | Out-Null; docker compose start 2>&1 | Out-Null
    (WaitHttp "$api/api/ready" 120) -and ((Invoke-RestMethod -Method Post -Uri "$web/api/auth/login" -ContentType 'application/json' -Body (@{username='operator.ravi';password=$demoPw}|ConvertTo-Json)).accessToken)
}
Step 'no secret values in container logs' {
    $logs = docker compose logs --no-color 2>&1 | Out-String
    -not ($logs.Contains($env:JWT_SECRET) -or $logs.Contains($env:SERVICE_API_TOKEN) -or $logs.Contains($demoPw) -or $logs.Contains($env:POSTGRES_PASSWORD))
}
Step 'nginx access log has no query strings' {
    $logs = docker compose logs --no-color web 2>&1 | Out-String
    -not ($logs -match '\?(token|ticket)=')
}
if (-not $Keep) {
    Step 'teardown (down -v)' { docker compose down -v --remove-orphans 2>&1 | Out-Host; (docker ps -a --filter 'label=com.docker.compose.project=fvverify' -q | Measure-Object).Count -eq 0 }
}
$failed = @($results.GetEnumerator() | Where-Object { -not $_.Value }).Count
Write-Host "`nDocker verification: $($results.Count - $failed) passed, $failed failed"
exit $(if ($failed) { 1 } else { 0 })
