// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY RULE RESOLUTION SERVICE
// File: src/features/statutory/statutory-resolver.service.ts
// Deterministic multi-tenant, multi-country, multi-sector, effective-dated
// statutory rule and eligibility resolution.
// ==============================================================================

import {
  StatutoryDomainError,
  StatutoryEligibility,
  StatutoryRule,
} from './types.js';
import { validateComputationOrder } from './statutory-validation.js';

export interface ResolveStatutoryRulesParams {
  organizationId: string;
  payrollDate: string; // YYYY-MM-DD
  countryCode: string;
  sector: 'PRIVATE' | 'GOVERNMENT';
}

export interface ResolvedEligibility {
  applyEeShare: boolean;
  applyErShare: boolean;
  source: 'ORGANIZATION_OVERRIDE' | 'DEFAULT';
}

/**
 * Resolves effective statutory rules from a candidate list (loaded from PostgreSQL).
 *
 * Resolution rules:
 * 1. Rule must be active (`isActive === true`).
 * 2. Effective date must cover `payrollDate`:
 *    `effectiveFrom <= payrollDate && (effectiveTo === null || effectiveTo >= payrollDate)`.
 * 3. Country must match `countryCode`.
 * 4. Sector must match `sector` OR `'ALL'`.
 * 5. Tenant must be `organizationId` (org customization) OR `null` (system default).
 * 6. Precedence per `rule.code` (highest to lowest):
 *    a. Org-owned + exact sector
 *    b. Org-owned + ALL sector
 *    c. System default + exact sector
 *    d. System default + ALL sector
 * 7. Ambiguity rejection: >1 matching rule in the winning precedence tier raises
 *    `AMBIGUOUS_RULE_RESOLUTION`.
 * 8. An org customization for code X never disables system default for unrelated code Y.
 * 9. Returned rules are sorted by ascending `computationOrder`, then `code`.
 */
export function resolveStatutoryRulesFromCandidates(
  candidates: StatutoryRule[],
  params: ResolveStatutoryRulesParams
): StatutoryRule[] {
  const { organizationId, payrollDate, countryCode, sector } = params;

  if (!organizationId) {
    throw new StatutoryDomainError('MISSING_ORGANIZATION', 'organizationId is required for rule resolution');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payrollDate)) {
    throw new StatutoryDomainError('INVALID_PAYROLL_DATE', `Invalid payrollDate "${payrollDate}"; expected YYYY-MM-DD`);
  }

  const normalizedCountry = countryCode.trim().toUpperCase();
  const normalizedSector = sector.trim().toUpperCase() as 'PRIVATE' | 'GOVERNMENT';
  if (normalizedSector !== 'PRIVATE' && normalizedSector !== 'GOVERNMENT') {
    throw new StatutoryDomainError('INVALID_SECTOR', `Unsupported sector "${sector}"`);
  }

  // Group eligible candidates by rule code
  const byCode = new Map<string, StatutoryRule[]>();

  for (const rule of candidates) {
    if (!rule.isActive) continue;
    if (rule.countryCode.toUpperCase() !== normalizedCountry) continue;
    if (rule.organizationId !== null && rule.organizationId !== organizationId) continue;
    if (rule.sector !== normalizedSector && rule.sector !== 'ALL') continue;
    if (rule.effectiveFrom > payrollDate) continue;
    if (rule.effectiveTo !== null && rule.effectiveTo < payrollDate) continue;

    const list = byCode.get(rule.code) ?? [];
    list.push(rule);
    byCode.set(rule.code, list);
  }

  const resolved: StatutoryRule[] = [];

  for (const [code, matches] of byCode.entries()) {
    const tiers: StatutoryRule[][] = [
      matches.filter((r) => r.organizationId === organizationId && r.sector === normalizedSector),
      matches.filter((r) => r.organizationId === organizationId && r.sector === 'ALL'),
      matches.filter((r) => r.organizationId === null && r.sector === normalizedSector),
      matches.filter((r) => r.organizationId === null && r.sector === 'ALL'),
    ];

    const winningTier = tiers.find((tier) => tier.length > 0);
    if (!winningTier) continue;

    if (winningTier.length > 1) {
      throw new StatutoryDomainError(
        'AMBIGUOUS_RULE_RESOLUTION',
        `Ambiguous statutory rule resolution for code "${code}" on ${payrollDate} (${normalizedCountry}/${normalizedSector}): ${winningTier.length} active rules match`,
        {
          ruleCode: code,
          details: {
            matchingRuleIds: winningTier.map((r) => r.id),
            payrollDate,
          },
        }
      );
    }

    const winner = winningTier[0];
    resolved.push({
      ...winner,
      brackets: [...(winner.brackets ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
    });
  }

  resolved.sort((a, b) => {
    if (a.computationOrder !== b.computationOrder) {
      return a.computationOrder - b.computationOrder;
    }
    return a.code.localeCompare(b.code);
  });

  validateComputationOrder(resolved);
  return resolved;
}

/**
 * Deterministically resolves EE/ER eligibility for a rule + employmentType.
 * Organization override takes precedence; otherwise falls back to contributionMode defaults.
 */
export function resolveEligibilityForRule(
  rule: StatutoryRule,
  employmentType: string,
  orgOverrides: StatutoryEligibility[]
): ResolvedEligibility {
  const normalizedEmpType = employmentType.trim().toUpperCase();
  const override = orgOverrides.find(
    (e) =>
      e.ruleCode.toUpperCase() === rule.code.toUpperCase() &&
      e.employmentType.toUpperCase() === normalizedEmpType
  );

  const modeAllowsEe = rule.contributionMode !== 'EMPLOYER_ONLY';
  const modeAllowsEr = rule.contributionMode !== 'EMPLOYEE_ONLY';

  if (override) {
    return {
      applyEeShare: modeAllowsEe && override.applyEeShare,
      applyErShare: modeAllowsEr && override.applyErShare,
      source: 'ORGANIZATION_OVERRIDE',
    };
  }

  return {
    applyEeShare: modeAllowsEe,
    applyErShare: modeAllowsEr,
    source: 'DEFAULT',
  };
}
