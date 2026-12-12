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

export interface SeedCredentials {
  superAdminPassword: string;
  orgAdminPassword: string;
}

const MIN_SEED_PASSWORD_LENGTH = 12;
const DISALLOWED_SEED_PASSWORD_PATTERNS = [
  /placeholder/i,
  /^your[-_]/i,
  /^replace[-_]/i,
  /^changeme$/i,
  /^SuperAdmin\d{4}!$/,
  /^ApexAdmin\d{4}!$/,
];

function validateSeedPassword(varName: string, rawValue: string | undefined): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) {
    throw new Error(
      `Seed Safety Guard: Missing required ${varName}. Provide a strong local-only password (minimum ${MIN_SEED_PASSWORD_LENGTH} characters) via environment variable.`
    );
  }
  if (trimmed.length < MIN_SEED_PASSWORD_LENGTH) {
    throw new Error(
      `Seed Safety Guard: ${varName} must be at least ${MIN_SEED_PASSWORD_LENGTH} characters long.`
    );
  }
  if (DISALLOWED_SEED_PASSWORD_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    throw new Error(
      `Seed Safety Guard: ${varName} cannot use a placeholder or retired legacy demo password.`
    );
  }
  return trimmed;
}

/**
 * P5.6B-06: Resolves seed account passwords strictly from environment variables.
 * Never embeds hardcoded passwords in source and never prints credential values in error messages.
 */
export function resolveSeedCredentials(
  rawEnv: NodeJS.ProcessEnv = process.env
): SeedCredentials {
  return {
    superAdminPassword: validateSeedPassword(
      'SEED_SUPERADMIN_PASSWORD',
      rawEnv.SEED_SUPERADMIN_PASSWORD
    ),
    orgAdminPassword: validateSeedPassword(
      'SEED_ORG_ADMIN_PASSWORD',
      rawEnv.SEED_ORG_ADMIN_PASSWORD
    ),
  };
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
