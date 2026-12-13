// ==============================================================================
// JK-PAYROLL: SERVER ENTRY POINT & BOOTSTRAP
// File: src/server/server.ts
// ==============================================================================

import { createApp } from './app.js';
import {
  ENV,
  assertStartupSecurityReadiness,
  formatStartupDiagnostics,
} from './config/env.js';
import { authInvalidationOutboxService } from '../features/organizations/auth-invalidation-outbox.service.js';
import { isOfflineUnitTestMode } from '../features/organizations/organization-context.service.js';

// P5.6B-04: Enforce mandatory startup security invariants (including STATUTORY_ENCRYPTION_KEY)
// before initializing HTTP routes or background workers in non-test runtimes.
if (!isOfflineUnitTestMode()) {
  assertStartupSecurityReadiness(ENV);
}

const app = createApp();

const server = app.listen(ENV.PORT, () => {
  console.log(`JK Payroll RBAC Server listening on http://localhost:${ENV.PORT}`);
  console.log(formatStartupDiagnostics(ENV));

  // P3-REV-02: Start durable auth invalidation outbox consumer once HTTP dependencies are ready
  if (!isOfflineUnitTestMode()) {
    try {
      authInvalidationOutboxService.start();
    } catch (err: any) {
      console.error(
        JSON.stringify({
          level: 'error',
          component: 'server-startup',
          event: 'outbox_worker_start_failed',
          error: String(err?.message ?? err),
        })
      );
    }
  }
});

// Graceful shutdown handling for container and process orchestrators
let isShuttingDown = false;
const gracefulShutdown = (signal: string) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Received ${signal}. Initiating graceful shutdown...`);

  // Fail-safe force exit timeout
  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timeout (10s) exceeded. Forcing process termination.');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  server.close(async () => {
    try {
      await authInvalidationOutboxService.stop();
    } catch (err: any) {
      console.error('Error stopping auth invalidation outbox worker:', err?.message ?? err);
    }
    console.log('HTTP server and background workers closed successfully. Process terminating cleanly.');
    process.exit(0);
  });
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
