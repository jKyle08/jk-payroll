// ==============================================================================
// PAYPULSE — P5.6B.1C CREDENTIAL SEPARATION & LEGACY ENVIRONMENT ISOLATION SUITE
// File: tests/p5-6b-1c-credential-separation.test.ts
// ==============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveConfig } from 'vite';
import {
  assertJwtSecretNotSupabaseSigningKey,
  assertStartupSecurityReadiness,
  isJwtSecretSigningSupabaseKey,
  loadEnvironment,
  validateEnv,
} from '../src/server/config/env.js';
import {
  assertSafeSupabaseCliTarget,
  auditLocalEnvironmentIsolation,
  inspectSupabaseCliLinkState,
} from '../src/server/config/env-isolation-guard.js';
import {
  PROTECTED_SHARED_PROJECT_REF,
  assertSafeSeedTarget,
} from '../src/server/config/seed-guard.js';
import {
  buildIsolatedChildEnv,
  collectLocalIsolationNotices,
} from '../scripts/run-with-env.mjs';

const DEV_REF = 'mdonkcclybalmvathrez';
const MAIN_REF = PROTECTED_SHARED_PROJECT_REF;
const DEV_URL = `https://${DEV_REF}.supabase.co`;
const MAIN_URL = `https://${MAIN_REF}.supabase.co`;
const VITE_CONFIG_PATH = path.resolve(process.cwd(), 'vite.config.ts');

/**
 * Generates an ephemeral HS256 JWT signed with a runtime-generated random secret
 * (zero hardcoded JWT literals in test source).
 */
function signEphemeralSupabaseJwt(
  ref: string,
  role: 'anon' | 'service_role',
  signingSecret: string
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iss: 'supabase', ref, role, iat: 1700000000, exp: 1999999999 })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', signingSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEnvBlock(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

describe('P5.6B.1C Credential Separation and Legacy Environment Isolation', () => {
  let tempDir: string;
  let devSigningSecret: string;
  let mainSigningSecret: string;
  let dedicatedLocalJwtSecret: string;
  let dedicatedStatutoryKey: string;
  let devAnon: string;
  let devService: string;
  let mainAnon: string;
  let mainService: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paypulse-p5-6b-1c-'));
    devSigningSecret = crypto.randomBytes(48).toString('base64');
    mainSigningSecret = crypto.randomBytes(48).toString('base64');
    dedicatedLocalJwtSecret = crypto.randomBytes(48).toString('hex');
    dedicatedStatutoryKey = crypto.randomBytes(32).toString('hex');
    devAnon = signEphemeralSupabaseJwt(DEV_REF, 'anon', devSigningSecret);
    devService = signEphemeralSupabaseJwt(DEV_REF, 'service_role', devSigningSecret);
    mainAnon = signEphemeralSupabaseJwt(MAIN_REF, 'anon', mainSigningSecret);
    mainService = signEphemeralSupabaseJwt(MAIN_REF, 'service_role', mainSigningSecret);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe('Environment separation & JWT_SECRET isolation (P5.6B-01)', () => {
    it('uses designated local JWT_SECRET from .env.development.local without inheriting root .env or .env.main.local', () => {
      fs.writeFileSync(
        path.join(tempDir, '.env'),
        makeEnvBlock({
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: mainSigningSecret,
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.main.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'false',
          STATUTORY_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.development.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: devAnon,
          SUPABASE_SERVICE_ROLE_KEY: devService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: dedicatedLocalJwtSecret,
          STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        })
      );

      const cfg = loadEnvironment({
        cwd: tempDir,
        rawEnv: { PAYPULSE_ENV: 'development' },
      });

      expect(cfg.PAYPULSE_ENV).toBe('development');
      expect(cfg.CONFIG_SOURCE).toBe('.env.development.local');
      expect(cfg.SUPABASE_PROJECT_REF).toBe(DEV_REF);
      expect(cfg.JWT_SECRET).toBe(dedicatedLocalJwtSecret);
      expect(cfg.JWT_SECRET).not.toBe(mainSigningSecret);
      expect(() => assertStartupSecurityReadiness(cfg)).not.toThrow();
    });

    it('cryptographically rejects a JWT_SECRET that reuses a hosted Supabase project HS256 signing secret', () => {
      expect(isJwtSecretSigningSupabaseKey(mainSigningSecret, mainAnon)).toBe(true);
      expect(isJwtSecretSigningSupabaseKey(mainSigningSecret, mainService)).toBe(true);
      expect(isJwtSecretSigningSupabaseKey(dedicatedLocalJwtSecret, mainAnon)).toBe(false);

      expect(() =>
        assertJwtSecretNotSupabaseSigningKey(mainSigningSecret, [mainAnon, mainService])
      ).toThrow(/must not reuse a hosted Supabase project JWT signing secret/i);

      // Fail closed inside validateEnv() when ALLOW_LOCAL_JWT=true with a Supabase signing secret
      let thrownMessage = '';
      try {
        validateEnv({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: mainSigningSecret,
          STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        });
      } catch (err: any) {
        thrownMessage = String(err.message);
      }
      expect(thrownMessage).toMatch(/must not reuse a hosted Supabase project JWT signing secret/i);
      expect(thrownMessage).not.toContain(mainSigningSecret);
      expect(thrownMessage).not.toContain(mainService);
    });

    it('detects shared JWT_SECRET and cross-file hosted signing secret reuse without leaking secret values', () => {
      fs.writeFileSync(
        path.join(tempDir, '.env.development.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: devAnon,
          SUPABASE_SERVICE_ROLE_KEY: devService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: mainSigningSecret,
          STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.main.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: mainSigningSecret,
          STATUTORY_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
        })
      );

      const audit = auditLocalEnvironmentIsolation(tempDir);
      expect(audit.passed).toBe(false);
      expect(audit.findings.some((f) => f.code === 'shared_jwt_secret_across_envs')).toBe(true);
      expect(
        audit.findings.some(
          (f) => f.code === 'hosted_supabase_jwt_secret_reuse' && f.files.includes('.env.development.local')
        )
      ).toBe(true);
      expect(audit.findings.some((f) => f.code === 'main_local_jwt_enabled')).toBe(true);

      const serialized = JSON.stringify(audit);
      expect(serialized).not.toContain(mainSigningSecret);
      expect(serialized).not.toContain(mainService);
      expect(serialized).not.toContain(devService);
      expect(serialized).not.toContain(dedicatedStatutoryKey);
    });

    it('passes isolation audit when dev and main use independent secrets, no root .env exists, and CLI is unlinked', () => {
      fs.writeFileSync(
        path.join(tempDir, '.env.development.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: devAnon,
          SUPABASE_SERVICE_ROLE_KEY: devService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: dedicatedLocalJwtSecret,
          STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.main.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'false',
          STATUTORY_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
        })
      );

      const audit = auditLocalEnvironmentIsolation(tempDir);
      expect(audit.passed).toBe(true);
      expect(audit.highOrCriticalCount).toBe(0);
      expect(audit.findings).toEqual([]);
    });

    it('classifies retained inactive hosted signing secret in .env.main.local (ALLOW_LOCAL_JWT=false) as Medium while keeping dev isolated', () => {
      fs.writeFileSync(
        path.join(tempDir, '.env.development.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: devAnon,
          SUPABASE_SERVICE_ROLE_KEY: devService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: dedicatedLocalJwtSecret,
          STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        })
      );
      fs.writeFileSync(
        path.join(tempDir, '.env.main.local'),
        makeEnvBlock({
          PAYPULSE_ENV: 'main',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'false',
          JWT_SECRET: mainSigningSecret,
          STATUTORY_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
        })
      );

      const audit = auditLocalEnvironmentIsolation(tempDir);
      expect(audit.passed).toBe(true);
      expect(audit.highOrCriticalCount).toBe(0);
      expect(audit.findings).toHaveLength(1);
      expect(audit.findings[0].code).toBe('hosted_supabase_jwt_secret_retained_inactive');
      expect(audit.findings[0].severity).toBe('Medium');
    });

    it('scrubs ambient credentials in run-with-env launcher so shell or root .env cannot override target env', () => {
      const pollutedParentEnv: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        SUPABASE_URL: MAIN_URL,
        SUPABASE_ANON_KEY: mainAnon,
        SUPABASE_SERVICE_ROLE_KEY: mainService,
        JWT_SECRET: mainSigningSecret,
        STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        ALLOW_LOCAL_JWT: 'true',
        EXPECTED_SUPABASE_PROJECT_REF: MAIN_REF,
      };

      const childEnv = buildIsolatedChildEnv('development', pollutedParentEnv);
      expect(childEnv.PAYPULSE_ENV).toBe('development');
      expect(childEnv.PATH).toBe(process.env.PATH);
      expect(childEnv.SUPABASE_URL).toBeUndefined();
      expect(childEnv.SUPABASE_ANON_KEY).toBeUndefined();
      expect(childEnv.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
      expect(childEnv.JWT_SECRET).toBeUndefined();
      expect(childEnv.STATUTORY_ENCRYPTION_KEY).toBeUndefined();
      expect(childEnv.ALLOW_LOCAL_JWT).toBeUndefined();
      expect(childEnv.EXPECTED_SUPABASE_PROJECT_REF).toBeUndefined();
      expect(childEnv.NODE_ENV).toBeUndefined();
    });

    it('fails closed on missing required secrets and environment identity conflicts', () => {
      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: devAnon,
          SUPABASE_SERVICE_ROLE_KEY: devService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: '',
        })
      ).toThrow(/JWT_SECRET must be explicitly provided/i);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'development',
          NODE_ENV: 'development',
          SUPABASE_URL: MAIN_URL,
          SUPABASE_ANON_KEY: mainAnon,
          SUPABASE_SERVICE_ROLE_KEY: mainService,
          ALLOW_LOCAL_JWT: 'true',
          JWT_SECRET: dedicatedLocalJwtSecret,
        })
      ).toThrow(/not allowed for PAYPULSE_ENV=development/i);

      expect(() =>
        validateEnv({
          PAYPULSE_ENV: 'staging',
          NODE_ENV: 'development',
          SUPABASE_URL: DEV_URL,
          SUPABASE_ANON_KEY: devAnon,
          SUPABASE_SERVICE_ROLE_KEY: devService,
          EXPECTED_SUPABASE_PROJECT_REF: DEV_REF,
          ALLOWED_ORIGINS: 'https://staging.example.com',
          STATUTORY_ENCRYPTION_KEY: dedicatedStatutoryKey,
        })
      ).toThrow(/requires NODE_ENV="production"/i);
    });

    it('disables Vite root .env loading in both dev server (serve) and production build', async () => {
      const serveCfg = await resolveConfig({ configFile: VITE_CONFIG_PATH }, 'serve', 'development');
      const buildCfg = await resolveConfig({ configFile: VITE_CONFIG_PATH }, 'build', 'production');

      expect(serveCfg.envDir).toBe(false);
      expect(serveCfg.isProduction).toBe(false);
      expect(buildCfg.envDir).toBe(false);
      expect(buildCfg.isProduction).toBe(true);
    }, 15_000);

    it('verifies tracked .env.example contains placeholders only and zero real credentials', () => {
      const rawExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
      expect(rawExample).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
      expect(rawExample).not.toMatch(/sb_secret_[A-Za-z0-9_-]{16,}/);
      expect(rawExample).not.toContain(MAIN_REF);
      expect(rawExample).toContain('EXPECTED_SUPABASE_PROJECT_REF=your-project-ref');
      expect(rawExample).toContain('JWT_SECRET=your-minimum-32-character-jwt-secret-key-here');
    });
  });

  describe('Supabase CLI project-link & target isolation (P5.6B-03)', () => {
    it('blocks local commands when supabase/.temp/project-ref points to protected main', () => {
      fs.mkdirSync(path.join(tempDir, 'supabase', '.temp'), { recursive: true });
      fs.writeFileSync(path.join(tempDir, 'supabase', '.temp', 'project-ref'), MAIN_REF, 'utf8');

      const linkState = inspectSupabaseCliLinkState(tempDir);
      expect(linkState.linked).toBe(true);
      expect(linkState.isProtectedMain).toBe(true);
      expect(linkState.redactedProjectRef).toBe(`${MAIN_REF.slice(0, 4)}***`);

      expect(() => assertSafeSupabaseCliTarget(tempDir)).toThrow(
        /Refusing to target protected main Supabase project/i
      );

      const notices = collectLocalIsolationNotices(tempDir);
      expect(notices.some((n) => n.includes('supabase/.temp/project-ref'))).toBe(true);
      expect(notices.join('\n')).not.toContain(MAIN_REF);
    });

    it('fails closed when project identity is required but unlinked or mismatched', () => {
      expect(() =>
        assertSafeSupabaseCliTarget(tempDir, { requireIdentity: true })
      ).toThrow(/Missing target project identity/i);

      fs.mkdirSync(path.join(tempDir, 'supabase', '.temp'), { recursive: true });
      fs.writeFileSync(path.join(tempDir, 'supabase', '.temp', 'project-ref'), DEV_REF, 'utf8');

      expect(() =>
        assertSafeSupabaseCliTarget(tempDir, { expectedProjectRef: 'otherdevproject001' })
      ).toThrow(/does not match expected project reference/i);

      const ok = assertSafeSupabaseCliTarget(tempDir, { expectedProjectRef: DEV_REF });
      expect(ok.allowed).toBe(true);
      expect(ok.targetSource).toBe('linked');
      expect(ok.redactedProjectRef).toBe(`${DEV_REF.slice(0, 4)}***`);
    });

    it('preserves protected project reference enforcement in assertSafeSeedTarget and never mutates workspace supabase/.temp/project-ref', () => {
      const workspaceRefPath = path.resolve(process.cwd(), 'supabase', '.temp', 'project-ref');
      const existedBefore = fs.existsSync(workspaceRefPath);
      const hashBefore = existedBefore
        ? crypto.createHash('sha256').update(fs.readFileSync(workspaceRefPath, 'utf8')).digest('hex')
        : null;

      expect(() =>
        assertSafeSeedTarget(
          {
            PAYPULSE_ENV: 'development',
            NODE_ENV: 'development',
            SUPABASE_URL: MAIN_URL,
          },
          { SEED_TARGET_PROJECT_REF: MAIN_REF }
        )
      ).toThrow(/Refusing to seed protected shared\/main Supabase project/i);

      const workspaceLink = inspectSupabaseCliLinkState(process.cwd());
      expect(workspaceLink.projectRefFilePath).toBe('supabase/.temp/project-ref');

      const existedAfter = fs.existsSync(workspaceRefPath);
      const hashAfter = existedAfter
        ? crypto.createHash('sha256').update(fs.readFileSync(workspaceRefPath, 'utf8')).digest('hex')
        : null;
      expect(existedAfter).toBe(existedBefore);
      expect(hashAfter).toBe(hashBefore);
    });
  });
});
