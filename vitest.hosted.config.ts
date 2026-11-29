import { defineConfig } from 'vitest/config';

// Dedicated Vitest configuration for hosted Supabase integration suites ONLY.
// Must ONLY be invoked via `npm run test:hosted` after hosted-test guards pass.
export default defineConfig({
  test: {
    include: [
      'tests/integration/phase1-3-foundation-live.integration.test.ts',
      'tests/integration/security-postgres.integration.test.ts',
    ],
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
