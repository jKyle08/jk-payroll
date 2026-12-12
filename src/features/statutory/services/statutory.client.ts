// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX TABLES — CLIENT API SERVICE
// File: src/features/statutory/services/statutory.client.ts
// ==============================================================================

import { authFetch } from '../../../client/lib/auth-session.js';
import type {
  CalculationMethod,
  ContributionMode,
  StatutoryBracketInput,
  StatutoryEligibility,
  StatutoryRule,
  StatutorySector,
} from '../types.js';
import type { BracketValidationIssue } from '../statutory-validation.js';

const BASE_URL = '/api/statutory';

export interface EligibilityMatrixResponse {
  organizationId: string;
  countryCode: string;
  sector: 'PRIVATE' | 'GOVERNMENT';
  employmentTypes: string[];
  rules: Array<{
    code: string;
    name: string;
    sector: StatutorySector;
    contributionMode: ContributionMode;
  }>;
  overrides: StatutoryEligibility[];
}

export interface CsvImportResponse {
  valid: boolean;
  previewRows: StatutoryBracketInput[];
  errors: BracketValidationIssue[];
  saved: boolean;
  mode?: string;
  rule?: StatutoryRule;
}

async function apiJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await authFetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error || `Request failed with status ${res.status}`);
  }
  return body.data as T;
}

export async function fetchStatutoryRules(filters?: {
  countryCode?: string;
  sector?: StatutorySector | '';
  code?: string;
  calculationMethod?: CalculationMethod | '';
  status?: 'ALL' | 'ACTIVE' | 'INACTIVE' | 'SCHEDULED' | 'HISTORICAL';
  effectiveDate?: string;
}): Promise<StatutoryRule[]> {
  const params = new URLSearchParams();
  if (filters?.countryCode) params.set('countryCode', filters.countryCode);
  if (filters?.sector) params.set('sector', filters.sector);
  if (filters?.code) params.set('code', filters.code);
  if (filters?.calculationMethod) params.set('calculationMethod', filters.calculationMethod);
  if (filters?.status && filters.status !== 'ALL') params.set('status', filters.status);
  if (filters?.effectiveDate) params.set('effectiveDate', filters.effectiveDate);
  const qs = params.toString();
  return apiJson<StatutoryRule[]>(`${BASE_URL}/rules${qs ? `?${qs}` : ''}`);
}

export async function fetchStatutoryRuleDetail(ruleId: string): Promise<StatutoryRule> {
  return apiJson<StatutoryRule>(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}`);
}

export async function fetchStatutoryRuleHistory(ruleId: string): Promise<StatutoryRule[]> {
  return apiJson<StatutoryRule[]>(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}/history`);
}

export async function customizeStatutoryRule(systemRuleId: string): Promise<StatutoryRule> {
  return apiJson<StatutoryRule>(`${BASE_URL}/rules/${encodeURIComponent(systemRuleId)}/customize`, {
    method: 'POST',
  });
}

export async function updateStatutoryRule(
  ruleId: string,
  payload: Record<string, unknown>
): Promise<StatutoryRule> {
  return apiJson<StatutoryRule>(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function setStatutoryRuleStatus(
  ruleId: string,
  isActive: boolean
): Promise<StatutoryRule> {
  return apiJson<StatutoryRule>(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ isActive }),
  });
}

export async function replaceStatutoryBrackets(
  ruleId: string,
  brackets: StatutoryBracketInput[],
  newEffectiveFrom?: string
): Promise<StatutoryRule> {
  return apiJson<StatutoryRule>(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}/brackets`, {
    method: 'PUT',
    body: JSON.stringify({
      brackets,
      ...(newEffectiveFrom ? { newEffectiveFrom } : {}),
    }),
  });
}

export async function importStatutoryBracketsCsv(
  ruleId: string,
  csv: string,
  dryRun: boolean,
  newEffectiveFrom?: string
): Promise<CsvImportResponse> {
  const res = await authFetch(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}/brackets/import-csv`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      csv,
      dryRun,
      ...(newEffectiveFrom ? { newEffectiveFrom } : {}),
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (body?.data) {
    return body.data as CsvImportResponse;
  }
  throw new Error(body?.error || `CSV import failed (${res.status})`);
}

export async function exportStatutoryBracketsCsv(ruleId: string): Promise<string> {
  const res = await authFetch(`${BASE_URL}/rules/${encodeURIComponent(ruleId)}/brackets/export`);
  if (!res.ok) {
    throw new Error(`Failed to export CSV (${res.status})`);
  }
  return res.text();
}

export async function downloadBracketCsvTemplate(): Promise<string> {
  const res = await authFetch(`${BASE_URL}/brackets/template`);
  if (!res.ok) {
    throw new Error(`Failed to download template (${res.status})`);
  }
  return res.text();
}

export async function fetchEligibilityMatrix(): Promise<EligibilityMatrixResponse> {
  return apiJson<EligibilityMatrixResponse>(`${BASE_URL}/eligibility`);
}

export async function upsertEligibilityEntry(payload: {
  ruleCode: string;
  employmentType: string;
  applyEeShare: boolean;
  applyErShare: boolean;
  notes?: string | null;
}): Promise<EligibilityMatrixResponse> {
  return apiJson<EligibilityMatrixResponse>(`${BASE_URL}/eligibility`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
