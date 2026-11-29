<#
.SYNOPSIS
  Safely drops and recreates ONLY the disposable local paypulse_local_validation database.
.DESCRIPTION
  Enforces strict localhost-only and exact database-name checks, and requires the
  explicit -ConfirmDropPaypulseLocalValidation switch before performing any destructive action.
#>
param(
  [switch]$ConfirmDropPaypulseLocalValidation,
  [string]$PgBin = "$env:USERPROFILE\.local\pgsql-17\pgsql\bin",
  [string]$PgHost = "127.0.0.1",
  [int]$PgPort = 54329,
  [string]$Database = "paypulse_local_validation",
  [string]$SuperUser = "postgres",
  [string]$PasswordFile = "$env:USERPROFILE\.local\pgsql-17-local.pw"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not $ConfirmDropPaypulseLocalValidation) {
  throw "REFUSED: Destructive reset requires -ConfirmDropPaypulseLocalValidation."
}
if ($PgHost -notin @("127.0.0.1", "localhost")) {
  throw "SAFETY ABORT: Refusing to drop database on non-localhost host '$PgHost'."
}
if ($Database -ne "paypulse_local_validation") {
  throw "SAFETY ABORT: Refusing to drop '$Database'. Only 'paypulse_local_validation' may be reset."
}

if (-not $env:PGPASSWORD) {
  $env:PGPASSWORD = [System.IO.File]::ReadAllText($PasswordFile).Trim()
}

& "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$Database' AND pid <> pg_backend_pid();"
& "$PgBin\dropdb.exe" --if-exists -h $PgHost -p $PgPort -U $SuperUser $Database
& "$PgBin\createdb.exe" -h $PgHost -p $PgPort -U $SuperUser -O $SuperUser $Database
Write-Output "Disposable database '$Database' dropped and recreated on ${PgHost}:${PgPort}."
