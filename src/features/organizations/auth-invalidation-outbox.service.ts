// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P3.1: DURABLE AUTH INVALIDATION
// OUTBOX CONSUMER & PRODUCTION WORKER LIFECYCLE
// File: src/features/organizations/auth-invalidation-outbox.service.ts
//
// Remediates P3-REV-02:
//   - Atomic PostgreSQL claiming (`rpc_claim_auth_invalidation_outbox` with
//     `FOR UPDATE SKIP LOCKED` and lease expiry recovery).
//   - Strict per-(organization_id, aggregate_id) partition ordering with
//     immediate partition halt & claim release on failure (never lets v=3
//     advance past a failed v=2).
//   - Durable PostgreSQL watermarks (`auth_invalidation_watermarks`) and
//     durable deduplication (`auth_invalidation_processed_events`) committed
//     atomically before any process-local cache mirror update.
//   - Exponential retry backoff (`next_retry_at`), `DEAD_LETTER` exhaustion,
//     safe dead-letter replay (`replayDeadLetterEvent`), and structured logs.
//   - Idempotent `start()` / graceful `stop()` worker lifecycle wired into
//     `src/server/server.ts`.
// ==============================================================================

import crypto from 'node:crypto';
import { getSupabaseClient } from '../../server/db/supabase.js';

export interface AuthInvalidationOutboxRow {
  id: number;
  organization_id: string;
  event_type: string;
  aggregate_type: 'ORGANIZATION' | 'DEPARTMENT' | 'ROLE' | 'USER' | 'SUPPORT_SESSION';
  aggregate_id: string;
  payload: {
    membership_id?: string;
    organization_id?: string;
    user_id?: string;
    is_active?: boolean;
    auth_version?: number;
    [key: string]: unknown;
  };
  delivery_status: 'PENDING' | 'PROCESSING' | 'DELIVERED' | 'FAILED' | 'DEAD_LETTER';
  retry_count: number;
  last_attempt_at?: string | null;
  delivered_at?: string | null;
  last_error?: string | null;
  created_at: string;
  claimed_by?: string | null;
  claim_token?: string | null;
  claim_generation?: number;
  claimed_at?: string | null;
  lease_expires_at?: string | null;
  next_retry_at?: string | null;
}

export interface AppliedInvalidationWatermark {
  organizationId: string;
  userId: string;
  membershipId?: string;
  authVersion: number;
  isActive?: boolean;
  lastEventId: number;
  eventType: string;
  updatedAt: number;
}

export interface OutboxPollResult {
  fetched: number;
  delivered: number;
  skippedStale: number;
  failed: number;
  deadLettered: number;
  deferredByPartitionHalt: number;
}

export type InvalidationListener = (watermark: AppliedInvalidationWatermark) => Promise<void> | void;

export interface OutboxLogger {
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

const defaultLogger: OutboxLogger = {
  info(event, meta) {
    console.info(JSON.stringify({ level: 'info', component: 'auth-invalidation-outbox', event, ...meta }));
  },
  warn(event, meta) {
    console.warn(JSON.stringify({ level: 'warn', component: 'auth-invalidation-outbox', event, ...meta }));
  },
  error(event, meta) {
    console.error(JSON.stringify({ level: 'error', component: 'auth-invalidation-outbox', event, ...meta }));
  },
};

export interface AuthInvalidationOutboxOptions {
  workerId?: string;
  maxRetries?: number;
  baseBackoffSeconds?: number;
  leaseSeconds?: number;
  pollIntervalMs?: number;
  batchSize?: number;
  logger?: OutboxLogger;
}

export class AuthInvalidationOutboxService {
  /**
   * Process-local read-through mirror of durable watermarks (keyed strictly by
   * `${organizationId}:${userId}`). Never treated as the durable source of truth;
   * durable state lives in `public.auth_invalidation_watermarks` and
   * `public.auth_invalidation_processed_events`.
   */
  private readonly watermarks = new Map<string, AppliedInvalidationWatermark>();
  private readonly listeners = new Set<InvalidationListener>();
  private readonly workerId: string;
  private readonly maxRetries: number;
  private readonly baseBackoffSeconds: number;
  private readonly leaseSeconds: number;
  private readonly pollIntervalMs: number;
  private readonly defaultBatchSize: number;
  private readonly logger: OutboxLogger;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private activePollPromise: Promise<OutboxPollResult> | null = null;
  private running = false;

  constructor(options?: AuthInvalidationOutboxOptions) {
    this.workerId = options?.workerId ?? `outbox-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
    this.maxRetries = options?.maxRetries ?? 5;
    this.baseBackoffSeconds = options?.baseBackoffSeconds ?? 5;
    this.leaseSeconds = options?.leaseSeconds ?? 60;
    this.pollIntervalMs = options?.pollIntervalMs ?? 5000;
    this.defaultBatchSize = options?.batchSize ?? 50;
    this.logger = options?.logger ?? defaultLogger;
  }

  public getWorkerId(): string {
    return this.workerId;
  }

  public isRunning(): boolean {
    return this.running;
  }

  private buildScopeKey(organizationId: string, userId: string): string {
    return `${organizationId}:${userId}`;
  }

  private extractValidEventAuthVersion(row: AuthInvalidationOutboxRow): number | null {
    const raw = row.payload?.auth_version;
    if (typeof raw === 'number' && Number.isInteger(raw) && Number.isSafeInteger(raw) && raw >= 1) {
      return raw;
    }
    return null;
  }

  /**
   * Canonical P2.1-F consumer deduplication key:
   * (organization_id, aggregate_id, membership_id, auth_version) when versioned,
   * or deterministic event-id key for non-versioned events.
   */
  public buildDeduplicationKey(row: AuthInvalidationOutboxRow): string {
    const membershipId = typeof row.payload?.membership_id === 'string' && row.payload.membership_id.trim()
      ? row.payload.membership_id.trim()
      : 'none';
    const validVersion = this.extractValidEventAuthVersion(row);
    const versionPart = validVersion !== null ? String(validVersion) : `evt:${row.id}`;
    return `${row.organization_id}:${row.aggregate_id}:${membershipId}:${versionPart}`;
  }

  public registerListener(listener: InvalidationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getWatermark(organizationId: string, userId: string): AppliedInvalidationWatermark | undefined {
    return this.watermarks.get(this.buildScopeKey(organizationId, userId));
  }

  /**
   * Checks whether a token's auth_version for (organizationId, userId) is stale
   * relative to the live membership auth_version or observed invalidation watermark.
   * P3-REV-01 / P3-REV-06: Invalid/non-positive tokenAuthVersion fails closed (`true`).
   */
  public isVersionStale(
    organizationId: string,
    userId: string,
    tokenAuthVersion: number | null | undefined,
    liveAuthVersion?: number | null
  ): boolean {
    if (
      typeof tokenAuthVersion !== 'number' ||
      !Number.isInteger(tokenAuthVersion) ||
      !Number.isSafeInteger(tokenAuthVersion) ||
      tokenAuthVersion < 1
    ) {
      return true;
    }

    if (liveAuthVersion !== undefined && liveAuthVersion !== null) {
      if (!Number.isInteger(liveAuthVersion) || liveAuthVersion < 1) {
        return true;
      }
      if (tokenAuthVersion !== liveAuthVersion) {
        return true;
      }
    }

    const watermark = this.watermarks.get(this.buildScopeKey(organizationId, userId));
    if (watermark && tokenAuthVersion < watermark.authVersion) {
      return true;
    }

    return false;
  }

  /**
   * Records a synchronously observed live auth_version watermark (e.g., immediately after
   * a successful P3 lifecycle RPC call) strictly scoped to (organizationId, userId).
   */
  public recordObservedVersion(params: {
    organizationId: string;
    userId: string;
    membershipId?: string;
    authVersion: number;
    isActive?: boolean;
    eventType?: string;
  }): void {
    if (!Number.isInteger(params.authVersion) || params.authVersion < 1) {
      return;
    }
    const key = this.buildScopeKey(params.organizationId, params.userId);
    const existing = this.watermarks.get(key);
    if (existing && existing.authVersion > params.authVersion) {
      return;
    }
    this.watermarks.set(key, {
      organizationId: params.organizationId,
      userId: params.userId,
      membershipId: params.membershipId,
      authVersion: params.authVersion,
      isActive: params.isActive,
      lastEventId: existing?.lastEventId ?? 0,
      eventType: params.eventType ?? 'SYNCHRONOUS_LIFECYCLE_UPDATE',
      updatedAt: Date.now(),
    });
  }

  public resetForTests(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.running = false;
    this.activePollPromise = null;
    this.watermarks.clear();
    this.listeners.clear();
  }

  /**
   * Starts the background outbox polling loop exactly once per process.
   * Prevents duplicate local polling loops and catches polling errors without
   * crashing request handling.
   */
  public start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.logger.info('worker_started', {
      workerId: this.workerId,
      pollIntervalMs: this.pollIntervalMs,
      batchSize: this.defaultBatchSize,
      leaseSeconds: this.leaseSeconds,
    });

    const triggerPoll = () => {
      if (!this.running) return;
      if (this.activePollPromise) {
        return; // Prevent overlapping ticks in the same process
      }
      const p = this.pollPendingEvents(this.defaultBatchSize)
        .catch((err: any) => {
          this.logger.error('poll_cycle_failed', {
            workerId: this.workerId,
            error: String(err?.message ?? err),
          });
          return {
            fetched: 0,
            delivered: 0,
            skippedStale: 0,
            failed: 0,
            deadLettered: 0,
            deferredByPartitionHalt: 0,
          };
        })
        .finally(() => {
          if (this.activePollPromise === p) {
            this.activePollPromise = null;
          }
        });
      this.activePollPromise = p;
    };

    this.pollTimer = setInterval(triggerPoll, this.pollIntervalMs);
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  /**
   * Stops background polling and awaits any in-flight poll cycle cleanly.
   */
  public async stop(): Promise<void> {
    if (!this.running && !this.pollTimer && !this.activePollPromise) {
      return;
    }
    this.running = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.activePollPromise) {
      try {
        await this.activePollPromise;
      } catch {
        // Already logged in triggerPoll
      }
      this.activePollPromise = null;
    }
    this.logger.info('worker_stopped', { workerId: this.workerId });
  }

  /**
   * Safe operational path to replay a DEAD_LETTER event within a specific organization.
   */
  public async replayDeadLetterEvent(
    eventId: number,
    organizationId: string
  ): Promise<{ replayed: boolean; eventId: number; organizationId: string }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('rpc_replay_dead_letter_outbox_event', {
      p_event_id: eventId,
      p_organization_id: organizationId,
    });

    if (error) {
      this.logger.error('dead_letter_replay_failed', {
        workerId: this.workerId,
        eventId,
        organizationId,
        error: error.message,
      });
      throw new Error(`Failed to replay dead-letter outbox event ${eventId}: ${error.message}`);
    }

    const replayed = Boolean((data as any)?.replayed);
    this.logger.info('dead_letter_replayed', {
      workerId: this.workerId,
      eventId,
      organizationId,
      replayed,
    });
    return { replayed, eventId, organizationId };
  }

  /**
   * Atomically claims eligible PENDING / backoff-ready FAILED / lease-expired PROCESSING
   * rows via PostgreSQL `rpc_claim_auth_invalidation_outbox` (`FOR UPDATE SKIP LOCKED`),
   * orders them per `(organization_id, aggregate_id)` by `(auth_version ASC, id ASC)`,
   * halts a partition immediately on failure, and persists delivery + watermark atomically.
   */
  public async pollPendingEvents(batchSize = this.defaultBatchSize): Promise<OutboxPollResult> {
    const summary: OutboxPollResult = {
      fetched: 0,
      delivered: 0,
      skippedStale: 0,
      failed: 0,
      deadLettered: 0,
      deferredByPartitionHalt: 0,
    };

    const supabase = getSupabaseClient();
    const boundedLimit = Math.max(1, Math.min(batchSize, 500));
    const { data, error } = await supabase.rpc('rpc_claim_auth_invalidation_outbox', {
      p_worker_id: this.workerId,
      p_batch_size: boundedLimit,
      p_lease_seconds: this.leaseSeconds,
    });

    if (error || !Array.isArray(data)) {
      throw new Error(`Failed to claim auth_invalidation_outbox events: ${error?.message || 'Unknown error'}`);
    }

    const rows = data as AuthInvalidationOutboxRow[];
    summary.fetched = rows.length;
    if (rows.length === 0) {
      return summary;
    }

    // Group by (organization_id, aggregate_id) and order each partition by (auth_version ASC NULLS LAST, id ASC)
    const grouped = new Map<string, AuthInvalidationOutboxRow[]>();
    for (const row of rows) {
      const groupKey = this.buildScopeKey(row.organization_id, row.aggregate_id);
      const bucket = grouped.get(groupKey);
      if (bucket) {
        bucket.push(row);
      } else {
        grouped.set(groupKey, [row]);
      }
    }

    for (const [groupKey, bucket] of grouped.entries()) {
      bucket.sort((a, b) => {
        const av = this.extractValidEventAuthVersion(a);
        const bv = this.extractValidEventAuthVersion(b);
        if (av !== null && bv !== null && av !== bv) return av - bv;
        if (av !== null && bv === null) return -1;
        if (av === null && bv !== null) return 1;
        return a.id - b.id;
      });

      for (let i = 0; i < bucket.length; i++) {
        const row = bucket[i];
        const ok = await this.processSingleRow(row, summary);
        if (!ok) {
          // P3-REV-02: Halt this partition immediately so later versions (e.g. v=3)
          // NEVER advance the watermark past an earlier failed event (e.g. v=2).
          const remaining = bucket.slice(i + 1);
          for (const deferred of remaining) {
            if (!deferred.claim_token) {
              continue;
            }
            try {
              await supabase.rpc('rpc_release_auth_invalidation_outbox_claim', {
                p_event_id: deferred.id,
                p_worker_id: this.workerId,
                p_claim_token: deferred.claim_token,
              });
              summary.deferredByPartitionHalt += 1;
            } catch (releaseErr: any) {
              this.logger.warn('claim_release_failed', {
                workerId: this.workerId,
                eventId: deferred.id,
                partition: groupKey,
                error: String(releaseErr?.message ?? releaseErr),
              });
            }
          }
          if (remaining.length > 0) {
            this.logger.warn('partition_halted_after_failure', {
              workerId: this.workerId,
              partition: groupKey,
              failedEventId: row.id,
              deferredCount: remaining.length,
            });
          }
          break;
        }
      }
    }

    return summary;
  }

  private async processSingleRow(row: AuthInvalidationOutboxRow, summary: OutboxPollResult): Promise<boolean> {
    const supabase = getSupabaseClient();
    const dedupKey = this.buildDeduplicationKey(row);
    const scopeKey = this.buildScopeKey(row.organization_id, row.aggregate_id);
    const eventAuthVersion = this.extractValidEventAuthVersion(row);
    const isVersionedUserEvent = row.aggregate_type === 'USER' && eventAuthVersion !== null;

    if (!row.claim_token || typeof row.claim_token !== 'string' || !row.claim_token.trim()) {
      this.logger.warn('event_missing_claim_token', {
        workerId: this.workerId,
        eventId: row.id,
      });
      return false;
    }

    const claimToken = row.claim_token;

    try {
      const candidateWatermark: AppliedInvalidationWatermark | null = isVersionedUserEvent
        ? {
            organizationId: row.organization_id,
            userId: row.aggregate_id,
            membershipId: typeof row.payload?.membership_id === 'string' ? row.payload.membership_id : undefined,
            authVersion: eventAuthVersion,
            isActive: typeof row.payload?.is_active === 'boolean' ? row.payload.is_active : undefined,
            lastEventId: row.id,
            eventType: row.event_type,
            updatedAt: Date.now(),
          }
        : null;

      // P3.2-B (P3.1-REV-02): Verify unexpired claim ownership + durable deduplication/staleness
      // BEFORE executing any listener side effects.
      const { data: verifyData, error: verifyErr } = await supabase.rpc(
        'rpc_verify_auth_invalidation_outbox_claim',
        {
          p_event_id: row.id,
          p_worker_id: this.workerId,
          p_claim_token: claimToken,
          p_dedup_key: dedupKey,
          p_auth_version: eventAuthVersion,
        }
      );

      if (verifyErr) {
        throw new Error(verifyErr.message);
      }

      const verifyResult = verifyData as {
        valid?: boolean;
        already_processed?: boolean;
        skipped_stale?: boolean;
        reason?: string;
      } | null;

      if (!verifyResult || verifyResult.valid !== true) {
        this.logger.warn('event_claim_verification_failed', {
          workerId: this.workerId,
          eventId: row.id,
          reason: verifyResult?.reason ?? 'UNKNOWN',
        });
        return false;
      }

      // Check durable deduplication/staleness (and local mirror) before invoking listeners
      const localExisting = this.watermarks.get(scopeKey);
      const locallyStale = Boolean(
        candidateWatermark && localExisting && candidateWatermark.authVersion <= localExisting.authVersion
      );
      const alreadyHandled = Boolean(
        verifyResult.already_processed || verifyResult.skipped_stale || locallyStale
      );

      if (candidateWatermark && !alreadyHandled) {
        for (const listener of this.listeners) {
          await listener(candidateWatermark);
        }
      }

      // Atomically persist delivery, deduplication key, and monotonic watermark in PostgreSQL
      // fenced by (p_worker_id, p_claim_token) + unexpired lease + organization integrity.
      const { data: completeData, error: completeErr } = await supabase.rpc(
        'rpc_complete_auth_invalidation_outbox_event',
        {
          p_event_id: row.id,
          p_worker_id: this.workerId,
          p_claim_token: claimToken,
          p_dedup_key: dedupKey,
          p_apply_watermark: isVersionedUserEvent,
          p_organization_id: row.organization_id,
          p_user_id: isVersionedUserEvent ? row.aggregate_id : null,
          p_membership_id: candidateWatermark?.membershipId ?? null,
          p_auth_version: eventAuthVersion,
          p_is_active: candidateWatermark?.isActive ?? null,
          p_event_type: row.event_type,
        }
      );

      if (completeErr) {
        throw new Error(completeErr.message);
      }

      const result = completeData as { completed?: boolean; skipped_stale?: boolean; reason?: string } | null;
      if (!result || result.completed !== true) {
        this.logger.warn('event_completion_ownership_lost', {
          workerId: this.workerId,
          eventId: row.id,
          reason: result?.reason ?? 'UNKNOWN',
        });
        return false;
      }

      // Mutate process-local mirror ONLY AFTER durable DB commit succeeds
      if (candidateWatermark && !result.skipped_stale) {
        const cur = this.watermarks.get(scopeKey);
        if (!cur || candidateWatermark.authVersion > cur.authVersion) {
          this.watermarks.set(scopeKey, candidateWatermark);
        }
      }

      if (result.skipped_stale) {
        summary.skippedStale += 1;
        this.logger.info('event_skipped_stale', {
          workerId: this.workerId,
          eventId: row.id,
          organizationId: row.organization_id,
          aggregateId: row.aggregate_id,
          authVersion: eventAuthVersion,
        });
      } else {
        summary.delivered += 1;
        this.logger.info('event_delivered', {
          workerId: this.workerId,
          eventId: row.id,
          organizationId: row.organization_id,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          authVersion: eventAuthVersion,
        });
      }

      return true;
    } catch (err: any) {
      const errorMessage = String(err?.message ?? err).slice(0, 1000);
      try {
        const { data: failData, error: failErr } = await supabase.rpc('rpc_fail_auth_invalidation_outbox_event', {
          p_event_id: row.id,
          p_worker_id: this.workerId,
          p_claim_token: claimToken,
          p_error: errorMessage,
          p_max_retries: this.maxRetries,
          p_base_backoff_seconds: this.baseBackoffSeconds,
        });

        if (failErr) {
          this.logger.error('event_fail_transition_db_error', {
            workerId: this.workerId,
            eventId: row.id,
            originalError: errorMessage,
            dbError: failErr.message,
          });
          summary.failed += 1;
          return false;
        }

        const failResult = failData as {
          updated?: boolean;
          reason?: string;
          delivery_status?: string;
          retry_count?: number;
          next_retry_at?: string | null;
        } | null;

        if (failResult && failResult.updated === false) {
          this.logger.warn('event_fail_ownership_lost', {
            workerId: this.workerId,
            eventId: row.id,
            reason: failResult.reason ?? 'UNKNOWN',
            originalError: errorMessage,
          });
          return false;
        }

        if (failResult?.delivery_status === 'DEAD_LETTER') {
          summary.deadLettered += 1;
          this.logger.error('event_dead_lettered', {
            workerId: this.workerId,
            eventId: row.id,
            organizationId: row.organization_id,
            retryCount: failResult.retry_count,
            error: errorMessage,
          });
        } else {
          summary.failed += 1;
          this.logger.warn('event_failed_scheduled_retry', {
            workerId: this.workerId,
            eventId: row.id,
            organizationId: row.organization_id,
            retryCount: failResult?.retry_count,
            nextRetryAt: failResult?.next_retry_at ?? null,
            error: errorMessage,
          });
        }
      } catch (innerErr: any) {
        // Never allow failure-reporting DB error to abort unrelated partitions unhandled
        this.logger.error('event_fail_transition_exception', {
          workerId: this.workerId,
          eventId: row.id,
          originalError: errorMessage,
          exception: String(innerErr?.message ?? innerErr),
        });
        summary.failed += 1;
      }

      return false;
    }
  }
}

export const authInvalidationOutboxService = new AuthInvalidationOutboxService();
