// ==============================================================================
// PAYPULSE: DASHBOARD DATA-LOADING HOOK
// File: src/features/dashboard/hooks/useDashboardQuery.ts
//
// Small, dependency-free query helper (the app has no query library). Behaviour:
//  - each dashboard section owns an independent query => sections load/fail independently
//  - results cached per key for DASHBOARD_STALE_MS; stale entries render immediately while a
//    background refetch runs (stale-while-revalidate)
//  - identical in-flight requests are de-duplicated
//  - NO polling: refetch only on mount/stale, key change, or an explicit refreshToken bump
//  - keys always embed user + organization so cached data never crosses principals
// ==============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';

export const DASHBOARD_STALE_MS = 60_000;

const cache = new Map<string, { data: unknown; at: number }>();
const inflight = new Map<string, Promise<unknown>>();

export function clearDashboardCache(): void {
  cache.clear();
  inflight.clear();
}

function load<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const request = fetcher()
    .then((data) => {
      cache.set(key, { data, at: Date.now() });
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

export interface DashboardQueryState<T> {
  data: T | undefined;
  error: Error | null;
  /** True only while there is nothing to show yet (initial load) — drives skeletons. */
  isLoading: boolean;
  /** True while a background/manual refetch is running. */
  isFetching: boolean;
  refetch: () => void;
}

export function useDashboardQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  refreshToken = 0
): DashboardQueryState<T> {
  const cached = key ? (cache.get(key) as { data: T; at: number } | undefined) : undefined;
  const [data, setData] = useState<T | undefined>(cached?.data);
  const [error, setError] = useState<Error | null>(null);
  const [isFetching, setIsFetching] = useState<boolean>(Boolean(key) && !cached);
  const [manualTick, setManualTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const lastForced = useRef({ refreshToken, manualTick });

  useEffect(() => {
    if (!key) return;
    const forced =
      lastForced.current.refreshToken !== refreshToken || lastForced.current.manualTick !== manualTick;
    lastForced.current = { refreshToken, manualTick };

    const entry = cache.get(key) as { data: T; at: number } | undefined;
    setData(entry?.data);
    if (entry && !forced && Date.now() - entry.at < DASHBOARD_STALE_MS) {
      setError(null);
      setIsFetching(false);
      return;
    }

    let cancelled = false;
    setIsFetching(true);
    setError(null);
    if (forced) cache.delete(key);
    load(key, () => fetcherRef.current())
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error('Failed to load dashboard data'));
      })
      .finally(() => {
        if (!cancelled) setIsFetching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [key, refreshToken, manualTick]);

  const refetch = useCallback(() => setManualTick((n) => n + 1), []);

  return {
    data,
    error,
    isLoading: Boolean(key) && data === undefined && error === null,
    isFetching,
    refetch,
  };
}
