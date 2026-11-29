#!/usr/bin/env node
// Cross-platform PAYPULSE_ENV launcher (Windows PowerShell/CMD, macOS, Linux)
// Usage: node scripts/run-with-env.mjs <development|main> <command> [...args]

import { spawn } from 'node:child_process';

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

const child = spawn('npx', ['--no-install', command, ...args], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    PAYPULSE_ENV: targetEnv,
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
  console.error(`Failed to launch "${command}" for PAYPULSE_ENV=${targetEnv}:`, err.message);
  process.exit(1);
});
