// ==============================================================================
// PAYPULSE: SYSTEM AVAILABILITY API CLIENT
// File: src/features/system-state/services/systemAvailability.client.ts
// ==============================================================================

import { authFetch, handleSessionTimeout } from '../../../client/lib/auth-session.js';
import type { PublicSystemStatusResponse, SystemAvailabilityResponse } from '../types.js';

export async function fetchSystemAvailability(): Promise<SystemAvailabilityResponse> {
  const response = await authFetch('/api/system/availability');
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      handleSessionTimeout(body?.error);
    }
    throw new Error(body?.error || `Failed to load system availability (${response.status})`);
  }
  return (body?.data ?? body) as SystemAvailabilityResponse;
}

export async function fetchPublicSystemStatus(): Promise<PublicSystemStatusResponse> {
  const response = await fetch('/api/system/status');
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error || `Failed to load system status (${response.status})`);
  }
  return (body?.data ?? body) as PublicSystemStatusResponse;
}
