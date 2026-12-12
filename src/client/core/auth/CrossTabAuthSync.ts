// ==============================================================================
// JK-PAYROLL: CROSS-TAB AUTHENTICATION SYNCHRONIZATION SERVICE (BroadcastChannel)
// Communicates strictly non-secret auth state changes across browser tabs via BroadcastChannel.
// SECURITY INVARIANT:
// - Never broadcasts access tokens, refresh tokens, CSRF tokens, cookies, headers, or raw auth payloads.
// - Validates all incoming messages as untrusted input and rejects malformed, unknown, or token-bearing payloads.
// - Does NOT use localStorage as a fallback transport or locking mechanism.
// File: src/client/core/auth/CrossTabAuthSync.ts
// ==============================================================================

import { getTabId } from '../persistence/TabIdentity.js';

export const AUTH_CHANNEL_NAME = 'paypulse_auth_channel';
/**
 * @deprecated Retained only as a constant export for legacy import compatibility.
 * P5.6A.2 does NOT read or write this key in localStorage.
 */
export const AUTH_STORAGE_SYNC_KEY = 'paypulse_auth_sync_event';

export type AuthSyncEventType =
  | 'SESSION_EXPIRED'
  | 'SESSION_INVALIDATED'
  | 'SESSION_CHANGED'
  | 'ORGANIZATION_SWITCHED'
  | 'LOGIN_SUCCESS'
  | 'LOGOUT'
  | 'SESSION_REFRESHED'
  | 'ACCOUNT_CHANGED';

export const ALLOWED_AUTH_SYNC_EVENT_TYPES: ReadonlySet<AuthSyncEventType> = new Set([
  'SESSION_EXPIRED',
  'SESSION_INVALIDATED',
  'SESSION_CHANGED',
  'ORGANIZATION_SWITCHED',
  'LOGIN_SUCCESS',
  'LOGOUT',
  'SESSION_REFRESHED',
  'ACCOUNT_CHANGED',
]);

export interface AuthSyncEvent {
  type: AuthSyncEventType;
  originTabId: string;
  timestamp: number;
  userId?: string;
  tenantId?: string;
  previousUserId?: string;
  newUserId?: string;
  reason?: string;
  intentional?: boolean;
  /** Non-secret epoch timestamp (ms) indicating when the refreshed access token expires. */
  tokenExpiresAt?: number;
  /** Non-secret monotonic session coordination counter from the origin tab. */
  sessionEpoch?: number;
}

export type AuthSyncBroadcastPayload = Omit<AuthSyncEvent, 'originTabId' | 'timestamp'>;

export type AuthSyncListener = (event: AuthSyncEvent) => void;

export type CrossTabTransportMode = 'broadcast-channel' | 'unsupported';

const ALLOWED_MESSAGE_KEYS: ReadonlySet<string> = new Set([
  'type',
  'originTabId',
  'timestamp',
  'userId',
  'tenantId',
  'previousUserId',
  'newUserId',
  'reason',
  'intentional',
  'tokenExpiresAt',
  'sessionEpoch',
]);

export const MAX_AUTH_SYNC_MESSAGE_KEYS = ALLOWED_MESSAGE_KEYS.size;
export const MAX_AUTH_SYNC_ID_LENGTH = 128;
export const MAX_AUTH_SYNC_REASON_LENGTH = 256;

const FORBIDDEN_SECRET_KEY_PATTERN =
  /(token|jwt|secret|password|passwd|csrf|cookie|authorization|bearer|credential|rawresponse|sessionpayload|access_token|refresh_token)/i;

// Matches 3-part JWT strings (header.payload.signature) or Bearer headers.
// Only ever evaluated on bounded primitive strings (<= MAX_AUTH_SYNC_REASON_LENGTH).
const JWT_OR_BEARER_VALUE_PATTERN =
  /(?:^|\s)Bearer\s+\S+|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/;

/**
 * Explicit capability check for BroadcastChannel support.
 */
export function isBroadcastChannelSupported(): boolean {
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    return true;
  }
  if (typeof BroadcastChannel === 'function') {
    return true;
  }
  return false;
}

function getBroadcastChannelConstructor(): typeof BroadcastChannel | null {
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    return window.BroadcastChannel;
  }
  if (typeof BroadcastChannel === 'function') {
    return BroadcastChannel;
  }
  return null;
}

function isAllowedPrimitive(value: unknown): boolean {
  if (value === undefined) return true;
  const t = typeof value;
  return t === 'string' || t === 'number' || t === 'boolean';
}

function validateOptionalString(
  value: unknown,
  maxLength: number = MAX_AUTH_SYNC_REASON_LENGTH
): string | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return null;
  // Enforce length bound BEFORE regex scanning to prevent oversized-string DoS
  if (value.length > maxLength) return null;
  if (JWT_OR_BEARER_VALUE_PATTERN.test(value)) return null;
  return value;
}

function validateOptionalFiniteNumber(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

/**
 * Strictly validates an untrusted incoming BroadcastChannel message in O(1) bounded time.
 * - Rejects non-plain-objects, arrays, and objects with > MAX_AUTH_SYNC_MESSAGE_KEYS keys.
 * - Rejects ANY non-primitive field value (objects, arrays, circular graphs, null) immediately
 *   with zero recursion (prevents stack-overflow DoS).
 * - Enforces explicit maximum string lengths BEFORE running JWT/Bearer regex detection.
 * - Rejects unknown event types, unknown/secret-bearing keys, and JWT/Bearer strings.
 */
export function validateIncomingAuthSyncMessage(raw: unknown): AuthSyncEvent | null {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }

    const record = raw as Record<string, unknown>;
    const keys = Object.keys(record);

    if (keys.length === 0 || keys.length > MAX_AUTH_SYNC_MESSAGE_KEYS) {
      return null;
    }

    // 1. Validate key allowlist, secret-key denylist, and strict primitive-only types first (zero recursion)
    for (const key of keys) {
      if (!ALLOWED_MESSAGE_KEYS.has(key)) {
        return null;
      }
      if (key !== 'tokenExpiresAt' && FORBIDDEN_SECRET_KEY_PATTERN.test(key)) {
        return null;
      }
      if (!isAllowedPrimitive(record[key])) {
        return null;
      }
    }

    // 2. Validate required fields (with length bounds enforced before any regex)
    const type = record.type;
    if (
      typeof type !== 'string' ||
      type.length > 32 ||
      !ALLOWED_AUTH_SYNC_EVENT_TYPES.has(type as AuthSyncEventType)
    ) {
      return null;
    }

    const rawOriginTabId = record.originTabId;
    if (
      typeof rawOriginTabId !== 'string' ||
      rawOriginTabId.length === 0 ||
      rawOriginTabId.length > MAX_AUTH_SYNC_ID_LENGTH
    ) {
      return null;
    }
    const originTabId = rawOriginTabId.trim();
    if (!originTabId || JWT_OR_BEARER_VALUE_PATTERN.test(originTabId)) {
      return null;
    }

    const timestamp = record.timestamp;
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
      return null;
    }

    // 3. Validate optional typed fields (length bounded before regex)
    const userId = validateOptionalString(record.userId, MAX_AUTH_SYNC_ID_LENGTH);
    if (userId === null) return null;

    const tenantId = validateOptionalString(record.tenantId, MAX_AUTH_SYNC_ID_LENGTH);
    if (tenantId === null) return null;

    const previousUserId = validateOptionalString(record.previousUserId, MAX_AUTH_SYNC_ID_LENGTH);
    if (previousUserId === null) return null;

    const newUserId = validateOptionalString(record.newUserId, MAX_AUTH_SYNC_ID_LENGTH);
    if (newUserId === null) return null;

    const reason = validateOptionalString(record.reason, MAX_AUTH_SYNC_REASON_LENGTH);
    if (reason === null) return null;

    if (record.intentional !== undefined && typeof record.intentional !== 'boolean') {
      return null;
    }

    const tokenExpiresAt = validateOptionalFiniteNumber(record.tokenExpiresAt);
    if (tokenExpiresAt === null) return null;

    const sessionEpoch = validateOptionalFiniteNumber(record.sessionEpoch);
    if (sessionEpoch === null) return null;

    const sanitized: AuthSyncEvent = {
      type: type as AuthSyncEventType,
      originTabId,
      timestamp,
    };

    if (userId !== undefined) sanitized.userId = userId;
    if (tenantId !== undefined) sanitized.tenantId = tenantId;
    if (previousUserId !== undefined) sanitized.previousUserId = previousUserId;
    if (newUserId !== undefined) sanitized.newUserId = newUserId;
    if (reason !== undefined) sanitized.reason = reason;
    if (record.intentional !== undefined) sanitized.intentional = record.intentional;
    if (tokenExpiresAt !== undefined) sanitized.tokenExpiresAt = tokenExpiresAt;
    if (sessionEpoch !== undefined) sanitized.sessionEpoch = sessionEpoch;

    return sanitized;
  } catch {
    return null;
  }
}

export class CrossTabAuthSync {
  private readonly tabId: string;
  private readonly channelName: string;
  private channel: BroadcastChannel | null = null;
  private listeners: Set<AuthSyncListener> = new Set();
  private isDestroyed = false;

  constructor(tabId?: string, channelName: string = AUTH_CHANNEL_NAME) {
    this.tabId = tabId || getTabId();
    this.channelName = channelName;
    this.initChannel();
  }

  public getTabId(): string {
    return this.tabId;
  }

  public isSupported(): boolean {
    return this.channel !== null;
  }

  public getTransportMode(): CrossTabTransportMode {
    return this.channel !== null ? 'broadcast-channel' : 'unsupported';
  }

  private initChannel(): void {
    const BroadcastChannelCtor = getBroadcastChannelConstructor();
    if (!BroadcastChannelCtor) {
      this.channel = null;
      return;
    }

    try {
      this.channel = new BroadcastChannelCtor(this.channelName);
      this.channel.onmessage = (event: MessageEvent) => {
        try {
          this.handleIncomingRawEvent(event?.data);
        } catch {
          // Never allow malformed messages to throw out of onmessage or break subsequent messages
        }
      };
      this.channel.onmessageerror = () => {
        // Ignore unserializable/malformed incoming messages fail-closed
      };
    } catch {
      this.channel = null;
    }
  }

  private handleIncomingRawEvent(raw: unknown): void {
    if (this.isDestroyed) return;

    const validated = validateIncomingAuthSyncMessage(raw);
    if (!validated) {
      return;
    }

    // Prevent echo: ignore events originated from this tab
    if (validated.originTabId === this.tabId) {
      return;
    }

    this.notifyListeners(validated);
  }

  private notifyListeners(event: AuthSyncEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[CrossTabAuthSync] Listener error:', err);
      }
    }
  }

  /**
   * Broadcasts a strictly allowlisted, non-secret authentication state event to other tabs.
   * Rejects any payload containing secret-like values and never writes to persistent storage.
   */
  public broadcast(payload: AuthSyncBroadcastPayload): boolean {
    if (this.isDestroyed || !this.channel) {
      return false;
    }

    const candidate: AuthSyncEvent = {
      type: payload.type,
      originTabId: this.tabId,
      timestamp: Date.now(),
      ...(payload.userId !== undefined ? { userId: payload.userId } : {}),
      ...(payload.tenantId !== undefined ? { tenantId: payload.tenantId } : {}),
      ...(payload.previousUserId !== undefined ? { previousUserId: payload.previousUserId } : {}),
      ...(payload.newUserId !== undefined ? { newUserId: payload.newUserId } : {}),
      ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
      ...(payload.intentional !== undefined ? { intentional: payload.intentional } : {}),
      ...(payload.tokenExpiresAt !== undefined ? { tokenExpiresAt: payload.tokenExpiresAt } : {}),
      ...(payload.sessionEpoch !== undefined ? { sessionEpoch: payload.sessionEpoch } : {}),
    };

    const validated = validateIncomingAuthSyncMessage(candidate);
    if (!validated) {
      return false;
    }

    try {
      this.channel.postMessage(validated);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Subscribes a listener to validated cross-tab auth events.
   * Returns an unsubscribe function.
   */
  public subscribe(listener: AuthSyncListener): () => void {
    if (this.isDestroyed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Closes the BroadcastChannel and clears all listeners.
   */
  public destroy(): void {
    this.isDestroyed = true;
    this.listeners.clear();

    if (this.channel) {
      try {
        this.channel.onmessage = null;
        this.channel.onmessageerror = null;
        this.channel.close();
      } catch {
        // Ignore teardown errors
      }
      this.channel = null;
    }
  }
}

// Singleton cross-tab sync instance
export const crossTabAuthSync = new CrossTabAuthSync();
