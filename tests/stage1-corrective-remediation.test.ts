// ==============================================================================
// PAYPULSE — STAGE 1 CORRECTIVE REMEDIATION REGRESSION SUITE (F-01, F-03, F-04)
// File: tests/stage1-corrective-remediation.test.ts
// Strictly offline: zero remote Supabase connections.
// ==============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import vitestConfig from '../vitest.config.js';
import {
  ENV,
  EXPECTED_PROJECT_REF_BY_ENV,
  loadEnvironment,
  validateEnv,
} from '../src/server/config/env.js';
import {
  getSupabaseClient,
  getSupabaseAnonClient,
} from '../src/server/db/supabase.js';
import {
  assertSafeHostedTestConfig,
  ALLOWED_HOSTED_TEST_PROJECT_REF,
  PROTECTED_MAIN_PROJECT_REF,
} from '../src/server/config/hosted-test-guard.js';

function makeSyntheticJwt(ref: string, role: 'anon' | 'service_role'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iss: 'supabase', ref, role, iat: 1700000000, exp: 1999999999 })
  ).toString('base64url');
  const sig = Buffer.from(`synthetic-sig-${ref}-${role}`).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEnvText(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

describe('Stage 1 Corrective Remediation — F-01, F-03, F-04 Offline Verification', () => {
  const originalEnv = { ...process.env };
  let tempDir: string;

  const DEV_REF = EXPECTED_PROJECT_REF_BY_ENV.development; // mdonkcclybalmvathrez
  const MAIN_REF = EXPECTED_PROJECT_REF_BY_ENV.main; // fsnfqnbixitmmjmeogml
  const UNEXPECTED_REF = 'unexpectedproj000001';

  const DEV_URL = `https://${DEV_REF}.supabase.co`;
  const MAIN_URL = `https://${MAIN_REF}.supabase.co`;
  const UNEXPECTED_URL = `https://${UNEXPECTED_REF}.supabase.co`;

  const DEV_ANON_JWT = makeSyntheticJwt(DEV_REF, 'anon');
  const DEV_SERVICE_JWT = makeSyntheticJwt(DEV_REF, 'service_role');
  const MAIN_ANON_JWT = makeSyntheticJwt(MAIN_REF, 'anon');
  const MAIN_SERVICE_JWT = makeSyntheticJwt(MAIN_REF, 'service_role');
  const UNEXPECTED_ANON_JWT = makeSyntheticJwt(UNEXPECTED_REF, 'anon');
  const UNEXPECTED_SERVICE_JWT = makeSyntheticJwt(UNEXPECTED_REF, 'service_role');

  const OPAQUE_ANON = 'sb_publishable_SyntheticOpaqueKey1234567890';
  const OPAQUE_SERVICE = 'sb_secret_SyntheticOpaqueKey1234567890ABCD';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paypulse-remediation-'));
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // ============================================================================
  // 8.1 OFFLINE TEST ISOLATION (F-01 & F-03)
  // ============================================================================
  describe('8.1 Offline Test Isolation', () => {
    it('default vitest.config.ts explicitly excludes both hosted Supabase integration suites', () => {
      const excluded = vitestConfig.test?.exclude ?? [];
      expect(excluded).toContain('tests/integration/phase1-3-foundation-live.integration.test.ts');
      expect(excluded).toContain('tests/integration/security-postgres.integration.test.ts');
      // Ensure PGlite integration suites are NOT excluded
      expect(excluded).not.toContain('tests/integration/**');
      expect(excluded).not.toContain('tests/integration/unit1-unit2-rbac-postgres.integration.test.ts');
    });

    it('default test runtime never loads root .env, .env.development.local, or .env.main.local', () => {
      fs.writeFileSync(
        path.join(tempDir, '.env'),
        makeEnvText({
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: MAIN_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE_JWT,
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.development.local'),
        makeEnvText({
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: DEV_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE_JWT,
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.main.local'),
        makeEnvText({
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: MAIN_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE_JWT,
        })
      );

      const isolatedTestEnv: NodeJS.ProcessEnv = {
        NODE_ENV: 'test',
        VITEST: 'true',
        JWT_SECRET: 'synthetic-offline-jwt-secret-minimum-32-chars',
      };
      const config = loadEnvironment({ cwd: tempDir, rawEnv: isolatedTestEnv });

      expect(config.CONFIG_SOURCE).toBe('test-runtime-offline');
      expect(config.SUPABASE_URL).toBe('');
      expect(config.SUPABASE_ANON_KEY).toBe('');
      expect(config.SUPABASE_SERVICE_ROLE_KEY).toBe('');
      expect(config.SUPABASE_PROJECT_REF).toBeNull();
    });

    it('active Vitest ENV has no hosted Supabase credentials and blocks direct client initialization', () => {
      expect(ENV.PAYPULSE_ENV).toBe('test');
      expect(ENV.SUPABASE_URL).toBe('');
      expect(ENV.SUPABASE_ANON_KEY).toBe('');
      expect(ENV.SUPABASE_SERVICE_ROLE_KEY).toBe('');
      expect(() => getSupabaseClient()).toThrow(/Offline Test Isolation Error/i);
      expect(() => getSupabaseAnonClient()).toThrow(/Offline Test Isolation Error/i);
    });
  });

  // ============================================================================
  // 8.2 HOSTED TEST GUARD (F-03)
  // ============================================================================
  describe('8.2 Hosted Test Guard', () => {
    beforeEach(() => {
      fs.writeFileSync(
        path.join(tempDir, '.env.development.local'),
        makeEnvText({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: DEV_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE_JWT,
        })
      );
    });

    it('rejects missing explicit opt-in (RUN_HOSTED_SUPABASE_TESTS)', () => {
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            PAYPULSE_ENV: 'development',
            TEST_TARGET_PROJECT_REF: ALLOWED_HOSTED_TEST_PROJECT_REF,
          },
        })
      ).toThrow(/Explicit opt-in required/i);
    });

    it('rejects opt-in set to false', () => {
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            RUN_HOSTED_SUPABASE_TESTS: 'false',
            PAYPULSE_ENV: 'development',
            TEST_TARGET_PROJECT_REF: ALLOWED_HOSTED_TEST_PROJECT_REF,
          },
        })
      ).toThrow(/Explicit opt-in required/i);
    });

    it('rejects PAYPULSE_ENV=main', () => {
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            RUN_HOSTED_SUPABASE_TESTS: 'true',
            PAYPULSE_ENV: 'main',
            TEST_TARGET_PROJECT_REF: ALLOWED_HOSTED_TEST_PROJECT_REF,
          },
        })
      ).toThrow(/PAYPULSE_ENV=development/i);
    });

    it('rejects target set to main/shared project (fsnfqnbixitmmjmeogml)', () => {
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            RUN_HOSTED_SUPABASE_TESTS: 'true',
            PAYPULSE_ENV: 'development',
            TEST_TARGET_PROJECT_REF: PROTECTED_MAIN_PROJECT_REF,
          },
        })
      ).toThrow(/protected shared\/main project/i);
    });

    it('rejects missing TEST_TARGET_PROJECT_REF', () => {
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            RUN_HOSTED_SUPABASE_TESTS: 'true',
            PAYPULSE_ENV: 'development',
          },
        })
      ).toThrow(/Missing TEST_TARGET_PROJECT_REF/i);
    });

    it('rejects wrong TEST_TARGET_PROJECT_REF', () => {
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            RUN_HOSTED_SUPABASE_TESTS: 'true',
            PAYPULSE_ENV: 'development',
            TEST_TARGET_PROJECT_REF: UNEXPECTED_REF,
          },
        })
      ).toThrow(/does not match allowed development project/i);
    });

    it('rejects missing .env.development.local file', () => {
      fs.unlinkSync(path.join(tempDir, '.env.development.local'));
      expect(() =>
        assertSafeHostedTestConfig({
          cwd: tempDir,
          rawEnv: {
            RUN_HOSTED_SUPABASE_TESTS: 'true',
            PAYPULSE_ENV: 'development',
            TEST_TARGET_PROJECT_REF: ALLOWED_HOSTED_TEST_PROJECT_REF,
          },
        })
      ).toThrow(/\.env\.development\.local.*not found/i);
    });

    it('accepts valid development target configuration offline without connecting remotely', () => {
      const result = assertSafeHostedTestConfig({
        cwd: tempDir,
        rawEnv: {
          RUN_HOSTED_SUPABASE_TESTS: 'true',
          PAYPULSE_ENV: 'development',
          TEST_TARGET_PROJECT_REF: ALLOWED_HOSTED_TEST_PROJECT_REF,
        },
      });

      expect(result.paypulseEnv).toBe('development');
      expect(result.projectRef).toBe(ALLOWED_HOSTED_TEST_PROJECT_REF);
      expect(result.configSource).toBe('.env.development.local');
      expect(result.config.SUPABASE_PROJECT_REF).toBe(ALLOWED_HOSTED_TEST_PROJECT_REF);
    });
  });

  // ============================================================================
  // 8.3 PROJECT-REFERENCE ENFORCEMENT (F-04)
  // ============================================================================
  describe('8.3 Expected Project-Reference Enforcement', () => {
    it('development accepts mdonkcclybalmvathrez (legacy JWT and opaque sb_* keys)', () => {
      const jwtCfg = validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: DEV_ANON_JWT,
        SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE_JWT,
      });
      expect(jwtCfg.SUPABASE_PROJECT_REF).toBe(DEV_REF);
      expect(jwtCfg.SUPABASE_ANON_KEY_STATUS).toBe('verified_jwt_ref');

      const opaqueCfg = validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: OPAQUE_ANON,
        SUPABASE_SERVICE_ROLE_KEY: OPAQUE_SERVICE,
      });
      expect(opaqueCfg.SUPABASE_PROJECT_REF).toBe(DEV_REF);
      expect(opaqueCfg.SUPABASE_ANON_KEY_STATUS).toBe('format_validated_ref_unverifiable');
      expect(opaqueCfg.SUPABASE_SERVICE_ROLE_KEY_STATUS).toBe('format_validated_ref_unverifiable');
    });

    it('development rejects main project URL (fsnfqnbixitmmjmeogml) for BOTH JWT and opaque keys', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: MAIN_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE_JWT,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=development.*Expected "mdonkcclybalmvathrez"/i);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: OPAQUE_ANON,
          SUPABASE_SERVICE_ROLE_KEY: OPAQUE_SERVICE,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=development.*Expected "mdonkcclybalmvathrez"/i);
    });

    it('development rejects unexpected project reference and ignores EXPECTED_SUPABASE_PROJECT_REF override', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: UNEXPECTED_URL,
          SUPABASE_ANON_KEY: UNEXPECTED_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: UNEXPECTED_SERVICE_JWT,
          EXPECTED_SUPABASE_PROJECT_REF: UNEXPECTED_REF,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=development.*Expected "mdonkcclybalmvathrez"/i);
    });

    it('main accepts fsnfqnbixitmmjmeogml (legacy JWT and opaque sb_* keys)', () => {
      const jwtCfg = validateEnv({
        PAYPULSE_ENV: 'main',
        NODE_ENV: 'development',
        SUPABASE_URL: MAIN_URL,
        SUPABASE_ANON_KEY: MAIN_ANON_JWT,
        SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE_JWT,
      });
      expect(jwtCfg.SUPABASE_PROJECT_REF).toBe(MAIN_REF);
      expect(jwtCfg.SUPABASE_ANON_KEY_STATUS).toBe('verified_jwt_ref');

      const opaqueCfg = validateEnv({
        PAYPULSE_ENV: 'main',
        NODE_ENV: 'development',
        SUPABASE_URL: MAIN_URL,
        SUPABASE_ANON_KEY: OPAQUE_ANON,
        SUPABASE_SERVICE_ROLE_KEY: OPAQUE_SERVICE,
      });
      expect(opaqueCfg.SUPABASE_PROJECT_REF).toBe(MAIN_REF);
      expect(opaqueCfg.SUPABASE_ANON_KEY_STATUS).toBe('format_validated_ref_unverifiable');
    });

    it('main rejects development project URL (mdonkcclybalmvathrez) for BOTH JWT and opaque keys', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: DEV_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE_JWT,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=main.*Expected "fsnfqnbixitmmjmeogml"/i);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: OPAQUE_ANON,
          SUPABASE_SERVICE_ROLE_KEY: OPAQUE_SERVICE,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=main.*Expected "fsnfqnbixitmmjmeogml"/i);
    });

    it('main rejects unexpected project reference and ignores EXPECTED_SUPABASE_PROJECT_REF override', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: UNEXPECTED_URL,
          SUPABASE_ANON_KEY: UNEXPECTED_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: UNEXPECTED_SERVICE_JWT,
          EXPECTED_SUPABASE_PROJECT_REF: UNEXPECTED_REF,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=main.*Expected "fsnfqnbixitmmjmeogml"/i);
    });

    it('rejects malformed URLs in both development and main', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: 'https://invalid.example.com',
          SUPABASE_ANON_KEY: OPAQUE_ANON,
          SUPABASE_SERVICE_ROLE_KEY: OPAQUE_SERVICE,
        })
      ).toThrow(/must match/i);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: 'not-a-valid-url',
          SUPABASE_ANON_KEY: OPAQUE_ANON,
          SUPABASE_SERVICE_ROLE_KEY: OPAQUE_SERVICE,
        })
      ).toThrow(/malformed/i);
    });

    it('platform-injected strict mode requires valid EXPECTED_SUPABASE_PROJECT_REF matching SUPABASE_URL', () => {
      expect(() =>
        loadEnvironment({
          cwd: tempDir,
          rawEnv: {
            NODE_ENV: 'production',
            SUPABASE_URL: UNEXPECTED_URL,
            SUPABASE_ANON_KEY: UNEXPECTED_ANON_JWT,
            SUPABASE_SERVICE_ROLE_KEY: UNEXPECTED_SERVICE_JWT,
            ALLOWED_ORIGINS: 'https://app.example.com',
          },
        })
      ).toThrow(/requires a valid non-empty EXPECTED_SUPABASE_PROJECT_REF/i);

      expect(() =>
        loadEnvironment({
          cwd: tempDir,
          rawEnv: {
            NODE_ENV: 'production',
            SUPABASE_URL: UNEXPECTED_URL,
            SUPABASE_ANON_KEY: UNEXPECTED_ANON_JWT,
            SUPABASE_SERVICE_ROLE_KEY: UNEXPECTED_SERVICE_JWT,
            EXPECTED_SUPABASE_PROJECT_REF: DEV_REF,
            ALLOWED_ORIGINS: 'https://app.example.com',
          },
        })
      ).toThrow(/does not match EXPECTED_SUPABASE_PROJECT_REF/i);

      const ok = loadEnvironment({
        cwd: tempDir,
        rawEnv: {
          NODE_ENV: 'production',
          SUPABASE_URL: UNEXPECTED_URL,
          SUPABASE_ANON_KEY: UNEXPECTED_ANON_JWT,
          SUPABASE_SERVICE_ROLE_KEY: UNEXPECTED_SERVICE_JWT,
          EXPECTED_SUPABASE_PROJECT_REF: UNEXPECTED_REF,
          ALLOWED_ORIGINS: 'https://app.example.com',
          STATUTORY_ENCRYPTION_KEY: 'synthetic-stage1-corrective-statutory-key-32-chars',
        },
      });
      expect(ok.SUPABASE_PROJECT_REF).toBe(UNEXPECTED_REF);
      expect(ok.CONFIG_SOURCE).toBe('platform-injected');
    });
  });
});
