$root = Split-Path -Parent $PSScriptRoot
$pgBin = if ($env:PG_BIN) { $env:PG_BIN } else { 'C:\Program Files\PostgreSQL\17\bin' }
& "$pgBin\pg_ctl.exe" -D (Join-Path $root '.local\pgdata') stop -m fast
