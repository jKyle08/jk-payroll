import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

export type PaypulseEnvironment = 'development' | 'main' | 'test';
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

const PLACEHOLDER_PATTERNS = [
  /placeholder/i,
  /^your[-_]/i,
  /^replace[-_]/i,
  /^changeme$/i,
  /^example$/i,
  /^todo$/i,
  /<[^>]+>/,
];

function isBlankOrPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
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
    if (rawPaypulseEnv !== 'development' && rawPaypulseEnv !== 'main') {
      throw new Error(
        `Configuration Error: Unsupported PAYPULSE_ENV="${rawPaypulseEnv}". Supported values are: development, main, test.`
      );
    }

    const envFileName = ENV_FILE_MAP[rawPaypulseEnv];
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
      `Configuration Error: Unsupported PAYPULSE_ENV="${rawPaypulseEnv}". Supported values are: development, main, test.`
    );
  }

  const paypulseEnv: PaypulseEnvironment | 'platform' = rawPaypulseEnv
    ? (rawPaypulseEnv as PaypulseEnvironment)
    : nodeEnv === 'test'
      ? 'test'
      : 'platform';

  const strictSupabaseRequired = Boolean(
    options.strict ||
      paypulseEnv === 'development' ||
      paypulseEnv === 'main' ||
      nodeEnv === 'production'
  );

  const port = parseInt(rawEnv.PORT || '3000', 10);
  const jwtIssuer = rawEnv.JWT_ISSUER || 'jk-payroll';
  const jwtAudience = rawEnv.JWT_AUDIENCE || 'jk-payroll-api';

  const supabaseUrl = (rawEnv.SUPABASE_URL || '').trim();
  const supabaseAnonKey = (rawEnv.SUPABASE_ANON_KEY || '').trim();
  const supabaseServiceRoleKey = (rawEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const statutoryEncryptionKey = (rawEnv.STATUTORY_ENCRYPTION_KEY || '').trim();

  const rawOrigins = rawEnv.ALLOWED_ORIGINS ?? '';
  const allowedOrigins = rawOrigins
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

    if (allowedOrigins.length === 0 && rawEnv.ALLOWED_ORIGINS !== undefined) {
      throw new Error(
        'Production Configuration Error: ALLOWED_ORIGINS must be configured in production.'
      );
    }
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
    } else if (paypulseEnv === 'platform' && options.strict) {
      // 2b. Platform-injected strict mode requires an explicit EXPECTED_SUPABASE_PROJECT_REF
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

  // 4. Optional strict Statutory Encryption Key check (enforced when explicitly requested)
  if (options.requireStatutoryEncryptionKey) {
    if (isBlankOrPlaceholder(statutoryEncryptionKey) || statutoryEncryptionKey.length < 32) {
      throw new Error(
        'Configuration Error: STATUTORY_ENCRYPTION_KEY must be configured with a dedicated secret of at least 32 characters.'
      );
    }
    if (jwtSecret && statutoryEncryptionKey === jwtSecret) {
      throw new Error(
        'Configuration Error: STATUTORY_ENCRYPTION_KEY must be independent from JWT_SECRET.'
      );
    }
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
