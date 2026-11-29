// ==============================================================================
// PAYPULSE: DASHBOARD API CLIENT
// File: src/features/dashboard/services/dashboard.client.ts
// ==============================================================================

import { authFetch, handleSessionTimeout } from '../../../client/lib/auth-session.js';
import type { DashboardPeriodDays } from '../types.js';

export const PLATFORM_DASHBOARD_BASE = '/api/super-admin/dashboard';
export const ADMIN_DASHBOARD_BASE = '/api/admin-dashboard';

export class DashboardApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = 'DashboardApiError';
  }
}

export type DashboardParams = Record<string, string | number | undefined | null>;

export async function dashboardGet<T>(
  base: string,
  path: string,
  params: DashboardParams & { days?: DashboardPeriodDays } = {}
): Promise<T> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const qs = query.toString();
  const response = await authFetch(`${base}${path}${qs ? `?${qs}` : ''}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) handleSessionTimeout(body?.error);
    throw new DashboardApiError(
      body?.error || `Request failed with status ${response.status}`,
      response.status,
      body?.code
    );
  }
  return (body?.data ?? body) as T;
}
