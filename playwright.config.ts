import { defineConfig } from '@playwright/test';

const OFFLINE_ENV = {
  PAYPULSE_ENV: 'test',
  NODE_ENV: 'test',
  RUN_HOSTED_SUPABASE_TESTS: 'false',
  ALLOW_LOCAL_JWT: 'true',
  JWT_SECRET: 'p5-0-ephemeral-offline-jwt-secret-minimum-32-bytes',
  STATUTORY_ENCRYPTION_KEY: 'p5-0-ephemeral-statutory-encryption-key-32bytes',
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  PORT: '3417',
};

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  outputDir: './test-results/p5-0',
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3417',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'on',
    screenshot: 'on',
  },
  webServer: {
    command: 'npx tsx tests/e2e/offline-test-server.ts',
    url: 'http://127.0.0.1:3417/health',
    reuseExistingServer: false,
    timeout: 30_000,
    env: OFFLINE_ENV,
  },
});
