// ==============================================================================
// JK-PAYROLL: WEB LOCKS REFRESH COORDINATOR
// Coordinates cross-tab refresh operations using the browser Web Locks API
// with bounded timeout, guaranteed release, and explicit unsupported-browser fallback.
// SECURITY INVARIANT: Never implements a localStorage-based lock or lease.
// File: src/client/core/auth/RefreshLockCoordinator.ts
// ==============================================================================

export const AUTH_REFRESH_LOCK_NAME = 'paypulse-auth-refresh-lock';
export const DEFAULT_REFRESH_LOCK_TIMEOUT_MS = 15_000;

export type LockCoordinationMode = 'web-locks' | 'in-tab-fallback';

export interface LockExecutionSuccess<T> {
  acquired: true;
  timedOut: false;
  mode: LockCoordinationMode;
  crossTabMutexAvailable: boolean;
  value: T;
}

export interface LockExecutionTimeout {
  acquired: false;
  timedOut: true;
  mode: LockCoordinationMode;
  crossTabMutexAvailable: boolean;
}

export type LockExecutionResult<T> = LockExecutionSuccess<T> | LockExecutionTimeout;

export interface RefreshLockCapabilities {
  webLocksSupported: boolean;
  mode: LockCoordinationMode;
  crossTabMutexAvailable: boolean;
}

interface NavigatorWithLocks {
  locks?: {
    request: <T>(
      name: string,
      options: { mode?: 'exclusive' | 'shared'; signal?: AbortSignal; ifAvailable?: boolean },
      callback: (lock: { name: string; mode: string } | null) => Promise<T> | T
    ) => Promise<T>;
  };
}

/**
 * Explicit capability check for the browser Web Locks API (`navigator.locks.request`).
 */
export function isWebLocksSupported(): boolean {
  const nav = typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithLocks) : undefined;
  return Boolean(nav && nav.locks && typeof nav.locks.request === 'function');
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return candidate.name === 'AbortError' || candidate.code === 20;
}

export class RefreshLockCoordinator {
  private readonly lockName: string;
  private readonly defaultTimeoutMs: number;
  private inTabQueue: Promise<void> = Promise.resolve();

  constructor(
    lockName: string = AUTH_REFRESH_LOCK_NAME,
    defaultTimeoutMs: number = DEFAULT_REFRESH_LOCK_TIMEOUT_MS
  ) {
    this.lockName = lockName;
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  public getLockName(): string {
    return this.lockName;
  }

  public getCapabilities(): RefreshLockCapabilities {
    const supported = isWebLocksSupported();
    return {
      webLocksSupported: supported,
      mode: supported ? 'web-locks' : 'in-tab-fallback',
      crossTabMutexAvailable: supported,
    };
  }

  /**
   * Executes `task` while holding an exclusive refresh lock.
   *
   * - When Web Locks is available: acquires an exclusive browser-enforced cross-tab lock
   *   with a bounded AbortController timeout (`timeoutMs`). The lock is automatically
   *   released when `task` resolves, rejects, or throws, and if the holding tab crashes.
   * - When Web Locks is unavailable: serializes strictly within the current tab using an
   *   in-memory queue (`mode: 'in-tab-fallback'`, `crossTabMutexAvailable: false`).
   *   Does NOT claim cross-tab mutual exclusion and NEVER uses localStorage leases.
   */
  public async withRefreshLock<T>(
    task: () => Promise<T>,
    options?: { timeoutMs?: number }
  ): Promise<LockExecutionResult<T>> {
    const timeoutMs =
      typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : this.defaultTimeoutMs;

    if (isWebLocksSupported()) {
      return this.executeWithWebLocks(task, timeoutMs);
    }

    return this.executeWithInTabFallback(task, timeoutMs);
  }

  private async executeWithWebLocks<T>(
    task: () => Promise<T>,
    timeoutMs: number
  ): Promise<LockExecutionResult<T>> {
    const nav = navigator as unknown as NavigatorWithLocks;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let lockAcquired = false;
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    if (controller) {
      timeoutId = setTimeout(() => {
        if (!lockAcquired) {
          timedOut = true;
          controller.abort();
        }
      }, timeoutMs);
    }

    try {
      const value = await nav.locks!.request<T>(
        this.lockName,
        {
          mode: 'exclusive',
          ...(controller ? { signal: controller.signal } : {}),
        },
        async () => {
          lockAcquired = true;
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          // Returning the awaited promise guarantees Web Locks holds the lock
          // until `task()` settles and releases it on resolve OR throw.
          return await task();
        }
      );

      return {
        acquired: true,
        timedOut: false,
        mode: 'web-locks',
        crossTabMutexAvailable: true,
        value,
      };
    } catch (err) {
      if (!lockAcquired && (timedOut || isAbortError(err))) {
        return {
          acquired: false,
          timedOut: true,
          mode: 'web-locks',
          crossTabMutexAvailable: true,
        };
      }
      throw err;
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    }
  }

  private async executeWithInTabFallback<T>(
    task: () => Promise<T>,
    timeoutMs: number
  ): Promise<LockExecutionResult<T>> {
    let releaseCurrent!: () => void;
    const previous = this.inTabQueue;
    const nextGate = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    this.inTabQueue = previous.then(() => nextGate);

    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    try {
      await Promise.race([
        previous,
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            const err = new Error('Timed out waiting for in-tab refresh lock.');
            err.name = 'AbortError';
            reject(err);
          }, timeoutMs);
        }),
      ]);

      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }

      const value = await task();
      return {
        acquired: true,
        timedOut: false,
        mode: 'in-tab-fallback',
        crossTabMutexAvailable: false,
        value,
      };
    } catch (err) {
      if (timedOut || isAbortError(err)) {
        return {
          acquired: false,
          timedOut: true,
          mode: 'in-tab-fallback',
          crossTabMutexAvailable: false,
        };
      }
      throw err;
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      releaseCurrent();
    }
  }
}

export const refreshLockCoordinator = new RefreshLockCoordinator();
