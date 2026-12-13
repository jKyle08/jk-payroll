import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_PAYPULSE_ENVS,
  assertStartupSecurityReadiness,
  formatStartupDiagnostics,
  loadEnvironment,
  validateEnv,
  validatePort,
  validateStatutoryEncryptionKey,
} from '../src/server/config/env.js';
import {
  assertSafeSeedTarget,
  resolveSeedCredentials,
} from '../src/server/config/seed-guard.js';
import {
  isAllowlistedFixturePath,
  scanTextRedacted,
} from '../scripts/scan-secrets.mjs';

const STAGING_REF = 'stgtestprojectref01';
const STAGING_URL = `https://${STAGING_REF}.supabase.co`;
const SYNTH_ANON = 'sb_publishable_syntheticStagingAnonKey123456';
const SYNTH_SERVICE = 'sb_secret_syntheticStagingServiceKey123456';
const SYNTH_STATUTORY_KEY = 'synthetic-statutory-encryption-key-minimum-32-chars-ok';
const SYNTH_JWT_SECRET = 'synthetic-jwt-signing-secret-minimum-32-chars-distinct';

describe('P5.6B.1B Local Environment and Security Controls Remediation', () => {
  describe('P5.6B-04: Statutory encryption key startup enforcement', () => {
    it('fails closed in production and staging when STATUTORY_ENCRYPTION_KEY is missing', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'staging',
          NODE_ENV: 'production',
          SUPABASE_URL: STAGING_URL,
          SUPABASE_ANON_KEY: SYNTH_ANON,
          SUPABASE_SERVICE_ROLE_KEY: SYNTH_SERVICE,
          EXPECTED_SUPABASE_PROJECT_REF: STAGING_REF,
          ALLOWED_ORIGINS: 'https://staging.paypulse.example',
        })
      ).toThrow(/STATUTORY_ENCRYPTION_KEY/i);
    });

    it('rejects short, placeholder, or JWT_SECRET-reused STATUTORY_ENCRYPTION_KEY without logging key material', () => {
      const tooShort = 'short-secret-12345';
      let caughtMsg = '';
      try {
        validateStatutoryEncryptionKey(tooShort);
      } catch (err: any) {
        caughtMsg = String(err.message);
      }
      expect(caughtMsg).toMatch(/STATUTORY_ENCRYPTION_KEY/i);
      expect(caughtMsg).not.toContain(tooShort);

      expect(() =>
        validateStatutoryEncryptionKey('placeholder-key-that-is-over-32-characters-long')
      ).toThrow(/STATUTORY_ENCRYPTION_KEY/i);

      expect(() =>
        validateStatutoryEncryptionKey(SYNTH_JWT_SECRET, SYNTH_JWT_SECRET)
      ).toThrow(/independent from JWT_SECRET/i);
    });

    it('passes startup readiness with valid distinct key and never exposes it in diagnostics', () => {
      const cfg = validateEnv({
        PAYPULSE_ENV: 'production',
        NODE_ENV: 'production',
        SUPABASE_URL: STAGING_URL,
        SUPABASE_ANON_KEY: SYNTH_ANON,
        SUPABASE_SERVICE_ROLE_KEY: SYNTH_SERVICE,
        EXPECTED_SUPABASE_PROJECT_REF: STAGING_REF,
        ALLOWED_ORIGINS: 'https://app.paypulse.example',
        STATUTORY_ENCRYPTION_KEY: SYNTH_STATUTORY_KEY,
      });

      expect(() => assertStartupSecurityReadiness(cfg)).not.toThrow();
      const diag = formatStartupDiagnostics(cfg);
      expect(diag).not.toContain(SYNTH_STATUTORY_KEY);
      expect(diag).not.toContain(SYNTH_SERVICE);
    });
  });

  describe('P5.6B-05: PAYPULSE_ENV contract and NODE_ENV alignment', () => {
    it('supports all 5 documented PAYPULSE_ENV values and rejects unsupported values', () => {
      expect(SUPPORTED_PAYPULSE_ENVS).toEqual([
        'development',
        'main',
        'test',
        'staging',
        'production',
      ]);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'qa-invalid',
          NODE_ENV: 'development',
        })
      ).toThrow(/Unsupported PAYPULSE_ENV/i);
    });

    it('rejects contradictory PAYPULSE_ENV and NODE_ENV combinations', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'staging',
          NODE_ENV: 'development',
          SUPABASE_URL: STAGING_URL,
          SUPABASE_ANON_KEY: SYNTH_ANON,
          SUPABASE_SERVICE_ROLE_KEY: SYNTH_SERVICE,
          EXPECTED_SUPABASE_PROJECT_REF: STAGING_REF,
          ALLOWED_ORIGINS: 'https://staging.paypulse.example',
          STATUTORY_ENCRYPTION_KEY: SYNTH_STATUTORY_KEY,
        })
      ).toThrow(/requires NODE_ENV="production"/i);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'production',
          SUPABASE_URL: 'https://mdonkcclybalmvathrez.supabase.co',
          SUPABASE_ANON_KEY: SYNTH_ANON,
          SUPABASE_SERVICE_ROLE_KEY: SYNTH_SERVICE,
          ALLOWED_ORIGINS: 'https://dev.paypulse.example',
          STATUTORY_ENCRYPTION_KEY: SYNTH_STATUTORY_KEY,
        })
      ).toThrow(/cannot be combined with NODE_ENV="production"/i);
    });

    it('requires platform-injected credentials and EXPECTED_SUPABASE_PROJECT_REF for staging', () => {
      const cfg = loadEnvironment({
        rawEnv: {
          PAYPULSE_ENV: 'staging',
          NODE_ENV: 'production',
          SUPABASE_URL: STAGING_URL,
          SUPABASE_ANON_KEY: SYNTH_ANON,
          SUPABASE_SERVICE_ROLE_KEY: SYNTH_SERVICE,
          EXPECTED_SUPABASE_PROJECT_REF: STAGING_REF,
          ALLOWED_ORIGINS: 'https://staging.paypulse.example',
          STATUTORY_ENCRYPTION_KEY: SYNTH_STATUTORY_KEY,
        },
      });
      expect(cfg.PAYPULSE_ENV).toBe('staging');
      expect(cfg.CONFIG_SOURCE).toBe('platform-injected (staging)');
      expect(cfg.ALLOW_LOCAL_JWT).toBe(false);
    });
  });

  describe('P5.6B-06: Seed-script and SQL credential safety (no execution)', () => {
    it('fails closed when required seed credentials are missing, weak, or retired demo passwords', () => {
      expect(() => resolveSeedCredentials({})).toThrow(/SEED_SUPERADMIN_PASSWORD/i);
      expect(() =>
        resolveSeedCredentials({
          SEED_SUPERADMIN_PASSWORD: 'short',
          SEED_ORG_ADMIN_PASSWORD: 'ValidLocalSeedPassword#2026',
        })
      ).toThrow(/at least 12 characters/i);

      const retiredDemoPwd = ['Super', 'Admin', '2026', '!'].join('');
      expect(() =>
        resolveSeedCredentials({
          SEED_SUPERADMIN_PASSWORD: retiredDemoPwd,
          SEED_ORG_ADMIN_PASSWORD: 'ValidLocalSeedPassword#2026',
        })
      ).toThrow(/retired legacy demo password/i);

      const ok = resolveSeedCredentials({
        SEED_SUPERADMIN_PASSWORD: 'LocalDevSuperAdmin#98765',
        SEED_ORG_ADMIN_PASSWORD: 'LocalDevOrgAdmin#98765',
      });
      expect(ok.superAdminPassword).toBe('LocalDevSuperAdmin#98765');
      expect(ok.orgAdminPassword).toBe('LocalDevOrgAdmin#98765');
    });

    it('blocks staging and production seed targets', () => {
      expect(() =>
        assertSafeSeedTarget({
          PAYPULSE_ENV: 'staging',
          NODE_ENV: 'production',
          SUPABASE_URL: STAGING_URL,
        })
      ).toThrow(/Refusing to seed/i);

      expect(() =>
        assertSafeSeedTarget({
          PAYPULSE_ENV: 'production',
          NODE_ENV: 'production',
          SUPABASE_URL: STAGING_URL,
        })
      ).toThrow(/Refusing to seed/i);
    });

    it('contains zero retired hardcoded demo passwords in tracked seed files and includes SQL fail-closed guards', () => {
      const seedTs = fs.readFileSync(path.resolve('scripts/seed-live-supabase.ts'), 'utf8');
      const seedSql = fs.readFileSync(path.resolve('supabase/seed.sql'), 'utf8');
      const cleanSeedSql = fs.readFileSync(
        path.resolve('supabase/clean_and_seed_superadmin.sql'),
        'utf8'
      );

      for (const content of [seedTs, seedSql, cleanSeedSql]) {
        expect(content).not.toMatch(/SuperAdmin\d{4}!/);
        expect(content).not.toMatch(/ApexAdmin\d{4}!/);
      }

      for (const sql of [seedSql, cleanSeedSql]) {
        const guardIdx = sql.indexOf("app.allow_destructive_local_seed");
        const truncateIdx = sql.indexOf('\nTRUNCATE TABLE');
        expect(guardIdx).toBeGreaterThan(-1);
        expect(truncateIdx).toBeGreaterThan(guardIdx);
        expect(sql).toContain("current_setting('app.seed_superadmin_password')");
        expect(sql).toContain("current_setting('app.seed_org_admin_password')");
      }
    });
  });

  describe('P5.6B-07: Secret scanner and .gitignore hardening', () => {
    it('detects synthetic secrets without echoing secret values and respects narrow allowlists', () => {
      const syntheticSecret = ['sb_secret', 'synthetic_scan_check_99999999'].join('_');
      const findings = scanTextRedacted(`const k = "${syntheticSecret}";`, 'src/example.ts');
      expect(findings).toHaveLength(1);
      expect(findings[0].ruleId).toBe('paypulse-supabase-secret-key');
      expect(findings[0].classification).toBe('confirmed_finding');
      expect(JSON.stringify(findings)).not.toContain(syntheticSecret);

      expect(isAllowlistedFixturePath('src/example.ts')).toBe(false);
      expect(isAllowlistedFixturePath('tests/stage1-environment-isolation.test.ts')).toBe(true);
    });

    it('verifies .gitignore ignores test-results, key/pem/pw files, and supabase/signing_keys.json', () => {
      const ignoredSamples = [
        'test-results/sample.json',
        'local-cert.pem',
        'private.key',
        'local-db.pw',
        'supabase/signing_keys.json',
      ];
      for (const sample of ignoredSamples) {
        const out = execFileSync('git', ['check-ignore', sample], { encoding: 'utf8' }).trim();
        expect(out).toBe(sample);
      }
    });
  });

  describe('P5.6B-08: PORT validation and local PG17 path portability', () => {
    it('validates PORT as integer 1..65535 and rejects invalid values', () => {
      expect(validatePort(undefined)).toBe(3000);
      expect(validatePort('')).toBe(3000);
      expect(validatePort('8080')).toBe(8080);
      expect(validatePort('1')).toBe(1);
      expect(validatePort('65535')).toBe(65535);

      for (const bad of ['0', '-1', '65536', 'abc', '3000abc', '3000.5']) {
        expect(() => validatePort(bad)).toThrow(/Invalid PORT/i);
      }
    });

    it('removes hardcoded machine-specific Windows user paths from local-pg17 JS scripts', () => {
      const pgScripts = [
        'scripts/local-pg17/test-concurrency.mjs',
        'scripts/local-pg17/test-wp2-concurrency.mjs',
        'scripts/local-pg17/test-wp3-acc-remediation.mjs',
        'scripts/local-pg17/test-wp3-concurrency.mjs',
      ];
      for (const rel of pgScripts) {
        const src = fs.readFileSync(path.resolve(rel), 'utf8');
        expect(src).not.toContain('C:\\\\Users\\\\HP_06');
        expect(src).toContain('os.homedir()');
      }
    });
  });
});
