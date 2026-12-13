import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildMarkdownReport,
  classifyPlpgsqlCheckDiagnostic,
  evaluateValidationGate,
  sortDiagnosticsForReport,
} from '../scripts/ci/pg17-replay-and-plpgsql-check.mjs';

describe('P5.6B.7C (WP-C) — plpgsql_check diagnostic policy & CI workflow contract', () => {
  it('classifies critical errors and security-relevant warnings as BLOCKING', () => {
    expect(classifyPlpgsqlCheckDiagnostic({ level: 'error', message: 'column "foo" does not exist' })).toEqual({
      category: 'CRITICAL_ERROR',
      blocking: true,
    });
    expect(
      classifyPlpgsqlCheckDiagnostic({
        level: 'warning',
        message: 'possible SQL injection in EXECUTE statement',
      })
    ).toEqual({
      category: 'SECURITY_WARNING',
      blocking: true,
    });
    expect(
      classifyPlpgsqlCheckDiagnostic({
        level: 'warning',
        sqlstate: '42501',
        message: 'insufficient privilege warning',
      })
    ).toEqual({
      category: 'SECURITY_WARNING',
      blocking: true,
    });
  });

  it('retains non-security informational and extra warnings without silently suppressing them', () => {
    expect(classifyPlpgsqlCheckDiagnostic({ level: 'warning', message: 'unused variable "v_tmp"' })).toEqual({
      category: 'INFORMATIONAL_WARNING',
      blocking: false,
    });
    expect(classifyPlpgsqlCheckDiagnostic({ level: 'warning extra', message: 'implicit cast on parameter' })).toEqual({
      category: 'INFORMATIONAL_EXTRA',
      blocking: false,
    });
  });

  it('fails closed on migration errors, missing plpgsql_check, pg_temp regressions, critical errors, and security warnings', () => {
    const cleanBase = {
      options: { allowMissingPlpgsqlCheck: false },
      migrationReplay: { failedMigration: null },
      extensionStatus: { plpgsqlCheckInstalled: true },
      schemaAudit: { securityDefinerWithPgTempCount: 0 },
      plpgsqlCheck: { counts: { criticalErrors: 0, securityWarnings: 0, informationalWarnings: 3, informationalExtra: 2 } },
    };

    expect(evaluateValidationGate(cleanBase).passed).toBe(true);
    expect(
      evaluateValidationGate({ ...cleanBase, extensionStatus: { plpgsqlCheckInstalled: false } }).passed
    ).toBe(false);
    expect(
      evaluateValidationGate({ ...cleanBase, schemaAudit: { securityDefinerWithPgTempCount: 1 } }).passed
    ).toBe(false);
    expect(
      evaluateValidationGate({
        ...cleanBase,
        plpgsqlCheck: { counts: { criticalErrors: 1, securityWarnings: 0, informationalWarnings: 0, informationalExtra: 0 } },
      }).passed
    ).toBe(false);
    expect(
      evaluateValidationGate({
        ...cleanBase,
        plpgsqlCheck: { counts: { criticalErrors: 0, securityWarnings: 1, informationalWarnings: 0, informationalExtra: 0 } },
      }).passed
    ).toBe(false);
    expect(
      evaluateValidationGate({ ...cleanBase, migrationReplay: { failedMigration: '20261204000001_test.sql' } }).passed
    ).toBe(false);
  });

  it('verifies .github/workflows/ci-security-and-validation.yml includes hardened postgres17-replay-and-plpgsql-check job', () => {
    const wfPath = path.resolve(process.cwd(), '.github/workflows/ci-security-and-validation.yml');
    const yml = fs.readFileSync(wfPath, 'utf8').replace(/\r\n/g, '\n');

    // Preserve all 4 existing jobs + new 5th job
    expect(yml).toContain('build-and-typecheck:');
    expect(yml).toContain('unit-and-security-tests:');
    expect(yml).toContain('secret-scanning:');
    expect(yml).toContain('postgres-migration-validation:');
    expect(yml).toContain('postgres17-replay-and-plpgsql-check:');

    // Least-privilege permissions & zero secrets
    expect(yml).toContain('permissions:\n  contents: read');
    expect(yml).not.toMatch(/\$\{\{\s*secrets\./i);

    // Must install PostgreSQL 17 + plpgsql_check and NEVER bypass missing extension in CI
    expect(yml).toContain('postgresql-17-plpgsql-check');
    expect(yml).toContain('scripts/ci/pg17-replay-and-plpgsql-check.mjs');
    expect(yml).not.toContain('--allow-missing-plpgsql-check');

    // Must pin all GitHub Actions by full 40-char commit SHA
    const usesLines = yml.match(/^\s*uses:\s*.+$/gm) ?? [];
    expect(usesLines.length).toBeGreaterThanOrEqual(10);
    for (const line of usesLines) {
      expect(line).toMatch(/@[0-9a-f]{40}\b/);
    }
  });

  it('sorts blocking diagnostics ahead of non-blocking rows and renders all blocking findings without truncation', () => {
    const noiseRows = Array.from({ length: 60 }, (_, idx) => ({
      schema: 'private',
      name: 'aaa_noisy_fn',
      relname: null,
      lineno: idx + 1,
      level: 'security extra',
      sqlstate: '00000',
      message: 'operator identifier is not qualified',
      category: 'INFORMATIONAL_EXTRA',
      blocking: false,
    }));
    const blockingRows = [
      {
        schema: 'public',
        name: 'zzz_critical_fn',
        relname: 'public.roles',
        lineno: 167,
        level: 'error',
        sqlstate: '42703',
        message: 'record "new" has no field "role_id"',
        category: 'CRITICAL_ERROR',
        blocking: true,
      },
      {
        schema: 'public',
        name: 'mmm_security_fn',
        relname: null,
        lineno: 42,
        level: 'warning',
        sqlstate: '42501',
        message: 'possible SQL injection',
        category: 'SECURITY_WARNING',
        blocking: true,
      },
    ];

    const sorted = sortDiagnosticsForReport([...noiseRows, ...blockingRows]);
    expect(sorted[0].category).toBe('CRITICAL_ERROR');
    expect(sorted[1].category).toBe('SECURITY_WARNING');
    expect(sorted[2].blocking).toBe(false);

    const md = buildMarkdownReport({
      timestamp: '2026-12-13T00:00:00Z',
      serverVersion: 'PostgreSQL 17.12',
      database: 'paypulse_ci_validation',
      host: '127.0.0.1',
      port: '54329',
      migrationReplay: { appliedCount: 53, totalCount: 53 },
      extensionStatus: { plpgsqlCheckInstalled: true, plpgsqlCheckVersion: '2.12' },
      schemaAudit: {
        rlsEnabledPublicTables: 30,
        publicTables: 30,
        privateTables: 4,
        totalPolicies: 83,
        totalTriggers: 33,
        securityDefinerWithPgTempCount: 0,
      },
      plpgsqlCheck: {
        discoveredFunctionsTotal: 55,
        nonTriggerFunctionsCount: 31,
        triggerFunctionsCount: 24,
        triggerAttachmentsChecked: 33,
        counts: { criticalErrors: 1, securityWarnings: 1, informationalWarnings: 0, informationalExtra: 60 },
        diagnostics: [...noiseRows, ...blockingRows],
      },
      gate: { passed: false, blockingReasons: ['1 critical plpgsql_check error(s) detected'] },
    });

    const blockingIdx = md.indexOf('## Blocking Diagnostics (2)');
    const nonBlockingIdx = md.indexOf('## Non-Blocking Diagnostics Summary (60 total');
    expect(blockingIdx).toBeGreaterThan(-1);
    expect(nonBlockingIdx).toBeGreaterThan(blockingIdx);
    expect(md).toContain('`public.zzz_critical_fn`');
    expect(md).toContain('`public.mmm_security_fn`');
    expect(md).toContain('Showing 50 of 60; full 62-row inventory preserved in JSON artifact');
  });
});
