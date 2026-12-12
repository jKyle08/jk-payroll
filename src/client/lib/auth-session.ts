// ==============================================================================
// JK-PAYROLL: CLIENT AUTHENTICATION SESSION & TIMEOUT MANAGEMENT
// Re-exports and integrates centralized AuthSessionManager with backward compatibility.
// File: src/client/lib/auth-session.ts
// ==============================================================================

import {
  authSessionManager,
  AUTH_CHANGE_EVENT,
  SESSION_TIMEOUT_KEY,
  DEFAULT_TIMEOUT_MESSAGE,
} from '../core/auth/AuthSessionManager.js';

export { AUTH_CHANGE_EVENT, SESSION_TIMEOUT_KEY };

/**
 * Decodes the payload portion of a JWT token safely in browser or node environments.
 */
export function decodeJwtPayload(token: string): Record<string, any> | null {
  return authSessionManager.decodeJwtPayload(token);
}

/**
 * Checks whether a given JWT token has already expired.
 */
export function isTokenExpired(token: string | null): boolean {
  return authSessionManager.isTokenExpired(token);
}

/**
 * Gets remaining milliseconds before the token expires, or null if no exp claim.
 */
export function getTokenRemainingTime(token: string | null): number | null {
  return authSessionManager.getTokenRemainingTime(token);
}

/**
 * Centralized session timeout and invalid token handler.
 * Preserves tab route, flushes drafts, cleans credentials, broadcasts event,
 * and navigates to /login.
 */
export function handleSessionTimeout(
  customMessage: string = DEFAULT_TIMEOUT_MESSAGE
): void {
  authSessionManager.handleSessionExpired('Session Expired', customMessage);
}

/**
 * Consumes and clears any pending session timeout message.
 */
export function consumeSessionTimeoutMessage(): string | null {
  return authSessionManager.consumeSessionTimeoutMessage();
}

/**
 * Authenticated fetch helper with automatic single-flight token refresh
 * and fail-closed 401 session-timeout handling.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const headers = new Headers(init?.headers || {});

  let token = authSessionManager.getAccessToken();

  // If initial session bootstrap is in progress, wait for it so reload requests get the recovered token
  if (!token && authSessionManager.isBootstrapping()) {
    const bootstrapOutcome = await authSessionManager.bootstrapSession();
    if (bootstrapOutcome.status === 'refreshed') {
      token = bootstrapOutcome.token;
    } else if (bootstrapOutcome.status === 'temporarily_unavailable') {
      throw Object.assign(new Error(bootstrapOutcome.message), {
        code: bootstrapOutcome.code || 'AUTH_SERVICE_UNAVAILABLE',
        status: bootstrapOutcome.httpStatus ?? 503,
        recoverable: true,
      });
    }
  }

  if (token) {
    // If token is expired, attempt coordinated single-flight refresh before sending request
    if (isTokenExpired(token)) {
      const refreshOutcome = await authSessionManager.refreshSessionDetailed({
        reason: 'expired_before_request',
      });
      if (refreshOutcome.status === 'refreshed') {
        token = refreshOutcome.token;
      } else if (refreshOutcome.status === 'invalid_session') {
        handleSessionTimeout(refreshOutcome.message || 'Your session has timed out. Please sign in again to continue.');
        throw new Error('Unauthorized: Session has expired');
      } else {
        // R2-04: Recoverable upstream/network failure — fail request safely without forcing logout
        throw Object.assign(new Error(refreshOutcome.message), {
          code: refreshOutcome.code || 'AUTH_SERVICE_UNAVAILABLE',
          status: refreshOutcome.httpStatus ?? 503,
          recoverable: true,
        });
      }
    }

    if (!headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  // P5.6A.4: Transmit server-validated active organization context on non-auth API requests
  // so multi-organization users (whose JWT omits singular organization_id and carries org_auth_versions)
  // are scoped consistently by authMiddleware. Server strictly validates membership & auth_version.
  const requestUrlStr =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.pathname
        : typeof Request !== 'undefined' && input instanceof Request
          ? input.url
          : '';
  const isAuthEndpoint = requestUrlStr.includes('/api/auth/');
  const callerProvidedOrgHeader = headers.has('x-organization-id') || headers.has('x-tenant-id');
  const activeOrgId = authSessionManager.getActiveOrganizationId();
  if (!isAuthEndpoint && activeOrgId && !callerProvidedOrgHeader) {
    headers.set('x-organization-id', activeOrgId);
  }

  if (!headers.has('Content-Type') && init?.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  let response = await fetch(input, {
    ...init,
    headers,
  });

  // Handle 401 Unauthorized: Attempt coordinated token refresh once before expiring
  if (response.status === 401 && token) {
    const refreshOutcome = await authSessionManager.refreshSessionDetailed({
      reason: 'api_401',
      forceRefresh: true,
    });
    if (refreshOutcome.status === 'refreshed') {
      // A4-REV-01: Never retry if logout invalidated auth state concurrently
      if (authSessionManager.getAuthState() === 'unauthenticated' || !authSessionManager.getAccessToken()) {
        throw new Error('Unauthorized: Session was logged out during refresh');
      }
      // Retry original request once with fresh token AND recomputed current organization header
      headers.set('Authorization', `Bearer ${refreshOutcome.token}`);
      if (!isAuthEndpoint && !callerProvidedOrgHeader) {
        const refreshedOrgId = authSessionManager.getActiveOrganizationId();
        if (refreshedOrgId) {
          headers.set('x-organization-id', refreshedOrgId);
        } else {
          headers.delete('x-organization-id');
        }
      }
      response = await fetch(input, {
        ...init,
        headers,
      });
      if (response.ok) {
        return response;
      }
    } else if (refreshOutcome.status === 'temporarily_unavailable') {
      // R2-04: Do NOT clear local session or redirect on transient refresh failure
      throw Object.assign(new Error(refreshOutcome.message), {
        code: refreshOutcome.code || 'AUTH_SERVICE_UNAVAILABLE',
        status: refreshOutcome.httpStatus ?? 503,
        recoverable: true,
      });
    }

    // Confirmed invalid session or second attempt still unauthorized
    let errorMessage =
      refreshOutcome.status === 'invalid_session' ? refreshOutcome.message : DEFAULT_TIMEOUT_MESSAGE;
    try {
      const cloned = response.clone();
      const body = await cloned.json();
      if (body?.error && typeof body.error === 'string') {
        errorMessage = body.error.includes('Supabase Auth')
          ? 'Your authentication session is invalid or expired. Please sign in again.'
          : body.error;
      }
    } catch {
      // Non-JSON 401 body, use default message
    }

    handleSessionTimeout(errorMessage);
    throw new Error(errorMessage);
  }

  return response;
}
