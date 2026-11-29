#!/usr/bin/env node
// ==============================================================================
// PAYPULSE: GUARDED HOSTED SUPABASE INTEGRATION TEST LAUNCHER
// File: scripts/run-hosted-tests.mjs
// Enforces explicit opt-in, PAYPULSE_ENV=development, .env.development.local,
// and TEST_TARGET_PROJECT_REF=mdonkcclybalmvathrez BEFORE spawning Vitest.
// Rejects any bypass flags or fallback behavior.
// ==============================================================================

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const ALLOWED_ENV = 'development';
const ALLOWED_REF = 'mdonkcclybalmvathrez';
const PROTECTED_MAIN_REF = 'fsnfqnbixitmmjmeogml';
const EXPECTED_FILE = '.env.development.local';

function fail(message) {
  console.error(`Hosted Test Guard Blocked Execution: ${message}`);
  process.exit(1);
}

// Reject unexpected CLI arguments that could attempt to override Vitest config/selection
if (process.argv.slice(2).length > 0) {
  fail('Extra CLI arguments are not permitted for test:hosted.');
}

if (process.env.RUN_HOSTED_SUPABASE_TESTS !== 'true') {
  fail('Explicit opt-in required: set RUN_HOSTED_SUPABASE_TESTS=true.');
}

if ((process.env.PAYPULSE_ENV || '').trim() !== ALLOWED_ENV) {
  fail(
    `PAYPULSE_ENV must be "${ALLOWED_ENV}" (got "${(process.env.PAYPULSE_ENV || '').trim() || 'unset'}").`
  );
}

const targetRef = (process.env.TEST_TARGET_PROJECT_REF || '').trim().toLowerCase();
if (!targetRef) {
  fail(`Missing TEST_TARGET_PROJECT_REF. Set TEST_TARGET_PROJECT_REF=${ALLOWED_REF}.`);
}
if (targetRef === PROTECTED_MAIN_REF) {
  fail(`Refusing to target protected shared/main project "${PROTECTED_MAIN_REF}".`);
}
if (targetRef !== ALLOWED_REF) {
  fail(`TEST_TARGET_PROJECT_REF="${targetRef}" does not match allowed target "${ALLOWED_REF}".`);
}

const envPath = path.resolve(process.cwd(), EXPECTED_FILE);
if (!fs.existsSync(envPath)) {
  fail(`Required file "${EXPECTED_FILE}" was not found.`);
}

// Validate loaded config before spawning Vitest (without logging any secrets)
const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
const supabaseUrl = (process.env.SUPABASE_URL || parsed.SUPABASE_URL || '').trim();
const anonKey = (process.env.SUPABASE_ANON_KEY || parsed.SUPABASE_ANON_KEY || '').trim();
const serviceKey = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  parsed.SUPABASE_SERVICE_ROLE_KEY ||
  ''
).trim();

if (!supabaseUrl || !anonKey || !serviceKey) {
  fail('Missing required Supabase credentials in .env.development.local.');
}

let urlRef = '';
try {
  const u = new URL(supabaseUrl);
  const m = /^([a-z0-9][a-z0-9-]{2,62})\.supabase\.co$/i.exec(u.hostname);
  if (u.protocol === 'https:' && m) {
    urlRef = m[1].toLowerCase();
  }
} catch {
  // handled below
}

if (urlRef !== ALLOWED_REF) {
  fail(
    `SUPABASE_URL project reference "${urlRef || 'invalid'}" does not match allowed development project "${ALLOWED_REF}".`
  );
}

console.log(
  `[Hosted Test Guard] Verified target: PAYPULSE_ENV=${ALLOWED_ENV} | SUPABASE_REF=${ALLOWED_REF} | SOURCE=${EXPECTED_FILE}`
);

const child = spawn('npx', ['--no-install', 'vitest', 'run', '--config', 'vitest.hosted.config.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    PAYPULSE_ENV: ALLOWED_ENV,
    RUN_HOSTED_SUPABASE_TESTS: 'true',
    TEST_TARGET_PROJECT_REF: ALLOWED_REF,
  },
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

child.on('error', (err) => {
  console.error('Failed to launch hosted tests:', err.message);
  process.exit(1);
});
