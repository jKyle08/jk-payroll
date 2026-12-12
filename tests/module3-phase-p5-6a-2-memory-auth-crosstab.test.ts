// ==============================================================================
// PAYPULSE — P5.6A.2: MEMORY-ONLY AUTH SESSION MANAGEMENT & CROSS-TAB COORDINATION
// Focused tests for:
// 1. Memory-only access token storage (zero localStorage/sessionStorage persistence)
// 2. Web Locks refresh coordination, bounded timeout, and unsupported-browser fallback
// 3. BroadcastChannel strict validation, secret rejection, and unsupported-browser fallback
// 4. Cross-tab refresh & logout/refresh race conditions
// 5. Proactive refresh bounded retry backoff and listener/timer cleanup (R2-QUAL-02/03)
// File: tests/module3-phase-p5-6a-2-memory-auth-crosstab.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  AuthSessionManager,
  authSessionManager,
  AUTH_CHANGE_EVENT,
  MAX_PROACTIVE_RECOVERABLE_RETRIES,
} from '../src/client/core/auth/AuthSessionManager.js';
import {
  CrossTabAuthSync,
  AUTH_CHANNEL_NAME,
  validateIncomingAuthSyncMessage,
} from '../src/client/core/auth/CrossTabAuthSync.js';
import {
  RefreshLockCoordinator,
  AUTH_REFRESH_LOCK_NAME,
  isWebLocksSupported,
} from '../src/client/core/auth/RefreshLockCoordinator.js';
import { authFetch } from '../src/client/lib/auth-session.js';
import { resetTabIdentityForTesting } from '../src/client/core/persistence/TabIdentity.js';

const VALID_CSRF = 'a'.repeat(64);

function makeJwt(expOffsetSeconds: number, sub: string = 'user-1'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub, email: 'test@paypulse.internal', exp: Math.floor(Date.now() / 1000) + expOffsetSeconds })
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
  public static sentMessages: Array<{ channel: string; data: unknown }> = [];

  constructor(name: string) {
    this.name = name;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name)!.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) throw new Error('Channel is closed');
    MockBroadcastChannel.sentMessages.push({ channel: this.name, data });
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
    MockBroadcastChannel.sentMessages = [];
  }
}

/**
 * Deterministic in-process Web Locks simulator supporting exclusive mode,
 * AbortSignal timeout, FIFO queueing, and guaranteed release on resolve or throw.
 */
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
  public acquiredCount = 0;
  public releasedCount = 0;
  public requestedNames: string[] = [];
  public requestedModes: Array<string | undefined> = [];

  public isHeld(name: string): boolean {
    return this.held.has(name);
  }

  public request = async <T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; signal?: AbortSignal },
    callback: (lock: { name: string; mode: string }) => Promise<T> | T
  ): Promise<T> => {
    this.requestedNames.push(name);
    this.requestedModes.push(options?.mode);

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
    this.acquiredCount += 1;

    try {
      return await callback({ name, mode: options?.mode ?? 'exclusive' });
    } finally {
      this.held.delete(name);
      this.releasedCount += 1;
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

describe('P5.6A.2 — Memory-Only Auth Session Management & Cross-Tab Coordination', () => {
  let mockLocalStorage: MockStorage;
  let mockSessionStorage: MockStorage;
  let mockLocks: MockWebLocks;
  let windowListeners: Record<string, Array<(e?: any) => void>>;
  let originalFetch: typeof fetch;
  let originalNavigatorDescriptor: PropertyDescriptor | undefined;

  const setNavigatorLocks = (locksObj: any) => {
    Object.defineProperty(globalThis, 'navigator', {
      value: locksObj !== undefined ? { locks: locksObj } : {},
      configurable: true,
      writable: true,
    });
  };

  beforeEach(() => {
    mockLocalStorage = new MockStorage();
    mockSessionStorage = new MockStorage();
    mockLocks = new MockWebLocks();
    windowListeners = {};
    MockBroadcastChannel.reset();
    resetTabIdentityForTesting();
    originalFetch = globalThis.fetch;
    originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    const mockWindow = {
      localStorage: mockLocalStorage,
      sessionStorage: mockSessionStorage,
      location: { pathname: '/dashboard', search: '', href: '/dashboard' },
      BroadcastChannel: MockBroadcastChannel,
      addEventListener: vi.fn((evt: string, cb: any) => {
        if (!windowListeners[evt]) windowListeners[evt] = [];
        windowListeners[evt].push(cb);
      }),
      removeEventListener: vi.fn((evt: string, cb: any) => {
        if (windowListeners[evt]) {
          windowListeners[evt] = windowListeners[evt].filter((l) => l !== cb);
        }
      }),
      dispatchEvent: vi.fn((e: any) => {
        (windowListeners[e.type] || []).forEach((fn) => fn(e));
        return true;
      }),
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    };

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', {
      cookie: `paypulse_csrf=${VALID_CSRF}`,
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

    setNavigatorLocks(mockLocks);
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
  // 1. Memory-Only Storage
  // ===========================================================================
  describe('1. Memory-Only Access Token Storage (A2-01)', () => {
    it('never restores access tokens from localStorage or sessionStorage', () => {
      const plantedJwt = makeJwt(3600);
      mockLocalStorage.setItem('token', plantedJwt);
      mockLocalStorage.setItem('currentUser', JSON.stringify({ userId: 'planted-u1' }));
      mockSessionStorage.setItem('token', plantedJwt);
      mockSessionStorage.setItem('currentUser', JSON.stringify({ userId: 'planted-u1' }));

      const sync = new CrossTabAuthSync('tab_mem_1');
      const mgr = new AuthSessionManager({ crossTabSync: sync });

      expect(mgr.getAccessToken()).toBeNull();
      expect(mgr.getStoredToken()).toBeNull();
      expect(mgr.getCurrentUser()).toBeNull();
      expect(mgr.getAuthState()).toBe('unauthenticated');

      mgr.destroy();
      sync.destroy();
    });

    it('never writes access tokens to localStorage or sessionStorage on setSession or refresh', async () => {
      const sync = new CrossTabAuthSync('tab_mem_2');
      const mgr = new AuthSessionManager({ crossTabSync: sync });
      const loginJwt = makeJwt(3600);
      const refreshedJwt = makeJwt(7200);

      mgr.setSession(loginJwt, { userId: 'u1', email: 'u1@paypulse.internal' }, { broadcast: true });
      expect(mgr.getAccessToken()).toBe(loginJwt);
      expect(mockLocalStorage.getItem('token')).toBeNull();
      expect(mockLocalStorage.getItem('currentUser')).toBeNull();
      expect(mockSessionStorage.getItem('token')).toBeNull();
      expect(mockSessionStorage.getItem('currentUser')).toBeNull();

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ token: refreshedJwt, user: { userId: 'u1' } }),
      }) as any;

      const outcome = await mgr.refreshSessionDetailed({ forceRefresh: true });
      expect(outcome.status).toBe('refreshed');
      expect(mgr.getAccessToken()).toBe(refreshedJwt);
      expect(mockLocalStorage.getItem('token')).toBeNull();
      expect(mockSessionStorage.getItem('token')).toBeNull();

      mgr.destroy();
      sync.destroy();
    });

    it('recovers a reloaded tab session through /api/auth/refresh via bootstrapSession()', async () => {
      const recoveredJwt = makeJwt(3600);
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ token: recoveredJwt, user: { userId: 'u-reloaded', tenantId: 't-1' } }),
      });
      globalThis.fetch = fetchSpy as any;

      const sync = new CrossTabAuthSync('tab_reload');
      const mgr = new AuthSessionManager({ crossTabSync: sync });

      expect(mgr.getAccessToken()).toBeNull();
      const outcome = await mgr.bootstrapSession();

      expect(outcome.status).toBe('refreshed');
      expect(mgr.getAccessToken()).toBe(recoveredJwt);
      expect(mgr.getCurrentUser()?.userId).toBe('u-reloaded');
      expect(mgr.getAuthState()).toBe('authenticated');
      expect(mgr.hasBootstrapped()).toBe(true);
      expect(mockLocalStorage.getItem('token')).toBeNull();
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/auth/refresh',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: expect.objectContaining({ 'X-CSRF-Token': VALID_CSRF }),
        })
      );

      mgr.destroy();
      sync.destroy();
    });

    it('clears in-memory token state on logout and confirmed 401 invalid session, but preserves it on recoverable 503/network', async () => {
      const sync = new CrossTabAuthSync('tab_state');
      const mgr = new AuthSessionManager({ crossTabSync: sync });
      const activeJwt = makeJwt(3600);

      mgr.setSession(activeJwt, { userId: 'u1' });

      // Recoverable 503 preserves in-memory token
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Upstream unavailable', code: 'AUTH_SERVICE_UNAVAILABLE' }),
      }) as any;
      const transient = await mgr.refreshSessionDetailed({ forceRefresh: true });
      expect(transient.status).toBe('temporarily_unavailable');
      expect(mgr.getAccessToken()).toBe(activeJwt);
      expect(mgr.getAuthState()).toBe('temporarily_unavailable');

      // Confirmed 401 clears in-memory token
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: 'Revoked', code: 'REFRESH_FAILED' }),
      }) as any;
      const invalid = await mgr.refreshSessionDetailed({ forceRefresh: true });
      expect(invalid.status).toBe('invalid_session');
      expect(mgr.getAccessToken()).toBeNull();
      expect(mgr.getCurrentUser()).toBeNull();
      expect(mgr.getAuthState()).toBe('unauthenticated');

      // Logout clears in-memory token
      mgr.setSession(activeJwt, { userId: 'u1' });
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          localSessionCleared: true,
          upstreamSessionRevoked: false,
          revocationStatus: 'deferred_to_p5_6a_3',
        }),
      }) as any;
      await mgr.logout();
      expect(mgr.getAccessToken()).toBeNull();
      expect(mgr.getCurrentUser()).toBeNull();
      expect(mgr.getAuthState()).toBe('unauthenticated');

      mgr.destroy();
      sync.destroy();
    });
  });

  // ===========================================================================
  // 2. Web Locks Coordination
  // ===========================================================================
  describe('2. Web Locks Refresh Coordination (A2-02)', () => {
    it('acquires exclusive lock with stable name and releases after both success and thrown error', async () => {
      const coordinator = new RefreshLockCoordinator();
      expect(isWebLocksSupported()).toBe(true);
      expect(coordinator.getLockName()).toBe(AUTH_REFRESH_LOCK_NAME);

      const okResult = await coordinator.withRefreshLock(async () => 'ok');
      expect(okResult).toMatchObject({
        acquired: true,
        timedOut: false,
        mode: 'web-locks',
        crossTabMutexAvailable: true,
        value: 'ok',
      });
      expect(mockLocks.requestedNames[0]).toBe(AUTH_REFRESH_LOCK_NAME);
      expect(mockLocks.requestedModes[0]).toBe('exclusive');
      expect(mockLocks.isHeld(AUTH_REFRESH_LOCK_NAME)).toBe(false);

      await expect(
        coordinator.withRefreshLock(async () => {
          throw new Error('boom');
        })
      ).rejects.toThrow('boom');
      expect(mockLocks.isHeld(AUTH_REFRESH_LOCK_NAME)).toBe(false);
      expect(mockLocks.acquiredCount).toBe(2);
      expect(mockLocks.releasedCount).toBe(2);
    });

    it('deduplicates concurrent same-tab refresh requests into a single lock acquisition and single network call', async () => {
      const sync = new CrossTabAuthSync('tab_single_flight');
      const mgr = new AuthSessionManager({ crossTabSync: sync });
      const newJwt = makeJwt(3600);

      let resolveFetch!: (v: any) => void;
      const fetchSpy = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          })
      );
      globalThis.fetch = fetchSpy as any;

      const p1 = mgr.refreshSessionDetailed({ forceRefresh: true });
      const p2 = mgr.refreshSessionDetailed({ forceRefresh: true });
      const p3 = mgr.refreshSessionDetailed({ forceRefresh: true });

      resolveFetch({
        ok: true,
        status: 200,
        json: async () => ({ token: newJwt, user: { userId: 'u1' } }),
      });

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(mockLocks.acquiredCount).toBe(1);
      expect(r1.status).toBe('refreshed');
      expect(r2).toEqual(r1);
      expect(r3).toEqual(r1);

      mgr.destroy();
      sync.destroy();
    });

    it('bounds lock waiting with timeout and never leaves a tab blocked indefinitely', async () => {
      const coordinator = new RefreshLockCoordinator(AUTH_REFRESH_LOCK_NAME, 50);
      let releaseHolder!: () => void;

      const holderPromise = coordinator.withRefreshLock(
        () =>
          new Promise<string>((resolve) => {
            releaseHolder = () => resolve('done');
          })
      );

      // Second caller times out cleanly without hanging
      const waiterResult = await coordinator.withRefreshLock(async () => 'never', { timeoutMs: 30 });
      expect(waiterResult).toEqual({
        acquired: false,
        timedOut: true,
        mode: 'web-locks',
        crossTabMutexAvailable: true,
      });

      releaseHolder();
      const holderResult = await holderPromise;
      expect(holderResult.acquired).toBe(true);
      expect(mockLocks.isHeld(AUTH_REFRESH_LOCK_NAME)).toBe(false);
    });

    it('handles unsupported Web Locks explicitly without localStorage locks and defers hidden-tab proactive refresh', async () => {
      setNavigatorLocks(undefined);
      expect(isWebLocksSupported()).toBe(false);

      const coordinator = new RefreshLockCoordinator();
      expect(coordinator.getCapabilities()).toEqual({
        webLocksSupported: false,
        mode: 'in-tab-fallback',
        crossTabMutexAvailable: false,
      });

      const res = await coordinator.withRefreshLock(async () => 42);
      expect(res).toEqual({
        acquired: true,
        timedOut: false,
        mode: 'in-tab-fallback',
        crossTabMutexAvailable: false,
        value: 42,
      });
      // Zero localStorage writes
      expect(mockLocalStorage.length).toBe(0);

      // Hidden tab suppresses proactive refresh when Web Locks is unavailable
      vi.useFakeTimers();
      (globalThis as any).document.visibilityState = 'hidden';
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as any;

      const sync = new CrossTabAuthSync('tab_hidden_fallback');
      const mgr = new AuthSessionManager({ crossTabSync: sync, lockCoordinator: coordinator });
      mgr.setSession(makeJwt(40), { userId: 'u1' });

      await vi.advanceTimersByTimeAsync(15_000);
      expect(fetchSpy).not.toHaveBeenCalled();

      mgr.destroy();
      sync.destroy();
    });
  });

  // ===========================================================================
  // 3. BroadcastChannel Validation & Secret Rejection
  // ===========================================================================
  describe('3. BroadcastChannel Coordination & Untrusted Input Validation (A2-03)', () => {
    it('rejects malformed messages, unknown event types, and token-bearing payloads', () => {
      const validJwt = makeJwt(3600);

      expect(validateIncomingAuthSyncMessage(null)).toBeNull();
      expect(validateIncomingAuthSyncMessage('LOGOUT')).toBeNull();
      expect(validateIncomingAuthSyncMessage([])).toBeNull();
      expect(validateIncomingAuthSyncMessage({ type: 'UNKNOWN_EVENT', originTabId: 't1', timestamp: Date.now() })).toBeNull();
      expect(validateIncomingAuthSyncMessage({ type: 'LOGOUT', originTabId: '', timestamp: Date.now() })).toBeNull();
      expect(validateIncomingAuthSyncMessage({ type: 'LOGOUT', originTabId: 't1', timestamp: NaN })).toBeNull();

      // Token-bearing keys rejected
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_REFRESHED',
          originTabId: 't1',
          timestamp: Date.now(),
          accessToken: validJwt,
        })
      ).toBeNull();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_REFRESHED',
          originTabId: 't1',
          timestamp: Date.now(),
          refreshToken: 'rt_secret',
        })
      ).toBeNull();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_REFRESHED',
          originTabId: 't1',
          timestamp: Date.now(),
          csrfToken: VALID_CSRF,
        })
      ).toBeNull();

      // JWT or Bearer string smuggled inside an allowed string field rejected
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_EXPIRED',
          originTabId: 't1',
          timestamp: Date.now(),
          reason: `Bearer ${validJwt}`,
        })
      ).toBeNull();
      expect(
        validateIncomingAuthSyncMessage({
          type: 'SESSION_EXPIRED',
          originTabId: 't1',
          timestamp: Date.now(),
          reason: validJwt,
        })
      ).toBeNull();

      // Valid non-secret message accepted
      const valid = validateIncomingAuthSyncMessage({
        type: 'SESSION_REFRESHED',
        originTabId: 'tab_A',
        timestamp: Date.now(),
        userId: 'u1',
        tenantId: 't1',
        tokenExpiresAt: Date.now() + 3600_000,
        sessionEpoch: 2,
      });
      expect(valid).not.toBeNull();
      expect(valid?.type).toBe('SESSION_REFRESHED');
    });

    it('never broadcasts tokens or secrets and delivers valid non-secret events across tabs', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const receivedByB: any[] = [];
      syncB.subscribe((e) => receivedByB.push(e));

      const mgrA = new AuthSessionManager({ crossTabSync: syncA });
      const newJwt = makeJwt(3600);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ token: newJwt, user: { userId: 'u1', tenantId: 'org-1' } }),
      }) as any;

      await mgrA.refreshSessionDetailed({ forceRefresh: true });

      expect(receivedByB).toHaveLength(1);
      expect(receivedByB[0].type).toBe('SESSION_REFRESHED');
      expect(JSON.stringify(MockBroadcastChannel.sentMessages)).not.toContain(newJwt);
      expect(JSON.stringify(MockBroadcastChannel.sentMessages)).not.toContain(VALID_CSRF);
      // Zero localStorage writes for cross-tab sync
      expect(mockLocalStorage.length).toBe(0);

      mgrA.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('handles unsupported BroadcastChannel explicitly without falling back to localStorage', () => {
      vi.stubGlobal('BroadcastChannel', undefined);
      (globalThis as any).window.BroadcastChannel = undefined;

      const sync = new CrossTabAuthSync('tab_no_bc');
      expect(sync.isSupported()).toBe(false);
      expect(sync.getTransportMode()).toBe('unsupported');
      expect(sync.broadcast({ type: 'LOGOUT', intentional: true })).toBe(false);
      expect(mockLocalStorage.length).toBe(0);

      const mgr = new AuthSessionManager({ crossTabSync: sync });
      expect(mgr.getCapabilities().broadcastChannelSupported).toBe(false);
      expect(mgr.getCapabilities().broadcastMode).toBe('unsupported');

      mgr.destroy();
      sync.destroy();
    });

    it('closes BroadcastChannel and removes window visibility/focus listeners on destroy() (R2-QUAL-02)', () => {
      const sync = new CrossTabAuthSync('tab_cleanup');
      const mgr = new AuthSessionManager({ crossTabSync: sync });

      expect(windowListeners['visibilitychange']?.length).toBe(1);
      expect(windowListeners['focus']?.length).toBe(1);
      expect(MockBroadcastChannel.channels.get(AUTH_CHANNEL_NAME)?.size).toBe(1);

      mgr.destroy();
      sync.destroy();

      expect(windowListeners['visibilitychange']?.length).toBe(0);
      expect(windowListeners['focus']?.length).toBe(0);
      expect(MockBroadcastChannel.channels.get(AUTH_CHANNEL_NAME)?.size).toBe(0);
    });
  });

  // ===========================================================================
  // 4. Cross-Tab & Logout/Refresh Race Conditions (A2-04)
  // ===========================================================================
  describe('4. Multi-Tab & Logout/Refresh Race Conditions (A2-04)', () => {
    it('two tabs attempt proactive refresh simultaneously: Tab B waits for Web Lock, sees Tab A refreshed, and skips redundant refresh (0 extra network calls)', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const sharedCoordinator = new RefreshLockCoordinator();

      const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedCoordinator });
      const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedCoordinator });

      // Both tabs hold a valid (unexpired, 25s remaining) access token entering proactive window
      const initialJwt = makeJwt(25);
      const refreshedJwt = makeJwt(3600);
      tabA.setSession(initialJwt, { userId: 'u1', tenantId: 'org-1' });
      tabB.setSession(initialJwt, { userId: 'u1', tenantId: 'org-1' });

      let resolveTabAFetch!: (v: any) => void;
      const fetchSpy = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveTabAFetch = resolve;
          })
      );
      globalThis.fetch = fetchSpy as any;

      // Tab A starts proactive refresh first and holds Web Lock
      const promiseA = tabA.refreshSessionDetailed({ reason: 'proactive' });
      // Tab B simultaneously attempts proactive refresh and queues on Web Lock
      const promiseB = tabB.refreshSessionDetailed({ reason: 'proactive' });

      // Wait a microtask for Tab A to enter fetch
      await Promise.resolve();
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Tab A completes refresh and broadcasts non-secret SESSION_REFRESHED
      resolveTabAFetch({
        ok: true,
        status: 200,
        json: async () => ({ token: refreshedJwt, user: { userId: 'u1', tenantId: 'org-1' } }),
      });

      const [resA, resB] = await Promise.all([promiseA, promiseB]);

      expect(resA.status).toBe('refreshed');
      expect(resB.status).toBe('refreshed');
      if (resB.status === 'refreshed') {
        expect(resB.skippedNetwork).toBe(true);
      }
      // Exactly 1 /api/auth/refresh call across both tabs!
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      // Tab B NEVER received Tab A's access token over BroadcastChannel
      expect(tabA.getAccessToken()).toBe(refreshedJwt);
      expect(tabB.getAccessToken()).toBe(initialJwt);

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('logout in Tab B while Tab A refresh is in flight discards Tab A delayed refresh response and never restores session', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const sharedCoordinator = new RefreshLockCoordinator();

      const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedCoordinator });
      const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedCoordinator });

      const initialJwt = makeJwt(3600);
      const staleRefreshedJwt = makeJwt(7200);
      tabA.setSession(initialJwt, { userId: 'u1' });
      tabB.setSession(initialJwt, { userId: 'u1' });

      let resolveTabARefresh!: (v: any) => void;
      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === '/api/auth/refresh') {
          return new Promise((resolve) => {
            resolveTabARefresh = resolve;
          });
        }
        if (url === '/api/auth/logout') {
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
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      }) as any;

      // 1. Tab A starts refresh
      const refreshPromiseA = tabA.refreshSessionDetailed({ forceRefresh: true });
      await Promise.resolve();

      // 2. Tab B initiates logout while Tab A refresh is still in flight (serialized behind shared Web Lock)
      const logoutPromiseB = tabB.logout();
      await Promise.resolve();

      expect(tabB.getAccessToken()).toBeNull();
      expect(tabB.getAuthState()).toBe('unauthenticated');
      // Tab A immediately cleared via BroadcastChannel LOGOUT
      expect(tabA.getAccessToken()).toBeNull();
      expect(tabA.getAuthState()).toBe('unauthenticated');

      // 3. Delayed 200 OK refresh response arrives in Tab A, releases lock, then Tab B completes logout
      resolveTabARefresh({
        ok: true,
        status: 200,
        json: async () => ({ token: staleRefreshedJwt, user: { userId: 'u1' } }),
      });

      const [outcomeA] = await Promise.all([refreshPromiseA, logoutPromiseB]);
      expect(outcomeA.status).toBe('invalid_session');
      if (outcomeA.status === 'invalid_session') {
        expect(outcomeA.code).toBe('STALE_REFRESH_DISCARDED');
      }
      // CRITICAL: Tab A MUST NOT have restored the stale token!
      expect(tabA.getAccessToken()).toBeNull();
      expect(tabA.getCurrentUser()).toBeNull();
      expect(tabA.getAuthState()).toBe('unauthenticated');

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('multiple logout notifications do not cause broadcast echo loops', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const tabA = new AuthSessionManager({ crossTabSync: syncA });
      const tabB = new AuthSessionManager({ crossTabSync: syncB });

      tabA.setSession(makeJwt(3600), { userId: 'u1' });
      tabB.setSession(makeJwt(3600), { userId: 'u1' });
      MockBroadcastChannel.sentMessages = [];

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ localSessionCleared: true, upstreamSessionRevoked: false }),
      }) as any;

      await tabA.logout();

      // Exactly 1 LOGOUT broadcast (Tab B must NOT rebroadcast LOGOUT back to Tab A)
      const logoutMessages = MockBroadcastChannel.sentMessages.filter(
        (m) => (m.data as any)?.type === 'LOGOUT'
      );
      expect(logoutMessages).toHaveLength(1);
      expect(tabB.getAccessToken()).toBeNull();
      expect(tabB.getAuthState()).toBe('unauthenticated');

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });

    it('recoverable failure (503) in Tab A does NOT log out Tab B, while confirmed 401 invalidates Tab B', async () => {
      const syncA = new CrossTabAuthSync('tab_A');
      const syncB = new CrossTabAuthSync('tab_B');
      const tabA = new AuthSessionManager({ crossTabSync: syncA });
      const tabB = new AuthSessionManager({ crossTabSync: syncB });

      const jwt = makeJwt(3600);
      tabA.setSession(jwt, { userId: 'u1' });
      tabB.setSession(jwt, { userId: 'u1' });

      // 503 recoverable failure in Tab A -> Tab B stays authenticated
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Service unavailable', code: 'AUTH_SERVICE_UNAVAILABLE' }),
      }) as any;
      const r503 = await tabA.refreshSessionDetailed({ forceRefresh: true });
      expect(r503.status).toBe('temporarily_unavailable');
      expect(tabB.getAccessToken()).toBe(jwt);
      expect(tabB.getAuthState()).toBe('authenticated');

      // Confirmed 401 in Tab A -> broadcasts SESSION_INVALIDATED -> Tab B clears memory
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: 'Revoked', code: 'REFRESH_FAILED' }),
      }) as any;
      const r401 = await tabA.refreshSessionDetailed({ forceRefresh: true });
      expect(r401.status).toBe('invalid_session');
      expect(tabA.getAccessToken()).toBeNull();
      expect(tabB.getAccessToken()).toBeNull();
      expect(tabB.getAuthState()).toBe('unauthenticated');

      tabA.destroy();
      tabB.destroy();
      syncA.destroy();
      syncB.destroy();
    });
  });

  // ===========================================================================
  // 5. Proactive Refresh Bounded Retry Backoff (R2-QUAL-03) & authFetch Integration
  // ===========================================================================
  describe('5. Proactive Refresh Bounded Backoff & authFetch Memory Integration', () => {
    it('bounds proactive recoverable retries to MAX_PROACTIVE_RECOVERABLE_RETRIES (3) with exponential backoff (R2-QUAL-03)', async () => {
      vi.useFakeTimers();

      const sync = new CrossTabAuthSync('tab_backoff');
      const mgr = new AuthSessionManager({ crossTabSync: sync });
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Unavailable', code: 'AUTH_SERVICE_UNAVAILABLE' }),
      });
      globalThis.fetch = fetchSpy as any;

      // Token expires in 31s -> initial proactive refresh fires at ~1s
      mgr.setSession(makeJwt(31), { userId: 'u1' });

      // Initial proactive attempt (~1s) + 3 bounded retries (5s, 10s, 20s) = 4 total calls
      await vi.advanceTimersByTimeAsync(1_500);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5_500);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(10_500);
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(20_500);
      expect(fetchSpy).toHaveBeenCalledTimes(1 + MAX_PROACTIVE_RECOVERABLE_RETRIES);

      // Advance another 120s: must NOT issue unbounded retries!
      await vi.advanceTimersByTimeAsync(120_000);
      expect(fetchSpy).toHaveBeenCalledTimes(1 + MAX_PROACTIVE_RECOVERABLE_RETRIES);

      mgr.destroy();
      sync.destroy();
    });

    it('authFetch reads access token strictly from memory and ignores localStorage', async () => {
      mockLocalStorage.setItem('token', makeJwt(3600, 'wrong-localstorage-user'));
      const memoryJwt = makeJwt(3600, 'memory-user');
      authSessionManager.setSession(memoryJwt, { userId: 'memory-user' });

      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      globalThis.fetch = fetchSpy as any;

      await authFetch('/api/departments');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const passedHeaders = fetchSpy.mock.calls[0][1].headers as Headers;
      expect(passedHeaders.get('Authorization')).toBe(`Bearer ${memoryJwt}`);
    });
  });
});
