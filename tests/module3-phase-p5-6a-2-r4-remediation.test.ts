// ==============================================================================
// PAYPULSE — P5.6A.2-R4 REMEDIATION UNIT TESTS (BROWSER-DEFECT-01)
// Verifies that a tab holding paypulse-auth-refresh-lock NEVER triggers
// document-unloading window.location.href navigation on cross-tab LOGOUT or
// SESSION_INVALIDATED until its protected HTTP request settles and releases the lock.
// File: tests/module3-phase-p5-6a-2-r4-remediation.test.ts
// ==============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthSessionManager } from '../src/client/core/auth/AuthSessionManager.js';
import { CrossTabAuthSync } from '../src/client/core/auth/CrossTabAuthSync.js';
import { RefreshLockCoordinator } from '../src/client/core/auth/RefreshLockCoordinator.js';
import { resetTabIdentityForTesting } from '../src/client/core/persistence/TabIdentity.js';

const CSRF_1 = '1'.repeat(64);

function makeJwt(expOffsetSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + expOffsetSeconds })
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

class MockBroadcastChannel {
  public readonly name: string;
  public onmessage: ((event: MessageEvent) => void) | null = null;
  public onmessageerror: ((event: MessageEvent) => void) | null = null;
  public static channels = new Map<string, Set<MockBroadcastChannel>>();

  constructor(name: string) {
    this.name = name;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name)!.add(this);
  }
  postMessage(data: unknown): void {
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer !== this && peer.onmessage) {
        peer.onmessage({ data } as MessageEvent);
      }
    }
  }
  close(): void {
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
  }
  static reset(): void {
    MockBroadcastChannel.channels.clear();
  }
}

class MockWebLocks {
  private held = new Set<string>();
  private queues = new Map<string, Array<() => void>>();

  public request = async <T>(
    name: string,
    _options: any,
    callback: (lock: { name: string; mode: string }) => Promise<T> | T
  ): Promise<T> => {
    if (this.held.has(name)) {
      await new Promise<void>((resolve) => {
        const q = this.queues.get(name) ?? [];
        q.push(resolve);
        this.queues.set(name, q);
      });
    }
    this.held.add(name);
    try {
      return await callback({ name, mode: 'exclusive' });
    } finally {
      this.held.delete(name);
      const q = this.queues.get(name);
      if (q && q.length > 0) q.shift()!();
    }
  };
}

describe('P5.6A.2-R4 — Lock-Safe Cross-Tab Logout Navigation Deferral (BROWSER-DEFECT-01)', () => {
  let mockLocks: MockWebLocks;
  let originalFetch: typeof fetch;
  let originalNavigatorDescriptor: PropertyDescriptor | undefined;
  let hrefAssignments: string[];

  beforeEach(() => {
    mockLocks = new MockWebLocks();
    hrefAssignments = [];
    MockBroadcastChannel.reset();
    resetTabIdentityForTesting();
    originalFetch = globalThis.fetch;
    originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    let currentHref = '/organizations';
    const locationMock = {
      pathname: '/organizations',
      search: '',
      get href() {
        return currentHref;
      },
      set href(val: string) {
        currentHref = val;
        hrefAssignments.push(val);
      },
    };

    const storage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
    };

    vi.stubGlobal('window', {
      localStorage: storage,
      sessionStorage: storage,
      location: locationMock,
      BroadcastChannel: MockBroadcastChannel,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    });
    vi.stubGlobal('document', { cookie: `paypulse_csrf=${CSRF_1}`, visibilityState: 'visible' });
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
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
    globalThis.fetch = originalFetch;
    if (originalNavigatorDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('R4-T1: Tab A holding refresh lock defers window.location.href navigation on LOGOUT until refresh finishes and releases lock', async () => {
    const syncA = new CrossTabAuthSync('tab_A');
    const syncB = new CrossTabAuthSync('tab_B');
    const sharedLock = new RefreshLockCoordinator();

    const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedLock });
    const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedLock });

    tabA.setSession(makeJwt(3600), { userId: 'u1' });
    tabB.setSession(makeJwt(3600), { userId: 'u1' });

    let resolveRefresh!: () => void;
    const order: string[] = [];

    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/auth/refresh') {
        order.push('refresh:start');
        return new Promise((resolve) => {
          resolveRefresh = () => {
            order.push('refresh:end');
            resolve({
              ok: true,
              status: 200,
              json: async () => ({ token: makeJwt(7200), user: { userId: 'u1' } }),
            });
          };
        });
      }
      if (url === '/api/auth/logout') {
        order.push('logout:start');
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ localSessionCleared: true, upstreamSessionRevoked: false }),
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    }) as any;

    // 1. Tab A acquires lock and starts refresh
    const pRefresh = tabA.refreshSessionDetailed({ forceRefresh: true });
    await Promise.resolve();
    expect(tabA.isHoldingRefreshLock()).toBe(true);

    // 2. Tab B initiates logout -> broadcasts LOGOUT immediately, queues for shared lock
    const pLogout = tabB.logout();
    await Promise.resolve();

    // Tab A immediately invalidated in memory, BUT MUST NOT have navigated (would unload & release lock!)
    expect(tabA.getAccessToken()).toBeNull();
    expect(tabA.getAuthState()).toBe('unauthenticated');
    expect(tabA.isHoldingRefreshLock()).toBe(true);
    expect(hrefAssignments).toEqual([]);
    expect(order).toEqual(['refresh:start']);

    // Duplicate LOGOUT broadcasts while holding lock must still NOT trigger navigation
    syncB.broadcast({ type: 'LOGOUT', intentional: true });
    expect(hrefAssignments).toEqual([]);

    // 3. Refresh settles, releases lock, THEN Tab A navigates to /login AND Tab B executes POST /api/auth/logout
    resolveRefresh();
    const [refreshRes, logoutRes] = await Promise.all([pRefresh, pLogout]);

    expect(refreshRes.status).toBe('invalid_session');
    expect(logoutRes.backendCookieCleared).toBe(true);
    expect(tabA.isHoldingRefreshLock()).toBe(false);
    expect(order).toEqual(['refresh:start', 'refresh:end', 'logout:start']);
    expect(hrefAssignments).toEqual(['/login']);

    tabA.destroy();
    tabB.destroy();
    syncA.destroy();
    syncB.destroy();
  });

  it('R4-T2: Tab A NOT holding lock navigates to /login immediately on cross-tab LOGOUT', () => {
    const syncA = new CrossTabAuthSync('tab_A');
    const syncB = new CrossTabAuthSync('tab_B');
    const tabA = new AuthSessionManager({ crossTabSync: syncA });
    tabA.setSession(makeJwt(3600), { userId: 'u1' });

    expect(tabA.isHoldingRefreshLock()).toBe(false);
    syncB.broadcast({ type: 'LOGOUT', intentional: true });

    expect(tabA.getAccessToken()).toBeNull();
    expect(hrefAssignments).toEqual(['/login']);

    tabA.destroy();
    syncA.destroy();
    syncB.destroy();
  });

  it('R4-T3: Refresh timeout while logout is waiting releases lock, completes deferred redirect, and lets logout clear cookie', async () => {
    const syncA = new CrossTabAuthSync('tab_A');
    const syncB = new CrossTabAuthSync('tab_B');
    const sharedLock = new RefreshLockCoordinator();

    const tabA = new AuthSessionManager({ crossTabSync: syncA, lockCoordinator: sharedLock });
    const tabB = new AuthSessionManager({ crossTabSync: syncB, lockCoordinator: sharedLock });

    tabA.setSession(makeJwt(3600), { userId: 'u1' });
    tabB.setSession(makeJwt(3600), { userId: 'u1' });

    let logoutCalled = false;
    globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/auth/refresh') {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      if (url === '/api/auth/logout') {
        logoutCalled = true;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ localSessionCleared: true, upstreamSessionRevoked: false }),
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    }) as any;

    const pRefresh = tabA.refreshSessionDetailed({ forceRefresh: true, requestTimeoutMs: 40 });
    await Promise.resolve();
    const pLogout = tabB.logout();
    await Promise.resolve();

    // Still holding lock -> no premature navigation or logout
    expect(hrefAssignments).toEqual([]);
    expect(logoutCalled).toBe(false);

    const [refreshRes, logoutRes] = await Promise.all([pRefresh, pLogout]);
    expect(refreshRes.status).toBe('invalid_session');
    expect(logoutCalled).toBe(true);
    expect(logoutRes.backendCookieCleared).toBe(true);
    expect(hrefAssignments).toEqual(['/login']);

    tabA.destroy();
    tabB.destroy();
    syncA.destroy();
    syncB.destroy();
  });
});
