# Starts the project-local PostgreSQL 17 cluster on 127.0.0.1:55432 (trust auth, loopback only).
# Creates the cluster and databases on first run. Uses the PostgreSQL 17 binaries installed on Windows.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pgBin = if ($env:PG_BIN) { $env:PG_BIN } else { 'C:\Program Files\PostgreSQL\17\bin' }
$data = Join-Path $root '.local\pgdata'
$log = Join-Path $root '.local\postgres.log'
New-Item -ItemType Directory -Force (Join-Path $root '.local') | Out-Null
if (-not (Test-Path (Join-Path $data 'PG_VERSION'))) {
  & "$pgBin\initdb.exe" -D $data -U factoryverse --auth=trust -E UTF8 --locale=C | Out-Null
}
& "$pgBin\pg_isready.exe" -h 127.0.0.1 -p 55432 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Start-Process -FilePath "$pgBin\pg_ctl.exe" -ArgumentList @('-D', "`"$data`"", '-o', '"-p 55432 -c listen_addresses=127.0.0.1"', '-l', "`"$log`"", 'start') -WindowStyle Hidden
  for ($i = 0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; & "$pgBin\pg_isready.exe" -h 127.0.0.1 -p 55432 | Out-Null; if ($LASTEXITCODE -eq 0) { break } }
}
foreach ($db in 'factoryverse', 'factoryverse_test') {
  $exists = & "$pgBin\psql.exe" -h 127.0.0.1 -p 55432 -U factoryverse -d postgres -tAc "select 1 from pg_database where datname='$db'"
  if ($exists -ne '1') { & "$pgBin\createdb.exe" -h 127.0.0.1 -p 55432 -U factoryverse $db }
}
Write-Host 'PostgreSQL ready on 127.0.0.1:55432 (databases: factoryverse, factoryverse_test)'
