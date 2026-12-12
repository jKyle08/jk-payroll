import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

export type PaypulseEnvironment = 'development' | 'main' | 'test' | 'staging' | 'production';
export type NodeEnvironment = 'production' | 'development' | 'test';

export type KeyVerificationStatus =
  | 'verified_jwt_ref'
  | 'format_validated_ref_unverifiable'
  | 'unverified_opaque_format'
  | 'not_configured';

export interface SupabaseKeyValidationResult {
  format: 'legacy_jwt' | 'publishable_or_secret' | 'opaque' | 'empty';
  verificationStatus: KeyVerificationStatus;
  jwtRef?: string;
  jwtRole?: string;
}

export interface EnvironmentConfig {
  PAYPULSE_ENV: PaypulseEnvironment | 'platform';
  PORT: number;
  NODE_ENV: NodeEnvironment;
  JWT_SECRET: string;
  ALLOW_LOCAL_JWT: boolean;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  SUPABASE_URL: string;
  SUPABASE_PROJECT_REF: string | null;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  SUPABASE_ANON_KEY_STATUS: KeyVerificationStatus;
  SUPABASE_SERVICE_ROLE_KEY_STATUS: KeyVerificationStatus;
  STATUTORY_ENCRYPTION_KEY: string;
  ALLOWED_ORIGINS: string[];
  TRUST_PROXY: boolean;
  CONFIG_SOURCE: string;
}

export interface StartupDiagnostics {
  paypulseEnv: string;
  nodeEnv: NodeEnvironment;
  supabaseProjectRef: string;
  anonKeyVerification: KeyVerificationStatus;
  serviceRoleKeyVerification: KeyVerificationStatus;
  configSource: string;
  validationPassed: boolean;
}

export interface LoadEnvironmentOptions {
  cwd?: string;
  rawEnv?: NodeJS.ProcessEnv;
  strict?: boolean;
}

export interface ValidateEnvOptions {
  strict?: boolean;
  requireStatutoryEncryptionKey?: boolean;
  configSource?: string;
}

export const SUPPORTED_PAYPULSE_ENVS: readonly PaypulseEnvironment[] = [
  'development',
  'main',
  'test',
  'staging',
  'production',
] as const;

export const DEPLOYED_PAYPULSE_ENVS: readonly PaypulseEnvironment[] = [
  'staging',
  'production',
] as const;

export const ENV_FILE_MAP: Readonly<Record<'development' | 'main', string>> = {
  development: '.env.development.local',
  main: '.env.main.local',
};

/**
 * Authoritative local environment-to-Supabase-project-reference mapping.
 * Enforced independently of API key format (legacy JWT or opaque sb_* keys).
 * Local development/main modes cannot override this mapping.
 */
export const EXPECTED_PROJECT_REF_BY_ENV: Readonly<Record<'development' | 'main', string>> = {
  development: 'mdonkcclybalmvathrez',
  main: 'fsnfqnbixitmmjmeogml',
};

const PROJECT_REF_PATTERN = /^[a-z0-9][a-z0-9-]{2,62}$/;

/**
 * R2-05: Strict fail-fast validation of `ALLOWED_ORIGINS` for production environments.
 * Rejects missing, empty, malformed, non-HTTPS, credentialed, or path/query/fragment entries.
 * Returns normalized lowercase canonical origins (e.g. `https://app.example.com`).
 */
export function validateProductionAllowedOrigins(rawOrigins: string | undefined): string[] {
  if (typeof rawOrigins !== 'string' || rawOrigins.trim().length === 0) {
    throw new Error(
      'Production Configuration Error: ALLOWED_ORIGINS must be configured in production.'
    );
  }

  const rawEntries = rawOrigins
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (rawEntries.length === 0) {
    throw new Error(
      'Production Configuration Error: ALLOWED_ORIGINS must be configured in production.'
    );
  }

  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const entry of rawEntries) {
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error(
        `Production Configuration Error: ALLOWED_ORIGINS contains a malformed origin "${entry}". Expected an HTTPS origin such as https://app.example.com.`
      );
    }

    if (parsed.protocol !== 'https:') {
      throw new Error(
        `Production Configuration Error: ALLOWED_ORIGINS entry "${entry}" must use HTTPS in production.`
      );
    }

    if (parsed.username || parsed.password) {
      throw new Error(
        `Production Configuration Error: ALLOWED_ORIGINS entry "${entry}" must not contain embedded credentials.`
      );
    }

    if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error(
        `Production Configuration Error: ALLOWED_ORIGINS entry "${entry}" must be an origin only without path, query string, or fragment.`
      );
    }

    if (parsed.origin.toLowerCase() !== entry.toLowerCase()) {
      throw new Error(
        `Production Configuration Error: ALLOWED_ORIGINS entry "${entry}" must be a canonical origin without trailing slash.`
      );
    }

    const canonical = parsed.origin.toLowerCase();
    if (!seen.has(canonical)) {
      seen.add(canonical);
      normalized.push(canonical);
    }
  }

  return normalized;
}

const PLACEHOLDER_PATTERNS = [
  /placeholder/i,
  /^your[-_]/i,
  /^replace[-_]/i,
  /^changeme$/i,
  /^example$/i,
  /^todo$/i,
  /^paypulse-statutory-encryption-key-fallback$/i,
  /<[^>]+>/,
];

function isBlankOrPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * P5.6B-08: Strict TCP port validation (integer 1..65535).
 * Defaults to 3000 when PORT is unset or blank; rejects NaN, non-integers, and out-of-range values.
 */
export function validatePort(rawPort: string | undefined): number {
  if (rawPort === undefined || rawPort.trim() === '') {
    return 3000;
  }
  const trimmed = rawPort.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Configuration Error: Invalid PORT "${trimmed}". Expected an integer between 1 and 65535.`
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(
      `Configuration Error: Invalid PORT "${trimmed}". Expected an integer between 1 and 65535.`
    );
  }
  return parsed;
}

/**
 * P5.6B-01: Cryptographically verifies whether a candidate local JWT_SECRET is actually
 * the HS256 signing secret of a legacy JWT-formatted Supabase API key (anon or service_role).
 *
 * Uses constant-time comparison and never logs or returns any secret material.
 */
export function isJwtSecretSigningSupabaseKey(
  jwtSecret: string | undefined,
  supabaseKey: string | undefined
): boolean {
  const secret = (jwtSecret || '').trim();
  const token = (supabaseKey || '').trim();
  if (!secret || !token) return false;

  const parts = token.split('.');
  if (parts.length !== 3) return false;

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) return false;

  try {
    const headerPadded = headerB64
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(headerB64.length + ((4 - (headerB64.length % 4)) % 4), '=');
    const header = JSON.parse(Buffer.from(headerPadded, 'base64').toString('utf8'));
    if (!header || header.alg !== 'HS256') {
      return false;
    }

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');

    const a = Buffer.from(expectedSig, 'utf8');
    const b = Buffer.from(signatureB64, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * P5.6B-01: Fails closed if a local JWT_SECRET reuses a hosted Supabase project's HS256
 * JWT signing secret. Never includes secret material in thrown error messages.
 */
export function assertJwtSecretNotSupabaseSigningKey(
  jwtSecret: string | undefined,
  supabaseKeys: ReadonlyArray<string | undefined>
): void {
  const secret = (jwtSecret || '').trim();
  if (!secret) return;

  for (const key of supabaseKeys) {
    if (isJwtSecretSigningSupabaseKey(secret, key)) {
      throw new Error(
        'Security Violation: JWT_SECRET must be a dedicated local signing secret and must not reuse a hosted Supabase project JWT signing secret.'
      );
    }
  }
}

/**
 * P5.6B-04: Canonical validation for STATUTORY_ENCRYPTION_KEY (AES-256-GCM master key).
 * Enforces minimum 32 characters, rejects placeholders, rejects reuse of JWT_SECRET,
 * and never includes any key material in thrown error messages.
 */
export function validateStatutoryEncryptionKey(
  rawKey: string | undefined,
  jwtSecret?: string
): string {
  const trimmed = (rawKey || '').trim();
  if (isBlankOrPlaceholder(trimmed) || trimmed.length < 32) {
    throw new Error(
      'Configuration Error: STATUTORY_ENCRYPTION_KEY must be configured with a dedicated secret of at least 32 characters.'
    );
  }
  const trimmedJwt = (jwtSecret || '').trim();
  if (trimmedJwt && trimmed === trimmedJwt) {
    throw new Error(
      'Configuration Error: STATUTORY_ENCRYPTION_KEY must be independent from JWT_SECRET.'
    );
  }
  return trimmed;
}

/**
 * Extracts and validates the Supabase project reference from a hosted URL:
 *   https://<project-ref>.supabase.co
 * Rejects non-HTTPS, missing host, path/query confusion, or placeholder refs.
 */
export function extractSupabaseProjectRef(supabaseUrl: string): string {
  const trimmed = (supabaseUrl || '').trim();
  if (!trimmed || isBlankOrPlaceholder(trimmed)) {
    throw new Error(
      'Configuration Error: SUPABASE_URL is missing or contains a placeholder value.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Configuration Error: SUPABASE_URL is malformed. Expected https://<project-ref>.supabase.co.'
    );
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(
      'Configuration Error: SUPABASE_URL must use HTTPS (https://<project-ref>.supabase.co).'
    );
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(
      'Configuration Error: SUPABASE_URL must not contain credentials, query parameters, or fragments.'
    );
  }

  if (parsed.pathname && parsed.pathname !== '/') {
    throw new Error(
      'Configuration Error: SUPABASE_URL must be a project origin without a path (https://<project-ref>.supabase.co).'
    );
  }

  const hostMatch = /^([a-z0-9][a-z0-9-]{2,62})\.supabase\.co$/i.exec(parsed.hostname);
  if (!hostMatch) {
    throw new Error(
      'Configuration Error: SUPABASE_URL must match https://<project-ref>.supabase.co.'
    );
  }

  const projectRef = hostMatch[1].toLowerCase();
  if (isBlankOrPlaceholder(projectRef)) {
    throw new Error(
      'Configuration Error: SUPABASE_URL contains a placeholder project reference.'
    );
  }

  return projectRef;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Validates a Supabase API key against the expected URL project reference.
 *
 * - Legacy JWT keys (3-segment JWT): decodes payload and strictly verifies `ref === urlProjectRef`
 *   and checks expected `role` claim when present (`anon` vs `service_role`).
 * - Newer publishable/secret keys (`sb_publishable_*` / `sb_secret_*`): validates documented
 *   prefix and minimum length, rejects cross-wired key types, and explicitly marks project ref
 *   as `format_validated_ref_unverifiable` (these opaque keys do not carry a JWT payload).
 * - Other opaque non-placeholder keys: marked `unverified_opaque_format` without falsely claiming
 *   project-ref verification.
 *
 * Never includes actual key material in thrown error messages.
 */
export function validateSupabaseKeyConsistency(
  keyName: 'SUPABASE_ANON_KEY' | 'SUPABASE_SERVICE_ROLE_KEY',
  keyValue: string,
  urlProjectRef: string
): SupabaseKeyValidationResult {
  const trimmed = (keyValue || '').trim();
  if (isBlankOrPlaceholder(trimmed)) {
    throw new Error(
      `Configuration Error: ${keyName} is missing or contains a placeholder value.`
    );
  }

  // 1. Newer Supabase publishable / secret key format
  if (trimmed.startsWith('sb_publishable_') || trimmed.startsWith('sb_secret_')) {
    const expectedPrefix =
      keyName === 'SUPABASE_ANON_KEY' ? 'sb_publishable_' : 'sb_secret_';
    if (!trimmed.startsWith(expectedPrefix)) {
      throw new Error(
        `Configuration Error: ${keyName} has an incompatible Supabase key prefix (expected ${expectedPrefix}*).`
      );
    }

    const suffix = trimmed.slice(expectedPrefix.length);
    if (suffix.length < 16 || !/^[A-Za-z0-9_-]+$/.test(suffix)) {
      throw new Error(
        `Configuration Error: ${keyName} has a malformed ${expectedPrefix}* key format.`
      );
    }

    return {
      format: 'publishable_or_secret',
      verificationStatus: 'format_validated_ref_unverifiable',
    };
  }

  // 2. Legacy JWT format (header.payload.signature)
  if (trimmed.split('.').length === 3) {
    const payload = decodeJwtPayload(trimmed);
    if (!payload) {
      throw new Error(
        `Configuration Error: ${keyName} appears to be JWT-formatted but its payload could not be decoded.`
      );
    }

    const jwtRef = typeof payload.ref === 'string' ? payload.ref.toLowerCase() : undefined;
    const jwtRole = typeof payload.role === 'string' ? payload.role : undefined;

    if (!jwtRef) {
      throw new Error(
        `Configuration Error: ${keyName} is a JWT key but is missing the required Supabase project "ref" claim.`
      );
    }

    if (jwtRef !== urlProjectRef) {
      throw new Error(
        `Configuration Error: Project reference mismatch for ${keyName}. SUPABASE_URL targets "${urlProjectRef}", but ${keyName} belongs to project "${jwtRef}".`
      );
    }

    if (keyName === 'SUPABASE_ANON_KEY' && jwtRole && jwtRole !== 'anon') {
      throw new Error(
        `Configuration Error: ${keyName} carries unexpected JWT role "${jwtRole}" (expected "anon").`
      );
    }

    if (keyName === 'SUPABASE_SERVICE_ROLE_KEY' && jwtRole && jwtRole !== 'service_role') {
      throw new Error(
        `Configuration Error: ${keyName} carries unexpected JWT role "${jwtRole}" (expected "service_role").`
      );
    }

    return {
      format: 'legacy_jwt',
      verificationStatus: 'verified_jwt_ref',
      jwtRef,
      jwtRole,
    };
  }

  // 3. Opaque non-JWT key format (cannot verify project ref)
  return {
    format: 'opaque',
    verificationStatus: 'unverified_opaque_format',
  };
}

function isRunningUnderVitest(rawEnv: NodeJS.ProcessEnv): boolean {
  return Boolean(rawEnv.VITEST === 'true' || rawEnv.VITEST_WORKER_ID);
}

function hasCompletePlatformSupabaseEnv(rawEnv: NodeJS.ProcessEnv): boolean {
  return (
    !isBlankOrPlaceholder(rawEnv.SUPABASE_URL) &&
    !isBlankOrPlaceholder(rawEnv.SUPABASE_ANON_KEY) &&
    !isBlankOrPlaceholder(rawEnv.SUPABASE_SERVICE_ROLE_KEY)
  );
}

/**
 * Loads environment variables strictly according to PAYPULSE_ENV without silent fallbacks:
 * - PAYPULSE_ENV=development -> loads ONLY .env.development.local (override: false)
 * - PAYPULSE_ENV=main        -> loads ONLY .env.main.local (override: false)
 * - PAYPULSE_ENV=test        -> strictly offline test runtime (NEVER loads .env, .env.development.local, or .env.main.local)
 * - Missing PAYPULSE_ENV in non-test local runs -> fails fast unless complete platform-injected
 *   Supabase credentials + EXPECTED_SUPABASE_PROJECT_REF are already present in the process environment.
 * - Never falls back to root .env in any mode.
 */
export function loadEnvironment(options: LoadEnvironmentOptions = {}): EnvironmentConfig {
  const cwd = options.cwd ?? process.cwd();
  const targetEnv = options.rawEnv ?? process.env;
  const rawPaypulseEnv = targetEnv.PAYPULSE_ENV?.trim();
  const isHostedTestOptIn = targetEnv.RUN_HOSTED_SUPABASE_TESTS === 'true';

  const isOfflineTestRuntime =
    !isHostedTestOptIn &&
    (rawPaypulseEnv === 'test' ||
      (!rawPaypulseEnv && (targetEnv.NODE_ENV === 'test' || isRunningUnderVitest(targetEnv))));

  // 1. Offline Test Environment: NEVER loads root .env or any local credential file
  if (isOfflineTestRuntime) {
    return validateEnv(targetEnv, {
      strict: false,
      configSource: 'test-runtime-offline',
    });
  }

  // 2. Explicit PAYPULSE_ENV validation
  if (rawPaypulseEnv) {
    if (!(SUPPORTED_PAYPULSE_ENVS as readonly string[]).includes(rawPaypulseEnv)) {
      throw new Error(
        `Configuration Error: Unsupported PAYPULSE_ENV="${rawPaypulseEnv}". Supported values are: development, main, test, staging, production.`
      );
    }

    // 2a. Deployed environments (staging | production) strictly require platform-injected configuration
    //     and NEVER load local .env* files.
    if (rawPaypulseEnv === 'staging' || rawPaypulseEnv === 'production') {
      if (!hasCompletePlatformSupabaseEnv(targetEnv)) {
        throw new Error(
          `Production Configuration Error: PAYPULSE_ENV=${rawPaypulseEnv} requires complete platform-injected Supabase credentials (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY). Local .env files are never loaded in ${rawPaypulseEnv}.`
        );
      }

      return validateEnv(targetEnv, {
        strict: options.strict ?? true,
        requireStatutoryEncryptionKey: true,
        configSource: `platform-injected (${rawPaypulseEnv})`,
      });
    }

    const envFileName = ENV_FILE_MAP[rawPaypulseEnv as 'development' | 'main'];
    const envFilePath = path.resolve(cwd, envFileName);
    const fileExists = fs.existsSync(envFilePath);

    if (fileExists) {
      const result = dotenv.config({
        path: envFilePath,
        processEnv: targetEnv as dotenv.DotenvPopulateInput,
        override: false,
      });
      if (result.error) {
        throw new Error(
          `Configuration Error: Failed to load ${envFileName} for PAYPULSE_ENV=${rawPaypulseEnv}: ${result.error.message}`
        );
      }
    } else if (!hasCompletePlatformSupabaseEnv(targetEnv)) {
      throw new Error(
        `Configuration Error: Required environment file "${envFileName}" was not found for PAYPULSE_ENV=${rawPaypulseEnv}, and complete platform-injected credentials were not provided. Root .env fallback is disabled.`
      );
    }

    return validateEnv(targetEnv, {
      strict: options.strict ?? true,
      configSource: fileExists ? envFileName : `platform-injected (${rawPaypulseEnv})`,
    });
  }

  // 3. Unset PAYPULSE_ENV in non-test runs:
  // Support platform-injected credentials ONLY when all required Supabase credentials are already injected.
  // Never fall back to root .env or another local file.
  if (hasCompletePlatformSupabaseEnv(targetEnv)) {
    return validateEnv(targetEnv, {
      strict: options.strict ?? true,
      configSource: 'platform-injected',
    });
  }

  throw new Error(
    'Configuration Error: PAYPULSE_ENV is not set. Explicitly select an environment using PAYPULSE_ENV=development (.env.development.local) or PAYPULSE_ENV=main (.env.main.local) — for example, run "npm run dev:paypulse" or "npm run dev:main". Silent fallback to root .env is disabled.'
  );
}

/**
 * Validates environment configuration according to execution mode.
 * Enforces fail-closed security:
 * - Production: Strictly requires valid Supabase credentials and prohibits local JWT authentication.
 *               Requires ALLOWED_ORIGINS configuration.
 * - Explicit PAYPULSE_ENV (development | main): Strictly requires valid Supabase URL & keys,
 *               enforces fixed expected project reference independently of API key format,
 *               verifies legacy JWT project-ref claims, and rejects placeholders.
 * - Platform-injected strict mode: Requires explicit EXPECTED_SUPABASE_PROJECT_REF matching SUPABASE_URL.
 * - Development: Requires explicit JWT_SECRET if local JWT is enabled.
 * - Test: Offline test execution with no hosted Supabase credentials required.
 */
export function validateEnv(
  rawEnv: NodeJS.ProcessEnv = process.env,
  options: ValidateEnvOptions = {}
): EnvironmentConfig {
  const nodeEnv = (rawEnv.NODE_ENV || 'development') as NodeEnvironment;
  const rawPaypulseEnv = rawEnv.PAYPULSE_ENV?.trim();

  if (
    rawPaypulseEnv &&
    !(SUPPORTED_PAYPULSE_ENVS as readonly string[]).includes(rawPaypulseEnv)
  ) {
    throw new Error(
      `Configuration Error: Unsupported PAYPULSE_ENV="${rawPaypulseEnv}". Supported values are: development, main, test, staging, production.`
    );
  }

  const paypulseEnv: PaypulseEnvironment | 'platform' = rawPaypulseEnv
    ? (rawPaypulseEnv as PaypulseEnvironment)
    : nodeEnv === 'test'
      ? 'test'
      : 'platform';

  const isDeployedPaypulseEnv = paypulseEnv === 'staging' || paypulseEnv === 'production';

  // P5.6B-05: Prevent silent contradictions between PAYPULSE_ENV and NODE_ENV
  if (isDeployedPaypulseEnv && nodeEnv !== 'production') {
    throw new Error(
      `Configuration Error: PAYPULSE_ENV="${paypulseEnv}" requires NODE_ENV="production" (got NODE_ENV="${nodeEnv}").`
    );
  }
  if ((paypulseEnv === 'development' || paypulseEnv === 'test') && nodeEnv === 'production') {
    throw new Error(
      `Configuration Error: PAYPULSE_ENV="${paypulseEnv}" cannot be combined with NODE_ENV="production".`
    );
  }

  const strictSupabaseRequired = Boolean(
    options.strict ||
      paypulseEnv === 'development' ||
      paypulseEnv === 'main' ||
      isDeployedPaypulseEnv ||
      nodeEnv === 'production'
  );

  const port = validatePort(rawEnv.PORT);
  const jwtIssuer = rawEnv.JWT_ISSUER || 'jk-payroll';
  const jwtAudience = rawEnv.JWT_AUDIENCE || 'jk-payroll-api';

  const supabaseUrl = (rawEnv.SUPABASE_URL || '').trim();
  const supabaseAnonKey = (rawEnv.SUPABASE_ANON_KEY || '').trim();
  const supabaseServiceRoleKey = (rawEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const statutoryEncryptionKey = (rawEnv.STATUTORY_ENCRYPTION_KEY || '').trim();

  const rawOrigins = rawEnv.ALLOWED_ORIGINS ?? '';
  let allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const trustProxy = rawEnv.TRUST_PROXY === 'true' || rawEnv.TRUST_PROXY === '1';

  // 1. Production Validation (preserves exact error signatures expected by security suites)
  if (nodeEnv === 'production') {
    if (
      isBlankOrPlaceholder(supabaseUrl) ||
      isBlankOrPlaceholder(supabaseAnonKey) ||
      isBlankOrPlaceholder(supabaseServiceRoleKey)
    ) {
      throw new Error(
        'Production Configuration Error: Missing or placeholder Supabase credentials (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY).'
      );
    }

    if (rawEnv.ALLOW_LOCAL_JWT === 'true') {
      throw new Error(
        'Security Violation: Local JWT authentication (ALLOW_LOCAL_JWT) cannot be enabled in production.'
      );
    }

    // R2-05: Production strictly requires valid, HTTPS-only canonical ALLOWED_ORIGINS
    allowedOrigins = validateProductionAllowedOrigins(rawEnv.ALLOWED_ORIGINS);
  }

  // 2. Strict Supabase URL, Expected Project-Reference Mapping & Key Consistency Validation
  let supabaseProjectRef: string | null = null;
  let anonKeyStatus: KeyVerificationStatus = 'not_configured';
  let serviceRoleKeyStatus: KeyVerificationStatus = 'not_configured';

  if (strictSupabaseRequired) {
    supabaseProjectRef = extractSupabaseProjectRef(supabaseUrl);

    // 2a. Enforce fixed expected project reference for local development & main modes
    //     (cannot be overridden by EXPECTED_SUPABASE_PROJECT_REF; enforced independently of key format)
    if (paypulseEnv === 'development' || paypulseEnv === 'main') {
      const expectedRef = EXPECTED_PROJECT_REF_BY_ENV[paypulseEnv];
      if (supabaseProjectRef !== expectedRef) {
        throw new Error(
          `Configuration Error: SUPABASE_URL project reference "${supabaseProjectRef}" is not allowed for PAYPULSE_ENV=${paypulseEnv}. Expected "${expectedRef}".`
        );
      }
    } else if (isDeployedPaypulseEnv || (paypulseEnv === 'platform' && options.strict)) {
      // 2b. Deployed (staging | production) and platform-injected strict modes require an explicit EXPECTED_SUPABASE_PROJECT_REF
      const platformExpectedRef = (rawEnv.EXPECTED_SUPABASE_PROJECT_REF || '').trim().toLowerCase();
      if (
        !platformExpectedRef ||
        isBlankOrPlaceholder(platformExpectedRef) ||
        !PROJECT_REF_PATTERN.test(platformExpectedRef)
      ) {
        throw new Error(
          'Configuration Error: Platform-injected environment requires a valid non-empty EXPECTED_SUPABASE_PROJECT_REF.'
        );
      }
      if (supabaseProjectRef !== platformExpectedRef) {
        throw new Error(
          `Configuration Error: SUPABASE_URL project reference "${supabaseProjectRef}" does not match EXPECTED_SUPABASE_PROJECT_REF "${platformExpectedRef}".`
        );
      }
    }

    anonKeyStatus = validateSupabaseKeyConsistency(
      'SUPABASE_ANON_KEY',
      supabaseAnonKey,
      supabaseProjectRef
    ).verificationStatus;
    serviceRoleKeyStatus = validateSupabaseKeyConsistency(
      'SUPABASE_SERVICE_ROLE_KEY',
      supabaseServiceRoleKey,
      supabaseProjectRef
    ).verificationStatus;
  } else if (supabaseUrl) {
    // Even in non-strict/test mode, if a URL is supplied alongside keys, validate consistency
    supabaseProjectRef = extractSupabaseProjectRef(supabaseUrl);
    if (supabaseAnonKey) {
      anonKeyStatus = validateSupabaseKeyConsistency(
        'SUPABASE_ANON_KEY',
        supabaseAnonKey,
        supabaseProjectRef
      ).verificationStatus;
    }
    if (supabaseServiceRoleKey) {
      serviceRoleKeyStatus = validateSupabaseKeyConsistency(
        'SUPABASE_SERVICE_ROLE_KEY',
        supabaseServiceRoleKey,
        supabaseProjectRef
      ).verificationStatus;
    }
  }

  // 3. Local JWT Configuration
  // Production strictly forces allowLocalJwt = false
  const isTest = nodeEnv === 'test';
  const isDev = nodeEnv === 'development';
  const allowLocalJwt =
    nodeEnv === 'production'
      ? false
      : isTest
        ? rawEnv.ALLOW_LOCAL_JWT !== 'false'
        : rawEnv.ALLOW_LOCAL_JWT === 'true';

  const jwtSecret = (rawEnv.JWT_SECRET || '').trim();

  if (isDev && allowLocalJwt && isBlankOrPlaceholder(jwtSecret)) {
    throw new Error(
      'Configuration Error: JWT_SECRET must be explicitly provided when ALLOW_LOCAL_JWT is enabled in development.'
    );
  }

  if (isTest && allowLocalJwt && isBlankOrPlaceholder(jwtSecret)) {
    throw new Error(
      'Configuration Error: JWT_SECRET must be explicitly provided for local JWT test execution.'
    );
  }

  // P5.6B-01: Reject reusing a hosted Supabase project's HS256 JWT signing secret as local JWT_SECRET
  if (allowLocalJwt && jwtSecret) {
    assertJwtSecretNotSupabaseSigningKey(jwtSecret, [supabaseAnonKey, supabaseServiceRoleKey]);
  }

  // 4. P5.6B-04: Statutory Encryption Key enforcement
  //    - Mandatory in production, staging, and whenever explicitly requested.
  //    - If supplied in any other mode (e.g. development/main/test), validate format & independence.
  const mustRequireStatutoryKey = Boolean(
    options.requireStatutoryEncryptionKey || nodeEnv === 'production' || isDeployedPaypulseEnv
  );
  if (mustRequireStatutoryKey || statutoryEncryptionKey.length > 0) {
    validateStatutoryEncryptionKey(statutoryEncryptionKey, jwtSecret);
  }

  return {
    PAYPULSE_ENV: paypulseEnv,
    PORT: port,
    NODE_ENV: nodeEnv,
    JWT_SECRET: jwtSecret,
    ALLOW_LOCAL_JWT: allowLocalJwt,
    JWT_ISSUER: jwtIssuer,
    JWT_AUDIENCE: jwtAudience,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_PROJECT_REF: supabaseProjectRef,
    SUPABASE_ANON_KEY: supabaseAnonKey,
    SUPABASE_SERVICE_ROLE_KEY: supabaseServiceRoleKey,
    SUPABASE_ANON_KEY_STATUS: anonKeyStatus,
    SUPABASE_SERVICE_ROLE_KEY_STATUS: serviceRoleKeyStatus,
    STATUTORY_ENCRYPTION_KEY: statutoryEncryptionKey,
    ALLOWED_ORIGINS: allowedOrigins,
    TRUST_PROXY: trustProxy,
    CONFIG_SOURCE: options.configSource ?? 'process.env',
  };
}

/**
 * P5.6B-04: Server bootstrap readiness guard invoked before opening the HTTP listener
 * in non-test runtimes (development, main, staging, production).
 * Guarantees STATUTORY_ENCRYPTION_KEY is present and valid before protected functionality starts.
 */
export function assertStartupSecurityReadiness(config: EnvironmentConfig): void {
  validateStatutoryEncryptionKey(config.STATUTORY_ENCRYPTION_KEY, config.JWT_SECRET);
  if (config.ALLOW_LOCAL_JWT) {
    if (isBlankOrPlaceholder(config.JWT_SECRET)) {
      throw new Error(
        'Configuration Error: JWT_SECRET must be explicitly provided when ALLOW_LOCAL_JWT is enabled.'
      );
    }
    assertJwtSecretNotSupabaseSigningKey(config.JWT_SECRET, [
      config.SUPABASE_ANON_KEY,
      config.SUPABASE_SERVICE_ROLE_KEY,
    ]);
  }
}

/**
 * Returns sanitized, secret-free startup diagnostics suitable for logging.
 */
export function getStartupDiagnostics(config: EnvironmentConfig): StartupDiagnostics {
  return {
    paypulseEnv: config.PAYPULSE_ENV,
    nodeEnv: config.NODE_ENV,
    supabaseProjectRef: config.SUPABASE_PROJECT_REF ?? 'unconfigured',
    anonKeyVerification: config.SUPABASE_ANON_KEY_STATUS,
    serviceRoleKeyVerification: config.SUPABASE_SERVICE_ROLE_KEY_STATUS,
    configSource: config.CONFIG_SOURCE,
    validationPassed: true,
  };
}

export function formatStartupDiagnostics(config: EnvironmentConfig): string {
  const d = getStartupDiagnostics(config);
  return [
    `[PayPulse Config] PAYPULSE_ENV=${d.paypulseEnv}`,
    `NODE_ENV=${d.nodeEnv}`,
    `SUPABASE_REF=${d.supabaseProjectRef}`,
    `ANON_KEY=${d.anonKeyVerification}`,
    `SERVICE_KEY=${d.serviceRoleKeyVerification}`,
    `SOURCE=${d.configSource}`,
    `VALIDATION=PASSED`,
  ].join(' | ');
}

export const ENV: EnvironmentConfig = loadEnvironment();
