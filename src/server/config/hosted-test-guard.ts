// ==============================================================================
// PAYPULSE: HOSTED SUPABASE INTEGRATION TEST SAFETY GUARD
// File: src/server/config/hosted-test-guard.ts
// Enforces explicit opt-in, development-only target, and expected project ref
// BEFORE any hosted integration test suite may initialize a Supabase client.
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import {
  ENV_FILE_MAP,
  EXPECTED_PROJECT_REF_BY_ENV,
  EnvironmentConfig,
  loadEnvironment,
} from './env.js';

export const ALLOWED_HOSTED_TEST_ENV = 'development' as const;
export const ALLOWED_HOSTED_TEST_PROJECT_REF = EXPECTED_PROJECT_REF_BY_ENV.development;
export const PROTECTED_MAIN_PROJECT_REF = EXPECTED_PROJECT_REF_BY_ENV.main;

export interface HostedTestGuardOptions {
  rawEnv?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface HostedTestGuardResult {
  paypulseEnv: 'development';
  projectRef: string;
  configSource: string;
  config: EnvironmentConfig;
}

/**
 * Validates that hosted Supabase integration tests are explicitly opted in and
 * strictly target the dedicated development Supabase project (mdonkcclybalmvathrez)
 * loaded from .env.development.local.
 *
 * Pure local configuration validation — performs zero network calls.
 */
export function assertSafeHostedTestConfig(
  options: HostedTestGuardOptions = {}
): HostedTestGuardResult {
  const cwd = options.cwd ?? process.cwd();
  const sourceEnv = options.rawEnv ?? process.env;

  // 1. Explicit opt-in required
  if (sourceEnv.RUN_HOSTED_SUPABASE_TESTS !== 'true') {
    throw new Error(
      'Hosted Test Guard: Explicit opt-in required. Set RUN_HOSTED_SUPABASE_TESTS=true to run hosted Supabase integration tests.'
    );
  }

  // 2. Must explicitly select PAYPULSE_ENV=development (reject main, test, unset, etc.)
  const rawPaypulseEnv = (sourceEnv.PAYPULSE_ENV || '').trim();
  if (rawPaypulseEnv !== ALLOWED_HOSTED_TEST_ENV) {
    throw new Error(
      `Hosted Test Guard: Refusing hosted tests with PAYPULSE_ENV="${rawPaypulseEnv || 'unset'}". Hosted tests are permitted ONLY with PAYPULSE_ENV=${ALLOWED_HOSTED_TEST_ENV}.`
    );
  }

  // 3. Must explicitly confirm TEST_TARGET_PROJECT_REF=mdonkcclybalmvathrez
  const targetRef = (sourceEnv.TEST_TARGET_PROJECT_REF || '').trim().toLowerCase();
  if (!targetRef) {
    throw new Error(
      `Hosted Test Guard: Missing TEST_TARGET_PROJECT_REF. Set TEST_TARGET_PROJECT_REF=${ALLOWED_HOSTED_TEST_PROJECT_REF} explicitly.`
    );
  }

  if (targetRef === PROTECTED_MAIN_PROJECT_REF) {
    throw new Error(
      `Hosted Test Guard: Refusing to run hosted tests against protected shared/main project "${PROTECTED_MAIN_PROJECT_REF}".`
    );
  }

  if (targetRef !== ALLOWED_HOSTED_TEST_PROJECT_REF) {
    throw new Error(
      `Hosted Test Guard: TEST_TARGET_PROJECT_REF="${targetRef}" does not match allowed development project "${ALLOWED_HOSTED_TEST_PROJECT_REF}".`
    );
  }

  // 4. Development environment file must exist and be the authoritative config source
  const expectedEnvFile = ENV_FILE_MAP.development;
  const expectedEnvPath = path.resolve(cwd, expectedEnvFile);
  if (!fs.existsSync(expectedEnvPath)) {
    throw new Error(
      `Hosted Test Guard: Required development environment file "${expectedEnvFile}" was not found.`
    );
  }

  // 5. Load and strictly validate against an isolated copy of env (no mutation of caller env)
  const isolatedEnv: NodeJS.ProcessEnv = {
    ...sourceEnv,
    PAYPULSE_ENV: ALLOWED_HOSTED_TEST_ENV,
    RUN_HOSTED_SUPABASE_TESTS: 'true',
  };

  const config = loadEnvironment({
    cwd,
    rawEnv: isolatedEnv,
    strict: true,
  });

  if (config.CONFIG_SOURCE !== expectedEnvFile) {
    throw new Error(
      `Hosted Test Guard: Unexpected configuration source "${config.CONFIG_SOURCE}". Expected "${expectedEnvFile}".`
    );
  }

  if (config.SUPABASE_PROJECT_REF !== ALLOWED_HOSTED_TEST_PROJECT_REF) {
    throw new Error(
      `Hosted Test Guard: Resolved Supabase project reference "${config.SUPABASE_PROJECT_REF ?? 'unconfigured'}" does not match "${ALLOWED_HOSTED_TEST_PROJECT_REF}".`
    );
  }

  return {
    paypulseEnv: ALLOWED_HOSTED_TEST_ENV,
    projectRef: config.SUPABASE_PROJECT_REF,
    configSource: config.CONFIG_SOURCE,
    config,
  };
}
