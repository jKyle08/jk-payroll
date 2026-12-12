// ==============================================================================
// JK-PAYROLL: CENTRALIZED MEMORY-ONLY AUTHENTICATION SESSION MANAGER
// Orchestrates in-memory access token lifecycle, Web Locks cross-tab refresh
// coordination, BroadcastChannel session events, single-flight mutex,
// route capture, draft flush, and R2-compatible failure handling.
//
// SECURITY INVARIANTS (P5.6A.2):
// - Access tokens exist in JavaScript memory ONLY (never localStorage/sessionStorage).
// - Refresh tokens remain exclusively in HttpOnly `paypulse_rt` cookie.
// - Never broadcasts tokens, CSRF values, cookies, or raw auth responses.
// - Monotonic `authGeneration` prevents stale async refreshes from restoring state after logout.
// File: src/client/core/auth/AuthSessionManager.ts
// ==============================================================================

import { getTabId } from '../persistence/TabIdentity.js';
import {
  crossTabAuthSync,
  CrossTabAuthSync,
  AuthSyncEvent,
  isBroadcastChannelSupported,
  CrossTabTransportMode,
} from './CrossTabAuthSync.js';
import {
  refreshLockCoordinator,
  RefreshLockCoordinator,
  isWebLocksSupported,
  LockCoordinationMode,
} from './RefreshLockCoordinator.js';
import { saveCurrentRoute, resolvePostLoginRedirect, clearSavedRoute } from './RouteRestoration.js';
import { draftManager } from '../persistence/DraftManager.js';

export const AUTH_CHANGE_EVENT = 'paypulse-auth-change';
export const SESSION_TIMEOUT_KEY = 'paypulse_session_timeout';
export const DEFAULT_TIMEOUT_MESSAGE = 'Your session has timed out. Please sign in again to continue.';

const CSRF_COOKIE_NAME = 'paypulse_csrf';
const CSRF_HEX_PATTERN = /^[0-9a-f]{64}$/i;

/**
 * R1-08: Strict client-side extraction of `paypulse_csrf` from `document.cookie`.
 * Fails closed (returns `null`) on missing, duplicate, empty, malformed percent-encoding,
 * or non-64-hex values.
 */
export function extractCsrfCookieFromDocument(cookieString: string | undefined): string | null {
  if (!cookieString || typeof cookieString !== 'string') {
    return null;
  }

  let matchCount = 0;
  let matchedRaw: string | undefined;

  for (const segment of cookieString.split(';')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx === -1) continue;
    const name = segment.slice(0, eqIdx).trim();
    if (name === CSRF_COOKIE_NAME) {
      matchCount += 1;
      matchedRaw = segment.slice(eqIdx + 1).trim();
    }
  }

  if (matchCount !== 1 || !matchedRaw) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(matchedRaw).trim();
  } catch {
    return null;
  }

  if (!CSRF_HEX_PATTERN.test(decoded)) {
    return null;
  }

  return decoded;
}

export interface DecodedTokenPayload {
  sub?: string;
  userId?: string;
  email?: string;
  tenant_id?: string;
  organization_id?: string;
  exp?: number;
  iat?: number;
  [key: string]: any;
}

export type AuthAvailabilityState =
  | 'initializing'
  | 'authenticated'
  | 'unauthenticated'
  | 'temporarily_unavailable';

export type RefreshTriggerReason =
  | 'proactive'
  | 'bootstrap'
  | 'api_401'
  | 'expired_before_request'
  | 'visibility'
  | 'cross_tab_sync'
  | 'manual_retry';

export interface RefreshRequestOptions {
  reason?: RefreshTriggerReason;
  forceRefresh?: boolean;
  lockTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export type RefreshOutcome =
  | { status: 'refreshed'; token: string; user: any; skippedNetwork?: boolean }
  | { status: 'invalid_session'; httpStatus: number; code?: string; message: string }
  | { status: 'temporarily_unavailable'; httpStatus?: number; code?: string; message: string };

export interface LogoutResult {
  localSessionCleared: boolean;
  backendCookieCleared: boolean;
  upstreamSessionRevoked: boolean;
  revocationStatus: string;
  networkError?: boolean;
  message: string;
}

export interface SwitchOrganizationOptions {
  /** Whether to broadcast non-secret ORGANIZATION_SWITCHED event to sibling tabs (default: true). */
  broadcast?: boolean;
  /** Allow a newer switch call to supersede/abort an older in-flight switch (default: false for duplicate-submit protection). */
  allowSupersede?: boolean;
  /** Internal flag indicating this switch was triggered by a cross-tab revalidation signal. */
  isCrossTabRevalidation?: boolean;
  lockTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export interface SwitchOrganizationSuccessResult<TUser = any> {
  token: string;
  user: TUser;
  organization: {
    id: string;
    name: string;
    code: string;
    slug?: string;
    status: string;
    isActive: boolean;
  };
}

export interface AuthBrowserCapabilities {
  webLocksSupported: boolean;
  lockMode: LockCoordinationMode;
  crossTabMutexAvailable: boolean;
  broadcastChannelSupported: boolean;
  broadcastMode: CrossTabTransportMode;
  visibilityApiSupported: boolean;
}

export interface AuthSessionManagerOptions {
  crossTabSync?: CrossTabAuthSync;
  lockCoordinator?: RefreshLockCoordinator;
  autoInit?: boolean;
}

interface CrossTabRefreshMetadata {
  timestamp: number;
  tokenExpiresAt?: number;
  userId?: string;
  tenantId?: string;
  sessionEpoch?: number;
}

export const MAX_PROACTIVE_RECOVERABLE_RETRIES = 3;
export const BASE_RETRY_BACKOFF_MS = 5_000;
export const MAX_RETRY_BACKOFF_MS = 30_000;
export const DEFAULT_REFRESH_REQUEST_TIMEOUT_MS = 10_000;
const PROACTIVE_REFRESH_LEAD_MS = 30_000;
const TOKEN_EXPIRY_SKEW_MS = 5_000;
const MAX_CLOCK_SKEW_MS = 5_000;
const VISIBILITY_CHECK_DEBOUNCE_MS = 2_000;

/**
 * Defensively purges any legacy pre-P5.6A.2 auth keys from Web Storage.
 * Never reads or writes tokens to Web Storage.
 */
function purgeLegacyWebStorageAuthArtifacts(): void {
  if (typeof window === 'undefined') return;
  try {
    const ls = window.localStorage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    ls?.removeItem('token');
    ls?.removeItem('currentUser');
  } catch {
    // Ignore storage access errors
  }
  try {
    const ss = window.sessionStorage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : undefined);
    ss?.removeItem('token');
    ss?.removeItem('currentUser');
  } catch {
    // Ignore storage access errors
  }
}

export function isVisibilityApiSupported(): boolean {
  return typeof document !== 'undefined' && typeof document.visibilityState === 'string';
}

export class AuthSessionManager {
  // Authoritative memory-only authentication state (NEVER persisted in Web Storage)
  private accessToken: string | null = null;
  private currentUser: any | null = null;
  private authState: AuthAvailabilityState = 'unauthenticated';
  private authGeneration = 0;
  private sessionEpoch = 0;
  private organizationEpoch = 0;

  // Bootstrap & single-flight coordination
  private bootstrapped = false;
  private bootstrapping = false;
  private inFlightBootstrapPromise: Promise<RefreshOutcome> | null = null;
  private inFlightRefreshPromise: Promise<RefreshOutcome> | null = null;
  private inFlightLogoutPromise: Promise<LogoutResult> | null = null;
  private inFlightSwitchPromise: Promise<SwitchOrganizationSuccessResult> | null = null;
  private inFlightSwitchAbortController: AbortController | null = null;
  private switchSequence = 0;
  private isSwitchingOrg = false;
  private isProcessingExpiration = false;

  // R4-01/R4-02: Track active shared Web Lock ownership so cross-tab navigation never
  // unloads a document while a protected refresh/logout HTTP operation is still executing.
  private activeLockCount = 0;
  private pendingRedirectUrl: string | null = null;

  // Cross-tab coordination metadata (strictly non-secret)
  private lastCrossTabRefresh: CrossTabRefreshMetadata | null = null;
  private lastLogoutAt: number | null = null;
  private readonly syncBus: CrossTabAuthSync;
  private readonly lockCoordinator: RefreshLockCoordinator;

  // Timers & lifecycle listeners
  private proactiveTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalCheckTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeCrossTab: (() => void) | null = null;
  private visibilityOrFocusHandler: (() => void) | null = null;
  private lastVisibilityCheckAt = 0;
  private isInitialized = false;
  private consecutiveRecoverableFailures = 0;

  constructor(options?: AuthSessionManagerOptions) {
    this.syncBus = options?.crossTabSync ?? crossTabAuthSync;
    this.lockCoordinator = options?.lockCoordinator ?? refreshLockCoordinator;
    if (options?.autoInit !== false) {
      this.init();
    }
  }

  public getAuthState(): AuthAvailabilityState {
    return this.authState;
  }

  public getAuthGeneration(): number {
    return this.authGeneration;
  }

  public getOrganizationEpoch(): number {
    return this.organizationEpoch;
  }

  public getActiveOrganizationId(): string | null {
    const id = this.currentUser?.tenantId || this.currentUser?.organizationId;
    return typeof id === 'string' && id.trim() ? id.trim() : null;
  }

  public isSwitchingOrganization(): boolean {
    return this.isSwitchingOrg;
  }

  public isBootstrapping(): boolean {
    return this.bootstrapping;
  }

  public hasBootstrapped(): boolean {
    return this.bootstrapped;
  }

  public isHoldingRefreshLock(): boolean {
    return this.activeLockCount > 0;
  }

  public getCapabilities(): AuthBrowserCapabilities {
    const lockCaps = this.lockCoordinator.getCapabilities();
    const bcSupported = isBroadcastChannelSupported() && this.syncBus.isSupported();
    return {
      webLocksSupported: lockCaps.webLocksSupported,
      lockMode: lockCaps.mode,
      crossTabMutexAvailable: lockCaps.crossTabMutexAvailable,
      broadcastChannelSupported: bcSupported,
      broadcastMode: this.syncBus.getTransportMode(),
      visibilityApiSupported: isVisibilityApiSupported(),
    };
  }

  public resetRefreshBackoff(): void {
    this.consecutiveRecoverableFailures = 0;
  }

  /**
   * Initializes cross-tab subscription, visibility/focus listeners, and proactive timers.
   * Does NOT restore any access token from localStorage or sessionStorage.
   */
  public init(): void {
    if (this.isInitialized || typeof window === 'undefined') return;
    this.isInitialized = true;

    // 1. Listen for validated cross-tab auth state events (BroadcastChannel)
    this.unsubscribeCrossTab = this.syncBus.subscribe((event: AuthSyncEvent) => {
      this.handleCrossTabEvent(event);
    });

    // 2. Store visibility & focus listener reference so destroy() cleanly removes it (R2-QUAL-02)
    this.visibilityOrFocusHandler = () => {
      this.handleVisibilityOrFocus();
    };
    window.addEventListener('visibilitychange', this.visibilityOrFocusHandler);
    window.addEventListener('focus', this.visibilityOrFocusHandler);

    // 3. Start proactive timers if an in-memory session already exists
    this.scheduleProactiveExpirationCheck();
  }

  private handleVisibilityOrFocus(): void {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }

    // R2-QUAL-02: Never force logout on focus/visibility while auth service is temporarily unavailable
    if (this.authState === 'temporarily_unavailable') {
      return;
    }

    const now = Date.now();
    if (now - this.lastVisibilityCheckAt < VISIBILITY_CHECK_DEBOUNCE_MS) {
      return;
    }
    this.lastVisibilityCheckAt = now;

    const token = this.accessToken;
    if (!token) {
      return;
    }

    const remainingMs = this.getTokenRemainingTime(token);
    if (this.isTokenExpired(token) || (remainingMs !== null && remainingMs <= PROACTIVE_REFRESH_LEAD_MS)) {
      void this.refreshSessionDetailed({ reason: 'visibility' }).then((outcome) => {
        if (outcome.status === 'invalid_session' && outcome.code !== 'STALE_REFRESH_DISCARDED') {
          this.handleSessionExpired('Token expired while inactive', outcome.message);
        }
      });
    }
  }

  /**
   * Safe JWT payload decoder.
   */
  public decodeJwtPayload(token: string): DecodedTokenPayload | null {
    try {
      const parts = token.split('.');
      if (parts.length < 2) return null;
      const base64Url = parts[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');

      if (typeof window !== 'undefined' && typeof window.atob === 'function') {
        return JSON.parse(window.atob(padded));
      }
      return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8'));
    } catch {
      return null;
    }
  }

  /**
   * Checks whether a given JWT token has already expired (with 5-second skew window).
   */
  public isTokenExpired(token: string | null): boolean {
    if (!token) return true;
    const payload = this.decodeJwtPayload(token);
    if (!payload || typeof payload.exp !== 'number') {
      return false;
    }
    return payload.exp * 1000 <= Date.now() + 5000;
  }

  /**
   * Returns remaining milliseconds before token expiration.
   */
  public getTokenRemainingTime(token: string | null): number | null {
    if (!token) return 0;
    const payload = this.decodeJwtPayload(token);
    if (!payload || typeof payload.exp !== 'number') return null;
    return Math.max(0, payload.exp * 1000 - Date.now());
  }

  private getTokenExpirationTimestamp(token: string | null): number | undefined {
    if (!token) return undefined;
    const payload = this.decodeJwtPayload(token);
    if (!payload || typeof payload.exp !== 'number') return undefined;
    return payload.exp * 1000;
  }

  /**
   * Authoritative in-memory access token getter. Never reads Web Storage.
   */
  public getAccessToken(): string | null {
    return this.accessToken;
  }

  /**
   * Authoritative in-memory user getter. Never reads Web Storage.
   */
  public getCurrentUser<T = any>(): T | null {
    return this.currentUser as T | null;
  }

  /**
   * @deprecated Use `getAccessToken()`. Strictly memory-only (never reads Web Storage).
   */
  public getStoredToken(): string | null {
    return this.getAccessToken();
  }

  /**
   * @deprecated Use `getCurrentUser()`. Strictly memory-only (never reads Web Storage).
   */
  public getStoredUser(): any | null {
    return this.getCurrentUser();
  }

  /**
   * Sets the authoritative in-memory session after login, registration, or organization switch.
   * Never writes access tokens or user profiles to localStorage or sessionStorage.
   */
  public setSession(
    token: string,
    user: any,
    options?: {
      broadcast?: boolean;
      eventType?: 'LOGIN_SUCCESS' | 'SESSION_CHANGED';
    }
  ): void {
    const previousUserId = this.currentUser?.userId || this.currentUser?.id;
    const previousTenantId = this.currentUser?.tenantId || this.currentUser?.organizationId;
    const nextUserId = user?.userId || user?.id;
    const nextTenantId = user?.tenantId || user?.organizationId;

    this.authGeneration += 1;
    this.sessionEpoch += 1;
    if (previousTenantId !== nextTenantId || previousUserId !== nextUserId) {
      this.organizationEpoch += 1;
    }
    this.lastLogoutAt = null;
    this.pendingRedirectUrl = null;
    this.accessToken = token;
    this.currentUser = user;
    this.authState = 'authenticated';
    this.bootstrapped = true;
    this.bootstrapping = false;
    this.consecutiveRecoverableFailures = 0;

    this.scheduleProactiveExpirationCheck();
    this.dispatchAuthChangeEvent();

    if (options?.broadcast) {
      if (previousUserId && nextUserId && previousUserId !== nextUserId) {
        this.syncBus.broadcast({
          type: 'ACCOUNT_CHANGED',
          previousUserId,
          newUserId: nextUserId,
          tenantId: user?.tenantId,
          sessionEpoch: this.sessionEpoch,
        });
      } else {
        this.syncBus.broadcast({
          type: options.eventType ?? 'LOGIN_SUCCESS',
          userId: nextUserId,
          tenantId: user?.tenantId,
          tokenExpiresAt: this.getTokenExpirationTimestamp(token),
          sessionEpoch: this.sessionEpoch,
        });
      }
    }
  }

  /**
   * Clears in-memory session state and timers without performing a network logout.
   */
  public clearSession(): void {
    this.authGeneration += 1;
    this.lastLogoutAt = null;
    this.clearTimers();
    this.accessToken = null;
    this.currentUser = null;
    this.authState = 'unauthenticated';
    this.bootstrapped = true;
    this.bootstrapping = false;
    this.consecutiveRecoverableFailures = 0;
    purgeLegacyWebStorageAuthArtifacts();
    this.dispatchAuthChangeEvent();
  }

  /**
   * Recovers an authenticated session on initial tab load / page reload using the
   * server-managed HttpOnly `paypulse_rt` cookie via `/api/auth/refresh`.
   * Single-flight and idempotent.
   */
  public async bootstrapSession(): Promise<RefreshOutcome> {
    if (this.accessToken && !this.isTokenExpired(this.accessToken)) {
      this.bootstrapped = true;
      this.bootstrapping = false;
      this.authState = 'authenticated';
      return {
        status: 'refreshed',
        token: this.accessToken,
        user: this.currentUser,
        skippedNetwork: true,
      };
    }

    if (this.inFlightBootstrapPromise) {
      return this.inFlightBootstrapPromise;
    }

    const hadPriorSession = Boolean(this.accessToken || this.currentUser);
    const csrfAtStart =
      typeof document !== 'undefined' ? extractCsrfCookieFromDocument(document.cookie) : null;

    this.bootstrapping = true;
    this.authState = 'initializing';
    this.dispatchAuthChangeEvent();

    this.inFlightBootstrapPromise = (async (): Promise<RefreshOutcome> => {
      try {
        const outcome = await this.refreshSessionDetailed({
          reason: 'bootstrap',
          forceRefresh: true,
        });

        // Fresh unauthenticated visit with no cookies: backend rejects with 403 CSRF_VALIDATION_FAILED.
        // Treat cleanly as unauthenticated rather than temporarily_unavailable.
        if (
          outcome.status === 'temporarily_unavailable' &&
          outcome.httpStatus === 403 &&
          outcome.code === 'CSRF_VALIDATION_FAILED' &&
          !hadPriorSession &&
          !csrfAtStart
        ) {
          this.authState = 'unauthenticated';
          this.consecutiveRecoverableFailures = 0;
          return {
            status: 'invalid_session',
            httpStatus: 401,
            code: 'NO_ACTIVE_SESSION',
            message: DEFAULT_TIMEOUT_MESSAGE,
          };
        }

        return outcome;
      } finally {
        this.bootstrapped = true;
        this.bootstrapping = false;
        this.inFlightBootstrapPromise = null;
        this.dispatchAuthChangeEvent();
      }
    })();

    return this.inFlightBootstrapPromise;
  }

  /**
   * Coordinated single-flight token refresh:
   * - Within one tab: deduplicates concurrent callers via `inFlightRefreshPromise`.
   * - Across tabs: serializes refresh execution via Web Locks (`RefreshLockCoordinator`).
   * - After acquiring the lock: rechecks `authGeneration` (logout/invalidation race) and
   *   cross-tab refresh metadata (avoids redundant refresh when another tab already refreshed
   *   and this tab still holds a valid non-expired token).
   * - Post-fetch: verifies `authGeneration` before applying any refreshed token so a delayed
   *   response can NEVER restore authentication after logout or session invalidation.
   * - Preserves R2-04 error distinction (`refreshed` vs `invalid_session` vs `temporarily_unavailable`).
   */
  public async refreshSessionDetailed(options?: RefreshRequestOptions): Promise<RefreshOutcome> {
    if (this.inFlightRefreshPromise) {
      return this.inFlightRefreshPromise;
    }

    const requestStartedAt = Date.now();
    const initialGeneration = this.authGeneration;
    const reason: RefreshTriggerReason = options?.reason ?? 'manual_retry';
    const forceRefresh = Boolean(options?.forceRefresh);

    this.inFlightRefreshPromise = (async (): Promise<RefreshOutcome> => {
      try {
        const lockResult = await this.lockCoordinator.withRefreshLock(
          async (): Promise<RefreshOutcome> => {
            this.activeLockCount += 1;
            try {
              // 1. Recheck after lock acquisition: did logout, invalidation, or newer login occur before/while waiting?
              if (this.lastLogoutAt !== null && reason !== 'bootstrap') {
                return {
                  status: 'invalid_session',
                  httpStatus: 401,
                  code: 'STALE_REFRESH_DISCARDED',
                  message: 'Session was logged out; refresh suppressed.',
                };
              }
              if (this.authGeneration !== initialGeneration) {
                if (this.accessToken && !this.isTokenExpired(this.accessToken) && this.authState === 'authenticated') {
                  return {
                    status: 'refreshed',
                    token: this.accessToken,
                    user: this.currentUser,
                    skippedNetwork: true,
                  };
                }
                return {
                  status: 'invalid_session',
                  httpStatus: 401,
                  code: 'STALE_REFRESH_DISCARDED',
                  message: 'Session state changed while waiting to refresh.',
                };
              }

              // 2. Recheck after lock acquisition: did another tab just refresh the shared session
              //    while we waited, and is our own in-memory token still valid (not expired & not 401-rejected)?
              if (
                !forceRefresh &&
                this.accessToken &&
                !this.isTokenExpired(this.accessToken)
              ) {
                const remainingMs = this.getTokenRemainingTime(this.accessToken);
                const crossTabRefreshedWhileWaiting =
                  this.lastCrossTabRefresh !== null &&
                  this.lastCrossTabRefresh.timestamp >= requestStartedAt;

                if (
                  crossTabRefreshedWhileWaiting ||
                  (reason === 'proactive' && remainingMs !== null && remainingMs > PROACTIVE_REFRESH_LEAD_MS)
                ) {
                  this.authState = 'authenticated';
                  this.consecutiveRecoverableFailures = 0;
                  this.scheduleProactiveExpirationCheck();
                  return {
                    status: 'refreshed',
                    token: this.accessToken,
                    user: this.currentUser,
                    skippedNetwork: true,
                  };
                }
              }

              // 3. Perform server-managed refresh using HttpOnly paypulse_rt cookie + CSRF header
              //    with bounded HTTP request timeout (R3-04)
              return await this.executeRefreshNetworkCall(initialGeneration, options?.requestTimeoutMs);
            } finally {
              this.activeLockCount = Math.max(0, this.activeLockCount - 1);
            }
          },
          { timeoutMs: options?.lockTimeoutMs }
        );

        if (!lockResult.acquired) {
          // Bounded lock wait timed out: never spin infinitely or launch a competing refresh
          if (this.authGeneration !== initialGeneration) {
            return {
              status: 'invalid_session',
              httpStatus: 401,
              code: 'STALE_REFRESH_DISCARDED',
              message: 'Session state changed while waiting for refresh lock.',
            };
          }
          if (
            !forceRefresh &&
            this.accessToken &&
            !this.isTokenExpired(this.accessToken) &&
            this.lastCrossTabRefresh !== null &&
            this.lastCrossTabRefresh.timestamp >= requestStartedAt
          ) {
            return {
              status: 'refreshed',
              token: this.accessToken,
              user: this.currentUser,
              skippedNetwork: true,
            };
          }

          this.authState = 'temporarily_unavailable';
          this.consecutiveRecoverableFailures += 1;
          return {
            status: 'temporarily_unavailable',
            code: 'REFRESH_LOCK_TIMEOUT',
            message: 'Timed out waiting for another tab to finish refreshing the session.',
          };
        }

        return lockResult.value;
      } finally {
        this.inFlightRefreshPromise = null;
        this.flushPendingRedirectIfNeeded();
      }
    })();

    return this.inFlightRefreshPromise;
  }

  private async executeRefreshNetworkCall(
    capturedGeneration: number,
    requestTimeoutMs?: number
  ): Promise<RefreshOutcome> {
    const effectiveTimeoutMs =
      typeof requestTimeoutMs === 'number' && requestTimeoutMs > 0
        ? requestTimeoutMs
        : DEFAULT_REFRESH_REQUEST_TIMEOUT_MS;
    const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let requestTimedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    if (abortController) {
      timeoutId = setTimeout(() => {
        requestTimedOut = true;
        abortController.abort();
      }, effectiveTimeoutMs);
    }

    try {
      const csrfToken =
        typeof document !== 'undefined'
          ? extractCsrfCookieFromDocument(document.cookie)
          : null;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (csrfToken) {
        headers['X-CSRF-Token'] = csrfToken;
      }

      // A4-REV-01: Send active organization ID as an untrusted hint on in-session refreshes
      // so the server can preserve a still-authorized organization for multi-org users
      // (omitted on cold reload when currentUser is null).
      const activeOrgId = this.getActiveOrganizationId();
      const refreshBody = activeOrgId ? { organizationId: activeOrgId } : {};

      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(refreshBody),
        ...(abortController ? { signal: abortController.signal } : {}),
      });

      let data: any = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      // CRITICAL LOGOUT/REFRESH RACE GUARD:
      // If logout, cross-tab invalidation, or a newer login occurred while the fetch was in flight,
      // discard the stale response immediately. NEVER restore an authenticated session after logout.
      if (this.authGeneration !== capturedGeneration) {
        return {
          status: 'invalid_session',
          httpStatus: 401,
          code: 'STALE_REFRESH_DISCARDED',
          message: 'Discarded stale refresh response after session state changed.',
        };
      }

      // R3-04: Even if a late response resolved after the request timeout fired, never mutate session
      if (requestTimedOut) {
        this.authState = 'temporarily_unavailable';
        this.consecutiveRecoverableFailures += 1;
        this.dispatchAuthChangeEvent();
        return {
          status: 'temporarily_unavailable',
          code: 'REFRESH_REQUEST_TIMEOUT',
          message: 'Authentication refresh request timed out. Please try again.',
        };
      }

      if (response.ok) {
        if (!data?.token || typeof data.token !== 'string') {
          this.authState = 'temporarily_unavailable';
          this.consecutiveRecoverableFailures += 1;
          return {
            status: 'temporarily_unavailable',
            httpStatus: response.status,
            code: 'INVALID_REFRESH_PAYLOAD',
            message: 'Authentication service returned an incomplete session response.',
          };
        }

        // Store refreshed access token strictly in JavaScript memory (NEVER localStorage/sessionStorage)
        this.accessToken = data.token;
        if (data.user) {
          this.currentUser = data.user;
        }
        this.authState = 'authenticated';
        this.bootstrapped = true;
        this.consecutiveRecoverableFailures = 0;
        this.sessionEpoch += 1;

        // Broadcast strictly non-secret refresh coordination metadata to sibling tabs
        this.syncBus.broadcast({
          type: 'SESSION_REFRESHED',
          userId: this.currentUser?.userId || this.currentUser?.id,
          tenantId: this.currentUser?.tenantId,
          tokenExpiresAt: this.getTokenExpirationTimestamp(data.token),
          sessionEpoch: this.sessionEpoch,
        });

        this.scheduleProactiveExpirationCheck();
        this.dispatchAuthChangeEvent();

        return { status: 'refreshed', token: data.token, user: this.currentUser };
      }

      // Confirmed invalid/revoked session -> clear in-memory state and notify sibling tabs
      if (response.status === 401) {
        const previousUser = this.currentUser;
        this.authGeneration += 1;
        this.clearTimers();
        this.accessToken = null;
        this.currentUser = null;
        this.authState = 'unauthenticated';
        this.consecutiveRecoverableFailures = 0;
        purgeLegacyWebStorageAuthArtifacts();
        this.dispatchAuthChangeEvent();

        if (!this.isProcessingExpiration) {
          this.syncBus.broadcast({
            type: 'SESSION_INVALIDATED',
            userId: previousUser?.userId || previousUser?.id,
            tenantId: previousUser?.tenantId,
            reason: typeof data?.code === 'string' ? data.code : 'REFRESH_FAILED',
          });
        }

        return {
          status: 'invalid_session',
          httpStatus: 401,
          code: typeof data?.code === 'string' ? data.code : 'REFRESH_FAILED',
          message:
            typeof data?.error === 'string' && data.error.trim()
              ? data.error.trim()
              : DEFAULT_TIMEOUT_MESSAGE,
        };
      }

      // Recoverable upstream/application failures (408, 429, 500, 503, 5xx) or policy errors (403):
      // Preserve in-memory session state and do NOT force logout or cross-tab invalidation.
      this.authState = 'temporarily_unavailable';
      this.consecutiveRecoverableFailures += 1;
      this.dispatchAuthChangeEvent();
      return {
        status: 'temporarily_unavailable',
        httpStatus: response.status,
        code: typeof data?.code === 'string' ? data.code : 'AUTH_SERVICE_UNAVAILABLE',
        message:
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : 'Authentication service is temporarily unavailable. Please try again.',
      };
    } catch {
      if (this.authGeneration !== capturedGeneration) {
        return {
          status: 'invalid_session',
          httpStatus: 401,
          code: 'STALE_REFRESH_DISCARDED',
          message: 'Discarded failed refresh after session state changed.',
        };
      }

      // R3-04: Distinguish refresh HTTP request timeout from generic network failure
      this.authState = 'temporarily_unavailable';
      this.consecutiveRecoverableFailures += 1;
      this.dispatchAuthChangeEvent();
      if (requestTimedOut) {
        return {
          status: 'temporarily_unavailable',
          code: 'REFRESH_REQUEST_TIMEOUT',
          message: 'Authentication refresh request timed out. Please try again.',
        };
      }
      return {
        status: 'temporarily_unavailable',
        code: 'NETWORK_ERROR',
        message: 'Unable to reach authentication service. Please check your connection and try again.',
      };
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    }
  }

  /**
   * Single-flight token refresh mutex (backward-compatible wrapper).
   */
  public async refreshToken(): Promise<{ token: string; user: any } | null> {
    const outcome = await this.refreshSessionDetailed();
    if (outcome.status === 'refreshed') {
      return { token: outcome.token, user: outcome.user };
    }
    return null;
  }

  /**
   * P5.6A.4 Cookie-Backed Organization Switching:
   * - Serialized behind the SAME shared Web Lock (`paypulse-auth-refresh-lock`) as refresh and logout
   *   so refresh-cookie rotation, logout, and org switching can never race.
   * - Tracks `activeLockCount` to preserve R4 deferred navigation while holding the lock.
   * - Reads `paypulse_csrf` and `this.accessToken` strictly AFTER acquiring the lock.
   * - Sends `POST /api/auth/switch-organization` with `credentials: 'include'`, `Authorization: Bearer`,
   *   and `X-CSRF-Token` (bounded by `requestTimeoutMs`).
   * - Never mutates in-memory organization state before server `200 OK` and strict DTO validation.
   * - Enforces `authGeneration`, `lastLogoutAt`, and monotonic `switchSequence` guards so logout
   *   always wins and out-of-order / superseded responses are discarded.
   * - Broadcasts strictly non-secret `ORGANIZATION_SWITCHED` coordination metadata to sibling tabs.
   */
  public async switchOrganization<TUser = any>(
    targetOrgId: string,
    options?: SwitchOrganizationOptions
  ): Promise<SwitchOrganizationSuccessResult<TUser>> {
    const normalizedOrgId = typeof targetOrgId === 'string' ? targetOrgId.trim() : '';
    if (!normalizedOrgId) {
      throw Object.assign(new Error('Organization ID is required to switch organizations.'), {
        code: 'ORGANIZATION_CONTEXT_REQUIRED',
        status: 400,
      });
    }

    if (this.inFlightSwitchPromise && !options?.allowSupersede) {
      throw Object.assign(new Error('An organization switch is already in progress.'), {
        code: 'SWITCH_IN_PROGRESS',
        status: 409,
      });
    }

    if (this.inFlightSwitchAbortController && options?.allowSupersede) {
      try {
        this.inFlightSwitchAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      this.inFlightSwitchAbortController = null;
    }

    if (this.lastLogoutAt !== null || (!this.currentUser && !this.accessToken)) {
      throw Object.assign(new Error('Your session is no longer active. Please sign in again.'), {
        code: 'UNAUTHORIZED',
        status: 401,
      });
    }

    const requestSeq = ++this.switchSequence;
    const effectiveRequestTimeoutMs =
      typeof options?.requestTimeoutMs === 'number' && options.requestTimeoutMs > 0
        ? options.requestTimeoutMs
        : DEFAULT_REFRESH_REQUEST_TIMEOUT_MS;
    const shouldBroadcast = options?.broadcast !== false;

    this.isSwitchingOrg = true;
    this.dispatchAuthChangeEvent();

    let switchPromise: Promise<SwitchOrganizationSuccessResult<TUser>> | null = null;
    switchPromise = (async (): Promise<SwitchOrganizationSuccessResult<TUser>> => {
      try {
        const lockResult = await this.lockCoordinator.withRefreshLock(
          async (): Promise<SwitchOrganizationSuccessResult<TUser>> => {
            this.activeLockCount += 1;
            const abortController =
              typeof AbortController !== 'undefined' ? new AbortController() : null;
            if (abortController) {
              this.inFlightSwitchAbortController = abortController;
            }
            let requestTimedOut = false;
            let timeoutId: ReturnType<typeof setTimeout> | null = null;

            if (abortController) {
              timeoutId = setTimeout(() => {
                requestTimedOut = true;
                abortController.abort();
              }, effectiveRequestTimeoutMs);
            }

            try {
              // 1. Recheck after lock acquisition: logout or newer switch must win
              if (this.lastLogoutAt !== null) {
                throw Object.assign(new Error('Session was logged out; organization switch cancelled.'), {
                  code: 'STALE_SWITCH_DISCARDED',
                  status: 401,
                });
              }
              if (requestSeq !== this.switchSequence) {
                throw Object.assign(new Error('Organization switch was superseded by a newer request.'), {
                  code: 'SWITCH_SUPERSEDED',
                  status: 409,
                });
              }

              let activeToken = this.accessToken;
              let previousUser = this.currentUser;
              if (!activeToken || !previousUser) {
                throw Object.assign(new Error('Your session is no longer active. Please sign in again.'), {
                  code: 'UNAUTHORIZED',
                  status: 401,
                });
              }

              // A4-REV-02: Single-flight in-lock refresh helper (reuses existing refresh network call
              // inside the ALREADY-HELD paypulse-auth-refresh-lock — zero recursive lock acquisition).
              const recoverExpiredTokenInLock = async (): Promise<string> => {
                const refreshGen = this.authGeneration;
                const refreshOutcome = await this.executeRefreshNetworkCall(
                  refreshGen,
                  effectiveRequestTimeoutMs
                );

                // Logout or superseding switch ALWAYS wins after async refresh
                if (this.lastLogoutAt !== null) {
                  throw Object.assign(new Error('Session was logged out; organization switch cancelled.'), {
                    code: 'STALE_SWITCH_DISCARDED',
                    status: 401,
                  });
                }
                if (requestSeq !== this.switchSequence) {
                  throw Object.assign(new Error('Organization switch was superseded by a newer request.'), {
                    code: 'SWITCH_SUPERSEDED',
                    status: 409,
                  });
                }

                if (refreshOutcome.status === 'refreshed') {
                  if (this.currentUser) {
                    previousUser = this.currentUser;
                  }
                  return refreshOutcome.token;
                }

                if (refreshOutcome.status === 'invalid_session') {
                  if (refreshOutcome.code !== 'STALE_REFRESH_DISCARDED') {
                    this.handleSessionExpired(
                      'Session invalidated during organization switch recovery',
                      refreshOutcome.message
                    );
                  }
                  throw Object.assign(new Error(refreshOutcome.message), {
                    status: refreshOutcome.httpStatus || 401,
                    code: refreshOutcome.code || 'REFRESH_FAILED',
                  });
                }

                // Recoverable upstream/network failure: preserve existing valid org without logout
                throw Object.assign(new Error(refreshOutcome.message), {
                  status: refreshOutcome.httpStatus || 503,
                  code: refreshOutcome.code || 'AUTH_SERVICE_UNAVAILABLE',
                });
              };

              let didRefreshInSwitch = false;
              if (this.isTokenExpired(activeToken)) {
                activeToken = await recoverExpiredTokenInLock();
                didRefreshInSwitch = true;
              }

              const executeSwitchRequest = async (bearerToken: string) => {
                const csrfToken =
                  typeof document !== 'undefined'
                    ? extractCsrfCookieFromDocument(document.cookie)
                    : null;

                const headers: Record<string, string> = {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${bearerToken}`,
                };
                if (csrfToken) {
                  headers['X-CSRF-Token'] = csrfToken;
                }

                const resp = await fetch('/api/auth/switch-organization', {
                  method: 'POST',
                  credentials: 'include',
                  headers,
                  body: JSON.stringify({ organizationId: normalizedOrgId }),
                  ...(abortController ? { signal: abortController.signal } : {}),
                });

                let parsedBody: any = null;
                try {
                  parsedBody = await resp.json();
                } catch {
                  parsedBody = null;
                }
                return { resp, parsedBody };
              };

              let capturedGeneration = this.authGeneration;
              let { resp: response, parsedBody: data } = await executeSwitchRequest(activeToken);

              // 2. Post-fetch race guards: logout, generation change, or newer switch supersedes this response
              if (this.lastLogoutAt !== null || this.authGeneration !== capturedGeneration) {
                throw Object.assign(
                  new Error('Discarded stale organization switch response after session state changed.'),
                  { code: 'STALE_SWITCH_DISCARDED', status: 401 }
                );
              }
              if (requestSeq !== this.switchSequence) {
                throw Object.assign(new Error('Organization switch was superseded by a newer request.'), {
                  code: 'SWITCH_SUPERSEDED',
                  status: 409,
                });
              }

              if (requestTimedOut) {
                throw Object.assign(
                  new Error('Organization switch request timed out. Your current organization remains active.'),
                  { code: 'SWITCH_REQUEST_TIMEOUT', status: 504 }
                );
              }

              // A4-REV-02: Single bounded refresh-and-retry ONLY for recoverable 401 token expiration
              // or stale auth_version (NEVER for 403 CSRF/Origin/membership denial or malformed JWT).
              const initialErrCode = typeof data?.code === 'string' ? data.code : '';
              const isRecoverable401 =
                response.status === 401 &&
                !didRefreshInSwitch &&
                (initialErrCode === 'SESSION_EXPIRED' ||
                  initialErrCode === 'AUTH_VERSION_STALE' ||
                  initialErrCode === 'AUTH_VERSION_MISSING');

              if (isRecoverable401) {
                activeToken = await recoverExpiredTokenInLock();
                didRefreshInSwitch = true;
                capturedGeneration = this.authGeneration;
                const retryResult = await executeSwitchRequest(activeToken);
                response = retryResult.resp;
                data = retryResult.parsedBody;

                if (this.lastLogoutAt !== null || this.authGeneration !== capturedGeneration) {
                  throw Object.assign(
                    new Error('Discarded stale organization switch response after session state changed.'),
                    { code: 'STALE_SWITCH_DISCARDED', status: 401 }
                  );
                }
                if (requestSeq !== this.switchSequence) {
                  throw Object.assign(new Error('Organization switch was superseded by a newer request.'), {
                    code: 'SWITCH_SUPERSEDED',
                    status: 409,
                  });
                }
                if (requestTimedOut) {
                  throw Object.assign(
                    new Error('Organization switch request timed out. Your current organization remains active.'),
                    { code: 'SWITCH_REQUEST_TIMEOUT', status: 504 }
                  );
                }
              }

              if (!response.ok) {
                const errCode = typeof data?.code === 'string' ? data.code : 'ORGANIZATION_SWITCH_FAILED';
                const errMessage =
                  (typeof data?.error === 'string' && data.error.trim()) ||
                  (typeof data?.message === 'string' && data.message.trim()) ||
                  'Unable to switch to the selected organization.';

                // If server confirmed session invalidation (401 REFRESH_FAILED / SESSION_EXPIRED / UNAUTHORIZED),
                // transition safely to unauthenticated recovery rather than keeping stale authorization state.
                if (
                  response.status === 401 &&
                  (errCode === 'REFRESH_FAILED' ||
                    errCode === 'SESSION_EXPIRED' ||
                    errCode === 'INVALID_SESSION_TOKEN' ||
                    errCode === 'UNAUTHORIZED')
                ) {
                  this.handleSessionExpired('Session invalidated during organization switch', errMessage);
                }

                throw Object.assign(new Error(errMessage), {
                  status: response.status,
                  code: errCode,
                });
              }

              // 3. Strict fail-closed validation of server response DTO
              const returnedToken = typeof data?.token === 'string' ? data.token.trim() : '';
              const returnedUser = data?.user;
              const returnedOrg = data?.organization;
              const returnedTenantId =
                typeof returnedUser?.tenantId === 'string' ? returnedUser.tenantId.trim() : '';

              if (
                data?.success !== true ||
                !returnedToken ||
                !returnedUser ||
                !returnedTenantId ||
                returnedTenantId !== normalizedOrgId ||
                (returnedOrg?.id && returnedOrg.id !== returnedTenantId)
              ) {
                throw Object.assign(
                  new Error('Received an invalid organization switch response from the server.'),
                  { status: 502, code: 'INVALID_SWITCH_RESPONSE' }
                );
              }

              // 4. Atomically commit authoritative organization context in memory
              const nextIsTenantAdmin = Boolean(returnedUser.isTenantAdmin ?? returnedUser.isOrganizationAdmin);
              const nextUser = {
                ...previousUser,
                userId:
                  typeof returnedUser.userId === 'string' && returnedUser.userId
                    ? returnedUser.userId
                    : previousUser.userId,
                tenantId: returnedTenantId,
                organizationId: returnedTenantId,
                tenantName:
                  typeof returnedUser.tenantName === 'string' && returnedUser.tenantName.trim()
                    ? returnedUser.tenantName.trim()
                    : typeof returnedOrg?.name === 'string' && returnedOrg.name.trim()
                      ? returnedOrg.name.trim()
                      : previousUser.tenantName,
                tenantCode:
                  typeof returnedUser.tenantCode === 'string' && returnedUser.tenantCode.trim()
                    ? returnedUser.tenantCode.trim()
                    : typeof returnedOrg?.code === 'string' && returnedOrg.code.trim()
                      ? returnedOrg.code.trim()
                      : previousUser.tenantCode,
                departmentId:
                  returnedUser.departmentId !== undefined ? returnedUser.departmentId : null,
                departmentName:
                  typeof returnedUser.departmentName === 'string' ? returnedUser.departmentName : '',
                isOrganizationOwner: Boolean(returnedUser.isOrganizationOwner),
                isOrganizationAdmin: nextIsTenantAdmin,
                isTenantAdmin: nextIsTenantAdmin,
                isSuperAdmin:
                  typeof returnedUser.isSuperAdmin === 'boolean'
                    ? returnedUser.isSuperAdmin
                    : Boolean(previousUser.isSuperAdmin),
                requiresOrganizationSelection: false,
                ...(Array.isArray(returnedUser.organizations)
                  ? { organizations: returnedUser.organizations }
                  : {}),
                effectivePermissions: Array.isArray(returnedUser.effectivePermissions)
                  ? returnedUser.effectivePermissions
                  : [],
                token: returnedToken,
              };

              this.authGeneration += 1;
              this.sessionEpoch += 1;
              this.organizationEpoch += 1;
              this.lastLogoutAt = null;
              this.pendingRedirectUrl = null;
              this.accessToken = returnedToken;
              this.currentUser = nextUser;
              this.authState = 'authenticated';
              this.bootstrapped = true;
              this.bootstrapping = false;
              this.consecutiveRecoverableFailures = 0;

              this.scheduleProactiveExpirationCheck();
              this.dispatchAuthChangeEvent();

              if (shouldBroadcast) {
                this.syncBus.broadcast({
                  type: 'ORGANIZATION_SWITCHED',
                  userId: nextUser.userId,
                  tenantId: returnedTenantId,
                  tokenExpiresAt: this.getTokenExpirationTimestamp(returnedToken),
                  sessionEpoch: this.sessionEpoch,
                });
              }

              return {
                token: returnedToken,
                user: nextUser as TUser,
                organization: {
                  id: returnedTenantId,
                  name: nextUser.tenantName,
                  code: nextUser.tenantCode,
                  slug: returnedOrg?.slug,
                  status: returnedOrg?.status || 'Active',
                  isActive: returnedOrg?.isActive !== false,
                },
              };
            } catch (err: any) {
              if (err?.code) {
                throw err;
              }
              if (requestTimedOut) {
                throw Object.assign(
                  new Error('Organization switch request timed out. Your current organization remains active.'),
                  { code: 'SWITCH_REQUEST_TIMEOUT', status: 504 }
                );
              }
              if (requestSeq !== this.switchSequence) {
                throw Object.assign(new Error('Organization switch was superseded by a newer request.'), {
                  code: 'SWITCH_SUPERSEDED',
                  status: 409,
                });
              }
              throw Object.assign(
                new Error('Unable to reach authentication service to switch organizations. Your current organization remains active.'),
                { code: 'NETWORK_ERROR', status: 503 }
              );
            } finally {
              if (timeoutId !== null) {
                clearTimeout(timeoutId);
                timeoutId = null;
              }
              if (this.inFlightSwitchAbortController === abortController) {
                this.inFlightSwitchAbortController = null;
              }
              this.activeLockCount = Math.max(0, this.activeLockCount - 1);
            }
          },
          { timeoutMs: options?.lockTimeoutMs }
        );

        if (!lockResult.acquired) {
          throw Object.assign(
            new Error('Timed out waiting for another session operation before switching organizations.'),
            { code: 'SWITCH_LOCK_TIMEOUT', status: 503 }
          );
        }

        return lockResult.value;
      } finally {
        if (this.inFlightSwitchPromise === switchPromise) {
          this.inFlightSwitchPromise = null;
        }
        if (requestSeq === this.switchSequence) {
          this.isSwitchingOrg = false;
          this.dispatchAuthChangeEvent();
        }
        this.flushPendingRedirectIfNeeded();
      }
    })();

    this.inFlightSwitchPromise = switchPromise;
    return switchPromise;
  }

  /**
   * R2-03 + A2-01 + A2-04 + R3-01: Unified single-flight frontend logout lifecycle integrated with `POST /api/auth/logout`.
   * - Immediately increments `authGeneration`, clears in-memory state, and broadcasts `LOGOUT` so no
   *   in-flight refresh (in this tab or sibling tabs) can restore in-memory authentication.
   * - Serializes `POST /api/auth/logout` through the SAME shared Web Lock (`paypulse-auth-refresh-lock`)
   *   used by refresh so any in-flight `POST /api/auth/refresh` response (`Set-Cookie: paypulse_rt=RT_2`)
   *   settles strictly BEFORE `POST /api/auth/logout` clears `paypulse_rt` and `paypulse_csrf`.
   * - Reads `paypulse_csrf` AFTER acquiring the lock so any CSRF rotation from a preceding refresh is honored.
   * - Never falsely claims backend cookie was cleared on lock timeout, HTTP failure, or network failure.
   */
  public async logout(options?: {
    intentional?: boolean;
    reason?: string;
    lockTimeoutMs?: number;
    requestTimeoutMs?: number;
  }): Promise<LogoutResult> {
    if (this.inFlightLogoutPromise) {
      return this.inFlightLogoutPromise;
    }

    const intentional = options?.intentional ?? true;
    const reason = options?.reason;
    const effectiveRequestTimeoutMs =
      typeof options?.requestTimeoutMs === 'number' && options.requestTimeoutMs > 0
        ? options.requestTimeoutMs
        : DEFAULT_REFRESH_REQUEST_TIMEOUT_MS;

    // P5.6A.3: Capture current in-memory Bearer access token strictly inside this local closure
    // BEFORE clearing in-memory state so POST /api/auth/logout can revoke the current upstream
    // Supabase session (`scope = 'local'`) while local state is already invalidated.
    const logoutBearerToken = this.accessToken;

    // Immediately invalidate generation, clear in-memory credentials, and notify sibling tabs
    // before awaiting the shared lock so any in-flight or waiting refresh in this tab or
    // sibling tabs immediately marks itself stale.
    this.authGeneration += 1;
    this.organizationEpoch += 1;
    this.lastLogoutAt = Date.now();
    this.clearTimers();
    this.accessToken = null;
    this.currentUser = null;
    this.authState = 'unauthenticated';
    this.bootstrapped = true;
    this.bootstrapping = false;
    this.consecutiveRecoverableFailures = 0;
    purgeLegacyWebStorageAuthArtifacts();

    let notifiedLogoutEarly = false;
    if (typeof window !== 'undefined' && !reason) {
      this.notifyLogout(intentional);
      this.dispatchAuthChangeEvent();
      notifiedLogoutEarly = true;
    }

    this.inFlightLogoutPromise = (async (): Promise<LogoutResult> => {
      let backendCookieCleared = false;
      let upstreamSessionRevoked = false;
      let revocationStatus = 'unconfirmed';
      let networkError = false;
      let message = 'Local authentication state cleared.';

      try {
        // R3-01 + R4-01: Serialize POST /api/auth/logout behind the same shared Web Lock as refresh
        const lockResult = await this.lockCoordinator.withRefreshLock(
          async () => {
            this.activeLockCount += 1;
            const abortController =
              typeof AbortController !== 'undefined' ? new AbortController() : null;
            let requestTimedOut = false;
            let timeoutId: ReturnType<typeof setTimeout> | null = null;

            if (abortController) {
              timeoutId = setTimeout(() => {
                requestTimedOut = true;
                abortController.abort();
              }, effectiveRequestTimeoutMs);
            }

            try {
              // Read CSRF cookie AFTER acquiring lock in case a preceding refresh rotated paypulse_csrf
              const csrfToken =
                typeof document !== 'undefined'
                  ? extractCsrfCookieFromDocument(document.cookie)
                  : null;

              const headers: Record<string, string> = {
                'Content-Type': 'application/json',
              };
              if (csrfToken) {
                headers['X-CSRF-Token'] = csrfToken;
              }
              if (logoutBearerToken) {
                headers['Authorization'] = `Bearer ${logoutBearerToken}`;
              }

              const response = await fetch('/api/auth/logout', {
                method: 'POST',
                credentials: 'include',
                headers,
                body: JSON.stringify({}),
                ...(abortController ? { signal: abortController.signal } : {}),
              });

              let data: any = null;
              try {
                data = await response.json();
              } catch {
                data = null;
              }

              if (requestTimedOut) {
                backendCookieCleared = false;
                upstreamSessionRevoked = false;
                revocationStatus = 'provider_timeout';
                networkError = true;
                message =
                  'Local authentication state cleared, but the logout request timed out; server cookie clearance could not be confirmed.';
                return;
              }

              if (response.ok) {
                backendCookieCleared = Boolean(
                  data?.applicationLogout?.cookiesCleared ?? data?.localSessionCleared
                );
                upstreamSessionRevoked = Boolean(
                  data?.upstreamRevocation?.confirmed ?? data?.upstreamSessionRevoked
                );
                revocationStatus =
                  typeof data?.upstreamRevocation?.status === 'string'
                    ? data.upstreamRevocation.status
                    : typeof data?.revocationStatus === 'string'
                      ? data.revocationStatus
                      : 'unconfirmed';
                message =
                  typeof data?.message === 'string' && data.message.trim()
                    ? data.message.trim()
                    : upstreamSessionRevoked
                      ? 'Local session cleared and upstream Supabase session revoked.'
                      : 'Local session cookies cleared, but upstream session revocation could not be confirmed.';
              } else {
                backendCookieCleared = false;
                upstreamSessionRevoked = false;
                revocationStatus = 'unconfirmed';
                message =
                  'Local authentication state cleared, but the server could not confirm clearing the session cookie.';
              }
            } catch {
              backendCookieCleared = false;
              upstreamSessionRevoked = false;
              networkError = true;
              message = requestTimedOut
                ? 'Local authentication state cleared, but the logout request timed out; server cookie clearance could not be confirmed.'
                : 'Local authentication state cleared, but the logout request failed due to a network error; server cookie clearance could not be confirmed.';
            } finally {
              if (timeoutId !== null) {
                clearTimeout(timeoutId);
                timeoutId = null;
              }
              this.activeLockCount = Math.max(0, this.activeLockCount - 1);
            }
          },
          { timeoutMs: options?.lockTimeoutMs }
        );

        if (!lockResult.acquired) {
          backendCookieCleared = false;
          upstreamSessionRevoked = false;
          networkError = true;
          message =
            'Local authentication state cleared, but logout timed out waiting for an in-flight session operation; server cookie clearance could not be confirmed.';
        }
      } catch {
        backendCookieCleared = false;
        upstreamSessionRevoked = false;
        networkError = true;
        message =
          'Local authentication state cleared, but an error occurred coordinating logout; server cookie clearance could not be confirmed.';
      } finally {
        this.clearTimers();
        this.accessToken = null;
        this.currentUser = null;
        this.authState = 'unauthenticated';
        this.consecutiveRecoverableFailures = 0;
        purgeLegacyWebStorageAuthArtifacts();

        if (typeof window !== 'undefined') {
          if (reason) {
            this.handleSessionExpired(reason, reason);
          } else if (!notifiedLogoutEarly) {
            this.notifyLogout(intentional);
            this.dispatchAuthChangeEvent();
          }
        }

        this.inFlightLogoutPromise = null;
        this.flushPendingRedirectIfNeeded();
      }

      return {
        localSessionCleared: true,
        backendCookieCleared,
        upstreamSessionRevoked,
        revocationStatus,
        ...(networkError ? { networkError: true } : {}),
        message,
      };
    })();

    return this.inFlightLogoutPromise;
  }

  /**
   * Centralized session expiration workflow:
   * 1. Guards against duplicate/concurrent execution.
   * 2. Flushes active form drafts synchronously.
   * 3. Captures current route for the tab.
   * 4. Clears in-memory credentials and increments `authGeneration`.
   * 5. Broadcasts non-secret expiration event to other tabs (unless suppressed for remote events).
   * 6. Smoothly redirects to /login without redirect loops.
   */
  public handleSessionExpired(
    reason: string = 'Session Expired',
    customMessage: string = DEFAULT_TIMEOUT_MESSAGE,
    options?: { broadcast?: boolean }
  ): void {
    if (this.isProcessingExpiration) {
      return;
    }
    this.isProcessingExpiration = true;

    const shouldBroadcast = options?.broadcast ?? true;
    const currentUser = this.currentUser;

    // Immediately invalidate in-memory credentials and generation
    this.authGeneration += 1;
    this.lastLogoutAt = Date.now();
    this.clearTimers();
    this.accessToken = null;
    this.currentUser = null;
    this.authState = 'unauthenticated';
    this.bootstrapped = true;
    this.bootstrapping = false;
    this.consecutiveRecoverableFailures = 0;

    if (typeof window === 'undefined') {
      this.isProcessingExpiration = false;
      return;
    }

    try {
      const tabId = getTabId();

      // 1. Flush any active form draft savers immediately
      draftManager.flushAllActiveSavers();

      // 2. Capture the current tab's destination route
      saveCurrentRoute({
        tabId,
        userId: currentUser?.userId || currentUser?.id,
        tenantId: currentUser?.tenantId,
        reason,
      });

      // 3. Defensively purge any legacy storage keys and record non-secret timeout message
      purgeLegacyWebStorageAuthArtifacts();
      try {
        sessionStorage.setItem(SESSION_TIMEOUT_KEY, customMessage);
      } catch {
        // Ignore quota/permission errors
      }

      // 4. Broadcast non-secret expiration to sibling tabs (skipped when reacting to remote event)
      if (shouldBroadcast) {
        this.syncBus.broadcast({
          type: 'SESSION_EXPIRED',
          reason,
          userId: currentUser?.userId || currentUser?.id,
          tenantId: currentUser?.tenantId,
        });
      }

      // 5. Notify reactive hooks in this window
      this.dispatchAuthChangeEvent();

      // 6. Navigate to /login without creating redirect loops or unloading while holding Web Lock (R4-01)
      const currentPath = window.location.pathname;
      if (currentPath !== '/login') {
        const searchParams = new URLSearchParams(window.location.search);
        searchParams.set('timeout', 'true');
        this.navigateToLoginWhenSafe(`/login?${searchParams.toString()}`);
      }
    } finally {
      setTimeout(() => {
        this.isProcessingExpiration = false;
      }, 1000);
    }
  }

  /**
   * Handles validated incoming cross-tab authentication events from BroadcastChannel.
   * NEVER rebroadcasts received events (prevents echo loops).
   * NEVER receives or applies tokens from BroadcastChannel messages.
   */
  private handleCrossTabEvent(event: AuthSyncEvent): void {
    const tabId = getTabId();

    switch (event.type) {
      case 'SESSION_EXPIRED':
      case 'SESSION_INVALIDATED': {
        // Another tab detected confirmed session invalidation/expiration
        this.authGeneration += 1;
        this.clearTimers();
        const previousUser = this.currentUser;
        this.accessToken = null;
        this.currentUser = null;
        this.authState = 'unauthenticated';
        this.consecutiveRecoverableFailures = 0;
        purgeLegacyWebStorageAuthArtifacts();

        draftManager.flushAllActiveSavers();
        saveCurrentRoute({
          tabId,
          userId: previousUser?.userId || previousUser?.id,
          tenantId: previousUser?.tenantId,
          reason: event.reason || 'cross_tab_expiration',
        });

        this.dispatchAuthChangeEvent();
        this.navigateToLoginWhenSafe('/login?timeout=true');
        break;
      }

      case 'LOGOUT': {
        // Another tab logged out: immediately invalidate in-memory state & generation (no rebroadcast!)
        // R4-01/R4-02: Defer hard document navigation if this tab currently holds the shared Web Lock
        // so Chromium does not prematurely release paypulse-auth-refresh-lock while an HTTP op is in flight.
        this.authGeneration += 1;
        this.lastLogoutAt = Date.now();
        this.clearTimers();
        this.accessToken = null;
        this.currentUser = null;
        this.authState = 'unauthenticated';
        this.consecutiveRecoverableFailures = 0;
        purgeLegacyWebStorageAuthArtifacts();

        if (event.intentional) {
          clearSavedRoute(tabId);
        }

        this.dispatchAuthChangeEvent();
        this.navigateToLoginWhenSafe('/login');
        break;
      }

      case 'ORGANIZATION_SWITCHED': {
        // P5.6A.4: Treat cross-tab organization switch notification strictly as a non-secret
        // revalidation signal — NEVER as proof of authorization.
        this.lastCrossTabRefresh = {
          timestamp: event.timestamp,
          tokenExpiresAt: event.tokenExpiresAt,
          userId: event.userId,
          tenantId: event.tenantId,
          sessionEpoch: event.sessionEpoch,
        };

        const currentUserId = this.currentUser?.userId || this.currentUser?.id;
        const currentTenantId = this.currentUser?.tenantId || this.currentUser?.organizationId;

        if (event.userId && currentUserId && event.userId !== currentUserId) {
          // Different user authenticated in another tab
          this.authGeneration += 1;
          this.organizationEpoch += 1;
          this.clearTimers();
          this.accessToken = null;
          this.currentUser = null;
          draftManager.clearTabDrafts(tabId);
          clearSavedRoute(tabId);
          this.dispatchAuthChangeEvent();
          void this.refreshSessionDetailed({ reason: 'cross_tab_sync', forceRefresh: true });
          break;
        }

        if (!this.accessToken || !this.currentUser) {
          // Unauthenticated sibling tab: recover session via server-managed refresh
          void this.refreshSessionDetailed({ reason: 'cross_tab_sync', forceRefresh: true });
          break;
        }

        if (event.tenantId && currentTenantId !== event.tenantId) {
          // A4-REV-04: Avoid preemptive epoch churn on implausible broadcasts when the tab
          // already knows its authorized organizations list (never trusts broadcast as auth proof;
          // still requires full server confirmation via POST /api/auth/switch-organization).
          const knownOrgs = Array.isArray(this.currentUser?.organizations)
            ? (this.currentUser.organizations as Array<{ id?: string }>)
            : null;
          if (
            !this.currentUser?.isSuperAdmin &&
            knownOrgs &&
            knownOrgs.length > 0 &&
            !knownOrgs.some((o) => o?.id === event.tenantId)
          ) {
            break;
          }
          void this.switchOrganization(event.tenantId, {
            broadcast: false,
            allowSupersede: true,
            isCrossTabRevalidation: true,
          }).catch(() => {
            // Server rejected spoofed/unauthorized org or transient error occurred;
            // never mutate active organization without server confirmation.
          });
        }
        break;
      }

      case 'LOGIN_SUCCESS':
      case 'SESSION_CHANGED': {
        this.lastLogoutAt = null;
        this.lastCrossTabRefresh = {
          timestamp: event.timestamp,
          tokenExpiresAt: event.tokenExpiresAt,
          userId: event.userId,
          tenantId: event.tenantId,
          sessionEpoch: event.sessionEpoch,
        };

        this.dispatchAuthChangeEvent();

        // Recover our own in-memory access token via server-managed refresh when unauthenticated
        // or when on /login (tokens are NEVER broadcast across tabs).
        const currentUserId = this.currentUser?.userId || this.currentUser?.id;
        const currentTenantId = this.currentUser?.tenantId;
        const identityOrTenantChanged =
          (event.userId && currentUserId && event.userId !== currentUserId) ||
          (event.tenantId && currentTenantId && event.tenantId !== currentTenantId);

        if (!this.accessToken || identityOrTenantChanged) {
          void this.refreshSessionDetailed({ reason: 'cross_tab_sync', forceRefresh: true }).then(
            (outcome) => {
              if (
                outcome.status === 'refreshed' &&
                typeof window !== 'undefined' &&
                window.location.pathname === '/login'
              ) {
                const restoredRoute = resolvePostLoginRedirect(
                  event.userId || outcome.user?.userId,
                  event.tenantId || outcome.user?.tenantId,
                  tabId
                );
                window.location.href = restoredRoute;
              }
            }
          );
        }
        break;
      }

      case 'ACCOUNT_CHANGED': {
        // Authenticated user identity changed in another tab
        this.authGeneration += 1;
        this.clearTimers();
        this.accessToken = null;
        this.currentUser = null;
        draftManager.clearTabDrafts(tabId);
        clearSavedRoute(tabId);
        this.dispatchAuthChangeEvent();
        void this.refreshSessionDetailed({ reason: 'cross_tab_sync', forceRefresh: true });
        break;
      }

      case 'SESSION_REFRESHED': {
        // Record strictly non-secret refresh metadata so this tab avoids redundant refresh
        this.lastCrossTabRefresh = {
          timestamp: event.timestamp,
          tokenExpiresAt: event.tokenExpiresAt,
          userId: event.userId,
          tenantId: event.tenantId,
          sessionEpoch: event.sessionEpoch,
        };

        const currentUserId = this.currentUser?.userId || this.currentUser?.id;
        if (currentUserId && event.userId && currentUserId !== event.userId) {
          // Different user authenticated in another tab
          draftManager.clearTabDrafts(tabId);
          clearSavedRoute(tabId);
          void this.refreshSessionDetailed({ reason: 'cross_tab_sync', forceRefresh: true });
          return;
        }

        this.dispatchAuthChangeEvent();
        this.scheduleProactiveExpirationCheck();
        break;
      }
    }
  }

  /**
   * R3-02: Determines whether another tab recently refreshed the shared session with a fresher
   * token expiry, so this tab should defer its proactive refresh rather than firing 100ms later.
   * Rejects stale or out-of-window notifications so recovery is never suppressed indefinitely.
   */
  private hasRecentCrossTabRefresh(token: string): boolean {
    if (!this.lastCrossTabRefresh) return false;
    const now = Date.now();
    const ageMs = now - this.lastCrossTabRefresh.timestamp;
    if (ageMs < -MAX_CLOCK_SKEW_MS || ageMs >= PROACTIVE_REFRESH_LEAD_MS) {
      return false;
    }
    const localExpiresAt = this.getTokenExpirationTimestamp(token);
    if (
      typeof this.lastCrossTabRefresh.tokenExpiresAt === 'number' &&
      typeof localExpiresAt === 'number' &&
      this.lastCrossTabRefresh.tokenExpiresAt <= localExpiresAt
    ) {
      return false;
    }
    return true;
  }

  /**
   * Schedules proactive refresh timers based on the in-memory access token's `exp`.
   * - Single authoritative timer owner (duplicate timers in useAuth removed per R2-QUAL-02).
   * - Bounded recoverable retry backoff (max 3 retries, 5s -> 10s -> 20s, capped at 30s).
   * - R3-02: When another tab recently refreshed the shared session and this tab still holds a valid
   *   unexpired token within the 30s lead window, defers the proactive timer until shortly before
   *   this tab's own token expires (`remainingMs - TOKEN_EXPIRY_SKEW_MS`) instead of firing in 100ms.
   * - When Web Locks is unavailable, hidden tabs defer proactive refresh to avoid racing visible tabs.
   */
  public scheduleProactiveExpirationCheck(): void {
    this.clearTimers();

    const token = this.accessToken;
    if (!token) return;

    if (this.isTokenExpired(token)) {
      if (this.authState !== 'temporarily_unavailable') {
        void this.refreshSessionDetailed({ reason: 'proactive' }).then((outcome) => {
          if (outcome.status === 'invalid_session' && outcome.code !== 'STALE_REFRESH_DISCARDED') {
            this.handleSessionExpired('Token already expired on evaluation', outcome.message);
          }
        });
      }
      return;
    }

    const remainingMs = this.getTokenRemainingTime(token);
    if (remainingMs !== null && remainingMs > 0) {
      let delayMs = Math.max(100, remainingMs - PROACTIVE_REFRESH_LEAD_MS);
      if (remainingMs <= PROACTIVE_REFRESH_LEAD_MS && this.hasRecentCrossTabRefresh(token)) {
        delayMs = Math.max(1_000, remainingMs - TOKEN_EXPIRY_SKEW_MS);
      }

      this.proactiveTimer = setTimeout(() => {
        void this.runProactiveRefreshAttempt();
      }, delayMs);
    }

    // Interval guard every 30s (skips forced expiration when service is temporarily unavailable)
    this.intervalCheckTimer = setInterval(() => {
      if (this.authState === 'temporarily_unavailable') {
        return;
      }
      const activeToken = this.accessToken;
      if (activeToken && this.isTokenExpired(activeToken)) {
        void this.refreshSessionDetailed({ reason: 'proactive' }).then((outcome) => {
          if (outcome.status === 'invalid_session' && outcome.code !== 'STALE_REFRESH_DISCARDED') {
            this.handleSessionExpired('Token expired during interval check', outcome.message);
          }
        });
      }
    }, 30_000);
  }

  private async runProactiveRefreshAttempt(): Promise<void> {
    if (!this.accessToken) return;

    // A2-06 graceful degradation: if Web Locks is unavailable, hidden tabs defer proactive refresh
    // until they become visible so they do not race the active visible tab.
    if (
      !isWebLocksSupported() &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      return;
    }

    const outcome = await this.refreshSessionDetailed({ reason: 'proactive' });
    if (outcome.status === 'invalid_session' && outcome.code !== 'STALE_REFRESH_DISCARDED') {
      this.handleSessionExpired('Token reached expiration without valid session', outcome.message);
      return;
    }

    if (
      outcome.status === 'temporarily_unavailable' &&
      this.consecutiveRecoverableFailures > 0 &&
      this.consecutiveRecoverableFailures <= MAX_PROACTIVE_RECOVERABLE_RETRIES
    ) {
      // R2-04: Bounded exponential backoff retry without forcing logout on recoverable failure
      const delayMs = Math.min(
        BASE_RETRY_BACKOFF_MS * Math.pow(2, this.consecutiveRecoverableFailures - 1),
        MAX_RETRY_BACKOFF_MS
      );
      this.proactiveTimer = setTimeout(() => {
        void this.runProactiveRefreshAttempt();
      }, delayMs);
    }
  }

  /**
   * Consumes and clears any pending session timeout message (non-secret UI notice only).
   */
  public consumeSessionTimeoutMessage(): string | null {
    if (typeof window === 'undefined') return null;

    try {
      const msg = sessionStorage.getItem(SESSION_TIMEOUT_KEY);
      if (msg) {
        sessionStorage.removeItem(SESSION_TIMEOUT_KEY);
        return msg;
      }
    } catch {
      // Ignore
    }

    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('timeout') === 'true') {
        return DEFAULT_TIMEOUT_MESSAGE;
      }
    } catch {
      // Ignore
    }

    return null;
  }

  /**
   * Broadcasts non-secret login success event to synchronize other tabs.
   */
  public notifyLoginSuccess(userId: string, tenantId?: string): void {
    this.syncBus.broadcast({
      type: 'LOGIN_SUCCESS',
      userId,
      tenantId,
      tokenExpiresAt: this.getTokenExpirationTimestamp(this.accessToken),
      sessionEpoch: this.sessionEpoch,
    });
  }

  /**
   * Broadcasts non-secret logout event to synchronize other tabs.
   */
  public notifyLogout(intentional: boolean = true): void {
    const tabId = getTabId();
    if (intentional) {
      clearSavedRoute(tabId);
    }
    this.syncBus.broadcast({
      type: 'LOGOUT',
      intentional,
    });
  }

  /**
   * R4-01/R4-02: Navigates to `/login` immediately when no shared Web Lock is held,
   * or defers hard document navigation until the active lock-holding HTTP operation
   * completes and releases `paypulse-auth-refresh-lock`.
   */
  private navigateToLoginWhenSafe(targetUrl: string): void {
    if (typeof window === 'undefined' || window.location.pathname === '/login') {
      return;
    }
    if (this.activeLockCount > 0) {
      this.pendingRedirectUrl = targetUrl;
      return;
    }
    window.location.href = targetUrl;
  }

  private flushPendingRedirectIfNeeded(): void {
    if (
      this.activeLockCount > 0 ||
      !this.pendingRedirectUrl ||
      this.authState !== 'unauthenticated' ||
      typeof window === 'undefined'
    ) {
      return;
    }
    const target = this.pendingRedirectUrl;
    this.pendingRedirectUrl = null;
    if (window.location.pathname !== '/login') {
      window.location.href = target;
    }
  }

  private clearTimers(): void {
    if (this.proactiveTimer !== null) {
      clearTimeout(this.proactiveTimer);
      this.proactiveTimer = null;
    }
    if (this.intervalCheckTimer !== null) {
      clearInterval(this.intervalCheckTimer);
      this.intervalCheckTimer = null;
    }
  }

  private dispatchAuthChangeEvent(): void {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
    }
  }

  /**
   * Cleans up timers, cross-tab subscription, and window visibility/focus listeners.
   */
  public destroy(): void {
    this.clearTimers();

    if (this.unsubscribeCrossTab) {
      this.unsubscribeCrossTab();
      this.unsubscribeCrossTab = null;
    }

    if (this.visibilityOrFocusHandler && typeof window !== 'undefined') {
      window.removeEventListener('visibilitychange', this.visibilityOrFocusHandler);
      window.removeEventListener('focus', this.visibilityOrFocusHandler);
      this.visibilityOrFocusHandler = null;
    }

    this.pendingRedirectUrl = null;
    this.isInitialized = false;
  }
}

export const authSessionManager = new AuthSessionManager();
