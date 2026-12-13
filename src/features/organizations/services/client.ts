// ==============================================================================
// JK-PAYROLL: ORGANIZATION API CLIENT SERVICE
// High-reliability fetch client communicating with /api/organizations
// File: src/features/organizations/services/client.ts
// ==============================================================================

import {
  Organization,
  OrgFilterState,
  OrganizationOnboardingResult,
  Country,
  StatutoryIdentifierDefinition,
  OrganizationLegalEntity,
  OrganizationStatutoryRegistration,
} from '../types.js';
import { authFetch, handleSessionTimeout } from '../../../client/lib/auth-session.js';
import {
  CreateOrganizationInput,
  CreateOrganizationFormInput,
  UpdateOrganizationInput,
  OrganizationOnboardingInput,
  OrganizationOnboardingFormInput,
  UpdateOrganizationSettingsInput,
  UpdateOrganizationSettingsFormInput,
  CreateLegalEntityInput,
  UpdateLegalEntityInput,
  CreateStatutoryRegistrationInput,
  UpdateStatutoryRegistrationInput,
} from '../organization.schema.js';

export interface OrganizationListResponse {
  items: Organization[];
  total: number;
  activeCount: number;
  pendingCount: number;
  totalHeadcount: number;
}

const BASE_URL = '/api/organizations';

/**
 * Standard HTTP Request helper with consistent error throwing
 */
async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await authFetch(url, options);

  const contentType = response.headers.get('content-type');
  const isJson = contentType && contentType.includes('application/json');
  const data = isJson ? await response.json() : null;

  if (!response.ok) {
    if (response.status === 401) {
      handleSessionTimeout(data?.error);
    }
    const errorMessage =
      data?.error || data?.message || `Request failed with status ${response.status}`;
    throw new Error(errorMessage);
  }

  // If response has nested data wrapper, unwrap it
  if (data && typeof data === 'object' && 'data' in data && data.success !== undefined) {
    return data.data as T;
  }

  return data as T;
}

/**
 * List organizations with optional query filters
 */
export async function fetchOrganizations(
  filters?: Partial<OrgFilterState> & { page?: number; limit?: number }
): Promise<OrganizationListResponse> {
  const queryParams = new URLSearchParams();

  if (filters?.search) queryParams.set('search', filters.search);
  if (filters?.status && filters.status !== 'All') queryParams.set('status', filters.status);
  const tier = filters?.tier || filters?.planTier;
  if (tier && tier !== 'All') queryParams.set('tier', tier);
  if (filters?.page) queryParams.set('page', String(filters.page));
  if (filters?.limit) queryParams.set('limit', String(filters.limit));

  const queryString = queryParams.toString();
  const url = queryString ? `${BASE_URL}?${queryString}` : BASE_URL;

  const response = await authFetch(url);
  const res = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      handleSessionTimeout(res?.error);
    }
    throw new Error(res?.error || `Request failed with status ${response.status}`);
  }

  if (Array.isArray(res)) {
    return {
      items: res,
      total: res.length,
      activeCount: res.filter((o) => o.status === 'Active').length,
      pendingCount: res.filter((o) => o.status === 'Onboarding').length,
      totalHeadcount: res.reduce((acc, o) => acc + (o.headcount || 0), 0),
    };
  }

  const items: Organization[] = res.data || res.items || [];
  return {
    items,
    total: res.meta?.total ?? res.total ?? items.length,
    activeCount: res.meta?.activeCount ?? res.activeCount ?? 0,
    pendingCount: res.meta?.pendingCount ?? res.pendingCount ?? 0,
    totalHeadcount: res.meta?.totalHeadcount ?? res.totalHeadcount ?? 0,
  };
}

/**
 * Fetch a single organization by its ID
 */
export async function fetchOrganizationById(id: string): Promise<Organization> {
  if (!id) throw new Error('Organization ID is required');
  return apiRequest<Organization>(`${BASE_URL}/${encodeURIComponent(id)}`);
}

/**
 * Provision / Create a new organization
 */
export async function createOrganization(
  data: CreateOrganizationInput | CreateOrganizationFormInput
): Promise<Organization> {
  return apiRequest<Organization>(BASE_URL, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/**
 * Onboarding Wizard: Register brand-new tenant & root administrator
 * Returns created organization with dashboard redirectUrl
 */
export async function createOrganizationOnboarding(
  data: OrganizationOnboardingInput | OrganizationOnboardingFormInput,
  onboardingToken: string,
): Promise<OrganizationOnboardingResult> {
  return apiRequest<OrganizationOnboardingResult>(`${BASE_URL}/onboarding`, {
    method: 'POST',
    body: JSON.stringify({ ...data, onboardingToken }),
  });
}

export async function createOrganizationOnboardingInvitation(email: string): Promise<{ onboardingUrl: string; expiresAt: string }> {
  return apiRequest<{ success: boolean; onboardingUrl: string; expiresAt: string }>(`${BASE_URL}/onboarding-invitations`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

/**
 * Update an existing organization settings (General / SuperAdmin)
 */
export async function updateOrganization(
  id: string,
  data: UpdateOrganizationInput
): Promise<Organization> {
  if (!id) throw new Error('Organization ID is required');
  return apiRequest<Organization>(`${BASE_URL}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/**
 * Update tenant profile, statutory agency IDs, work modalities, and organizational settings
 * Strictly excludes modifying immutable tenant codes, slugs, tier, or user credentials
 */
export async function updateOrganizationSettings(
  id: string,
  data: UpdateOrganizationSettingsInput | UpdateOrganizationSettingsFormInput
): Promise<Organization> {
  if (!id) throw new Error('Organization ID is required');
  return apiRequest<Organization>(`${BASE_URL}/${encodeURIComponent(id)}/settings`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/**
 * Suspend an organization by ID (SuperAdmin only)
 */
export async function suspendOrganization(id: string): Promise<Organization> {
  if (!id) throw new Error('Organization ID is required');
  return apiRequest<Organization>(`${BASE_URL}/${encodeURIComponent(id)}/suspend`, {
    method: 'POST',
  });
}

/**
 * Reactivate a suspended organization by ID (SuperAdmin only)
 */
export async function reactivateOrganization(id: string): Promise<Organization> {
  if (!id) throw new Error('Organization ID is required');
  return apiRequest<Organization>(`${BASE_URL}/${encodeURIComponent(id)}/reactivate`, {
    method: 'POST',
  });
}

/**
 * Delete an organization by ID
 */
export async function deleteOrganization(
  id: string
): Promise<{ success: boolean; message?: string }> {
  if (!id) throw new Error('Organization ID is required');
  return apiRequest<{ success: boolean; message?: string }>(
    `${BASE_URL}/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

/**
 * Fetch supported countries
 */
export async function fetchCountries(): Promise<Country[]> {
  return apiRequest<Country[]>('/api/countries');
}

/**
 * Fetch statutory identifier definitions
 */
export async function fetchStatutoryDefinitions(countryCode?: string): Promise<StatutoryIdentifierDefinition[]> {
  const url = countryCode
    ? `/api/statutory-identifiers/definitions?countryCode=${encodeURIComponent(countryCode)}`
    : '/api/statutory-identifiers/definitions';
  return apiRequest<StatutoryIdentifierDefinition[]>(url);
}

/**
 * Fetch legal entities for an organization
 */
export async function fetchLegalEntities(orgId: string): Promise<OrganizationLegalEntity[]> {
  if (!orgId) throw new Error('Organization ID is required');
  return apiRequest<OrganizationLegalEntity[]>(`${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities`);
}

/**
 * Create a new legal entity for an organization
 */
export async function createLegalEntity(
  orgId: string,
  data: CreateLegalEntityInput
): Promise<OrganizationLegalEntity> {
  if (!orgId) throw new Error('Organization ID is required');
  return apiRequest<OrganizationLegalEntity>(`${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/**
 * Update a legal entity
 */
export async function updateLegalEntity(
  orgId: string,
  entityId: string,
  data: UpdateLegalEntityInput
): Promise<OrganizationLegalEntity> {
  if (!orgId || !entityId) throw new Error('Organization ID and Entity ID are required');
  return apiRequest<OrganizationLegalEntity>(
    `${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities/${encodeURIComponent(entityId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(data),
    }
  );
}

/**
 * Delete a legal entity
 */
export async function deleteLegalEntity(
  orgId: string,
  entityId: string
): Promise<{ success: boolean; message?: string }> {
  if (!orgId || !entityId) throw new Error('Organization ID and Entity ID are required');
  return apiRequest<{ success: boolean; message?: string }>(
    `${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities/${encodeURIComponent(entityId)}`,
    {
      method: 'DELETE',
    }
  );
}

/**
 * Fetch statutory registrations for a legal entity
 */
export async function fetchStatutoryRegistrations(
  orgId: string,
  entityId: string
): Promise<OrganizationStatutoryRegistration[]> {
  if (!orgId || !entityId) throw new Error('Organization ID and Entity ID are required');
  return apiRequest<OrganizationStatutoryRegistration[]>(
    `${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities/${encodeURIComponent(entityId)}/statutory-registrations`
  );
}

/**
 * Save / create statutory registration
 */
export async function saveStatutoryRegistration(
  orgId: string,
  entityId: string,
  data: CreateStatutoryRegistrationInput
): Promise<OrganizationStatutoryRegistration> {
  if (!orgId || !entityId) throw new Error('Organization ID and Entity ID are required');
  return apiRequest<OrganizationStatutoryRegistration>(
    `${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities/${encodeURIComponent(entityId)}/statutory-registrations`,
    {
      method: 'POST',
      body: JSON.stringify(data),
    }
  );
}

/**
 * Update statutory registration
 */
export async function updateStatutoryRegistration(
  orgId: string,
  entityId: string,
  regId: string,
  data: UpdateStatutoryRegistrationInput
): Promise<OrganizationStatutoryRegistration> {
  if (!orgId || !entityId || !regId) throw new Error('Organization ID, Entity ID, and Registration ID are required');
  return apiRequest<OrganizationStatutoryRegistration>(
    `${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities/${encodeURIComponent(entityId)}/statutory-registrations/${encodeURIComponent(regId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(data),
    }
  );
}

/**
 * Delete statutory registration
 */
export async function deleteStatutoryRegistration(
  orgId: string,
  entityId: string,
  regId: string
): Promise<{ success: boolean; message?: string }> {
  if (!orgId || !entityId || !regId) throw new Error('Organization ID, Entity ID, and Registration ID are required');
  return apiRequest<{ success: boolean; message?: string }>(
    `${BASE_URL}/${encodeURIComponent(orgId)}/legal-entities/${encodeURIComponent(entityId)}/statutory-registrations/${encodeURIComponent(regId)}`,
    {
      method: 'DELETE',
    }
  );
}

export const organizationClient = {
  fetchOrganizations,
  fetchOrganizationById,
  createOrganization,
  updateOrganization,
  updateOrganizationSettings,
  deleteOrganization,
  fetchCountries,
  fetchStatutoryDefinitions,
  fetchLegalEntities,
  createLegalEntity,
  updateLegalEntity,
  deleteLegalEntity,
  fetchStatutoryRegistrations,
  saveStatutoryRegistration,
  updateStatutoryRegistration,
  deleteStatutoryRegistration,
};

export default organizationClient;
