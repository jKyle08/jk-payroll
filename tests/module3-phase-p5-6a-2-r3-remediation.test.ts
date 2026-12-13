// ==============================================================================
// PAYPULSE — P5.6A.2-R3 TARGETED AUTHENTICATION CONCURRENCY & SECURITY REMEDIATION
// Deterministic tests for:
// - R3-01 (A2-REV-01): Shared Web Lock serialization of refresh and logout + cookie jar ordering
// - R3-02 (A2-REV-02): Cross-tab proactive refresh deferral (no 100ms storm, bounded recovery)
// - R3-03 (A2-REV-03): O(1) bounded BroadcastChannel validation (nested, circular, 5MB, Proxy)
// - R3-04 (A2-REV-04): Bounded HTTP request timeout on POST /api/auth/refresh & lock release
// File: tests/module3-phase-p5-6a-2-r3-remediation.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  AuthSessionManager,
  authSessionManager,
  DEFAULT_REFRESH_REQUEST_TIMEOUT_MS,
} from '../src/client/core/auth/AuthSessionManager.js';
import {
  CrossTabAuthSync,
  AUTH_CHANNEL_NAME,
  ALLOWED_AUTH_SYNC_EVENT_TYPES,
  validateIncomingAuthSyncMessage,
} from '../src/client/core/auth/CrossTabAuthSync.js';
import {
  RefreshLockCoordinator,
  AUTH_REFRESH_LOCK_NAME,
} from '../src/client/core/auth/RefreshLockCoordinator.js';
import { authFetch } from '../src/client/lib/auth-session.js';
import { resetTabIdentityForTesting } from '../src/client/core/persistence/TabIdentity.js';

const CSRF_1 = '1'.repeat(64);
const CSRF_2 = '2'.repeat(64);

function makeJwt(expOffsetSeconds: number, sub: string = 'user-1'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      email: 'test@paypulse.internal',
      exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
    })
  ).toString('base64url');
  return `${header}.${payload}.signature_part`;
}

class MockStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

class MockBroadcastChannel {
  public readonly name: string;
  public onmessage: ((event: MessageEvent) => void) | null = null;
  public onmessageerror: ((event: MessageEvent) => void) | null = null;
  public closed = false;
  public static channels = new Map<string, Set<MockBroadcastChannel>>();

  constructor(name: string) {
    this.name = name;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name)!.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) throw new Error('Channel closed');
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer !== this && !peer.closed && peer.onmessage) {
        peer.onmessage({ data } as MessageEvent);
      }
    }
  }

  close(): void {
    this.closed = true;
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
  }

  static reset(): void {
    MockBroadcastChannel.channels.clear();
  }
}

class MockWebLocks {
  private held = new Set<string>();
  private queues = new Map<
    string,
    Array<{
      grant: () => void;
      reject: (err: Error) => void;
      signal?: AbortSignal;
      onAbort?: () => void;
    }>
  >();
  public activeCount = 0;
  public maxConcurrent = 0;

  public isHeld(name: string): boolean {
    return this.held.has(name);
  }

  public request = async <T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; signal?: AbortSignal },
    callback: (lock: { name: string; mode: string }) => Promise<T> | T
  ): Promise<T> => {
    if (options?.signal?.aborted) {
      const err = new Error('The lock request was aborted.');
      err.name = 'AbortError';
      throw err;
    }

    if (this.held.has(name)) {
      await new Promise<void>((resolve, reject) => {
        const queue = this.queues.get(name) ?? [];
        const entry: {
          grant: () => void;
          reject: (err: Error) => void;
          signal?: AbortSignal;
          onAbort?: () => void;
        } = { grant: resolve, reject, signal: options?.signal };

        if (options?.signal) {
          entry.onAbort = () => {
            const q = this.queues.get(name);
            if (q) {
              const idx = q.indexOf(entry);
              if (idx !== -1) q.splice(idx, 1);
            }
            const err = new Error('The lock request was aborted.');
            err.name = 'AbortError';
            reject(err);
          };
          options.signal.addEventListener('abort', entry.onAbort, { once: true });
        }

        queue.push(entry);
        this.queues.set(name, queue);
      });
    }

    this.held.add(name);
    this.activeCount += 1;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.activeCount);

    try {
      return await callback({ name, mode: options?.mode ?? 'exclusive' });
    } finally {
      this.activeCount -= 1;
      this.held.delete(name);
      const queue = this.queues.get(name);
      if (queue && queue.length > 0) {
        const next = queue.shift()!;
        if (next.signal && next.onAbort) {
          next.signal.removeEventListener('abort', next.onAbort);
        }
        next.grant();
      }
    }
  };
}

describe('P5.6A.2-R3 — Targeted Concurrency & Security Remediation (A2-REV-01..04)', () => {
  let mockLocalStorage: MockStorage;
  let mockSessionStorage: MockStorage;
  let mockLocks: MockWebLocks;
  let originalFetch: typeof fetch;
  let originalNavigatorDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    mockLocalStorage = new MockStorage();
    mockSessionStorage = new MockStorage();
    mockLocks = new MockWebLocks();
    MockBroadcastChannel.reset();
    resetTabIdentityForTesting();
    originalFetch = globalThis.fetch;
    originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    const listeners: Record<string, Array<(e?: any) => void>> = {};
    vi.stubGlobal('window', {
      localStorage: mockLocalStorage,
      sessionStorage: mockSessionStorage,
      location: { pathname: '/dashboard', search: '', href: '/dashboard' },
      BroadcastChannel: MockBroadcastChannel,
      addEventListener: vi.fn((evt: string, cb: any) => {
        if (!listeners[evt]) listeners[evt] = [];
        listeners[evt].push(cb);
      }),
      removeEventListener: vi.fn((evt: string, cb: any) => {
        if (listeners[evt]) {
          listeners[evt] = listeners[evt].filter((fn) => fn !== cb);
        }
      }),
      dispatchEvent: vi.fn((e: any) => {
        (listeners[e.type] || []).forEach((fn) => fn(e));
        return true;
      }),
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    });
    vi.stubGlobal('document', {
      cookie: `paypulse_csrf=${CSRF_1}`,
      visibilityState: 'visible',
    });
    vi.stubGlobal('localStorage', mockLocalStorage);
    vi.stubGlobal('sessionStorage', mockSessionStorage);
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    vi.stubGlobal(
      'Event',
      class MockEvent {
        type: string;
        constructor(type: string) {
          this.type = type;
        }
      }
    );
    Object.defineProperty(globalThis, 'navigator', {
      value: { locks: mockLocks },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    authSessionManager.clearSession();
    globalThis.fetch = originalFetch;
    if (originalNavigatorDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ===========================================================================
  // R3-01 (A2-REV-01): Serialize Refresh and Logout via Shared Web Lock
  // ===========================================================================
  describe('R3-01 (A2-REV-01) — Shared Web Lock Serialization of Refresh and Logout', () => {
    it('refresh starts before logout: logout waits for refresh lock, honors rotated CSRF, clears cookie AFTER refresh, and reload cannot re-authenticate', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const sharedLock = new RefreshLockCoordinator();

      const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedLock });
      const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedLock });

      const initialJwt = makeJwt(3600);
      const rotatedJwt = makeJwt(7200);
      tabA.setSession(initialJwt, { userId: 'u1' });
      tabB.setSession(initialJwt, { userId: 'u1' });

      // Simulated shared browser HttpOnly cookie jar + response order log
      const cookieJar: { paypulse_rt: string | null } = { paypulse_rt: 'RT_1' };
      const orderLog: string[] = [];
      let concurrentHttpOps = 0;
      let maxConcurrentHttpOps = 0;
      let logoutSeenCsrfHeader: string | null = null;
      let resolveRefreshHttp!: () => void;

      globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        concurrentHttpOps += 1;
        maxConcurrentHttpOps = Math.max(maxConcurrentHttpOps, concurrentHttpOps);

        if (url === '/api/auth/refresh') {
          orderLog.push('refresh:start');
          if (!cookieJar.paypulse_rt) {
            concurrentHttpOps -= 1;
            orderLog.push('refresh:401_no_cookie');
            return Promise.resolve({
              ok: false,
              status: 401,
              json: async () => ({ error: 'Session expired', code: 'REFRESH_FAILED' }),
            });
          }
          return new Promise((resolve) => {
            resolveRefreshHttp = () => {
              // Server rotates RT_1 -> RT_2 and CSRF_1 -> CSRF_2
              cookieJar.paypulse_rt = 'RT_2';
              (globalThis as any).document.cookie = `paypulse_csrf=${CSRF_2}`;
              orderLog.push('refresh:end_set_RT_2');
              concurrentHttpOps -= 1;
              resolve({
                ok: true,
                status: 200,
                json: async () => ({ token: rotatedJwt, user: { userId: 'u1' } }),
              });
            };
          });
        }

        if (url === '/api/auth/logout') {
          orderLog.push('logout:start');
          logoutSeenCsrfHeader = (init?.headers as Record<string, string>)?.['X-CSRF-Token'] ?? null;
          // Server clears HttpOnly paypulse_rt and paypulse_csrf
          cookieJar.paypulse_rt = null;
          (globalThis as any).document.cookie = '';
          orderLog.push('logout:end_clear_cookie');
          concurrentHttpOps -= 1;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              localSessionCleared: true,
              upstreamSessionRevoked: false,
              revocationStatus: 'deferred_to_p5_6a_3',
            }),
          });
        }

        concurrentHttpOps -= 1;
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      }) as any;

      // 1. Tab A starts refresh and holds paypulse-auth-refresh-lock
      const refreshPromiseA = tabA.refreshSessionDetailed({ forceRefresh: true });
      await Promise.resolve();
      expect(orderLog).toEqual(['refresh:start']);

      // 2. Tab B initiates logout while Tab A's refresh is still pending
      const logoutPromiseB = tabB.logout();
      await Promise.resolve();

      // Tab B must NOT have called POST /api/auth/logout yet while Tab A holds the lock!
      expect(orderLog).toEqual(['refresh:start']);
      expect(tabB.getAccessToken()).toBeNull();
      expect(tabA.getAccessToken()).toBeNull();

      // 3. Tab A's refresh HTTP response completes (sets RT_2 and CSRF_2) and releases lock
      resolveRefreshHttp();

      const [refreshOutcomeA, logoutResultB] = await Promise.all([refreshPromiseA, logoutPromiseB]);

      // 4. Verify strict deterministic ordering and zero concurrent HTTP conflict
      expect(maxConcurrentHttpOps).toBe(1);
      expect(mockLocks.maxConcurrent).toBe(1);
      expect(orderLog).toEqual([
        'refresh:start',
        'refresh:end_set_RT_2',
        'logout:start',
        'logout:end_clear_cookie',
      ]);
      // Logout read the rotated CSRF_2 cookie AFTER acquiring the lock!
      expect(logoutSeenCsrfHeader).toBe(CSRF_2);
      expect(logoutResultB.backendCookieCleared).toBe(true);
      // Tab A discarded the stale refresh response
      expect(refreshOutcomeA.status).toBe('invalid_session');
      expect(tabA.getAccessToken()).toBeNull();
      expect(tabB.getAccessToken()).toBeNull();
      // Shared cookie jar is definitively cleared (NOT resurrected with RT_2!)
      expect(cookieJar.paypulse_rt).toBeNull();

      // 5. Simulated page reload (new Tab C) calls bootstrapSession -> CANNOT re-authenticate!
      const syncC = new CrossTabAuthSync('tab_C_reload');
      const tabC = new AuthSessionManager({ crossTabSync: syncC, lockCoordinator: sharedLock });
      const reloadOutcome = await tabC.bootstrapSession();
      expect(reloadOutcome.status).toBe('invalid_session');
      expect(tabC.getAccessToken()).toBeNull();
      expect(tabC.getAuthState()).toBe('unauthenticated');

      tabA.destroy();
      tabB.destroy();
      tabC.destroy();
      syncA.destroy();
      syncB.destroy();
      syncC.destroy();
    });

    it('logout wins lock before a waiting refresh begins: waiting refresh does NOT issue HTTP refresh or re-authenticate', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const sharedLock = new RefreshLockCoordinator();

      const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedLock });
      const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedLock });

      tabA.setSession(makeJwt(3600), { userId: 'u1' });
      tabB.setSession(makeJwt(3600), { userId: 'u1' });

      let resolveLogoutHttp!: () => void;
      const refreshCalls: string[] = [];

      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === '/api/auth/logout') {
          return new Promise((resolve) => {
            resolveLogoutHttp = () =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({
                  localSessionCleared: true,
                  upstreamSessionRevoked: false,
                  revocationStatus: 'deferred_to_p5_6a_3',
                }),
              });
          });
        }
        if (url === '/api/auth/refresh') {
          refreshCalls.push(url);
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ token: makeJwt(7200), user: { userId: 'u1' } }),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      }) as any;

      // 1. Tab B acquires lock for logout first
      const logoutPromise = tabB.logout();
      await Promise.resolve();

      // 2. Tab A attempts refresh while Tab B holds lock for logout
      const refreshPromise = tabA.refreshSessionDetailed({ forceRefresh: true });
      await Promise.resolve();

      // 3. Logout finishes and releases lock
      resolveLogoutHttp();
      const [logoutRes, refreshRes] = await Promise.all([logoutPromise, refreshPromise]);

      expect(logoutRes.backendCookieCleared).toBe(true);
      expect(refreshRes.status).toBe('invalid_session');
      expect(refreshCalls).toHaveLength(0);
      expect(tabA.getAccessToken()).toBeNull();
      expect(tabA.getAuthState()).toBe('unauthenticated');

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('refresh fails while logout is waiting: lock releases and logout proceeds to clear cookie cleanly', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const sharedLock = new RefreshLockCoordinator();

      const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedLock });
      const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedLock });

      tabA.setSession(makeJwt(3600), { userId: 'u1' });
      tabB.setSession(makeJwt(3600), { userId: 'u1' });

      let rejectRefreshHttp!: (err: Error) => void;
      let logoutExecuted = false;

      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === '/api/auth/refresh') {
          return new Promise((_, reject) => {
            rejectRefreshHttp = reject;
          });
        }
        if (url === '/api/auth/logout') {
          logoutExecuted = true;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ localSessionCleared: true, upstreamSessionRevoked: false }),
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      }) as any;

      const refreshPromise = tabA.refreshSessionDetailed({ forceRefresh: true });
      await Promise.resolve();
      const logoutPromise = tabB.logout();
      await Promise.resolve();

      expect(logoutExecuted).toBe(false);
      rejectRefreshHttp(new TypeError('Failed to fetch'));

      const [, logoutRes] = await Promise.all([refreshPromise, logoutPromise]);
      expect(logoutExecuted).toBe(true);
      expect(logoutRes.backendCookieCleared).toBe(true);
      expect(mockLocks.isHeld(AUTH_REFRESH_LOCK_NAME)).toBe(false);

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('logout times out waiting for lock or encounters HTTP failure without falsely reporting backendCookieCleared: true', async () => {
      const sync = new CrossTabAuthSync('tab_logout_timeout');
      const sharedLock = new RefreshLockCoordinator();
      const tab = new AuthSessionManager({ crossTabSync: sync, lockCoordinator: sharedLock });
      tab.setSession(makeJwt(3600), { userId: 'u1' });

      // Hold the lock externally so logout times out waiting
      let releaseHolder!: () => void;
      const holder = sharedLock.withRefreshLock(
        () =>
          new Promise<void>((resolve) => {
            releaseHolder = resolve;
          })
      );

      const timeoutResult = await tab.logout({ lockTimeoutMs: 30 });
      expect(timeoutResult.localSessionCleared).toBe(true);
      expect(timeoutResult.backendCookieCleared).toBe(false);
      expect(timeoutResult.networkError).toBe(true);
      expect(tab.getAccessToken()).toBeNull();

      releaseHolder();
      await holder;

      // Also verify HTTP 500 on logout reports backendCookieCleared: false
      tab.setSession(makeJwt(3600), { userId: 'u1' });
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Internal error' }),
      }) as any;

      const failResult = await tab.logout();
      expect(failResult.localSessionCleared).toBe(true);
      expect(failResult.backendCookieCleared).toBe(false);

      tab.destroy();
      sync.destroy();
    });
  });

  // ===========================================================================
  // R3-02 (A2-REV-02): Cross-Tab Proactive Refresh Scheduling
  // ===========================================================================
  describe('R3-02 (A2-REV-02) — Cross-Tab Proactive Refresh Scheduling', () => {
    it('Tab B with <=30s remaining does NOT fire a redundant refresh 100ms after SESSION_REFRESHED, yet still refreshes near its own expiry', async () => {
      vi.useFakeTimers();

      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const tabB = new AuthSessionManager({ crossTabSync: syncB });

      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ token: makeJwt(3600), user: { userId: 'u1' } }),
      });
      globalThis.fetch = fetchSpy as any;

      // Tab B has 25s remaining (within the 30s lead window)
      const staleJwt = makeJwt(25);
      tabB.setSession(staleJwt, { userId: 'u1' });

      // Tab A broadcasts SESSION_REFRESHED with a fresher expiry (+3600s)
      syncA.broadcast({
        type: 'SESSION_REFRESHED',
        userId: 'u1',
        tokenExpiresAt: Date.now() + 3600_000,
        sessionEpoch: 2,
      });

      // Must NOT fire at +100ms, +1s, +5s, or +10s!
      await vi.advanceTimersByTimeAsync(100);
      expect(fetchSpy).toHaveBeenCalledTimes(0);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(fetchSpy).toHaveBeenCalledTimes(0);

      // Multiple duplicate notifications must NOT create duplicate timers
      syncA.broadcast({
        type: 'SESSION_REFRESHED',
        userId: 'u1',
        tokenExpiresAt: Date.now() + 3600_000,
        sessionEpoch: 3,
      });
      syncA.broadcast({
        type: 'SESSION_REFRESHED',
        userId: 'u1',
        tokenExpiresAt: Date.now() + 3600_000,
        sessionEpoch: 4,
      });

      // Eventually refreshes near Tab B's own expiry (~20s total elapsed) — never postponed indefinitely
      await vi.advanceTimersByTimeAsync(12_000);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('stale SESSION_REFRESHED (tokenExpiresAt <= local expiry) does NOT suppress proactive refresh', async () => {
      vi.useFakeTimers();

      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const tabB = new AuthSessionManager({ crossTabSync: syncB });

      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ token: makeJwt(3600), user: { userId: 'u1' } }),
      });
      globalThis.fetch = fetchSpy as any;

      tabB.setSession(makeJwt(25), { userId: 'u1' });

      // Stale notification with older tokenExpiresAt (10s < 25s)
      syncA.broadcast({
        type: 'SESSION_REFRESHED',
        userId: 'u1',
        tokenExpiresAt: Date.now() + 10_000,
        sessionEpoch: 1,
      });

      await vi.advanceTimersByTimeAsync(200);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('Tab B still recovers immediately when an authenticated API request returns 401 after cross-tab notification', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const staleJwt = makeJwt(25);
      const freshJwt = makeJwt(3600);
      authSessionManager.setSession(staleJwt, { userId: 'u1' });

      syncA.broadcast({
        type: 'SESSION_REFRESHED',
        userId: 'u1',
        tokenExpiresAt: Date.now() + 3600_000,
        sessionEpoch: 2,
      });

      const fetchSpy = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 401, clone: () => ({ json: async () => ({}) }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ token: freshJwt, user: { userId: 'u1' } }),
        })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true }) });
      globalThis.fetch = fetchSpy as any;

      const res = await authFetch('/api/departments');
      expect(res.ok).toBe(true);
      expect(authSessionManager.getAccessToken()).toBe(freshJwt);

      syncA.destroy();
    });
  });

  // ===========================================================================
  // R3-03 (A2-REV-03): Bounded BroadcastChannel Message Validation
  // ===========================================================================
  describe('R3-03 (A2-REV-03) — Bounded BroadcastChannel Message Validation', () => {
    it('rejects deeply nested objects (15,000 levels), circular objects, arrays, and 5MB strings without throwing', () => {
      // 1. Deeply nested object (15,000 levels) under an allowed field
      let deep: any = { leaf: 'x' };
      for (let i = 0; i < 15_000; i += 1) {
        deep = { next: deep };
      }
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          reason: deep,
        })
      ).toBeNull();

      // 2. Circular object under an allowed field
      const circular: any = { name: 'loop' };
      circular.self = circular;
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          reason: circular,
        })
      ).toBeNull();

      // 3. Multi-megabyte string (5 MB) under an allowed field — rejected in bounded time before regex
      const fiveMb = 'a'.repeat(5 * 1024 * 1024);
      const start = Date.now();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          reason: fiveMb,
        })
      ).toBeNull();
      expect(Date.now() - start).toBeLessThan(200);

      // 4. Oversized (>256 chars) valid-looking string
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          reason: 'x'.repeat(257),
        })
      ).toBeNull();

      // 5. Unexpected arrays and nested objects
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_REFRESHED',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          userId: ['u1'],
        })
      ).toBeNull();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_REFRESHED',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          tenantId: { id: 't1' },
        })
      ).toBeNull();

      // 6. JWT-like and Bearer-like strings
      const jwt = makeJwt(3600);
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          reason: jwt,
        })
      ).toBeNull();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          reason: `Bearer ${jwt}`,
        })
      ).toBeNull();

      // 7. Unknown event type and unexpected fields
      expect(
        validateIncomingAuthSyncMessage({
          type: 'GRANT_ADMIN',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
        })
      ).toBeNull();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'LOGOUT',
          originTabId: 'tab_hostile',
          timestamp: Date.now(),
          extraField: 'nope',
        })
      ).toBeNull();
    });

    it('accepts valid messages for every supported event type and continues processing valid messages after a hostile message', () => {
      for (const eventType of ALLOWED_AUTH_SYNC_EVENT_TYPES) {
        const res = validateIncomingAuthSyncMessage({
          type: eventType,
          originTabId: 'tab_valid',
          timestamp: Date.now(),
          userId: 'u1',
          tenantId: 't1',
        });
        expect(res).not.toBeNull();
        expect(res?.type).toBe(eventType);
      }

      // Malformed / throwing getter message followed by valid message on live MockBroadcastChannel
      const receiver = new CrossTabAuthSync('tab_recv');
      const sender = new CrossTabAuthSync('tab_send');
      const received: any[] = [];
      receiver.subscribe((e) => received.push(e));

      const rawChannel = new MockBroadcastChannel(AUTH_CHANNEL_NAME);
      const hostileProxy = new Proxy(
        { type: 'LOGOUT', originTabId: 'tab_bad', timestamp: Date.now() },
        {
          get() {
            throw new Error('Hostile getter explosion');
          },
        }
      );

      // Must NOT throw out of onmessage
      expect(() => rawChannel.postMessage(hostileProxy)).not.toThrow();
      expect(received).toHaveLength(0);

      // Subsequent valid message MUST still be processed
      sender.broadcast({ type: 'LOGOUT', intentional: true });
      expect(received).toHaveLength(1);
      expect(received[0].type).toBe('LOGOUT');

      rawChannel.close();
      sender.destroy();
      receiver.destroy();
    });
  });

  // ===========================================================================
  // R3-04 (A2-REV-04): Bounded Refresh HTTP Request Duration
  // ===========================================================================
  describe('R3-04 (A2-REV-04) — Bounded Refresh HTTP Request Timeout & Lock Release', () => {
    it('aborts a hung POST /api/auth/refresh via AbortSignal, returns REFRESH_REQUEST_TIMEOUT, releases Web Lock, and lets Tab B succeed', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const sharedLock = new RefreshLockCoordinator();

      const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedLock });
      const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedLock });

      const existingJwt = makeJwt(3600);
      const recoveredJwt = makeJwt(7200);
      tabA.setSession(existingJwt, { userId: 'u1' });
      tabB.setSession(existingJwt, { userId: 'u1' });

      expect(DEFAULT_REFRESH_REQUEST_TIMEOUT_MS).toBe(10_000);

      let callCount = 0;
      let firstSignalAborted = false;

      globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        callCount += 1;
        if (callCount === 1) {
          // Tab A's request hangs until aborted by R3-04 AbortController timeout
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              firstSignalAborted = true;
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        // Tab B's request succeeds cleanly once it acquires the released lock
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ token: recoveredJwt, user: { userId: 'u1' } }),
        });
      }) as any;

      const pA = tabA.refreshSessionDetailed({ forceRefresh: true, requestTimeoutMs: 40 });
      await Promise.resolve();
      const pB = tabB.refreshSessionDetailed({ forceRefresh: true, requestTimeoutMs: 500 });

      const [resA, resB] = await Promise.all([pA, pB]);

      expect(firstSignalAborted).toBe(true);
      expect(resA.status).toBe('temporarily_unavailable');
      if (resA.status === 'temporarily_unavailable') {
        expect(resA.code).toBe('REFRESH_REQUEST_TIMEOUT');
      }
      // Recoverable timeout preserves Tab A's existing in-memory token (no forced logout)
      expect(tabA.getAccessToken()).toBe(existingJwt);
      // Tab B acquired the released lock and succeeded!
      expect(resB.status).toBe('refreshed');
      expect(tabB.getAccessToken()).toBe(recoveredJwt);
      expect(mockLocks.isHeld(AUTH_REFRESH_LOCK_NAME)).toBe(false);

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('distinguishes network failure (NETWORK_ERROR) from request timeout (REFRESH_REQUEST_TIMEOUT) and discards late resolution after timeout', async () => {
      const sync = new CrossTabAuthSync('tab_timeout_late');
      const tab = new AuthSessionManager({ crossTabSync: sync });
      const existingJwt = makeJwt(3600);
      tab.setSession(existingJwt, { userId: 'u1' });

      // 1. Network failure -> NETWORK_ERROR
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as any;
      const netRes = await tab.refreshSessionDetailed({ forceRefresh: true });
      expect(netRes.status).toBe('temporarily_unavailable');
      if (netRes.status === 'temporarily_unavailable') {
        expect(netRes.code).toBe('NETWORK_ERROR');
      }

      // 2. Late resolution ignoring AbortSignal -> still rejected as REFRESH_REQUEST_TIMEOUT without mutating token
      const lateJwt = makeJwt(9999);
      globalThis.fetch = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve({
                ok: true,
                status: 200,
                json: async () => ({ token: lateJwt, user: { userId: 'u1' } }),
              });
            }, 60);
          })
      ) as any;

      const lateRes = await tab.refreshSessionDetailed({ forceRefresh: true, requestTimeoutMs: 20 });
      expect(lateRes.status).toBe('temporarily_unavailable');
      if (lateRes.status === 'temporarily_unavailable') {
        expect(lateRes.code).toBe('REFRESH_REQUEST_TIMEOUT');
      }
      // Token MUST NOT have been overwritten by lateJwt
      expect(tab.getAccessToken()).toBe(existingJwt);

      tab.destroy();
      sync.destroy();
    });
  });
});
