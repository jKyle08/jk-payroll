#!/usr/bin/env node
// Cross-platform PAYPULSE_ENV launcher (Windows PowerShell/CMD, macOS, Linux)
// Usage: node scripts/run-with-env.mjs <development|main> <command> [...args]
//
// P5.6B.1C Hardening:
// - Scrubs ambient PayPulse credential/runtime variables from the child process environment
//   so prior shell exports or tools that read legacy root .env cannot silently override
//   the designated .env.<targetEnv>.local file.
// - Emits a secret-free stderr notice if legacy root .env or a protected-main Supabase CLI
//   link is present on disk, without modifying user-managed files.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROTECTED_MAIN_REF = 'fsnfqnbixitmmjmeogml';

export const SCRUBBED_AMBIENT_KEYS = [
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
];

/**
 * Constructs a deterministic child process environment for local PAYPULSE_ENV execution.
 * Removes ambient PayPulse credentials/config so `loadEnvironment()` loads exclusively
 * from `.env.<targetEnv>.local` without silent shell or legacy `.env` override.
 */
export function buildIsolatedChildEnv(targetEnv, parentEnv = process.env) {
  if (targetEnv !== 'development' && targetEnv !== 'main') {
    throw new Error(
      `Configuration Error: Unsupported PAYPULSE_ENV "${targetEnv ?? ''}". Expected "development" or "main".`
    );
  }

  const nextEnv = { ...parentEnv };
  for (const key of SCRUBBED_AMBIENT_KEYS) {
    delete nextEnv[key];
  }
  nextEnv.PAYPULSE_ENV = targetEnv;
  return nextEnv;
}

/**
 * Read-only, secret-free preflight notice for legacy root .env and Supabase CLI link state.
 * Never prints secret values and never modifies any file on disk.
 */
export function collectLocalIsolationNotices(cwd = process.cwd()) {
  const notices = [];
  const rootEnvPath = path.resolve(cwd, '.env');
  if (fs.existsSync(rootEnvPath)) {
    notices.push(
      '[PayPulse Isolation Notice] Legacy root .env is present on disk. PayPulse server ignores root .env, but third-party tools may read it.'
    );
  }

  const linkRefPath = path.resolve(cwd, 'supabase', '.temp', 'project-ref');
  if (fs.existsSync(linkRefPath)) {
    const rawRef = fs.readFileSync(linkRefPath, 'utf8').trim().toLowerCase();
    if (rawRef === PROTECTED_MAIN_REF) {
      notices.push(
        `[PayPulse Isolation Notice] supabase/.temp/project-ref is linked to protected main (${rawRef.slice(0, 4)}***). Do not run unguarded Supabase CLI commands.`
      );
    }
  }
  return notices;
}

function main() {
  const [targetEnv, command, ...args] = process.argv.slice(2);

  if (targetEnv !== 'development' && targetEnv !== 'main') {
    console.error(
      `Configuration Error: Unsupported PAYPULSE_ENV "${targetEnv ?? ''}". Expected "development" or "main".`
    );
    process.exit(1);
  }

  if (!command) {
    console.error('Configuration Error: Missing command to execute.');
    process.exit(1);
  }

  for (const notice of collectLocalIsolationNotices(process.cwd())) {
    console.warn(notice);
  }

  const childEnv = buildIsolatedChildEnv(targetEnv, process.env);

  const child = spawn('npx', ['--no-install', command, ...args], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: childEnv,
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });

  child.on('error', (err) => {
    console.error(`Failed to launch "${command}" for PAYPULSE_ENV=${targetEnv}:`, err.message);
    process.exit(1);
  });
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main();
}
