// ==============================================================================
// JK-PAYROLL / PAYPULSE: LIVE SEED TARGET SAFETY GUARD
// File: src/server/config/seed-guard.ts
// Prevents accidental seeding against the main/shared or unverified Supabase project.
// ==============================================================================

import { EnvironmentConfig, extractSupabaseProjectRef } from './env.js';

export const PROTECTED_SHARED_PROJECT_REF = 'fsnfqnbixitmmjmeogml';

export interface SeedTargetGuardResult {
  paypulseEnv: 'development';
  projectRef: string;
  verifiedBy: string;
}

/**
 * Validates that a live seed execution is strictly targeting an explicitly confirmed
 * development Supabase project, and never the main/shared or production environment.
 */
export function assertSafeSeedTarget(
  config: Pick<EnvironmentConfig, 'PAYPULSE_ENV' | 'NODE_ENV' | 'SUPABASE_URL'>,
  rawEnv: NodeJS.ProcessEnv = process.env
): SeedTargetGuardResult {
  if (config.PAYPULSE_ENV !== 'development') {
    throw new Error(
      `Seed Safety Guard: Refusing to seed with PAYPULSE_ENV="${config.PAYPULSE_ENV}". Live seeding is permitted ONLY when PAYPULSE_ENV=development.`
    );
  }

  if (config.NODE_ENV === 'production') {
    throw new Error(
      'Seed Safety Guard: Refusing to run live seed when NODE_ENV=production.'
    );
  }

  const actualProjectRef = extractSupabaseProjectRef(config.SUPABASE_URL);

  if (actualProjectRef === PROTECTED_SHARED_PROJECT_REF) {
    throw new Error(
      `Seed Safety Guard: Refusing to seed protected shared/main Supabase project "${PROTECTED_SHARED_PROJECT_REF}".`
    );
  }

  const expectedRef = (rawEnv.SEED_TARGET_PROJECT_REF || '').trim().toLowerCase();
  if (!expectedRef) {
    throw new Error(
      `Seed Safety Guard: Target project reference could not be verified. Set SEED_TARGET_PROJECT_REF="${actualProjectRef}" explicitly to confirm the target development project before running seed:live.`
    );
  }

  if (expectedRef !== actualProjectRef) {
    throw new Error(
      `Seed Safety Guard: Target project reference mismatch. SEED_TARGET_PROJECT_REF="${expectedRef}" does not match configured SUPABASE_URL project "${actualProjectRef}".`
    );
  }

  return {
    paypulseEnv: 'development',
    projectRef: actualProjectRef,
    verifiedBy: 'SEED_TARGET_PROJECT_REF',
  };
}
