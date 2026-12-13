#!/usr/bin/env node
// ==============================================================================
// PAYPULSE (JK PAYROLL): PRODUCTION CLIENT BUILD SAFETY VERIFIER
// Phase: P5.6B.1A (Finding P5.6B-02)
// File: scripts/verify-production-build.mjs
//
// Inspects a built Vite client output directory and fails closed if any
// development-only runtime, developer filesystem path, demo administrator
// credential, or server-only secret pattern is present.
//
// SECURITY RULE: Never print matched secret/credential values to stdout,
// stderr, or JSON reports — report only check ID, file path, and match count.
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROHIBITED_CHECKS = [
  {
    id: 'demo_admin_credential_pair',
    category: 'demo_credentials',
    description: 'Hardcoded demo administrator email paired with a password/quick-login argument',
    pattern:
      /(?:superadmin@paypulse\.internal|superadmin@jkpayroll\.com|admin@apexcorp\.com|admin@apexhealth\.com)["']\s*,\s*["'][^"']{4,}["']/gi,
  },
  {
    id: 'demo_admin_password_pattern',
    category: 'demo_credentials',
    description: 'Hardcoded demo administrator password pattern',
    pattern: /(?:SuperAdmin\d{4}!|ApexAdmin\d{4}!)/g,
  },
  {
    id: 'dev_only_login_ui',
    category: 'dev_login_ui',
    description: 'Development-only 1-Click Test Personas UI or quick-login handler',
    pattern: /(?:1-Click Test Personas|1-click test personas|handleQuickLogin|auth\.demo_persona_hint)/g,
  },
  {
    id: 'react_jsx_dev_runtime',
    category: 'dev_jsx_runtime',
    description: 'Development-only React jsxDEV runtime output',
    pattern: /\bjsxDEV\b|jsx-dev-runtime/g,
  },
  {
    id: 'absolute_filesystem_path',
    category: 'filesystem_paths',
    description: 'Developer-specific absolute filesystem paths or JSX dev fileName metadata',
    pattern:
      /(?:[A-Za-z]:[\\/]+Users[\\/]+|\/Users\/[^/\s"']+\/|\/home\/[^/\s"']+\/|fileName\s*:\s*["'][^"']+\.(?:tsx|ts|jsx|js)["'])/g,
  },
  {
    id: 'jwt_token_literal',
    category: 'server_secrets',
    description: 'Embedded 3-segment JWT literal',
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  },
  {
    id: 'supabase_api_key_literal',
    category: 'server_secrets',
    description: 'Embedded Supabase secret or publishable key literal',
    pattern: /(?:sb_secret_[A-Za-z0-9_-]{10,}|sb_publishable_[A-Za-z0-9_-]{10,})/g,
  },
  {
    id: 'private_key_pem',
    category: 'server_secrets',
    description: 'Embedded PEM private key block',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    id: 'server_only_env_names',
    category: 'server_secrets',
    description: 'Server-only secret environment variable identifiers',
    pattern:
      /\b(?:SUPABASE_SERVICE_ROLE_KEY|SUPABASE_ANON_KEY|JWT_SECRET|STATUTORY_ENCRYPTION_KEY)\b/g,
  },
  {
    id: 'hosted_supabase_project_ref',
    category: 'server_secrets',
    description: 'Known hosted Supabase project reference',
    pattern: /(?:mdonkcclybalmvathrez|fsnfqnbixitmmjmeogml)/gi,
  },
];

const REQUIRED_LOGIN_MARKERS = [
  'PayPulse Portal',
  'Sign In to Dashboard',
  'Email Address',
];

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Verifies a Vite production build directory for security and build-mode integrity.
 * Never includes matched secret values in its return object.
 */
export function verifyProductionBuildDir(buildDir) {
  const resolvedDir = path.resolve(buildDir);
  const violations = [];
  const structuralChecks = [];

  if (!fs.existsSync(resolvedDir)) {
    return {
      passed: false,
      buildDir: resolvedDir,
      filesScanned: 0,
      jsBundles: [],
      cssBundles: [],
      structuralChecks: [
        {
          id: 'build_dir_exists',
          passed: false,
          detail: 'Build output directory does not exist.',
        },
      ],
      violations: [
        {
          checkId: 'build_dir_exists',
          category: 'structure',
          file: '.',
          matchCount: 1,
          description: 'Build output directory does not exist.',
        },
      ],
    };
  }

  const allFiles = walkFiles(resolvedDir);
  const relFiles = allFiles.map((f) => path.relative(resolvedDir, f).replace(/\\/g, '/'));
  const jsBundles = relFiles.filter((f) => f.endsWith('.js'));
  const cssBundles = relFiles.filter((f) => f.endsWith('.css'));
  const hasIndexHtml = relFiles.includes('index.html');

  structuralChecks.push({
    id: 'index_html_present',
    passed: hasIndexHtml,
    detail: hasIndexHtml ? 'index.html present' : 'Missing index.html',
  });
  structuralChecks.push({
    id: 'js_bundle_present',
    passed: jsBundles.length > 0,
    detail: `Found ${jsBundles.length} JS bundle(s)`,
  });
  structuralChecks.push({
    id: 'css_bundle_present',
    passed: cssBundles.length > 0,
    detail: `Found ${cssBundles.length} CSS bundle(s)`,
  });

  if (!hasIndexHtml) {
    violations.push({
      checkId: 'index_html_present',
      category: 'structure',
      file: 'index.html',
      matchCount: 1,
      description: 'Missing required index.html entry point',
    });
  }
  if (jsBundles.length === 0) {
    violations.push({
      checkId: 'js_bundle_present',
      category: 'structure',
      file: '.',
      matchCount: 1,
      description: 'No compiled JS bundle found in build output',
    });
  }

  // Scan all text-like build artifacts (.js, .mjs, .css, .html, .json, .map)
  const scannableFiles = allFiles.filter((f) => /\.(js|mjs|cjs|css|html|json|map)$/i.test(f));
  let combinedJsText = '';

  for (const absFile of scannableFiles) {
    const rel = path.relative(resolvedDir, absFile).replace(/\\/g, '/');
    const content = fs.readFileSync(absFile, 'utf8');
    if (rel.endsWith('.js')) {
      combinedJsText += '\n' + content;
    }

    for (const check of PROHIBITED_CHECKS) {
      check.pattern.lastIndex = 0;
      const matches = content.match(check.pattern);
      if (matches && matches.length > 0) {
        violations.push({
          checkId: check.id,
          category: check.category,
          file: rel,
          matchCount: matches.length,
          description: check.description,
        });
      }
    }
  }

  // Verify standard login functionality remains present in the compiled JS bundle
  const missingLoginMarkers = REQUIRED_LOGIN_MARKERS.filter(
    (marker) => !combinedJsText.includes(marker)
  );
  structuralChecks.push({
    id: 'standard_login_present',
    passed: missingLoginMarkers.length === 0,
    detail:
      missingLoginMarkers.length === 0
        ? `Verified ${REQUIRED_LOGIN_MARKERS.length} standard login UI markers`
        : `Missing expected login markers: ${missingLoginMarkers.join(', ')}`,
  });

  if (missingLoginMarkers.length > 0) {
    violations.push({
      checkId: 'standard_login_present',
      category: 'functionality',
      file: jsBundles[0] ?? '.',
      matchCount: missingLoginMarkers.length,
      description: `Missing expected standard login markers: ${missingLoginMarkers.join(', ')}`,
    });
  }

  return {
    passed: violations.length === 0,
    buildDir: resolvedDir,
    filesScanned: scannableFiles.length,
    jsBundles,
    cssBundles,
    structuralChecks,
    violations,
  };
}

function parseCliArgs(argv) {
  let dir = 'dist/client';
  let reportPath = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir' && argv[i + 1]) {
      dir = argv[++i];
    } else if (argv[i] === '--report' && argv[i + 1]) {
      reportPath = argv[++i];
    }
  }
  return { dir, reportPath };
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const { dir, reportPath } = parseCliArgs(process.argv.slice(2));
  const result = verifyProductionBuildDir(dir);

  if (reportPath) {
    const resolvedReport = path.resolve(reportPath);
    fs.mkdirSync(path.dirname(resolvedReport), { recursive: true });
    fs.writeFileSync(resolvedReport, JSON.stringify(result, null, 2) + '\n', 'utf8');
  }

  console.log(
    `[Production Build Safety] dir=${result.buildDir} | filesScanned=${result.filesScanned} | jsBundles=${result.jsBundles.length} | cssBundles=${result.cssBundles.length} | status=${result.passed ? 'PASS' : 'FAIL'}`
  );

  for (const sc of result.structuralChecks) {
    console.log(`  [${sc.passed ? 'PASS' : 'FAIL'}] ${sc.id}: ${sc.detail}`);
  }

  if (!result.passed) {
    console.error(`Detected ${result.violations.length} build safety violation(s):`);
    for (const v of result.violations) {
      console.error(
        `  - [${v.category}] ${v.checkId} in ${v.file} (matches=${v.matchCount}): ${v.description}`
      );
    }
    process.exit(1);
  }
}
