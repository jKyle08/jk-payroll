// ==============================================================================
// PAYPULSE: SYSTEM AVAILABILITY CONTEXT & HOOK
// Single shared availability query per authenticated session (user + organization).
// File: src/features/system-state/hooks/useSystemAvailability.tsx
// ==============================================================================

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { fetchSystemAvailability } from '../services/systemAvailability.client.js';
import type { SystemAvailabilityResponse } from '../types.js';

export interface SystemAvailabilityContextValue {
  availability: SystemAvailabilityResponse | null;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

const SystemAvailabilityContext = createContext<SystemAvailabilityContextValue | null>(null);

export const SystemAvailabilityProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, user } = useAuth();
  const [availability, setAvailability] = useState<SystemAvailabilityResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(isAuthenticated));
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  const scopeKey = isAuthenticated && user ? `${user.userId}:${user.tenantId}:${user.isSuperAdmin}` : null;

  useEffect(() => {
    if (!scopeKey) {
      setAvailability(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    // P5.6A.4: Immediately clear previous organization's cached availability so stale
    // org modules/metadata can never bleed into the newly active organization.
    setAvailability(null);
    setIsLoading(true);
    setError(null);

    fetchSystemAvailability()
      .then((data) => {
        if (cancelled) return;
        setAvailability(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error('Failed to verify system availability'));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [scopeKey, tick]);

  const refetch = useCallback(() => setTick((n) => n + 1), []);

  const value = useMemo<SystemAvailabilityContextValue>(
    () => ({ availability, isLoading, error, refetch }),
    [availability, isLoading, error, refetch]
  );

  return (
    <SystemAvailabilityContext.Provider value={value}>
      {children}
    </SystemAvailabilityContext.Provider>
  );
};

export function useSystemAvailability(): SystemAvailabilityContextValue {
  const ctx = useContext(SystemAvailabilityContext);
  if (!ctx) {
    return { availability: null, isLoading: false, error: null, refetch: () => {} };
  }
  return ctx;
}
