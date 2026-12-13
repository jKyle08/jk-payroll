#!/usr/bin/env node
// ==============================================================================
// PAYPULSE — P5.6B.7C (WP-C): POSTGRESQL 17 REPLAY & plpgsql_check VALIDATOR
// File: scripts/ci/pg17-replay-and-plpgsql-check.mjs
//
// Isolated, zero-secret PostgreSQL 17 validation script:
//   1. Verifies localhost-only target & PostgreSQL >= 17 server version.
//   2. Bootstraps Supabase-compatible local baseline (roles, extensions, auth stubs).
//   3. Replays all supabase/migrations/*.sql in strict filename order (ON_ERROR_STOP=1).
//   4. Audits schema invariants & SECURITY DEFINER search_path (0 pg_temp).
//   5. Enables `plpgsql_check` extension (fails closed in CI if unavailable).
//   6. Dynamically discovers 100% of PL/pgSQL functions (non-trigger + trigger
//      functions paired with every pg_trigger.tgrelid attachment).
//   7. Runs plpgsql_check_function_tb() and classifies diagnostics via explicit
//      blocking/informational policy.
//   8. Writes machine-readable JSON + human-readable Markdown reports.
// ==============================================================================

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SECURITY_WARNING_RE =
  /\b(sql\s*injection|security|search_path|dynamic\s+sql|execute\s+format|unquoted\s+identifier|privilege|definer)\b/i;

export function classifyPlpgsqlCheckDiagnostic(diag) {
  const level = String(diag.level || '').toLowerCase().trim();
  const text = `${diag.message || ''} ${diag.detail || ''} ${diag.hint || ''} ${diag.sqlstate || ''}`;

  if (level === 'error') {
    return { category: 'CRITICAL_ERROR', blocking: true };
  }
  if (level === 'warning' && (SECURITY_WARNING_RE.test(text) || String(diag.sqlstate || '') === '42501')) {
    return { category: 'SECURITY_WARNING', blocking: true };
  }
  if (level === 'warning') {
    return { category: 'INFORMATIONAL_WARNING', blocking: false };
  }
  return { category: 'INFORMATIONAL_EXTRA', blocking: false };
}

export function evaluateValidationGate(report) {
  const blockingReasons = [];

  if (report.migrationReplay?.failedMigration) {
    blockingReasons.push(`Migration replay failed at ${report.migrationReplay.failedMigration}`);
  }
  if (!report.extensionStatus?.plpgsqlCheckInstalled && !report.options?.allowMissingPlpgsqlCheck) {
    blockingReasons.push('plpgsql_check extension is not installed or unavailable');
  }
  if ((report.schemaAudit?.securityDefinerWithPgTempCount ?? 0) > 0) {
    blockingReasons.push(
      `${report.schemaAudit.securityDefinerWithPgTempCount} PL/pgSQL SECURITY DEFINER function(s) retain pg_temp in search_path`
    );
  }
  if ((report.plpgsqlCheck?.counts?.criticalErrors ?? 0) > 0) {
    blockingReasons.push(`${report.plpgsqlCheck.counts.criticalErrors} critical plpgsql_check error(s) detected`);
  }
  if ((report.plpgsqlCheck?.counts?.securityWarnings ?? 0) > 0) {
    blockingReasons.push(`${report.plpgsqlCheck.counts.securityWarnings} security-relevant plpgsql_check warning(s) detected`);
  }

  return {
    passed: blockingReasons.length === 0,
    blockingReasons,
  };
}

function parseArgs(argv) {
  const opts = {
    reportJson: 'test-results/ci/pg17-plpgsql-check.json',
    reportMd: 'test-results/ci/pg17-plpgsql-check.md',
    allowMissingPlpgsqlCheck: false,
    skipBootstrap: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--report-json' && argv[i + 1]) opts.reportJson = argv[++i];
    else if (arg === '--report-md' && argv[i + 1]) opts.reportMd = argv[++i];
    else if (arg === '--allow-missing-plpgsql-check') opts.allowMissingPlpgsqlCheck = true;
    else if (arg === '--skip-bootstrap') opts.skipBootstrap = true;
  }
  return opts;
}

const CATEGORY_RANK = {
  CRITICAL_ERROR: 0,
  SECURITY_WARNING: 1,
  INFORMATIONAL_WARNING: 2,
  INFORMATIONAL_EXTRA: 3,
};

export function sortDiagnosticsForReport(diagnostics) {
  return [...(diagnostics || [])].sort((a, b) => {
    const blockDiff = (b.blocking ? 1 : 0) - (a.blocking ? 1 : 0);
    if (blockDiff !== 0) return blockDiff;
    const rankDiff = (CATEGORY_RANK[a.category] ?? 9) - (CATEGORY_RANK[b.category] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    const schemaDiff = String(a.schema || '').localeCompare(String(b.schema || ''));
    if (schemaDiff !== 0) return schemaDiff;
    const nameDiff = String(a.name || '').localeCompare(String(b.name || ''));
    if (nameDiff !== 0) return nameDiff;
    const relDiff = String(a.relname || '').localeCompare(String(b.relname || ''));
    if (relDiff !== 0) return relDiff;
    return (a.lineno ?? Number.MAX_SAFE_INTEGER) - (b.lineno ?? Number.MAX_SAFE_INTEGER);
  });
}

export function buildMarkdownReport(report) {
  const sortedDiags = sortDiagnosticsForReport(report.plpgsqlCheck.diagnostics);
  const blockingDiags = sortedDiags.filter((d) => d.blocking);
  const nonBlockingDiags = sortedDiags.filter((d) => !d.blocking);
  const totalDiags = sortedDiags.length;

  const lines = [
    '# PayPulse — PostgreSQL 17 Replay & `plpgsql_check` Validation Report',
    '',
    `- **Timestamp:** ${report.timestamp}`,
    `- **PostgreSQL Version:** \`${report.serverVersion || 'unknown'}\``,
    `- **Database:** \`${report.database}\` on \`${report.host}:${report.port}\``,
    `- **Migrations Applied:** \`${report.migrationReplay.appliedCount} / ${report.migrationReplay.totalCount}\``,
    `- **\`plpgsql_check\` Installed:** \`${report.extensionStatus.plpgsqlCheckInstalled}\` (version: \`${report.extensionStatus.plpgsqlCheckVersion || 'N/A'}\`)`,
    `- **Functions Discovered:** \`${report.plpgsqlCheck.discoveredFunctionsTotal}\` (\`${report.plpgsqlCheck.nonTriggerFunctionsCount}\` non-trigger, \`${report.plpgsqlCheck.triggerFunctionsCount}\` trigger across \`${report.plpgsqlCheck.triggerAttachmentsChecked}\` trigger attachments)`,
    `- **Blocking Diagnostics / Total Diagnostics:** **\`${blockingDiags.length}\` blocking / \`${totalDiags}\` total**`,
    `- **Overall Gate Status:** **\`${report.gate.passed ? 'PASS' : 'FAIL'}\`**`,
    '',
    '## Schema & Security Invariants',
    '',
    `| Metric | Observed Value |`,
    `| :--- | :---: |`,
    `| Public tables (RLS enabled) | ${report.schemaAudit.rlsEnabledPublicTables} / ${report.schemaAudit.publicTables} |`,
    `| Private tables | ${report.schemaAudit.privateTables} |`,
    `| Policies / Triggers | ${report.schemaAudit.totalPolicies} / ${report.schemaAudit.totalTriggers} |`,
    `| PL/pgSQL \`SECURITY DEFINER\` with \`pg_temp\` | ${report.schemaAudit.securityDefinerWithPgTempCount} |`,
    '',
    '## `plpgsql_check` Diagnostic Summary',
    '',
    `| Category | Policy | Count |`,
    `| :--- | :---: | :---: |`,
    `| Critical Errors (\`level = error\`) | **BLOCKING** | ${report.plpgsqlCheck.counts.criticalErrors} |`,
    `| Security Warnings | **BLOCKING** | ${report.plpgsqlCheck.counts.securityWarnings} |`,
    `| Informational Warnings | Report Only | ${report.plpgsqlCheck.counts.informationalWarnings} |`,
    `| Informational Extra / Performance | Report Only | ${report.plpgsqlCheck.counts.informationalExtra} |`,
    `| **Total Diagnostics** | **All** | **${totalDiags}** |`,
    '',
  ];

  if (report.gate.blockingReasons.length > 0) {
    lines.push('## Blocking Failure Reasons', '');
    for (const reason of report.gate.blockingReasons) {
      lines.push(`- ${reason}`);
    }
    lines.push('');
  }

  lines.push(`## Blocking Diagnostics (${blockingDiags.length})`, '');
  if (blockingDiags.length === 0) {
    lines.push('_None — 0 blocking critical errors or security warnings detected._', '');
  } else {
    lines.push('| Schema.Function | Relid | Level | SQLSTATE | Category | Line | Message |', '| :--- | :--- | :---: | :---: | :---: | :---: | :--- |');
    for (const d of blockingDiags) {
      const msg = String(d.message || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push(`| \`${d.schema}.${d.name}\` | \`${d.relname || '-'}\` | \`${d.level}\` | \`${d.sqlstate || '-'}\` | \`${d.category}\` | ${d.lineno ?? '-'} | ${msg} |`);
    }
    lines.push('');
  }

  if (nonBlockingDiags.length > 0) {
    const grouped = new Map();
    for (const d of nonBlockingDiags) {
      const key = `${d.level}|||${d.message}`;
      grouped.set(key, (grouped.get(key) || 0) + 1);
    }
    const groupedRows = [...grouped.entries()].sort((a, b) => b[1] - a[1]);

    lines.push(
      `## Non-Blocking Diagnostics Summary (${nonBlockingDiags.length} total — informational notices & performance hints)`,
      '',
      '| Level | Message | Count |',
      '| :---: | :--- | ---: |'
    );
    for (const [key, count] of groupedRows) {
      const [lvl, msg] = key.split('|||');
      lines.push(`| \`${lvl}\` | ${String(msg).replace(/\|/g, '\\|')} | ${count} |`);
    }
    lines.push('');

    const previewLimit = 50;
    const shown = nonBlockingDiags.slice(0, previewLimit);
    lines.push(
      `### Non-Blocking Diagnostics Detail (Showing ${shown.length} of ${nonBlockingDiags.length}; full ${totalDiags}-row inventory preserved in JSON artifact)`,
      '',
      '| Schema.Function | Relid | Level | Category | Line | Message |',
      '| :--- | :--- | :---: | :---: | :---: | :--- |'
    );
    for (const d of shown) {
      const msg = String(d.message || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push(`| \`${d.schema}.${d.name}\` | \`${d.relname || '-'}\` | \`${d.level}\` | \`${d.category}\` | ${d.lineno ?? '-'} | ${msg} |`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const isWin = process.platform === 'win32';
  const pgBin = process.env.PG17_BIN || (isWin ? path.join(os.homedir(), '.local', 'pgsql-17', 'pgsql', 'bin') : '');
  const psql = pgBin ? path.join(pgBin, isWin ? 'psql.exe' : 'psql') : 'psql';
  const host = process.env.PGHOST || '127.0.0.1';
  const port = process.env.PGPORT || '54329';
  const database = process.env.PGDATABASE || 'paypulse_ci_validation';
  const user = process.env.PGUSER || 'postgres';
  const pwFile = process.env.PG17_PWFILE || path.join(os.homedir(), '.local', 'pgsql-17-local.pw');
  const password = process.env.PGPASSWORD || (fs.existsSync(pwFile) ? fs.readFileSync(pwFile, 'utf8').trim() : '');

  if (!['127.0.0.1', 'localhost'].includes(host) || !['paypulse_local_validation', 'paypulse_ci_validation'].includes(database)) {
    console.error(`SAFETY ABORT: Refusing to operate on host=${host}, database=${database}`);
    process.exit(2);
  }

  const runPsql = (sql, extraArgs = [], targetDb = database) => {
    const res = spawnSync(
      psql,
      ['-h', host, '-p', port, '-U', user, '-d', targetDb, '-v', 'ON_ERROR_STOP=1', ...extraArgs],
      { input: sql, encoding: 'utf8', env: { ...process.env, PGPASSWORD: password } }
    );
    return { status: res.status ?? 1, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
  };

  const report = {
    timestamp: new Date().toISOString(),
    host,
    port,
    database,
    options: { allowMissingPlpgsqlCheck: opts.allowMissingPlpgsqlCheck },
    serverVersion: null,
    migrationReplay: { totalCount: 0, appliedCount: 0, failedMigration: null, error: null },
    schemaAudit: {
      publicTables: 0,
      rlsEnabledPublicTables: 0,
      privateTables: 0,
      totalPolicies: 0,
      totalTriggers: 0,
      securityDefinerWithPgTempCount: 0,
      securityDefinerWithPgTemp: [],
    },
    extensionStatus: {
      plpgsqlCheckInstalled: false,
      plpgsqlCheckVersion: null,
      error: null,
    },
    plpgsqlCheck: {
      executed: false,
      discoveredFunctionsTotal: 0,
      nonTriggerFunctionsCount: 0,
      triggerFunctionsCount: 0,
      triggerAttachmentsChecked: 0,
      unattachedTriggerFunctions: [],
      counts: { criticalErrors: 0, securityWarnings: 0, informationalWarnings: 0, informationalExtra: 0 },
      diagnostics: [],
    },
    gate: { passed: false, blockingReasons: [] },
  };

  // 1. Verify PostgreSQL 17+ version
  const verRes = runPsql('SELECT version();', ['-tA'], 'postgres');
  if (verRes.status !== 0) {
    console.error('Failed to connect to PostgreSQL 17:', verRes.stderr);
    process.exit(1);
  }
  report.serverVersion = verRes.stdout;
  const majorMatch = /PostgreSQL\s+(\d+)/i.exec(verRes.stdout);
  if (!majorMatch || Number(majorMatch[1]) < 17) {
    console.error(`PostgreSQL >= 17 required, found: ${verRes.stdout}`);
    process.exit(1);
  }

  // 2. Ensure isolated validation DB exists & bootstrap Supabase-compatible baseline
  if (!opts.skipBootstrap) {
    const dbExists = runPsql(`SELECT 1 FROM pg_database WHERE datname = '${database}';`, ['-tA'], 'postgres');
    if (dbExists.stdout !== '1') {
      const mkdb = runPsql(`CREATE DATABASE "${database}" OWNER "${user}";`, ['-q'], 'postgres');
      if (mkdb.status !== 0) {
        console.error('Failed to create validation DB:', mkdb.stderr);
        process.exit(1);
      }
    }

    const pwEsc = password.replace(/'/g, "''");
    const baselineSql = `
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_migrator') THEN CREATE ROLE paypulse_migrator LOGIN PASSWORD '${pwEsc}' NOSUPERUSER NOCREATEDB CREATEROLE NOBYPASSRLS; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_app_auth') THEN CREATE ROLE paypulse_app_auth LOGIN PASSWORD '${pwEsc}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE authenticated; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_anon') THEN CREATE ROLE paypulse_anon LOGIN PASSWORD '${pwEsc}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE anon; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_service_sim') THEN CREATE ROLE paypulse_service_sim LOGIN PASSWORD '${pwEsc}' NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS IN ROLE service_role; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paypulse_readonly') THEN CREATE ROLE paypulse_readonly LOGIN PASSWORD '${pwEsc}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF;
      END $$;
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
        id UUID PRIMARY KEY, email TEXT, confirmation_token TEXT DEFAULT '', recovery_token TEXT DEFAULT '',
        email_change_token_new TEXT DEFAULT '', email_change TEXT DEFAULT '', email_change_token_current TEXT DEFAULT '',
        phone_change TEXT DEFAULT '', phone_change_token TEXT DEFAULT '', reauthentication_token TEXT DEFAULT '',
        raw_app_meta_data JSONB DEFAULT '{}'::jsonb, raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ DEFAULT clock_timestamp()
      );
      CREATE TABLE IF NOT EXISTS auth.identities (
        id UUID, user_id UUID REFERENCES auth.users(id), provider_id TEXT, identity_data JSONB DEFAULT '{}'::jsonb,
        provider TEXT, last_sign_in_at TIMESTAMPTZ, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ,
        PRIMARY KEY (provider_id, provider)
      );
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID; $$ LANGUAGE sql STABLE;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB AS $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::JSONB, '{}'::jsonb); $$ LANGUAGE sql STABLE;
      CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'anon'); $$ LANGUAGE sql STABLE;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, paypulse_readonly;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, paypulse_readonly;
      GRANT USAGE ON SCHEMA supabase_migrations TO paypulse_readonly;
      GRANT SELECT ON supabase_migrations.schema_migrations TO paypulse_readonly;
    `;
    const baseRes = runPsql(baselineSql, ['-q']);
    if (baseRes.status !== 0) {
      console.error('Baseline bootstrap failed:', baseRes.stderr);
      process.exit(1);
    }

    // 3. Replay all migrations in strict filename order
    const migDir = path.resolve(process.cwd(), 'supabase', 'migrations');
    const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
    report.migrationReplay.totalCount = files.length;

    for (const file of files) {
      const version = file.split('_')[0];
      const already = runPsql(
        `SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '${version}' AND status = 'APPLIED';`,
        ['-tA']
      );
      if (already.stdout === '1') {
        report.migrationReplay.appliedCount += 1;
        continue;
      }
      const apply = spawnSync(
        psql,
        ['-h', host, '-p', port, '-U', user, '-d', database, '-v', 'ON_ERROR_STOP=1', '-f', path.join(migDir, file)],
        { encoding: 'utf8', env: { ...process.env, PGPASSWORD: password } }
      );
      if (apply.status !== 0) {
        report.migrationReplay.failedMigration = file;
        report.migrationReplay.error = (apply.stderr || apply.stdout || '').trim();
        break;
      }
      runPsql(
        `INSERT INTO supabase_migrations.schema_migrations (version, name, status) VALUES ('${version}', '${file}', 'APPLIED');`,
        ['-q']
      );
      report.migrationReplay.appliedCount += 1;
    }

    if (!report.migrationReplay.failedMigration) {
      runPsql('GRANT SELECT, INSERT, UPDATE, DELETE ON public.organization_members, public.user_roles TO service_role;', ['-q']);
    }
  }

  // 4. Schema & SECURITY DEFINER catalog audit
  if (!report.migrationReplay.failedMigration) {
    const auditRes = runPsql(`
      SELECT json_build_object(
        'publicTables', (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'),
        'rlsEnabledPublicTables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true),
        'privateTables', (SELECT count(*) FROM pg_tables WHERE schemaname = 'private'),
        'totalPolicies', (SELECT count(*) FROM pg_policies WHERE schemaname IN ('public', 'private')),
        'totalTriggers', (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public', 'private') AND NOT t.tgisinternal),
        'securityDefinerWithPgTemp', coalesce((
          SELECT json_agg(n.nspname || '.' || p.proname ORDER BY n.nspname, p.proname)
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_language l ON l.oid = p.prolang
          WHERE n.nspname IN ('public', 'private')
            AND l.lanname = 'plpgsql'
            AND p.prosecdef = true
            AND coalesce(array_to_string(p.proconfig, ','), '') ILIKE '%pg_temp%'
        ), '[]'::json)
      );
    `, ['-tA']);
    if (auditRes.status === 0 && auditRes.stdout) {
      const parsed = JSON.parse(auditRes.stdout);
      report.schemaAudit = {
        ...parsed,
        securityDefinerWithPgTempCount: parsed.securityDefinerWithPgTemp.length,
      };
    }

    // 5. Dynamic PL/pgSQL function discovery (all schemas public & private)
    const fnRes = runPsql(`
      SELECT json_build_object(
        'nonTriggers', coalesce((
          SELECT json_agg(json_build_object('oid', p.oid, 'schema', n.nspname, 'name', p.proname) ORDER BY n.nspname, p.proname, p.oid)
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_language l ON l.oid = p.prolang
          WHERE n.nspname IN ('public', 'private')
            AND l.lanname = 'plpgsql'
            AND p.prorettype <> 'trigger'::regtype
        ), '[]'::json),
        'triggerFunctions', coalesce((
          SELECT json_agg(json_build_object('oid', p.oid, 'schema', n.nspname, 'name', p.proname) ORDER BY n.nspname, p.proname, p.oid)
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_language l ON l.oid = p.prolang
          WHERE n.nspname IN ('public', 'private')
            AND l.lanname = 'plpgsql'
            AND p.prorettype = 'trigger'::regtype
        ), '[]'::json),
        'triggerAttachments', coalesce((
          SELECT json_agg(json_build_object('oid', p.oid, 'schema', n.nspname, 'name', p.proname, 'relid', t.tgrelid, 'relname', rn.nspname || '.' || rc.relname) ORDER BY n.nspname, p.proname, rc.relname)
          FROM pg_trigger t
          JOIN pg_proc p ON p.oid = t.tgfoid
          JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_language l ON l.oid = p.prolang
          JOIN pg_class rc ON rc.oid = t.tgrelid
          JOIN pg_namespace rn ON rn.oid = rc.relnamespace
          WHERE n.nspname IN ('public', 'private')
            AND l.lanname = 'plpgsql'
            AND NOT t.tgisinternal
        ), '[]'::json)
      );
    `, ['-tA']);
    const discovered = fnRes.status === 0 && fnRes.stdout ? JSON.parse(fnRes.stdout) : { nonTriggers: [], triggerFunctions: [], triggerAttachments: [] };
    report.plpgsqlCheck.nonTriggerFunctionsCount = discovered.nonTriggers.length;
    report.plpgsqlCheck.triggerFunctionsCount = discovered.triggerFunctions.length;
    report.plpgsqlCheck.discoveredFunctionsTotal = discovered.nonTriggers.length + discovered.triggerFunctions.length;
    report.plpgsqlCheck.triggerAttachmentsChecked = discovered.triggerAttachments.length;

    const attachedOids = new Set(discovered.triggerAttachments.map((a) => a.oid));
    report.plpgsqlCheck.unattachedTriggerFunctions = discovered.triggerFunctions
      .filter((f) => !attachedOids.has(f.oid))
      .map((f) => `${f.schema}.${f.name}`);

    // 6. Enable & run plpgsql_check extension
    const extRes = runPsql("CREATE EXTENSION IF NOT EXISTS plpgsql_check; SELECT extversion FROM pg_extension WHERE extname = 'plpgsql_check';", ['-tA']);
    if (extRes.status === 0 && extRes.stdout) {
      report.extensionStatus.plpgsqlCheckInstalled = true;
      report.extensionStatus.plpgsqlCheckVersion = extRes.stdout.split(/\r?\n/).pop().trim();
      report.plpgsqlCheck.executed = true;

      const checkSql = `
        WITH non_trigger_diags AS (
          SELECT n.nspname AS schema, p.proname AS name, NULL::text AS relname, d.lineno, d.level, d.sqlstate, d.message, d.detail, d.hint
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_language l ON l.oid = p.prolang
          CROSS JOIN LATERAL plpgsql_check_function_tb(
            p.oid,
            fatal_errors => false,
            all_warnings => true,
            performance_warnings => true,
            extra_warnings => true,
            security_warnings => true
          ) d
          WHERE n.nspname IN ('public', 'private')
            AND l.lanname = 'plpgsql'
            AND p.prorettype <> 'trigger'::regtype
        ),
        trigger_pairs AS (
          SELECT DISTINCT p.oid, n.nspname AS schema, p.proname AS name, t.tgrelid, rn.nspname || '.' || rc.relname AS relname
          FROM pg_trigger t
          JOIN pg_proc p ON p.oid = t.tgfoid
          JOIN pg_namespace n ON n.oid = p.pronamespace
          JOIN pg_language l ON l.oid = p.prolang
          JOIN pg_class rc ON rc.oid = t.tgrelid
          JOIN pg_namespace rn ON rn.oid = rc.relnamespace
          WHERE n.nspname IN ('public', 'private')
            AND l.lanname = 'plpgsql'
            AND NOT t.tgisinternal
        ),
        trigger_diags AS (
          SELECT tp.schema, tp.name, tp.relname, d.lineno, d.level, d.sqlstate, d.message, d.detail, d.hint
          FROM trigger_pairs tp
          CROSS JOIN LATERAL plpgsql_check_function_tb(
            tp.oid,
            relid => tp.tgrelid,
            fatal_errors => false,
            all_warnings => true,
            performance_warnings => true,
            extra_warnings => true,
            security_warnings => true
          ) d
        ),
        all_diags AS (
          SELECT * FROM non_trigger_diags
          UNION ALL
          SELECT * FROM trigger_diags
        )
        SELECT coalesce(json_agg(row_to_json(all_diags) ORDER BY schema, name, lineno), '[]'::json) FROM all_diags;
      `;
      const checkRes = runPsql(checkSql, ['-tA']);
      if (checkRes.status !== 0) {
        report.plpgsqlCheck.counts.criticalErrors += 1;
        report.plpgsqlCheck.diagnostics.push({
          schema: 'pg_catalog',
          name: 'plpgsql_check_function_tb',
          relname: null,
          lineno: null,
          level: 'error',
          sqlstate: 'XX000',
          message: checkRes.stderr || 'plpgsql_check execution failed',
          category: 'CRITICAL_ERROR',
          blocking: true,
        });
      } else {
        const rawDiags = JSON.parse(checkRes.stdout || '[]');
        for (const d of rawDiags) {
          const cls = classifyPlpgsqlCheckDiagnostic(d);
          report.plpgsqlCheck.diagnostics.push({ ...d, ...cls });
          if (cls.category === 'CRITICAL_ERROR') report.plpgsqlCheck.counts.criticalErrors += 1;
          else if (cls.category === 'SECURITY_WARNING') report.plpgsqlCheck.counts.securityWarnings += 1;
          else if (cls.category === 'INFORMATIONAL_WARNING') report.plpgsqlCheck.counts.informationalWarnings += 1;
          else report.plpgsqlCheck.counts.informationalExtra += 1;
        }
      }
    } else {
      report.extensionStatus.plpgsqlCheckInstalled = false;
      report.extensionStatus.error = extRes.stderr || 'plpgsql_check extension unavailable';
    }
  }

  report.gate = evaluateValidationGate(report);

  // 7. Write JSON + Markdown reports
  fs.mkdirSync(path.dirname(path.resolve(opts.reportJson)), { recursive: true });
  fs.writeFileSync(path.resolve(opts.reportJson), JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.mkdirSync(path.dirname(path.resolve(opts.reportMd)), { recursive: true });
  fs.writeFileSync(path.resolve(opts.reportMd), buildMarkdownReport(report) + '\n', 'utf8');

  console.log(JSON.stringify({
    serverVersion: report.serverVersion,
    migrationsApplied: `${report.migrationReplay.appliedCount}/${report.migrationReplay.totalCount}`,
    plpgsqlCheckInstalled: report.extensionStatus.plpgsqlCheckInstalled,
    discoveredFunctionsTotal: report.plpgsqlCheck.discoveredFunctionsTotal,
    nonTriggerFunctionsCount: report.plpgsqlCheck.nonTriggerFunctionsCount,
    triggerFunctionsCount: report.plpgsqlCheck.triggerFunctionsCount,
    triggerAttachmentsChecked: report.plpgsqlCheck.triggerAttachmentsChecked,
    securityDefinerWithPgTempCount: report.schemaAudit.securityDefinerWithPgTempCount,
    counts: report.plpgsqlCheck.counts,
    gate: report.gate,
  }, null, 2));

  process.exit(report.gate.passed ? 0 : 1);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
