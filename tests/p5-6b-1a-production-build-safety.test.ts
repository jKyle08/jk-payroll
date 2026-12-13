import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { resolveConfig } from 'vite';
import { verifyProductionBuildDir } from '../scripts/verify-production-build.mjs';

const REPO_ROOT = process.cwd();
const VITE_CONFIG_PATH = path.resolve(REPO_ROOT, 'vite.config.ts');
const LOGIN_PAGE_PATH = path.resolve(REPO_ROOT, 'src/features/auth/components/LoginPage.tsx');

describe('P5.6B.1A Production Build Safety Remediation', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const tempDirs: string[] = [];

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempBuildDir(jsContent: string, includeHtml = true): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paypulse-build-safety-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    if (includeHtml) {
      fs.writeFileSync(
        path.join(dir, 'index.html'),
        '<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/index-test.js"></script></body></html>',
        'utf8'
      );
    }
    fs.writeFileSync(path.join(dir, 'assets', 'index-test.css'), 'body{}', 'utf8');
    fs.writeFileSync(path.join(dir, 'assets', 'index-test.js'), jsContent, 'utf8');
    return dir;
  }

  describe('Vite configuration mode isolation', () => {
    it('forces production mode and disables root envDir during production build even when NODE_ENV=development', async () => {
      process.env.NODE_ENV = 'development';
      const resolved = await resolveConfig(
        { configFile: VITE_CONFIG_PATH },
        'build',
        'production'
      );

      expect(resolved.mode).toBe('production');
      expect(resolved.isProduction).toBe(true);
      expect(resolved.env.DEV).toBe(false);
      expect(resolved.env.PROD).toBe(true);
      expect(resolved.envDir).toBe(false);
    }, 15_000);

    it('preserves development mode during local Vite dev server (serve)', async () => {
      process.env.NODE_ENV = 'development';
      const resolved = await resolveConfig(
        { configFile: VITE_CONFIG_PATH },
        'serve',
        'development'
      );

      expect(resolved.mode).toBe('development');
      expect(resolved.isProduction).toBe(false);
      expect(resolved.env.DEV).toBe(true);
      expect(resolved.env.PROD).toBe(false);
    }, 15_000);
  });

  describe('LoginPage client source hygiene', () => {
    it('contains no hardcoded demo administrator credentials or dev-only quick login handlers', () => {
      const source = fs.readFileSync(LOGIN_PAGE_PATH, 'utf8');

      expect(source).not.toMatch(/superadmin@paypulse\.internal/i);
      expect(source).not.toMatch(/admin@apexcorp\.com/i);
      expect(source).not.toMatch(/SuperAdmin\d{4}!/);
      expect(source).not.toMatch(/ApexAdmin\d{4}!/);
      expect(source).not.toContain('1-Click Test Personas');
      expect(source).not.toContain('handleQuickLogin');
      expect(source).not.toContain('auth.demo_persona_hint');
      expect(source).not.toContain('import.meta.env.DEV');
    });

    it('preserves standard email/password authentication form and error handling', () => {
      const source = fs.readFileSync(LOGIN_PAGE_PATH, 'utf8');

      expect(source).toContain('const { login } = useAuth();');
      expect(source).toContain('handleSubmit');
      expect(source).toContain('type="email"');
      expect(source).toContain('Sign In to Dashboard');
      expect(source).toContain('Onboard New Organization');
      expect(source).toContain('consumeSessionTimeoutMessage');
    });
  });

  describe('Production build artifact verifier', () => {
    const cleanJs =
      'const app = { title: "PayPulse Portal", cta: "Sign In to Dashboard", label: "Email Address" };';

    it('passes on a clean production build artifact', () => {
      const dir = makeTempBuildDir(cleanJs);
      const result = verifyProductionBuildDir(dir);

      expect(result.passed).toBe(true);
      expect(result.violations).toEqual([]);
      expect(result.jsBundles).toEqual(['assets/index-test.js']);
    });

    it('detects jsxDEV development runtime output', () => {
      const dir = makeTempBuildDir(`${cleanJs}\nconst el = a.jsxDEV("div", {});`);
      const result = verifyProductionBuildDir(dir);

      expect(result.passed).toBe(false);
      expect(result.violations.some((v) => v.checkId === 'react_jsx_dev_runtime')).toBe(true);
    });

    it('detects developer absolute filesystem paths', () => {
      const dir = makeTempBuildDir(
        `${cleanJs}\nconst meta = { fileName: "C:/Users/DevUser/repo/src/LoginPage.tsx" };`
      );
      const result = verifyProductionBuildDir(dir);

      expect(result.passed).toBe(false);
      expect(result.violations.some((v) => v.checkId === 'absolute_filesystem_path')).toBe(true);
    });

    it('detects demo credentials and dev-only login UI without echoing secret values', () => {
      const syntheticDemoPwd = ['Super', 'Admin', '2026', '!'].join('');
      const dir = makeTempBuildDir(
        `${cleanJs}\nconst x = "1-Click Test Personas"; const y = "${syntheticDemoPwd}";`
      );
      const result = verifyProductionBuildDir(dir);

      expect(result.passed).toBe(false);
      expect(result.violations.some((v) => v.checkId === 'dev_only_login_ui')).toBe(true);
      expect(result.violations.some((v) => v.checkId === 'demo_admin_password_pattern')).toBe(true);
      expect(JSON.stringify(result)).not.toContain(syntheticDemoPwd);
    });

    it('detects embedded secret patterns without echoing secret values', () => {
      const syntheticKey = ['sb_secret', 'synthetic_test_token_1234567890'].join('_');
      const dir = makeTempBuildDir(`${cleanJs}\nconst k = "${syntheticKey}";`);
      const result = verifyProductionBuildDir(dir);

      expect(result.passed).toBe(false);
      expect(result.violations.some((v) => v.checkId === 'supabase_api_key_literal')).toBe(true);
      expect(JSON.stringify(result)).not.toContain(syntheticKey);
    });
  });
});
