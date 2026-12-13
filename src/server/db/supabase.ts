import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { ENV, EXPECTED_PROJECT_REF_BY_ENV } from '../config/env.js';

let supabaseClient: SupabaseClient | null = null;
let supabaseAnonClient: SupabaseClient | null = null;

function isTestProcess(): boolean {
  return Boolean(
    ENV.PAYPULSE_ENV === 'test' ||
      process.env.NODE_ENV === 'test' ||
      process.env.VITEST === 'true' ||
      process.env.VITEST_WORKER_ID
  );
}

/**
 * Fail-closed guard preventing accidental hosted Supabase client initialization
 * during ordinary offline test execution.
 *
 * In test processes, a real hosted Supabase client may ONLY be initialized when:
 * - RUN_HOSTED_SUPABASE_TESTS === 'true'
 * - PAYPULSE_ENV === 'development'
 * - TEST_TARGET_PROJECT_REF === 'mdonkcclybalmvathrez'
 * - ENV.SUPABASE_PROJECT_REF === 'mdonkcclybalmvathrez'
 */
function assertHostedSupabaseClientAllowed(): void {
  if (!isTestProcess()) {
    return;
  }

  if (process.env.RUN_HOSTED_SUPABASE_TESTS !== 'true') {
    throw new Error(
      'Offline Test Isolation Error: Hosted Supabase client initialization is blocked during ordinary offline tests. Mock getSupabaseClient() in unit tests or use "npm run test:hosted" with explicit opt-in.'
    );
  }

  const devRef = EXPECTED_PROJECT_REF_BY_ENV.development;
  if (
    ENV.PAYPULSE_ENV !== 'development' ||
    ENV.SUPABASE_PROJECT_REF !== devRef ||
    (process.env.TEST_TARGET_PROJECT_REF || '').trim().toLowerCase() !== devRef
  ) {
    throw new Error(
      `Hosted Test Safety Error: Refusing to initialize hosted Supabase client for PAYPULSE_ENV="${ENV.PAYPULSE_ENV}" / ref="${ENV.SUPABASE_PROJECT_REF ?? 'unconfigured'}". Only verified development target "${devRef}" is permitted.`
    );
  }
}

export function getSupabaseClient(): SupabaseClient {
  assertHostedSupabaseClientAllowed();
  if (!supabaseClient) {
    supabaseClient = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return supabaseClient;
}

export function getSupabaseAnonClient(): SupabaseClient {
  assertHostedSupabaseClientAllowed();
  if (!supabaseAnonClient) {
    supabaseAnonClient = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_ANON_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  return supabaseAnonClient;
}

/**
 * P5.6A.1: Creates a fresh, isolated, stateless Supabase anonymous client for a single
 * authentication operation (login, registration, or session refresh).
 *
 * Security & Concurrency Isolation:
 * - Never reuses a shared mutable GoTrueClient instance across concurrent HTTP requests.
 * - Uses SUPABASE_ANON_KEY exclusively (never SUPABASE_SERVICE_ROLE_KEY).
 * - Disables session persistence, automatic token refresh, and URL session detection.
 */
export function createStatelessSupabaseAnonClient(): SupabaseClient {
  assertHostedSupabaseClientAllowed();
  return createClient(ENV.SUPABASE_URL, ENV.SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
