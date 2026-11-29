<#
.SYNOPSIS
  Idempotent local PostgreSQL 17 bootstrap & migration applier for PayPulse validation.
.DESCRIPTION
  Creates the dedicated paypulse_local_validation database, isolated local roles,
  standard extensions (uuid-ossp, pgcrypto), Supabase-compatible auth schema baseline,
  and applies all migrations from supabase/migrations/ in strict filename order.
  Refuses to execute against any non-localhost host or any database other than
  paypulse_local_validation.
#>
param(
  [string]$PgBin = "$env:USERPROFILE\.local\pgsql-17\pgsql\bin",
  [string]$PgHost = "127.0.0.1",
  [int]$PgPort = 54329,
  [string]$Database = "paypulse_local_validation",
  [string]$SuperUser = "postgres",
  [string]$PasswordFile = "$env:USERPROFILE\.local\pgsql-17-local.pw"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Safety guards against remote or unintended execution
if ($PgHost -notin @("127.0.0.1", "localhost")) {
  throw "SAFETY ABORT: Refusing to operate on non-localhost host '$PgHost'."
}
if ($Database -ne "paypulse_local_validation") {
  throw "SAFETY ABORT: Refusing to operate on database '$Database'. Only 'paypulse_local_validation' is permitted."
}
if (-not (Test-Path "$PgBin\psql.exe")) {
  throw "PostgreSQL 17 binaries not found at '$PgBin'."
}

if (-not $env:PGPASSWORD) {
  if (-not (Test-Path $PasswordFile)) {
    throw "Set PGPASSWORD in your shell or provide -PasswordFile pointing to a local-only password file outside the repository."
  }
  $env:PGPASSWORD = [System.IO.File]::ReadAllText($PasswordFile).Trim()
}

& "$PgBin\pg_isready.exe" -h $PgHost -p $PgPort -q
if ($LASTEXITCODE -ne 0) {
  throw "PostgreSQL 17 server is not accepting connections on ${PgHost}:${PgPort}."
}

# 1. Create dedicated database if missing
$exists = & "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$Database'"
if ($exists -ne "1") {
  & "$PgBin\createdb.exe" -h $PgHost -p $PgPort -U $SuperUser -O $SuperUser $Database
}

# 2. Bootstrap roles, extensions, migration ledger, and auth schema baseline
$pwEsc = $env:PGPASSWORD.Replace("'", "''")
$baselineSql = @"
DO `$`$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    CREATE ROLE supabase_auth_admin NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_migrator') THEN
    CREATE ROLE paypulse_migrator LOGIN PASSWORD '$pwEsc' NOSUPERUSER NOCREATEDB CREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_app_auth') THEN
    CREATE ROLE paypulse_app_auth LOGIN PASSWORD '$pwEsc' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE authenticated;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_anon') THEN
    CREATE ROLE paypulse_anon LOGIN PASSWORD '$pwEsc' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE anon;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_service_sim') THEN
    CREATE ROLE paypulse_service_sim LOGIN PASSWORD '$pwEsc' NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS IN ROLE service_role;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_readonly') THEN
    CREATE ROLE paypulse_readonly LOGIN PASSWORD '$pwEsc' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END `$`$;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  status TEXT NOT NULL
);

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY,
  email TEXT,
  confirmation_token TEXT DEFAULT '',
  recovery_token TEXT DEFAULT '',
  email_change_token_new TEXT DEFAULT '',
  email_change TEXT DEFAULT '',
  email_change_token_current TEXT DEFAULT '',
  phone_change TEXT DEFAULT '',
  phone_change_token TEXT DEFAULT '',
  reauthentication_token TEXT DEFAULT '',
  raw_app_meta_data JSONB DEFAULT '{}'::jsonb,
  raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS auth.identities (
  id UUID,
  user_id UUID REFERENCES auth.users(id),
  provider_id TEXT,
  identity_data JSONB DEFAULT '{}'::jsonb,
  provider TEXT,
  last_sign_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  PRIMARY KEY (provider_id, provider)
);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS `$`$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
`$`$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB AS `$`$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::JSONB, '{}'::jsonb);
`$`$ LANGUAGE sql STABLE;
CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS `$`$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'anon');
`$`$ LANGUAGE sql STABLE;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, paypulse_readonly;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, paypulse_readonly;
GRANT USAGE ON SCHEMA supabase_migrations TO paypulse_readonly;
GRANT SELECT ON supabase_migrations.schema_migrations TO paypulse_readonly;
"@

$baselineSql | & "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d $Database -v ON_ERROR_STOP=1 -q

# 3. Apply pending migrations in strict filename order
$files = Get-ChildItem "supabase\migrations\*.sql" | Sort-Object Name
foreach ($f in $files) {
  $ver = ($f.Name -split '_')[0]
  $already = & "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d $Database -tAc "SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '$ver' AND status = 'APPLIED'"
  if ($already -eq "1") {
    Write-Output "[SKIP] Already applied: $($f.Name)"
    continue
  }
  & "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d $Database -v ON_ERROR_STOP=1 -f $f.FullName | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Migration failed: $($f.Name)"
  }
  & "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d $Database -q -c "INSERT INTO supabase_migrations.schema_migrations (version, name, status) VALUES ('$ver', '$($f.Name)', 'APPLIED');"
  Write-Output "[PASS] Applied: $($f.Name)"
}

# Mirror Supabase operational table grants for service_role without altering locked-down Unit 1 tables
& "$PgBin\psql.exe" -h $PgHost -p $PgPort -U $SuperUser -d $Database -q -c "GRANT SELECT, INSERT, UPDATE, DELETE ON public.organization_members, public.user_roles TO service_role;"
Write-Output "Bootstrap and migration completed cleanly on ${PgHost}:${PgPort}/${Database}."
