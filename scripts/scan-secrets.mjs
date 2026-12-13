#!/usr/bin/env node
// ==============================================================================
// PAYPULSE (JK PAYROLL): REPEATABLE SECRET SCANNER (WORKING TREE + GIT HISTORY)
// Phase: P5.6B.1B (Finding P5.6B-07)
// File: scripts/scan-secrets.mjs
//
// Scans tracked/untracked working-tree files and Git commit history for
// credential patterns matching .gitleaks.toml.
//
// SECURITY RULE: NEVER print raw secret values to stdout, stderr, or JSON
// reports. Every finding is strictly redacted (file, line/commit, ruleId,
// matchLength, and classification only).
// ==============================================================================

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SECRET_RULES = [
  {
    id: 'paypulse-supabase-secret-key',
    description: 'Supabase secret API key (sb_secret_*)',
    pattern: /sb_secret_[A-Za-z0-9_-]{16,}/g,
    gitPattern: 'sb_secret_[A-Za-z0-9_-]{16,}',
  },
  {
    id: 'paypulse-jwt-literal',
    description: 'Hardcoded 3-segment JWT literal',
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    gitPattern: 'eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}',
  },
  {
    id: 'paypulse-postgres-uri-with-credentials',
    description: 'PostgreSQL connection URI containing embedded credentials',
    pattern: /postgres(?:ql)?:\/\/[^/\s:'"]+:[^/\s@'"]+@[^\s'"]+/gi,
    gitPattern: `postgres(ql)?://[^/[:space:]:'"]+:[^/[:space:]@'"]+@[^[:space:]'"]+`,
  },
  {
    id: 'paypulse-private-key-pem',
    description: 'PEM-encoded private key block',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
    gitPattern: '-----BEGIN [A-Z ]*PRIVATE KEY-----',
  },
  {
    id: 'paypulse-legacy-demo-password',
    description: 'Retired hardcoded PayPulse demo administrator password',
    pattern: /(?:SuperAdmin\d{4}!|ApexAdmin\d{4}!)/g,
    gitPattern: '(SuperAdmin[0-9]{4}!|ApexAdmin[0-9]{4}!)',
  },
];

// Documented non-secret synthetic example strings matching .gitleaks.toml stopwords
const ALLOWLISTED_SYNTHETIC_LITERALS = ['postgres://user:secretpass@host'];

// Narrowly scoped allowlist matching .gitleaks.toml for known synthetic test fixtures
export const ALLOWLISTED_FIXTURE_PATHS = [
  /^tests\/security-express-hardening-phase6\.test\.ts$/,
  /^tests\/security-auth-phase1\.test\.ts$/,
  /^tests\/stage1-environment-isolation\.test\.ts$/,
  /^tests\/stage1-corrective-remediation\.test\.ts$/,
  /^tests\/module3-phase-p5-6a-1-r2-remediation\.test\.ts$/,
  /^tests\/p5-6b-1a-production-build-safety\.test\.ts$/,
  /^tests\/p5-6b-1b-local-security-controls\.test\.ts$/,
];

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'test-results', '.temp']);
const TEXT_EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|json|sql|ps1|sh|toml|yml|yaml|md|html|css|env|txt)$/i;

function normalizeRel(rootDir, absPath) {
  return path.relative(rootDir, absPath).replace(/\\/g, '/');
}

export function isAllowlistedFixturePath(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  return ALLOWLISTED_FIXTURE_PATHS.some((re) => re.test(norm));
}

function walkWorkingTree(dir, rootDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = normalizeRel(rootDir, full);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || rel === 'supabase/.temp') continue;
      walkWorkingTree(full, rootDir, out);
    } else if (entry.isFile()) {
      // Skip local git-ignored .env* files (except .env.example) and lockfiles
      if (/^\.env(\..+)?$/.test(entry.name) && entry.name !== '.env.example') continue;
      if (entry.name === 'package-lock.json') continue;
      if (TEXT_EXTENSIONS.test(entry.name) || entry.name === '.gitignore' || entry.name === '.env.example') {
        out.push(full);
      }
    }
  }
  return out;
}

/**
 * Scans a single text buffer for secret patterns without ever returning matched secret strings.
 */
export function scanTextRedacted(content, relPath, sourceScope = 'working-tree') {
  const findings = [];
  const allowlisted = isAllowlistedFixturePath(relPath);
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0;
      let match;
      while ((match = rule.pattern.exec(line)) !== null) {
        const isSyntheticStopword = ALLOWLISTED_SYNTHETIC_LITERALS.some(
          (lit) => match[0].toLowerCase().includes(lit.toLowerCase())
        );
        findings.push({
          scope: sourceScope,
          ruleId: rule.id,
          description: rule.description,
          file: relPath,
          line: i + 1,
          matchLength: match[0].length,
          redactedValue: `[REDACTED:len=${match[0].length}]`,
          classification:
            allowlisted || isSyntheticStopword ? 'allowlisted_test_fixture' : 'confirmed_finding',
        });
      }
    }
  }

  return findings;
}

/**
 * Scans the current working tree (excluding ignored build/dependency/local-env directories).
 */
export function scanWorkingTree(rootDir = process.cwd()) {
  const resolvedRoot = path.resolve(rootDir);
  const files = walkWorkingTree(resolvedRoot, resolvedRoot);
  const allFindings = [];

  for (const absFile of files) {
    const rel = normalizeRel(resolvedRoot, absFile);
    const content = fs.readFileSync(absFile, 'utf8');
    allFindings.push(...scanTextRedacted(content, rel, 'working-tree'));
  }

  return {
    rootDir: resolvedRoot,
    filesScanned: files.length,
    confirmedFindings: allFindings.filter((f) => f.classification === 'confirmed_finding'),
    allowlistedFindings: allFindings.filter((f) => f.classification === 'allowlisted_test_fixture'),
  };
}

/**
 * Scans Git commit history (read-only) for secret patterns without printing secret values.
 */
export function scanGitHistory(rootDir = process.cwd()) {
  const resolvedRoot = path.resolve(rootDir);
  const confirmedFindings = [];
  const allowlistedFindings = [];

  const commitListRaw = execFileSync('git', ['rev-list', '--all'], {
    cwd: resolvedRoot,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  }).trim();
  const commits = commitListRaw ? commitListRaw.split(/\r?\n/) : [];

  for (const rule of SECRET_RULES) {
    const regexSource = rule.gitPattern ?? rule.pattern.source;
    let out = '';
    try {
      out = execFileSync(
        'git',
        ['log', '--all', '--pretty=format:COMMIT %h %ai', '--name-only', '-G', regexSource],
        {
          cwd: resolvedRoot,
          encoding: 'utf8',
          maxBuffer: 20 * 1024 * 1024,
        }
      );
    } catch {
      out = '';
    }

    let currentCommit = '';
    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('COMMIT ')) {
        currentCommit = line.slice('COMMIT '.length);
        continue;
      }
      const rel = line.replace(/\\/g, '/');
      const allowlisted = isAllowlistedFixturePath(rel);
      const entry = {
        scope: 'git-history',
        ruleId: rule.id,
        description: rule.description,
        commit: currentCommit,
        file: rel,
        redactedValue: '[REDACTED]',
        classification: allowlisted ? 'allowlisted_test_fixture' : 'historical_finding',
      };
      if (allowlisted) {
        allowlistedFindings.push(entry);
      } else {
        confirmedFindings.push(entry);
      }
    }
  }

  return {
    commitsScanned: commits.length,
    confirmedFindings,
    allowlistedFindings,
  };
}

function parseCliArgs(argv) {
  let mode = 'all';
  let reportPath = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mode' && argv[i + 1]) {
      mode = argv[++i];
    } else if (argv[i] === '--report' && argv[i + 1]) {
      reportPath = argv[++i];
    }
  }
  return { mode, reportPath };
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const { mode, reportPath } = parseCliArgs(process.argv.slice(2));
  const result = {
    mode,
    workingTree: mode === 'all' || mode === 'working-tree' ? scanWorkingTree(process.cwd()) : null,
    gitHistory: mode === 'all' || mode === 'history' ? scanGitHistory(process.cwd()) : null,
  };

  const workingConfirmed = result.workingTree?.confirmedFindings.length ?? 0;
  const workingAllowlisted = result.workingTree?.allowlistedFindings.length ?? 0;
  const historyConfirmed = result.gitHistory?.confirmedFindings.length ?? 0;
  const historyAllowlisted = result.gitHistory?.allowlistedFindings.length ?? 0;

  if (reportPath) {
    const resolvedReport = path.resolve(reportPath);
    fs.mkdirSync(path.dirname(resolvedReport), { recursive: true });
    fs.writeFileSync(resolvedReport, JSON.stringify(result, null, 2) + '\n', 'utf8');
  }

  console.log(
    `[Secret Scan] mode=${mode} | workingTreeConfirmed=${workingConfirmed} (allowlisted=${workingAllowlisted}) | gitHistoryFindings=${historyConfirmed} (allowlisted=${historyAllowlisted})`
  );

  if (workingConfirmed > 0) {
    console.error('Confirmed working-tree secret findings (values redacted):');
    for (const f of result.workingTree.confirmedFindings) {
      console.error(`  - [${f.ruleId}] ${f.file}:${f.line} ${f.redactedValue}`);
    }
    process.exit(1);
  }
}
