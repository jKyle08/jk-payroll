// ==============================================================================
// JK-PAYROLL: CLIENT USE-AUTH HOOK (MEMORY-ONLY)
// Single authoritative consumer of AuthSessionManager in-memory session state.
// Zero localStorage/sessionStorage access-token persistence.
// Proactive refresh & expiration timers are owned exclusively by AuthSessionManager.
// File: src/features/auth/hooks/use-auth.ts
// ==============================================================================

import { useState, useCallback, useEffect, useRef } from 'react';
import { AuthUser } from '../types.js';
import {
  AUTH_CHANGE_EVENT,
  isTokenExpired,
} from '../../../client/lib/auth-session.js';
import {
  authSessionManager,
  AuthAvailabilityState,
  SwitchOrganizationSuccessResult,
} from '../../../client/core/auth/AuthSessionManager.js';

export type SwitchOrganizationResult = SwitchOrganizationSuccessResult<AuthUser>;

function readInMemoryToken(): string | null {
  return authSessionManager.getAccessToken();
}

function readInMemoryUser(): AuthUser | null {
  return authSessionManager.getCurrentUser<AuthUser>();
}

export function useAuth() {
  const [token, setTokenState] = useState<string | null>(readInMemoryToken);
  const [user, setUserState] = useState<AuthUser | null>(readInMemoryUser);
  const [authState, setAuthState] = useState<AuthAvailabilityState>(() => {
    if (authSessionManager.getAccessToken()) {
      return authSessionManager.getAuthState();
    }
    return authSessionManager.hasBootstrapped()
      ? authSessionManager.getAuthState()
      : 'initializing';
  });
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (authSessionManager.getAccessToken()) return false;
    return !authSessionManager.hasBootstrapped() || authSessionManager.isBootstrapping();
  });

  // Initialize session manager and trigger single-flight session bootstrap on first load
  useEffect(() => {
    authSessionManager.init();
    if (!authSessionManager.hasBootstrapped() && !authSessionManager.getAccessToken()) {
      setIsLoading(true);
      setAuthState('initializing');
      void authSessionManager.bootstrapSession().finally(() => {
        setTokenState(readInMemoryToken());
        setUserState(readInMemoryUser());
        setAuthState(authSessionManager.getAuthState());
        setIsLoading(authSessionManager.isBootstrapping());
      });
    }
  }, []);

  // Sync React state with AuthSessionManager's in-memory state via AUTH_CHANGE_EVENT
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncAuth = () => {
      setTokenState(readInMemoryToken());
      setUserState(readInMemoryUser());
      setAuthState(authSessionManager.getAuthState());
      setIsSwitchingOrganization(authSessionManager.isSwitchingOrganization());
      setIsLoading(
        !authSessionManager.hasBootstrapped() && !authSessionManager.getAccessToken()
          ? true
          : authSessionManager.isBootstrapping()
      );
    };
    window.addEventListener(AUTH_CHANGE_EVENT, syncAuth);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, syncAuth);
    };
  }, []);

  const effectiveToken = token ?? readInMemoryToken();
  const effectiveUser = user ?? readInMemoryUser();
  const hasValidToken = Boolean(effectiveToken && effectiveUser && !isTokenExpired(effectiveToken));
  // Preserve authenticated shell during recoverable upstream outage if in-memory session exists
  const isAuthenticated =
    hasValidToken ||
    Boolean(authState === 'temporarily_unavailable' && effectiveToken && effectiveUser);

  const setToken = useCallback((nextToken: string | null) => {
    if (!nextToken) {
      authSessionManager.clearSession();
      setTokenState(null);
      setUserState(null);
      return;
    }
    const existingUser = authSessionManager.getCurrentUser<AuthUser>();
    authSessionManager.setSession(nextToken, existingUser, { broadcast: false });
    setTokenState(nextToken);
  }, []);

  const setUser = useCallback((nextUser: AuthUser | null) => {
    const existingToken = authSessionManager.getAccessToken();
    if (existingToken && nextUser) {
      authSessionManager.setSession(existingToken, nextUser, { broadcast: false });
    }
    setUserState(nextUser);
  }, []);

  const loginWithData = useCallback(
    (
      newToken: string,
      newUser: AuthUser,
      eventType: 'LOGIN_SUCCESS' | 'SESSION_CHANGED' = 'LOGIN_SUCCESS'
    ) => {
      authSessionManager.setSession(newToken, newUser, {
        broadcast: true,
        eventType,
      });
      setTokenState(newToken);
      setUserState(newUser);
      setAuthState('authenticated');
      setIsLoading(false);
    },
    []
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || data.message || 'Invalid email or password');
      }
      loginWithData(data.token, data.user, 'LOGIN_SUCCESS');
      return data;
    },
    [loginWithData]
  );

  const logout = useCallback(async (reason?: string, intentional: boolean = true) => {
    const result = await authSessionManager.logout({ intentional, reason });
    setTokenState(null);
    setUserState(null);
    setAuthState('unauthenticated');
    setIsLoading(false);
    return result;
  }, []);

  const retrySessionRecovery = useCallback(async () => {
    setIsLoading(true);
    try {
      return await authSessionManager.refreshSessionDetailed({
        reason: 'manual_retry',
        forceRefresh: true,
      });
    } finally {
      setTokenState(readInMemoryToken());
      setUserState(readInMemoryUser());
      setAuthState(authSessionManager.getAuthState());
      setIsLoading(false);
    }
  }, []);

  const [isSwitchingOrganization, setIsSwitchingOrganization] = useState<boolean>(() =>
    authSessionManager.isSwitchingOrganization()
  );
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const switchOrganization = useCallback(
    async (targetOrgId: string): Promise<SwitchOrganizationResult> => {
      if (mountedRef.current) {
        setIsSwitchingOrganization(true);
      }
      try {
        const result = await authSessionManager.switchOrganization<AuthUser>(targetOrgId);
        if (mountedRef.current) {
          setTokenState(result.token);
          setUserState(result.user);
          setAuthState('authenticated');
          setIsLoading(false);
        }
        return result;
      } finally {
        if (mountedRef.current) {
          setIsSwitchingOrganization(authSessionManager.isSwitchingOrganization());
        }
      }
    },
    []
  );

  return {
    user: effectiveUser,
    token: effectiveToken,
    isAuthenticated,
    isLoading,
    authState,
    isSwitchingOrganization,
    setUser,
    setToken,
    login,
    loginWithData,
    switchOrganization,
    logout,
    retrySessionRecovery,
  };
}

export default useAuth;
