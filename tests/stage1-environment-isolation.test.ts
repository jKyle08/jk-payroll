// ==============================================================================
// PAYPULSE — STAGE 1: ENVIRONMENT ISOLATION, SECRET PROTECTION & HARDENING SUITE
// File: tests/stage1-environment-isolation.test.ts
// ==============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  loadEnvironment,
  validateEnv,
  extractSupabaseProjectRef,
  validateSupabaseKeyConsistency,
  getStartupDiagnostics,
  formatStartupDiagnostics,
} from '../src/server/config/env.js';
import { EncryptionService } from '../src/server/security/encryption.service.js';
import {
  assertSafeSeedTarget,
  PROTECTED_SHARED_PROJECT_REF,
} from '../src/server/config/seed-guard.js';

/** Builds a synthetic, non-secret legacy JWT-shaped Supabase key for offline unit testing. */
function makeSyntheticSupabaseJwt(ref: string, role: 'anon' | 'service_role'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iss: 'supabase', ref, role, iat: 1700000000, exp: 1999999999 })
  ).toString('base64url');
  const signature = Buffer.from(`synthetic-sig-${ref}-${role}`).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function makeEnvBlock(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

describe('Stage 1 — Environment Isolation, Secret Protection & Encryption Hardening', () => {
  const originalEnv = { ...process.env };
  let tempDir: string;

  const DEV_REF = 'mdonkcclybalmvathrez';
  const MAIN_REF = 'fsnfqnbixitmmjmeogml';
  const DEV_URL = `https://${DEV_REF}.supabase.co`;
  const MAIN_URL = `https://${MAIN_REF}.supabase.co`;
  const DEV_ANON = makeSyntheticSupabaseJwt(DEV_REF, 'anon');
  const DEV_SERVICE = makeSyntheticSupabaseJwt(DEV_REF, 'service_role');
  const MAIN_ANON = makeSyntheticSupabaseJwt(MAIN_REF, 'anon');
  const MAIN_SERVICE = makeSyntheticSupabaseJwt(MAIN_REF, 'service_role');
  const SYNTH_JWT_SECRET = 'synthetic-jwt-secret-value-at-least-32-chars-01';
  const SYNTH_ENC_KEY = 'synthetic-statutory-encryption-key-32-chars-02';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paypulse-stage1-env-'));
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Valid development environment selection
  it('1. loads ONLY .env.development.local when PAYPULSE_ENV=development', () => {
    fs.writeFileSync(
      path.join(tempDir, '.env.development.local'),
      makeEnvBlock({
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: DEV_ANON,
        SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
        ALLOW_LOCAL_JWT: 'true',
        JWT_SECRET: SYNTH_JWT_SECRET,
        STATUTORY_ENCRYPTION_KEY: SYNTH_ENC_KEY,
      })
    );
    fs.writeFileSync(
      path.join(tempDir, '.env.main.local'),
      makeEnvBlock({
        SUPABASE_URL: MAIN_URL,
        SUPABASE_ANON_KEY: MAIN_ANON,
        SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE,
      })
    );

    const isolatedEnv: NodeJS.ProcessEnv = { PAYPULSE_ENV: 'development' };
    const config = loadEnvironment({ cwd: tempDir, rawEnv: isolatedEnv });

    expect(config.PAYPULSE_ENV).toBe('development');
    expect(config.SUPABASE_URL).toBe(DEV_URL);
    expect(config.SUPABASE_PROJECT_REF).toBe(DEV_REF);
    expect(config.SUPABASE_ANON_KEY_STATUS).toBe('verified_jwt_ref');
    expect(config.SUPABASE_SERVICE_ROLE_KEY_STATUS).toBe('verified_jwt_ref');
    expect(config.CONFIG_SOURCE).toBe('.env.development.local');
  });

  // 2. Valid main environment selection
  it('2. loads ONLY .env.main.local when PAYPULSE_ENV=main', () => {
    fs.writeFileSync(
      path.join(tempDir, '.env.main.local'),
      makeEnvBlock({
        NODE_ENV: 'development',
        SUPABASE_URL: MAIN_URL,
        SUPABASE_ANON_KEY: MAIN_ANON,
        SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE,
        ALLOW_LOCAL_JWT: 'false',
      })
    );

    const isolatedEnv: NodeJS.ProcessEnv = { PAYPULSE_ENV: 'main' };
    const config = loadEnvironment({ cwd: tempDir, rawEnv: isolatedEnv });

    expect(config.PAYPULSE_ENV).toBe('main');
    expect(config.SUPABASE_URL).toBe(MAIN_URL);
    expect(config.SUPABASE_PROJECT_REF).toBe(MAIN_REF);
    expect(config.CONFIG_SOURCE).toBe('.env.main.local');
  });

  // 3. Missing environment selection
  it('3. fails fast with a clear error when PAYPULSE_ENV is not set in a local non-test run', () => {
    const isolatedEnv: NodeJS.ProcessEnv = { NODE_ENV: 'development' };
    expect(() => loadEnvironment({ cwd: tempDir, rawEnv: isolatedEnv })).toThrow(
      /PAYPULSE_ENV is not set/i
    );
  });

  // 4. Missing selected environment file
  it('4. fails fast when the explicitly selected environment file does not exist', () => {
    const isolatedEnv: NodeJS.ProcessEnv = { PAYPULSE_ENV: 'development' };
    expect(() => loadEnvironment({ cwd: tempDir, rawEnv: isolatedEnv })).toThrow(
      /\.env\.development\.local.*not found/i
    );
  });

  // 5. No fallback to root .env
  it('5. never falls back to root .env when selected environment file is missing or PAYPULSE_ENV is unset', () => {
    fs.writeFileSync(
      path.join(tempDir, '.env'),
      makeEnvBlock({
        SUPABASE_URL: MAIN_URL,
        SUPABASE_ANON_KEY: MAIN_ANON,
        SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE,
      })
    );

    expect(() =>
      loadEnvironment({ cwd: tempDir, rawEnv: { PAYPULSE_ENV: 'development' } })
    ).toThrow(/Root \.env fallback is disabled/i);

    expect(() =>
      loadEnvironment({ cwd: tempDir, rawEnv: { NODE_ENV: 'development' } })
    ).toThrow(/PAYPULSE_ENV is not set/i);
  });

  // 6. Missing Supabase URL
  it('6. rejects missing SUPABASE_URL in explicit development/main environments', () => {
    expect(() =>
      validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: '',
        SUPABASE_ANON_KEY: DEV_ANON,
        SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
      })
    ).toThrow(/SUPABASE_URL is missing or contains a placeholder/i);
  });

  // 7. Missing anon key
  it('7. rejects missing SUPABASE_ANON_KEY', () => {
    expect(() =>
      validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: '',
        SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
      })
    ).toThrow(/SUPABASE_ANON_KEY is missing or contains a placeholder/i);
  });

  // 8. Missing service-role key
  it('8. rejects missing SUPABASE_SERVICE_ROLE_KEY', () => {
    expect(() =>
      validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: DEV_ANON,
        SUPABASE_SERVICE_ROLE_KEY: '',
      })
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY is missing or contains a placeholder/i);
  });

  // 9. Invalid Supabase URL
  it('9. rejects malformed, non-HTTPS, non-Supabase, or placeholder SUPABASE_URL values', () => {
    expect(() => extractSupabaseProjectRef('not-a-url')).toThrow(/malformed/i);
    expect(() => extractSupabaseProjectRef(`http://${DEV_REF}.supabase.co`)).toThrow(/HTTPS/i);
    expect(() => extractSupabaseProjectRef('https://example.com')).toThrow(/must match/i);
    expect(() => extractSupabaseProjectRef(`https://${DEV_REF}.supabase.co/rest/v1`)).toThrow(
      /without a path/i
    );
    expect(() => extractSupabaseProjectRef('https://your-project-ref.supabase.co')).toThrow(
      /placeholder/i
    );
  });

  // 10. Mismatched legacy JWT project reference
  it('10. rejects legacy JWT keys whose ref claim does not match SUPABASE_URL', () => {
    expect(() =>
      validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: MAIN_ANON,
        SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
      })
    ).toThrow(/Project reference mismatch for SUPABASE_ANON_KEY/i);

    expect(() =>
      validateEnv({
        PAYPULSE_ENV: 'development',
        NODE_ENV: 'development',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: DEV_ANON,
        SUPABASE_SERVICE_ROLE_KEY: MAIN_SERVICE,
      })
    ).toThrow(/Project reference mismatch for SUPABASE_SERVICE_ROLE_KEY/i);
  });

  // 11. Supported newer Supabase key format handling
  it('11. validates newer sb_publishable_/sb_secret_ keys without falsely claiming JWT ref verification', () => {
    const pubKey = 'sb_publishable_TestKeyPayload1234567890ABCD';
    const secKey = 'sb_secret_TestKeyPayload1234567890ABCDEFGH';

    const config = validateEnv({
      PAYPULSE_ENV: 'development',
      NODE_ENV: 'development',
      SUPABASE_URL: DEV_URL,
      SUPABASE_ANON_KEY: pubKey,
      SUPABASE_SERVICE_ROLE_KEY: secKey,
    });

    expect(config.SUPABASE_ANON_KEY_STATUS).toBe('format_validated_ref_unverifiable');
    expect(config.SUPABASE_SERVICE_ROLE_KEY_STATUS).toBe('format_validated_ref_unverifiable');

    // Cross-wired prefixes must be rejected
    expect(() =>
      validateSupabaseKeyConsistency('SUPABASE_ANON_KEY', secKey, DEV_REF)
    ).toThrow(/incompatible Supabase key prefix/i);
    expect(() =>
      validateSupabaseKeyConsistency('SUPABASE_SERVICE_ROLE_KEY', pubKey, DEV_REF)
    ).toThrow(/incompatible Supabase key prefix/i);
  });

  // 12. Missing statutory encryption key
  it('12. fails closed when STATUTORY_ENCRYPTION_KEY is missing, blank, placeholder, or too short', () => {
    delete process.env.STATUTORY_ENCRYPTION_KEY;
    const svc = new EncryptionService();

    expect(() => svc.encrypt('123-456-789-000')).toThrow(
      /STATUTORY_ENCRYPTION_KEY must be explicitly configured/i
    );

    expect(
      () => new EncryptionService({ encryptionKey: 'paypulse-statutory-encryption-key-fallback' })
    ).toThrow(/STATUTORY_ENCRYPTION_KEY must be explicitly configured/i);

    expect(() => new EncryptionService({ encryptionKey: 'too-short-key' })).toThrow(
      /at least 32 characters/i
    );

    expect(() =>
      validateEnv(
        {
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: DEV_ANON,
          SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
        },
        { requireStatutoryEncryptionKey: true }
      )
    ).toThrow(/STATUTORY_ENCRYPTION_KEY/i);
  });

  // 13. JWT and encryption key independence
  it('13. enforces independence between JWT_SECRET and STATUTORY_ENCRYPTION_KEY', () => {
    // Must not fall back to JWT_SECRET when STATUTORY_ENCRYPTION_KEY is missing
    delete process.env.STATUTORY_ENCRYPTION_KEY;
    process.env.JWT_SECRET = SYNTH_JWT_SECRET;
    const svc = new EncryptionService();
    expect(() => svc.encrypt('123-456-789-000')).toThrow(/STATUTORY_ENCRYPTION_KEY/i);

    // Must reject identical values
    process.env.STATUTORY_ENCRYPTION_KEY = SYNTH_JWT_SECRET;
    expect(() => svc.encrypt('123-456-789-000')).toThrow(/must be independent from JWT_SECRET/i);

    // Must succeed when distinct
    process.env.STATUTORY_ENCRYPTION_KEY = SYNTH_ENC_KEY;
    const encrypted = svc.encrypt('123-456-789-000');
    expect(svc.decrypt(encrypted.encryptedValue)).toBe('123-456-789-000');
  });

  // 14. Environment variables injected by hosting platforms
  it('14. supports platform-injected env vars with override:false and without local files', () => {
    const platformEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      SUPABASE_URL: DEV_URL,
      SUPABASE_ANON_KEY: DEV_ANON,
      SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
      EXPECTED_SUPABASE_PROJECT_REF: DEV_REF,
      ALLOWED_ORIGINS: 'https://payroll.example.com',
      STATUTORY_ENCRYPTION_KEY: SYNTH_ENC_KEY,
    };

    const config = loadEnvironment({ cwd: tempDir, rawEnv: platformEnv });
    expect(config.CONFIG_SOURCE).toBe('platform-injected');
    expect(config.SUPABASE_PROJECT_REF).toBe(DEV_REF);

    // Verify override: false preserves already-injected vars when local file exists
    fs.writeFileSync(
      path.join(tempDir, '.env.development.local'),
      makeEnvBlock({
        PORT: '4000',
        SUPABASE_URL: DEV_URL,
        SUPABASE_ANON_KEY: DEV_ANON,
        SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
      })
    );
    const injectedPortEnv: NodeJS.ProcessEnv = {
      PAYPULSE_ENV: 'development',
      PORT: '9090',
    };
    const mergedConfig = loadEnvironment({ cwd: tempDir, rawEnv: injectedPortEnv });
    expect(mergedConfig.PORT).toBe(9090);
  });

  // 15. Secret values never appearing in validation errors or startup logs
  it('15. never leaks secret values in validation errors or startup diagnostic output', () => {
    const config = validateEnv({
      PAYPULSE_ENV: 'development',
      NODE_ENV: 'development',
      SUPABASE_URL: DEV_URL,
      SUPABASE_ANON_KEY: DEV_ANON,
      SUPABASE_SERVICE_ROLE_KEY: DEV_SERVICE,
      ALLOW_LOCAL_JWT: 'true',
      JWT_SECRET: SYNTH_JWT_SECRET,
      STATUTORY_ENCRYPTION_KEY: SYNTH_ENC_KEY,
    });

    const diag = getStartupDiagnostics(config);
    const formatted = formatStartupDiagnostics(config);
    const serialized = `${JSON.stringify(diag)} ${formatted}`;

    expect(diag.validationPassed).toBe(true);
    expect(diag.supabaseProjectRef).toBe(DEV_REF);
    expect(serialized).not.toContain(DEV_ANON);
    expect(serialized).not.toContain(DEV_SERVICE);
    expect(serialized).not.toContain(SYNTH_JWT_SECRET);
    expect(serialized).not.toContain(SYNTH_ENC_KEY);

    // Mismatched-key error message must not contain the raw JWT key
    let caughtMessage = '';
    try {
      validateSupabaseKeyConsistency('SUPABASE_SERVICE_ROLE_KEY', MAIN_SERVICE, DEV_REF);
    } catch (err: any) {
      caughtMessage = err.message;
    }
    expect(caughtMessage).toMatch(/Project reference mismatch/i);
    expect(caughtMessage).not.toContain(MAIN_SERVICE);
  });

  // 16. Seed script refusing an unverified or main target
  it('16. seed target guard refuses main, production, protected shared ref, and unverified targets', () => {
    expect(() =>
      assertSafeSeedTarget(
        { PAYPULSE_ENV: 'main', NODE_ENV: 'development', SUPABASE_URL: MAIN_URL },
        { SEED_TARGET_PROJECT_REF: MAIN_REF }
      )
    ).toThrow(/PAYPULSE_ENV=development/i);

    expect(() =>
      assertSafeSeedTarget(
        {
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: `https://${PROTECTED_SHARED_PROJECT_REF}.supabase.co`,
        },
        { SEED_TARGET_PROJECT_REF: PROTECTED_SHARED_PROJECT_REF }
      )
    ).toThrow(/protected shared\/main Supabase project/i);

    expect(() =>
      assertSafeSeedTarget(
        { PAYPULSE_ENV: 'development', NODE_ENV: 'development', SUPABASE_URL: DEV_URL },
        {}
      )
    ).toThrow(/SEED_TARGET_PROJECT_REF/i);

    expect(() =>
      assertSafeSeedTarget(
        { PAYPULSE_ENV: 'development', NODE_ENV: 'development', SUPABASE_URL: DEV_URL },
        { SEED_TARGET_PROJECT_REF: 'wrongref000000000000' }
      )
    ).toThrow(/mismatch/i);

    const verified = assertSafeSeedTarget(
      { PAYPULSE_ENV: 'development', NODE_ENV: 'development', SUPABASE_URL: DEV_URL },
      { SEED_TARGET_PROJECT_REF: DEV_REF }
    );
    expect(verified).toEqual({
      paypulseEnv: 'development',
      projectRef: DEV_REF,
      verifiedBy: 'SEED_TARGET_PROJECT_REF',
    });
  });

  // 17. .env.example remaining trackable
  it('17. .env.example is NOT ignored by .gitignore and remains trackable', () => {
    let isIgnored = false;
    try {
      execFileSync('git', ['check-ignore', '-q', '.env.example'], {
        cwd: process.cwd(),
        stdio: 'ignore',
      });
      isIgnored = true;
    } catch {
      isIgnored = false;
    }
    expect(isIgnored).toBe(false);
  });

  // 18. Environment-specific files being ignored
  it('18. .gitignore ignores .env, .env.development.local, .env.main.local, and .env.production.local', () => {
    const secretFiles = [
      '.env',
      '.env.development.local',
      '.env.main.local',
      '.env.production.local',
    ];

    for (const file of secretFiles) {
      let exitCode = 0;
      try {
        execFileSync('git', ['check-ignore', '--no-index', '-q', file], {
          cwd: process.cwd(),
          stdio: 'ignore',
        });
      } catch (err: any) {
        exitCode = err.status ?? 1;
      }
      expect(exitCode, `${file} must be ignored by .gitignore`).toBe(0);
    }
  });
});
