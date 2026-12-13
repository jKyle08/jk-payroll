// ==============================================================================
// PAYPULSE (JK PAYROLL): LOCAL ENVIRONMENT & SUPABASE CLI ISOLATION GUARD
// Phase: P5.6B.1C (Findings P5.6B-01, P5.6B-03)
// File: src/server/config/env-isolation-guard.ts
//
// Read-only, secret-free inspection and fail-closed guard utilities for:
// - Detecting shared or hosted-Supabase-signing JWT_SECRET reuse across local env files
// - Detecting legacy root .env duplication of protected-main credentials
// - Detecting and blocking unsafe Supabase CLI project-link targeting of protected main
// - Verifying .env.example contains placeholders only
//
// SECURITY RULE: NEVER return, log, or include raw secret values in any output or error.
// ==============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  EXPECTED_PROJECT_REF_BY_ENV,
  isJwtSecretSigningSupabaseKey,
} from './env.js';
import { PROTECTED_SHARED_PROJECT_REF } from './seed-guard.js';

export type IsolationFindingSeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational';

export interface IsolationFinding {
  code:
    | 'shared_jwt_secret_across_envs'
    | 'hosted_supabase_jwt_secret_reuse'
    | 'hosted_supabase_jwt_secret_retained_inactive'
    | 'main_local_jwt_enabled'
    | 'legacy_root_env_duplicates_protected_main'
    | 'legacy_root_env_present'
    | 'supabase_cli_linked_to_protected_main'
    | 'env_example_non_placeholder_secret';
  findingRef: 'P5.6B-01' | 'P5.6B-03' | 'P5.6B-HYGIENE';
  severity: IsolationFindingSeverity;
  files: string[];
  message: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface SupabaseCliLinkState {
  linked: boolean;
  projectRefFilePath: string;
  redactedProjectRef: string | null;
  projectRefSha256_12: string | null;
  isProtectedMain: boolean;
  isDevelopmentProject: boolean;
}

export interface SafeSupabaseCliTargetOptions {
  /** When provided, requires the linked ref (or explicit override) to match this ref exactly. */
  expectedProjectRef?: string;
  /** Explicit override target ref (e.g. from --project-ref flag); if omitted, inspects supabase/.temp/project-ref. */
  explicitTargetRef?: string;
  /** Require an explicit non-empty project identity (fails closed if unlinked and no explicitTargetRef). */
  requireIdentity?: boolean;
  /** Never allow protected main project unless explicitly opted in by an authorized maintenance flow. */
  allowProtectedMain?: boolean;
}

export interface SafeSupabaseCliTargetResult {
  allowed: true;
  targetSource: 'explicit' | 'linked' | 'unlinked';
  redactedProjectRef: string | null;
}

export interface EnvFileMetadata {
  file: string;
  present: boolean;
  sizeBytes: number;
  keyNames: string[];
  paypulseEnv: string | null;
  nodeEnv: string | null;
  allowLocalJwt: string | null;
  redactedSupabaseRef: string | null;
  jwtSecretSha256_12: string | null;
  jwtSecretLength: number;
  statutoryKeySha256_12: string | null;
}

export interface LocalEnvironmentIsolationAudit {
  passed: boolean;
  highOrCriticalCount: number;
  files: EnvFileMetadata[];
  supabaseCliLink: SupabaseCliLinkState;
  findings: IsolationFinding[];
}

/**
 * Ambient process environment keys that local environment launchers (e.g. `run-with-env.mjs`)
 * must scrub before spawning a child process for `PAYPULSE_ENV=development` or `main`, so
 * shell-inherited or legacy root `.env` variables cannot silently override the target `.env.*.local`.
 */
export const AMBIENT_ISOLATED_ENV_KEYS: readonly string[] = [
  'NODE_ENV',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'EXPECTED_SUPABASE_PROJECT_REF',
  'ALLOW_LOCAL_JWT',
  'JWT_SECRET',
  'JWT_ISSUER',
  'JWT_AUDIENCE',
  'STATUTORY_ENCRYPTION_KEY',
  'ALLOWED_ORIGINS',
  'TRUST_PROXY',
] as const;

const REAL_SECRET_PATTERNS_FOR_EXAMPLE: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: 'jwt_literal', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: 'sb_secret_literal', re: /sb_secret_[A-Za-z0-9_-]{16,}/ },
  { id: 'protected_main_ref', re: new RegExp(PROTECTED_SHARED_PROJECT_REF, 'i') },
];

function sha256Prefix(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function redactRef(ref: string | null | undefined): string | null {
  const trimmed = (ref || '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '***';
  return `${trimmed.slice(0, 4)}***`;
}

function extractRefFromUrlSilently(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const match = /^([a-z0-9][a-z0-9-]{2,62})\.supabase\.co$/i.exec(parsed.hostname);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function readParsedEnvFile(absPath: string): { present: boolean; sizeBytes: number; parsed: Record<string, string> } {
  if (!fs.existsSync(absPath)) {
    return { present: false, sizeBytes: 0, parsed: {} };
  }
  const stat = fs.statSync(absPath);
  const raw = fs.readFileSync(absPath, 'utf8');
  return {
    present: true,
    sizeBytes: stat.size,
    parsed: dotenv.parse(raw),
  };
}

/**
 * Read-only inspection of local Supabase CLI project-link state (`supabase/.temp/project-ref`).
 * Never modifies files and never invokes Supabase CLI commands.
 */
export function inspectSupabaseCliLinkState(cwd: string = process.cwd()): SupabaseCliLinkState {
  const projectRefFilePath = path.resolve(cwd, 'supabase', '.temp', 'project-ref');
  if (!fs.existsSync(projectRefFilePath)) {
    return {
      linked: false,
      projectRefFilePath: 'supabase/.temp/project-ref',
      redactedProjectRef: null,
      projectRefSha256_12: null,
      isProtectedMain: false,
      isDevelopmentProject: false,
    };
  }

  const rawRef = fs.readFileSync(projectRefFilePath, 'utf8').trim().toLowerCase();
  if (!rawRef) {
    return {
      linked: false,
      projectRefFilePath: 'supabase/.temp/project-ref',
      redactedProjectRef: null,
      projectRefSha256_12: null,
      isProtectedMain: false,
      isDevelopmentProject: false,
    };
  }

  return {
    linked: true,
    projectRefFilePath: 'supabase/.temp/project-ref',
    redactedProjectRef: redactRef(rawRef),
    projectRefSha256_12: sha256Prefix(rawRef),
    isProtectedMain: rawRef === PROTECTED_SHARED_PROJECT_REF,
    isDevelopmentProject: rawRef === EXPECTED_PROJECT_REF_BY_ENV.development,
  };
}

/**
 * Fail-closed guard preventing local scripts or maintenance workflows from accidentally
 * targeting the protected main Supabase project via `supabase/.temp/project-ref` or an
 * unverified project reference. Never alters `supabase/.temp/project-ref`.
 */
export function assertSafeSupabaseCliTarget(
  cwd: string = process.cwd(),
  options: SafeSupabaseCliTargetOptions = {}
): SafeSupabaseCliTargetResult {
  const explicitRef = (options.explicitTargetRef || '').trim().toLowerCase();
  const expectedRef = (options.expectedProjectRef || '').trim().toLowerCase();
  const allowProtectedMain = Boolean(options.allowProtectedMain);
  const requireIdentity = Boolean(options.requireIdentity || expectedRef);

  const linkState = inspectSupabaseCliLinkState(cwd);
  const rawLinkedRef = linkState.linked
    ? fs.readFileSync(path.resolve(cwd, 'supabase', '.temp', 'project-ref'), 'utf8').trim().toLowerCase()
    : '';

  const effectiveRef = explicitRef || rawLinkedRef;
  const targetSource: 'explicit' | 'linked' | 'unlinked' = explicitRef
    ? 'explicit'
    : rawLinkedRef
      ? 'linked'
      : 'unlinked';

  if (requireIdentity && !effectiveRef) {
    throw new Error(
      'Supabase Project Isolation Guard: Missing target project identity. Provide an explicit non-protected project reference.'
    );
  }

  if (effectiveRef === PROTECTED_SHARED_PROJECT_REF && !allowProtectedMain) {
    throw new Error(
      `Supabase Project Isolation Guard: Refusing to target protected main Supabase project (${redactRef(effectiveRef)} via ${targetSource} state).`
    );
  }

  if (expectedRef && effectiveRef !== expectedRef) {
    throw new Error(
      `Supabase Project Isolation Guard: Target project reference (${redactRef(effectiveRef)}) does not match expected project reference (${redactRef(expectedRef)}).`
    );
  }

  return {
    allowed: true,
    targetSource,
    redactedProjectRef: redactRef(effectiveRef),
  };
}

/**
 * Performs a read-only, secret-free audit of local `.env*` files and Supabase CLI link state.
 * Never modifies files and never includes secret values in the returned report.
 */
export function auditLocalEnvironmentIsolation(
  cwd: string = process.cwd()
): LocalEnvironmentIsolationAudit {
  const candidateFiles = ['.env', '.env.development.local', '.env.main.local', '.env.example'];
  const loaded = new Map<string, { present: boolean; sizeBytes: number; parsed: Record<string, string> }>();
  const fileMetadata: EnvFileMetadata[] = [];
  const findings: IsolationFinding[] = [];

  for (const relName of candidateFiles) {
    const absPath = path.resolve(cwd, relName);
    const info = readParsedEnvFile(absPath);
    loaded.set(relName, info);

    const urlRef = extractRefFromUrlSilently(info.parsed.SUPABASE_URL);
    const jwtSecret = (info.parsed.JWT_SECRET || '').trim();
    const statutoryKey = (info.parsed.STATUTORY_ENCRYPTION_KEY || '').trim();

    fileMetadata.push({
      file: relName,
      present: info.present,
      sizeBytes: info.sizeBytes,
      keyNames: Object.keys(info.parsed),
      paypulseEnv: info.parsed.PAYPULSE_ENV?.trim() || null,
      nodeEnv: info.parsed.NODE_ENV?.trim() || null,
      allowLocalJwt: info.parsed.ALLOW_LOCAL_JWT?.trim() || null,
      redactedSupabaseRef: redactRef(urlRef),
      jwtSecretSha256_12: jwtSecret ? sha256Prefix(jwtSecret) : null,
      jwtSecretLength: jwtSecret.length,
      statutoryKeySha256_12: statutoryKey ? sha256Prefix(statutoryKey) : null,
    });
  }

  const rootEnv = loaded.get('.env')!;
  const devEnv = loaded.get('.env.development.local')!;
  const mainEnv = loaded.get('.env.main.local')!;
  const exampleEnv = loaded.get('.env.example')!;

  // 1. P5.6B-01: Shared JWT_SECRET across local environment files
  const jwtHashes = new Map<string, string[]>();
  for (const name of ['.env', '.env.development.local', '.env.main.local']) {
    const secret = (loaded.get(name)?.parsed.JWT_SECRET || '').trim();
    if (!secret) continue;
    const h = sha256Prefix(secret);
    const list = jwtHashes.get(h) ?? [];
    list.push(name);
    jwtHashes.set(h, list);
  }
  for (const [hash, files] of jwtHashes.entries()) {
    if (files.length > 1) {
      findings.push({
        code: 'shared_jwt_secret_across_envs',
        findingRef: 'P5.6B-01',
        severity: 'High',
        files,
        message: `Identical JWT_SECRET (sha256:${hash}) is reused across multiple local environment files: ${files.join(', ')}.`,
        metadata: { jwtSecretSha256_12: hash, fileCount: files.length },
      });
    }
  }

  // 2. P5.6B-01: Cryptographic check for hosted Supabase JWT signing secret reuse
  //    Checks each local env file's JWT_SECRET against ALL local env files' Supabase JWT keys
  const supabaseKeyInventory: Array<{ sourceFile: string; keyName: string; keyValue: string; redactedRef: string | null }> = [];
  for (const name of ['.env', '.env.development.local', '.env.main.local']) {
    const parsed = loaded.get(name)?.parsed ?? {};
    const ref = redactRef(extractRefFromUrlSilently(parsed.SUPABASE_URL));
    if (parsed.SUPABASE_ANON_KEY) {
      supabaseKeyInventory.push({
        sourceFile: name,
        keyName: 'SUPABASE_ANON_KEY',
        keyValue: parsed.SUPABASE_ANON_KEY,
        redactedRef: ref,
      });
    }
    if (parsed.SUPABASE_SERVICE_ROLE_KEY) {
      supabaseKeyInventory.push({
        sourceFile: name,
        keyName: 'SUPABASE_SERVICE_ROLE_KEY',
        keyValue: parsed.SUPABASE_SERVICE_ROLE_KEY,
        redactedRef: ref,
      });
    }
  }

  for (const name of ['.env', '.env.development.local', '.env.main.local']) {
    const fileParsed = loaded.get(name)?.parsed ?? {};
    const secret = (fileParsed.JWT_SECRET || '').trim();
    if (!secret) continue;
    const matchedSources = new Set<string>();
    const matchedRefs = new Set<string>();
    for (const entry of supabaseKeyInventory) {
      if (isJwtSecretSigningSupabaseKey(secret, entry.keyValue)) {
        matchedSources.add(entry.sourceFile);
        if (entry.redactedRef) matchedRefs.add(entry.redactedRef);
      }
    }
    if (matchedSources.size > 0) {
      const allowLocalJwtEnabled = fileParsed.ALLOW_LOCAL_JWT?.trim() === 'true';
      const isCrossFileMatch = Array.from(matchedSources).some((src) => src !== name);
      const isInactiveOwnMainCopy =
        name === '.env.main.local' && !allowLocalJwtEnabled && !isCrossFileMatch;

      if (isInactiveOwnMainCopy) {
        findings.push({
          code: 'hosted_supabase_jwt_secret_retained_inactive',
          findingRef: 'P5.6B-01',
          severity: 'Medium',
          files: [name],
          message: `${name} retains an inactive copy of its own hosted Supabase JWT signing secret (ALLOW_LOCAL_JWT=false); separate hosted credential rotation remains required.`,
          metadata: {
            jwtSecretSha256_12: sha256Prefix(secret),
            allowLocalJwt: false,
            matchedSupabaseRefs: Array.from(matchedRefs).join(',') || null,
          },
        });
      } else {
        findings.push({
          code: 'hosted_supabase_jwt_secret_reuse',
          findingRef: 'P5.6B-01',
          severity: 'High',
          files: [name],
          message: `${name} sets JWT_SECRET to a hosted Supabase project JWT signing secret (verified via HS256 against keys from: ${Array.from(matchedSources).join(', ')}).`,
          metadata: {
            jwtSecretSha256_12: sha256Prefix(secret),
            allowLocalJwt: allowLocalJwtEnabled,
            matchedSupabaseRefs: Array.from(matchedRefs).join(',') || null,
          },
        });
      }
    }
  }

  // 3. P5.6B-01: ALLOW_LOCAL_JWT enabled in .env.main.local
  if (mainEnv.present && mainEnv.parsed.ALLOW_LOCAL_JWT?.trim() === 'true') {
    findings.push({
      code: 'main_local_jwt_enabled',
      findingRef: 'P5.6B-01',
      severity: 'Medium',
      files: ['.env.main.local'],
      message: '.env.main.local has ALLOW_LOCAL_JWT=true enabled on the protected main environment profile.',
      metadata: { nodeEnv: mainEnv.parsed.NODE_ENV?.trim() || null },
    });
  }

  // 4. P5.6B-03: Legacy root .env presence & protected-main credential duplication
  if (rootEnv.present) {
    const rootRef = extractRefFromUrlSilently(rootEnv.parsed.SUPABASE_URL);
    const duplicatesMainKeys = Boolean(
      mainEnv.present &&
        rootEnv.parsed.SUPABASE_SERVICE_ROLE_KEY &&
        rootEnv.parsed.SUPABASE_SERVICE_ROLE_KEY === mainEnv.parsed.SUPABASE_SERVICE_ROLE_KEY
    );
    if (rootRef === PROTECTED_SHARED_PROJECT_REF || duplicatesMainKeys) {
      findings.push({
        code: 'legacy_root_env_duplicates_protected_main',
        findingRef: 'P5.6B-03',
        severity: 'High',
        files: ['.env'],
        message: `Legacy root .env is present and duplicates protected-main Supabase credentials (${redactRef(rootRef)}).`,
        metadata: {
          redactedSupabaseRef: redactRef(rootRef),
          duplicatesMainServiceRoleKey: duplicatesMainKeys,
        },
      });
    } else {
      findings.push({
        code: 'legacy_root_env_present',
        findingRef: 'P5.6B-03',
        severity: 'Medium',
        files: ['.env'],
        message: 'Legacy root .env file is present. Local development should use .env.development.local exclusively.',
        metadata: { redactedSupabaseRef: redactRef(rootRef) },
      });
    }
  }

  // 5. P5.6B-03: Supabase CLI project-link state
  const supabaseCliLink = inspectSupabaseCliLinkState(cwd);
  if (supabaseCliLink.isProtectedMain) {
    findings.push({
      code: 'supabase_cli_linked_to_protected_main',
      findingRef: 'P5.6B-03',
      severity: 'High',
      files: ['supabase/.temp/project-ref'],
      message: `Local Supabase CLI state (supabase/.temp/project-ref) points to protected main project (${supabaseCliLink.redactedProjectRef}).`,
      metadata: {
        redactedProjectRef: supabaseCliLink.redactedProjectRef,
        projectRefSha256_12: supabaseCliLink.projectRefSha256_12,
      },
    });
  }

  // 6. .env.example placeholder-only verification
  if (exampleEnv.present) {
    const rawExample = fs.readFileSync(path.resolve(cwd, '.env.example'), 'utf8');
    for (const check of REAL_SECRET_PATTERNS_FOR_EXAMPLE) {
      if (check.re.test(rawExample)) {
        findings.push({
          code: 'env_example_non_placeholder_secret',
          findingRef: 'P5.6B-HYGIENE',
          severity: 'High',
          files: ['.env.example'],
          message: `.env.example matched non-placeholder secret pattern (${check.id}).`,
          metadata: { patternId: check.id },
        });
      }
    }
  }

  const highOrCriticalCount = findings.filter(
    (f) => f.severity === 'Critical' || f.severity === 'High'
  ).length;

  // Keep devEnv referenced cleanly so unused-var checks are happy
  void devEnv;

  return {
    passed: highOrCriticalCount === 0,
    highOrCriticalCount,
    files: fileMetadata,
    supabaseCliLink,
    findings,
  };
}
