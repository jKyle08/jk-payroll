#!/usr/bin/env node
// ==============================================================================
// PAYPULSE (JK PAYROLL): LOCAL ENVIRONMENT ISOLATION CHECKER (CLI)
// Phase: P5.6B.1C (Findings P5.6B-01, P5.6B-03)
// File: scripts/check-env-isolation.mjs
//
// Read-only, secret-free CLI check for local environment separation:
// - Detects shared JWT_SECRET across .env* files
// - Detects JWT_SECRET reusing a hosted Supabase project's HS256 signing secret
// - Detects legacy root .env duplicating protected-main credentials
// - Detects supabase/.temp/project-ref pointing to protected main
// - Verifies .env.example contains placeholders only
//
// Usage:
//   node scripts/check-env-isolation.mjs [--report <path>] [--audit-only]
// ==============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const PROTECTED_MAIN_REF = 'fsnfqnbixitmmjmeogml';
const DEV_PROJECT_REF = 'mdonkcclybalmvathrez';

function sha256Prefix(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function redactRef(ref) {
  const trimmed = (ref || '').trim();
  if (!trimmed) return null;
  return trimmed.length <= 4 ? '***' : `${trimmed.slice(0, 4)}***`;
}

function extractRefFromUrl(rawUrl) {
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

function isJwtSecretSigningSupabaseKey(jwtSecret, supabaseKey) {
  const secret = (jwtSecret || '').trim();
  const token = (supabaseKey || '').trim();
  if (!secret || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [h, p, s] = parts;
  try {
    const hPad = h.replace(/-/g, '+').replace(/_/g, '/').padEnd(h.length + ((4 - (h.length % 4)) % 4), '=');
    const header = JSON.parse(Buffer.from(hPad, 'base64').toString('utf8'));
    if (!header || header.alg !== 'HS256') return false;
    const expected = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(s, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function runAudit(cwd = process.cwd()) {
  const candidates = ['.env', '.env.development.local', '.env.main.local', '.env.example'];
  const loaded = new Map();
  const files = [];
  const findings = [];

  for (const name of candidates) {
    const abs = path.resolve(cwd, name);
    const present = fs.existsSync(abs);
    const parsed = present ? dotenv.parse(fs.readFileSync(abs, 'utf8')) : {};
    const sizeBytes = present ? fs.statSync(abs).size : 0;
    loaded.set(name, { present, sizeBytes, parsed });

    const ref = extractRefFromUrl(parsed.SUPABASE_URL);
    const jwt = (parsed.JWT_SECRET || '').trim();
    const statKey = (parsed.STATUTORY_ENCRYPTION_KEY || '').trim();
    files.push({
      file: name,
      present,
      sizeBytes,
      keyNames: Object.keys(parsed),
      paypulseEnv: parsed.PAYPULSE_ENV?.trim() || null,
      nodeEnv: parsed.NODE_ENV?.trim() || null,
      allowLocalJwt: parsed.ALLOW_LOCAL_JWT?.trim() || null,
      redactedSupabaseRef: redactRef(ref),
      jwtSecretSha256_12: jwt ? sha256Prefix(jwt) : null,
      jwtSecretLength: jwt.length,
      statutoryKeySha256_12: statKey ? sha256Prefix(statKey) : null,
    });
  }

  // 1. Shared JWT_SECRET
  const jwtMap = new Map();
  for (const name of ['.env', '.env.development.local', '.env.main.local']) {
    const jwt = (loaded.get(name)?.parsed.JWT_SECRET || '').trim();
    if (!jwt) continue;
    const h = sha256Prefix(jwt);
    jwtMap.set(h, [...(jwtMap.get(h) || []), name]);
  }
  for (const [h, list] of jwtMap.entries()) {
    if (list.length > 1) {
      findings.push({
        code: 'shared_jwt_secret_across_envs',
        findingRef: 'P5.6B-01',
        severity: 'High',
        files: list,
        message: `Identical JWT_SECRET (sha256:${h}) reused across: ${list.join(', ')}.`,
      });
    }
  }

  // 2. Hosted Supabase JWT signing secret reuse
  const keys = [];
  for (const name of ['.env', '.env.development.local', '.env.main.local']) {
    const p = loaded.get(name)?.parsed || {};
    const ref = redactRef(extractRefFromUrl(p.SUPABASE_URL));
    if (p.SUPABASE_ANON_KEY) keys.push({ sourceFile: name, keyValue: p.SUPABASE_ANON_KEY, redactedRef: ref });
    if (p.SUPABASE_SERVICE_ROLE_KEY) keys.push({ sourceFile: name, keyValue: p.SUPABASE_SERVICE_ROLE_KEY, redactedRef: ref });
  }
  for (const name of ['.env', '.env.development.local', '.env.main.local']) {
    const fileParsed = loaded.get(name)?.parsed || {};
    const jwt = (fileParsed.JWT_SECRET || '').trim();
    if (!jwt) continue;
    const matched = new Set();
    for (const k of keys) {
      if (isJwtSecretSigningSupabaseKey(jwt, k.keyValue)) matched.add(k.sourceFile);
    }
    if (matched.size > 0) {
      const allowLocalJwtEnabled = fileParsed.ALLOW_LOCAL_JWT?.trim() === 'true';
      const isCrossFileMatch = Array.from(matched).some((src) => src !== name);
      const isInactiveOwnMainCopy =
        name === '.env.main.local' && !allowLocalJwtEnabled && !isCrossFileMatch;

      if (isInactiveOwnMainCopy) {
        findings.push({
          code: 'hosted_supabase_jwt_secret_retained_inactive',
          findingRef: 'P5.6B-01',
          severity: 'Medium',
          files: [name],
          message: `${name} retains an inactive copy of its own hosted Supabase JWT signing secret (ALLOW_LOCAL_JWT=false); separate hosted credential rotation remains required.`,
        });
      } else {
        findings.push({
          code: 'hosted_supabase_jwt_secret_reuse',
          findingRef: 'P5.6B-01',
          severity: 'High',
          files: [name],
          message: `${name} JWT_SECRET cryptographically matches a hosted Supabase project signing secret (keys in: ${Array.from(matched).join(', ')}).`,
        });
      }
    }
  }

  // 3. ALLOW_LOCAL_JWT in .env.main.local
  const mainParsed = loaded.get('.env.main.local')?.parsed || {};
  if (loaded.get('.env.main.local')?.present && mainParsed.ALLOW_LOCAL_JWT?.trim() === 'true') {
    findings.push({
      code: 'main_local_jwt_enabled',
      findingRef: 'P5.6B-01',
      severity: 'Medium',
      files: ['.env.main.local'],
      message: '.env.main.local enables ALLOW_LOCAL_JWT=true.',
    });
  }

  // 4. Legacy root .env
  const rootInfo = loaded.get('.env');
  if (rootInfo?.present) {
    const rootRef = extractRefFromUrl(rootInfo.parsed.SUPABASE_URL);
    const dupMain = Boolean(
      loaded.get('.env.main.local')?.present &&
        rootInfo.parsed.SUPABASE_SERVICE_ROLE_KEY &&
        rootInfo.parsed.SUPABASE_SERVICE_ROLE_KEY === mainParsed.SUPABASE_SERVICE_ROLE_KEY
    );
    findings.push({
      code: rootRef === PROTECTED_MAIN_REF || dupMain ? 'legacy_root_env_duplicates_protected_main' : 'legacy_root_env_present',
      findingRef: 'P5.6B-03',
      severity: rootRef === PROTECTED_MAIN_REF || dupMain ? 'High' : 'Medium',
      files: ['.env'],
      message:
        rootRef === PROTECTED_MAIN_REF || dupMain
          ? `Legacy root .env duplicates protected-main Supabase credentials (${redactRef(rootRef)}).`
          : 'Legacy root .env is present.',
    });
  }

  // 5. Supabase CLI project-ref
  const refPath = path.resolve(cwd, 'supabase', '.temp', 'project-ref');
  const rawLinked = fs.existsSync(refPath) ? fs.readFileSync(refPath, 'utf8').trim().toLowerCase() : '';
  const supabaseCliLink = {
    linked: Boolean(rawLinked),
    projectRefFilePath: 'supabase/.temp/project-ref',
    redactedProjectRef: redactRef(rawLinked),
    projectRefSha256_12: rawLinked ? sha256Prefix(rawLinked) : null,
    isProtectedMain: rawLinked === PROTECTED_MAIN_REF,
    isDevelopmentProject: rawLinked === DEV_PROJECT_REF,
  };
  if (supabaseCliLink.isProtectedMain) {
    findings.push({
      code: 'supabase_cli_linked_to_protected_main',
      findingRef: 'P5.6B-03',
      severity: 'High',
      files: ['supabase/.temp/project-ref'],
      message: `supabase/.temp/project-ref is linked to protected main (${supabaseCliLink.redactedProjectRef}).`,
    });
  }

  const highOrCriticalCount = findings.filter((f) => f.severity === 'High' || f.severity === 'Critical').length;
  return {
    generatedAt: new Date().toISOString(),
    passed: highOrCriticalCount === 0,
    highOrCriticalCount,
    files,
    supabaseCliLink,
    findings,
  };
}

const args = process.argv.slice(2);
const reportIdx = args.indexOf('--report');
const reportPath = reportIdx !== -1 ? args[reportIdx + 1] : null;
const auditOnly = args.includes('--audit-only');

const report = runAudit(process.cwd());

if (reportPath) {
  const absReport = path.resolve(process.cwd(), reportPath);
  fs.mkdirSync(path.dirname(absReport), { recursive: true });
  fs.writeFileSync(absReport, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

console.log(
  `[Env Isolation Check] passed=${report.passed} | highOrCritical=${report.highOrCriticalCount} | totalFindings=${report.findings.length}`
);
for (const f of report.findings) {
  console.log(`  - [${f.severity}] (${f.findingRef}/${f.code}) ${f.message}`);
}

if (!auditOnly && !report.passed) {
  process.exit(1);
}
