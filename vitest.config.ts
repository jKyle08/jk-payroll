import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      name: 'strip-mjs-shebang',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('.mjs') && code.startsWith('#!')) {
          return code.replace(/^#![^\r\n]*\r?\n/, '\n');
        }
        return null;
      },
    },
  ],
  test: {
    // Explicitly exclude hosted Supabase integration suites from default `npm test`.
    // Local embedded PostgreSQL (PGlite) integration suites remain included.
    exclude: [
      ...configDefaults.exclude,
      // P5.6B.3 (Activity C): Playwright E2E specs are executed via Playwright, not Vitest.
      'tests/e2e/**',
      'tests/integration/phase1-3-foundation-live.integration.test.ts',
      'tests/integration/security-postgres.integration.test.ts',
    ],
    env: {
      // Strictly offline synthetic test-only configuration.
      // Never loads root .env, .env.development.local, or .env.main.local.
      PAYPULSE_ENV: 'test',
      NODE_ENV: 'test',
      RUN_HOSTED_SUPABASE_TESTS: 'false',
      ALLOW_LOCAL_JWT: 'true',
      JWT_SECRET: 'vitest-ephemeral-offline-jwt-secret-minimum-32-bytes',
      STATUTORY_ENCRYPTION_KEY: 'vitest-ephemeral-statutory-encryption-key-32bytes-min',
      SUPABASE_URL: '',
      SUPABASE_ANON_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
    },
  },
});
