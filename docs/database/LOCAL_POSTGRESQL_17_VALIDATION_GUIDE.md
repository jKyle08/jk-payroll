# PayPulse — Local PostgreSQL 17 Validation Environment Guide

This guide reproduces the isolated local PostgreSQL 17 validation environment used to compile and test PayPulse migrations, SQL functions, triggers, RLS policies, grants, and multi-connection concurrency without provisioning paid hosted Supabase resources.

---

## 1. Requirements

- **PostgreSQL:** `17.x` (validated on `PostgreSQL 17.12` official EnterpriseDB portable Windows x64 binaries).
- **Required Extensions:** `plpgsql` (`1.0`), `uuid-ossp` (`1.1`), `pgcrypto` (`1.3`).
- **Optional Static Analyzer:** `plpgsql_check` (not bundled with Windows EDB binaries; requires MSVC/Meson compilation or Linux/container PG 17 package `postgresql-17-plpgsql-check`).
- **Node.js:** `v24.x` (for the multi-connection concurrency harness and Vitest suites).

---

## 2. Isolated Cluster Installation (Windows Portable, No Admin Required)

1. Download and extract official EnterpriseDB PostgreSQL 17 Windows x64 binaries to a user-local directory outside the repository:
   ```powershell
   $dest = "$env:USERPROFILE\.local\pgsql-17"
   New-Item -ItemType Directory -Force -Path $dest | Out-Null
   curl.exe -fSL "https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip" -o "$env:USERPROFILE\.local\pg17.zip"
   tar.exe -xf "$env:USERPROFILE\.local\pg17.zip" -C $dest
   Remove-Item "$env:USERPROFILE\.local\pg17.zip" -Force
   ```
2. Generate a strong local-only password file **outside the repository** (never commit credentials):
   ```powershell
   $pwFile = "$env:USERPROFILE\.local\pgsql-17-local.pw"
   $bytes = New-Object byte[] 24
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   [System.IO.File]::WriteAllText($pwFile, ([Convert]::ToBase64String($bytes) -replace '[+/=]','A'))
   ```
3. Initialize a dedicated cluster on localhost-only port `54329` with `scram-sha-256`:
   ```powershell
   $pgBin = "$env:USERPROFILE\.local\pgsql-17\pgsql\bin"
   $pgData = "$env:USERPROFILE\.local\pgsql-17-data"
   & "$pgBin\initdb.exe" -D $pgData -U postgres --encoding=UTF8 --locale=C --auth=scram-sha-256 --pwfile=$pwFile
   Add-Content "$pgData\postgresql.conf" "`nlisten_addresses = '127.0.0.1'`nport = 54329`npassword_encryption = 'scram-sha-256'`n"
   Set-Content "$pgData\pg_hba.conf" @"
   host    all             all             127.0.0.1/32            scram-sha-256
   host    all             all             ::1/128                 scram-sha-256
   "@
   ```
4. Start the local PostgreSQL 17 instance:
   ```powershell
   & "$pgBin\pg_ctl.exe" -D $pgData -l "$env:USERPROFILE\.local\pgsql-17-server.log" -o "-p 54329" start
   ```

---

## 3. Database, Roles, and Migration Application

Run the idempotent bootstrap & migration script from the repository root:

```powershell
.\scripts\local-pg17\bootstrap-and-migrate.ps1
```

This creates:
- Database `paypulse_local_validation` (owned by `postgres`)
- Supabase-compatible `NOLOGIN` roles: `anon`, `authenticated`, `service_role` (`BYPASSRLS`), `supabase_auth_admin`
- Dedicated least-privilege `LOGIN` roles: `paypulse_migrator`, `paypulse_app_auth` (in `authenticated`), `paypulse_anon` (in `anon`), `paypulse_service_sim` (in `service_role`), `paypulse_readonly`
- Minimal `auth` schema (`auth.users`, `auth.identities`, `auth.uid()`, `auth.jwt()`, `auth.role()`)
- `supabase_migrations.schema_migrations` ledger and applies all 33 migrations in `supabase/migrations/` in strict filename order.

---

## 4. Running Validation & Concurrency Tests

### Unit 1 & Unit 2 Security Validation (Real PostgreSQL 17)
```powershell
$env:PGPASSWORD = [System.IO.File]::ReadAllText("$env:USERPROFILE\.local\pgsql-17-local.pw").Trim()
& "$env:USERPROFILE\.local\pgsql-17\pgsql\bin\psql.exe" -h 127.0.0.1 -p 54329 -U postgres -d paypulse_local_validation -v ON_ERROR_STOP=1 -f scripts\local-pg17\validate-unit1-unit2.sql
```

### Multi-Connection Concurrency Tests (Independent `psql` Sessions)
```powershell
node scripts\local-pg17\test-concurrency.mjs
```

### Existing Embedded PGlite Suite
```powershell
npx vitest run tests/integration/unit1-unit2-rbac-postgres.integration.test.ts --hookTimeout 60000 --testTimeout 60000
```

---

## 5. Disposable Database Reset & Cleanup

To drop and recreate **only** `paypulse_local_validation` (requires explicit confirmation switch and refuses remote hosts):
```powershell
.\scripts\local-pg17\reset-local-db.ps1 -ConfirmDropPaypulseLocalValidation
.\scripts\local-pg17\bootstrap-and-migrate.ps1
```

To stop and remove the entire local PostgreSQL 17 instance:
```powershell
& "$env:USERPROFILE\.local\pgsql-17\pgsql\bin\pg_ctl.exe" -D "$env:USERPROFILE\.local\pgsql-17-data" stop -m fast
Remove-Item -Recurse -Force "$env:USERPROFILE\.local\pgsql-17-data", "$env:USERPROFILE\.local\pgsql-17-local.pw"
```

---

## 6. Known Limitations & Simulation Boundaries

1. **Supabase Auth / PostgREST Simulation:** Local `auth.uid()`, `auth.jwt()`, and `auth.role()` read session GUCs (`request.jwt.claim.*`), and `service_role` is simulated with a `BYPASSRLS` role. This does **not** test Supabase GoTrue JWT signing, PostgREST HTTP header translation, or Supabase Cloud network policies.
2. **`plpgsql_check` Unavailable on Windows Without MSVC:** Official EDB Windows binaries do not ship `plpgsql_check`. Run `plpgsql_check` in Linux/Docker CI (`postgresql-17-plpgsql-check`) before hosted staging deployment.
3. **Not a Substitute for Hosted Staging Parity:** Passing locally validates PostgreSQL 17 SQL compilation, triggers, constraints, RLS, and multi-session concurrency, but does **not** prove remote migration-ledger parity (Gate 3) or Migration #31 remote parity (Gate 4).
