// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY & TAX CALCULATION ENGINE
// File: src/features/statutory/statutory-calculation.service.ts
// Deterministic, 9-stage, BigInt-Decimal calculation pipeline supporting:
// - PERCENTAGE_CAPPED, BRACKET_MSC, PROGRESSIVE_TAX, FLAT_AMOUNT
// - BASIC_PAY, GROSS_COMPENSATION, TAXABLE_INCOME
// - SPLIT_EQUAL, FIRST_CUTOFF, SECOND_CUTOFF, ACTUAL_ACCUMULATED
// - Multi-country, multi-sector, effective-dated rules & eligibility overrides
// ==============================================================================

import { Decimal, RoundingMode } from '../../shared/utils/decimal.js';
import {
  AppliedBracketSnapshot,
  ProgressiveTaxBracketBreakdown,
  PriorCutoffStatutoryLine,
  StatutoryBracket,
  StatutoryCalculationInput,
  StatutoryCalculationLine,
  StatutoryCalculationResult,
  StatutoryCalculationWarning,
  StatutoryDomainError,
  StatutoryEarningsInput,
  StatutoryEligibility,
  StatutoryRule,
} from './types.js';
import {
  resolveEligibilityForRule,
  resolveStatutoryRulesFromCandidates,
} from './statutory-resolver.service.js';
import { validateBracketSet, validateRuleConfiguration } from './statutory-validation.js';

const CURRENCY_PRECISION: Record<string, number> = {
  PHP: 2,
  USD: 2,
  SGD: 2,
  AUD: 2,
  JPY: 0,
  KRW: 0,
};

export function getCurrencyPrecision(currency: string): number {
  const code = currency.trim().toUpperCase();
  return CURRENCY_PRECISION[code] ?? 2;
}

interface DerivedEarnings {
  basicPay: Decimal;
  grossCompensation: Decimal;
  initialTaxableIncome: Decimal;
}

function assertNonNegativeMoney(value: number | undefined, fieldName: string): Decimal {
  if (value === undefined) return Decimal.ZERO;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new StatutoryDomainError('INVALID_EARNINGS', `${fieldName} must be a finite number`);
  }
  const d = Decimal.from(value);
  if (d.isNegative()) {
    throw new StatutoryDomainError('NEGATIVE_EARNINGS', `${fieldName} cannot be negative`);
  }
  return d;
}

/**
 * Derives BASIC_PAY, GROSS_COMPENSATION, and initial TAXABLE_INCOME explicitly.
 * Callers must classify taxable vs non-taxable earnings; no silent reclassification occurs.
 */
export function deriveSalaryBases(earnings: StatutoryEarningsInput): DerivedEarnings {
  const basicPay = assertNonNegativeMoney(earnings.basicPay, 'earnings.basicPay');
  const taxableAllowances = assertNonNegativeMoney(earnings.taxableAllowances, 'earnings.taxableAllowances');
  const nonTaxableAllowances = assertNonNegativeMoney(earnings.nonTaxableAllowances, 'earnings.nonTaxableAllowances');
  const overtimePay = assertNonNegativeMoney(earnings.overtimePay, 'earnings.overtimePay');
  const holidayPay = assertNonNegativeMoney(earnings.holidayPay, 'earnings.holidayPay');
  const nightDifferential = assertNonNegativeMoney(earnings.nightDifferential, 'earnings.nightDifferential');
  const bonusesTaxable = assertNonNegativeMoney(earnings.bonusesTaxable, 'earnings.bonusesTaxable');
  const bonusesNonTaxable = assertNonNegativeMoney(earnings.bonusesNonTaxable, 'earnings.bonusesNonTaxable');
  const otherTaxable = assertNonNegativeMoney(earnings.otherTaxableEarnings, 'earnings.otherTaxableEarnings');
  const otherNonTaxable = assertNonNegativeMoney(earnings.otherNonTaxableEarnings, 'earnings.otherNonTaxableEarnings');

  const grossCompensation = basicPay
    .add(taxableAllowances)
    .add(nonTaxableAllowances)
    .add(overtimePay)
    .add(holidayPay)
    .add(nightDifferential)
    .add(bonusesTaxable)
    .add(bonusesNonTaxable)
    .add(otherTaxable)
    .add(otherNonTaxable);

  const initialTaxableIncome = basicPay
    .add(taxableAllowances)
    .add(overtimePay)
    .add(holidayPay)
    .add(nightDifferential)
    .add(bonusesTaxable)
    .add(otherTaxable);

  return {
    basicPay,
    grossCompensation,
    initialTaxableIncome,
  };
}

interface RawFormulaOutput {
  adjustedBase: Decimal;
  eeAmount: Decimal;
  erAmount: Decimal;
  effectiveEeRate: number;
  effectiveEeFixed: number;
  effectiveErRate: number;
  effectiveErFixed: number;
  matchedBracket: StatutoryBracket | null;
  progressiveBreakdown?: ProgressiveTaxBracketBreakdown[];
  explanation: string;
}

function evaluateRuleFormula(rule: StatutoryRule, baseAmount: Decimal): RawFormulaOutput {
  switch (rule.calculationMethod) {
    case 'PERCENTAGE_CAPPED': {
      const floor = rule.floorAmount !== null ? Decimal.from(rule.floorAmount) : null;
      const ceiling = rule.ceilingAmount !== null ? Decimal.from(rule.ceilingAmount) : null;
      const clamped = baseAmount.isZero() ? Decimal.ZERO : baseAmount.clamp(floor, ceiling);
      const ee = baseAmount.isZero()
        ? Decimal.ZERO
        : clamped.mul(rule.eeRate).add(rule.eeFixed);
      const er = baseAmount.isZero()
        ? Decimal.ZERO
        : clamped.mul(rule.erRate).add(rule.erFixed);

      return {
        adjustedBase: clamped,
        eeAmount: ee,
        erAmount: er,
        effectiveEeRate: rule.eeRate,
        effectiveEeFixed: rule.eeFixed,
        effectiveErRate: rule.erRate,
        effectiveErFixed: rule.erFixed,
        matchedBracket: null,
        explanation: `PERCENTAGE_CAPPED: base ${baseAmount.toFixed(2)} clamped to ${clamped.toFixed(2)} (floor=${rule.floorAmount ?? 'none'}, ceiling=${rule.ceilingAmount ?? 'none'}); EE=${clamped.toFixed(2)}*${rule.eeRate}+${rule.eeFixed}, ER=${clamped.toFixed(2)}*${rule.erRate}+${rule.erFixed}`,
      };
    }

    case 'BRACKET_MSC': {
      const issues = validateBracketSet(rule.calculationMethod, rule.contributionMode, rule.brackets);
      if (issues.length > 0) {
        throw new StatutoryDomainError('INVALID_BRACKETS', issues[0].message, {
          ruleCode: rule.code,
          details: { issues },
        });
      }

      if (baseAmount.isZero()) {
        return {
          adjustedBase: Decimal.ZERO,
          eeAmount: Decimal.ZERO,
          erAmount: Decimal.ZERO,
          effectiveEeRate: 0,
          effectiveEeFixed: 0,
          effectiveErRate: 0,
          effectiveErFixed: 0,
          matchedBracket: null,
          explanation: `BRACKET_MSC: zero salary base produces 0.00 contribution`,
        };
      }

      const sorted = [...rule.brackets].sort((a, b) => a.sortOrder - b.sortOrder);
      const matched = sorted.find((b) => {
        const minOk = baseAmount.gte(b.minAmount);
        const maxOk = b.maxAmount === null || baseAmount.lte(b.maxAmount);
        return minOk && maxOk;
      });

      if (!matched) {
        throw new StatutoryDomainError(
          'NO_MATCHING_BRACKET',
          `No BRACKET_MSC bracket matched salary base ${baseAmount.toFixed(2)} for rule ${rule.code}`,
          { ruleCode: rule.code }
        );
      }

      if (matched.creditedBase === null || matched.creditedBase <= 0) {
        throw new StatutoryDomainError(
          'MISSING_CREDITED_BASE',
          `Matched bracket #${matched.sortOrder} for rule ${rule.code} is missing positive credited_base`,
          { ruleCode: rule.code }
        );
      }

      const credited = Decimal.from(matched.creditedBase);
      const ee = credited.mul(matched.eeRate).add(matched.eeFixed);
      const er = credited.mul(matched.erRate).add(matched.erFixed);

      return {
        adjustedBase: credited,
        eeAmount: ee,
        erAmount: er,
        effectiveEeRate: matched.eeRate,
        effectiveEeFixed: matched.eeFixed,
        effectiveErRate: matched.erRate,
        effectiveErFixed: matched.erFixed,
        matchedBracket: matched,
        explanation: `BRACKET_MSC: base ${baseAmount.toFixed(2)} matched bracket #${matched.sortOrder} [${matched.minAmount}..${matched.maxAmount ?? '∞'}] -> MSC=${credited.toFixed(2)}; EE=${credited.toFixed(2)}*${matched.eeRate}+${matched.eeFixed}, ER=${credited.toFixed(2)}*${matched.erRate}+${matched.erFixed}`,
      };
    }

    case 'PROGRESSIVE_TAX': {
      const issues = validateBracketSet(rule.calculationMethod, rule.contributionMode, rule.brackets);
      if (issues.length > 0) {
        throw new StatutoryDomainError('INVALID_BRACKETS', issues[0].message, {
          ruleCode: rule.code,
          details: { issues },
        });
      }

      if (baseAmount.lte(Decimal.ZERO)) {
        return {
          adjustedBase: Decimal.ZERO,
          eeAmount: Decimal.ZERO,
          erAmount: Decimal.ZERO,
          effectiveEeRate: 0,
          effectiveEeFixed: 0,
          effectiveErRate: 0,
          effectiveErFixed: 0,
          matchedBracket: null,
          progressiveBreakdown: [],
          explanation: `PROGRESSIVE_TAX: non-positive taxable base produces 0.00 tax`,
        };
      }

      const sorted = [...rule.brackets].sort((a, b) => a.sortOrder - b.sortOrder);
      let totalTax = Decimal.ZERO;
      const breakdown: ProgressiveTaxBracketBreakdown[] = [];
      let topMatched: StatutoryBracket | null = null;

      for (const b of sorted) {
        const min = Decimal.from(b.minAmount);
        if (baseAmount.lte(min)) {
          break;
        }
        const upper = b.maxAmount !== null ? Decimal.min(baseAmount, Decimal.from(b.maxAmount)) : baseAmount;
        const taxableInBracket = upper.sub(min);
        if (taxableInBracket.lte(Decimal.ZERO)) {
          continue;
        }
        const bracketTax = Decimal.from(b.eeFixed).add(taxableInBracket.mul(b.eeRate));
        totalTax = totalTax.add(bracketTax);
        topMatched = b;
        breakdown.push({
          sortOrder: b.sortOrder,
          minAmount: b.minAmount,
          maxAmount: b.maxAmount,
          taxableInBracket: taxableInBracket.toNumber(4, rule.roundingMode),
          eeFixed: b.eeFixed,
          eeRate: b.eeRate,
          taxForBracket: bracketTax.toNumber(4, rule.roundingMode),
        });
      }

      // Guard against negative tax
      if (totalTax.isNegative()) {
        totalTax = Decimal.ZERO;
      }

      return {
        adjustedBase: baseAmount,
        eeAmount: totalTax,
        erAmount: Decimal.ZERO,
        effectiveEeRate: topMatched?.eeRate ?? 0,
        effectiveEeFixed: topMatched?.eeFixed ?? 0,
        effectiveErRate: 0,
        effectiveErFixed: 0,
        matchedBracket: topMatched,
        progressiveBreakdown: breakdown,
        explanation: `PROGRESSIVE_TAX: marginal calculation across ${breakdown.length} bracket(s) on taxable base ${baseAmount.toFixed(2)}`,
      };
    }

    case 'FLAT_AMOUNT': {
      const ee = Decimal.from(rule.flatEeAmount);
      const er = Decimal.from(rule.flatErAmount);
      return {
        adjustedBase: baseAmount,
        eeAmount: ee,
        erAmount: er,
        effectiveEeRate: 0,
        effectiveEeFixed: rule.flatEeAmount,
        effectiveErRate: 0,
        effectiveErFixed: rule.flatErAmount,
        matchedBracket: null,
        explanation: `FLAT_AMOUNT (${rule.periodType}): EE=${ee.toFixed(2)}, ER=${er.toFixed(2)}`,
      };
    }

    default:
      throw new StatutoryDomainError(
        'UNSUPPORTED_CALCULATION_METHOD',
        `Unsupported calculation method "${String(rule.calculationMethod)}"`,
        { ruleCode: rule.code }
      );
  }
}

function applySplitEqual(
  fullAmount: Decimal,
  cutoffNumber: 1 | 2,
  precision: number,
  roundingMode: RoundingMode
): Decimal {
  const fullRounded = fullAmount.round(precision, roundingMode);
  const firstHalf = fullRounded.div(2, precision, roundingMode);
  if (cutoffNumber === 1) {
    return firstHalf;
  }
  // Second cutoff absorbs exact remainder so cutoff1 + cutoff2 === fullRounded
  return fullRounded.sub(firstHalf);
}

/**
 * Pure, deterministic 9-stage statutory & tax calculation service.
 * Accepts rules and eligibility overrides loaded from PostgreSQL.
 */
export function calculateStatutoryDeductions(
  input: StatutoryCalculationInput,
  candidateRules: StatutoryRule[],
  orgEligibilityOverrides: StatutoryEligibility[] = []
): StatutoryCalculationResult {
  // Stage 1 — Validate inputs
  if (!input.organizationId) {
    throw new StatutoryDomainError('MISSING_ORGANIZATION', 'organizationId is required');
  }
  if (!input.employee?.employeeId) {
    throw new StatutoryDomainError('MISSING_EMPLOYEE', 'employee.employeeId is required');
  }
  if (!input.employee.employmentType || !/^[A-Z][A-Z0-9_]{1,63}$/.test(input.employee.employmentType.trim().toUpperCase())) {
    throw new StatutoryDomainError(
      'INVALID_EMPLOYMENT_TYPE',
      `Invalid employmentType "${input.employee.employmentType}"`
    );
  }
  if (input.cutoffNumber !== 1 && input.cutoffNumber !== 2) {
    throw new StatutoryDomainError('INVALID_CUTOFF', 'cutoffNumber must be 1 or 2');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.payrollDate)) {
    throw new StatutoryDomainError('INVALID_PAYROLL_DATE', 'payrollDate must be YYYY-MM-DD');
  }
  if (!input.countryCode || input.countryCode.trim().length !== 2) {
    throw new StatutoryDomainError('INVALID_COUNTRY', 'countryCode must be a 2-letter ISO code');
  }

  const currencyPrecision = getCurrencyPrecision(input.currency || 'PHP');
  const periodKey = input.payrollPeriodKey ?? input.payrollDate.slice(0, 7);

  // Stage 2 — Resolve applicable rules
  const resolvedRules = resolveStatutoryRulesFromCandidates(candidateRules, {
    organizationId: input.organizationId,
    payrollDate: input.payrollDate,
    countryCode: input.countryCode,
    sector: input.sector,
  });

  if (resolvedRules.length === 0) {
    throw new StatutoryDomainError(
      'NO_APPLICABLE_RULES',
      `No active statutory rules resolved for ${input.countryCode}/${input.sector} on ${input.payrollDate}`
    );
  }

  // Validate each resolved rule configuration upfront
  for (const rule of resolvedRules) {
    validateRuleConfiguration({
      code: rule.code,
      calculationMethod: rule.calculationMethod,
      contributionMode: rule.contributionMode,
      salaryBaseType: rule.salaryBaseType,
      isTaxDeductible: rule.isTaxDeductible,
      floorAmount: rule.floorAmount,
      ceilingAmount: rule.ceilingAmount,
      eeRate: rule.eeRate,
      eeFixed: rule.eeFixed,
      erRate: rule.erRate,
      erFixed: rule.erFixed,
      flatEeAmount: rule.flatEeAmount,
      flatErAmount: rule.flatErAmount,
      effectiveFrom: rule.effectiveFrom,
      effectiveTo: rule.effectiveTo,
      brackets: rule.brackets,
    });
  }

  // Stage 4 — Build salary bases (current cutoff & optional prior cutoff)
  const currentBases = deriveSalaryBases(input.earnings);
  const priorBases = input.priorCutoffEarnings ? deriveSalaryBases(input.priorCutoffEarnings) : null;

  // Tracking context across ordered execution
  let cumulativeTaxDeductibleEe = Decimal.ZERO;
  let totalEe = Decimal.ZERO;
  let totalEr = Decimal.ZERO;
  const allLines: StatutoryCalculationLine[] = [];
  const warnings: StatutoryCalculationWarning[] = [];

  // Stage 5, 6, 7, 8 — Execute rules in ascending computation_order
  for (const rule of resolvedRules) {
    // Stage 3 — Resolve eligibility
    const eligibility = resolveEligibilityForRule(
      rule,
      input.employee.employmentType,
      orgEligibilityOverrides
    );

    const precision = Math.min(rule.roundingPrecision ?? currencyPrecision, currencyPrecision);
    const roundingMode = rule.roundingMode ?? 'HALF_UP';

    // Select salary base for this rule
    const selectBase = (bases: DerivedEarnings, taxDeductibleSoFar: Decimal): Decimal => {
      switch (rule.salaryBaseType) {
        case 'BASIC_PAY':
          return bases.basicPay;
        case 'GROSS_COMPENSATION':
          return bases.grossCompensation;
        case 'TAXABLE_INCOME': {
          const reduced = bases.initialTaxableIncome.sub(taxDeductibleSoFar);
          return reduced.isNegative() ? Decimal.ZERO : reduced;
        }
        default:
          throw new StatutoryDomainError('INVALID_SALARY_BASE', `Unsupported salaryBaseType "${String(rule.salaryBaseType)}"`, {
            ruleCode: rule.code,
          });
      }
    };

    const currentRuleBase = selectBase(currentBases, cumulativeTaxDeductibleEe);
    let effectiveInputBase = currentRuleBase;

    // For ACTUAL_ACCUMULATED on cutoff 2, validate & sum prior cutoff earnings
    let priorLine: PriorCutoffStatutoryLine | undefined;
    if (rule.deductionSchedule === 'ACTUAL_ACCUMULATED' && input.cutoffNumber === 2) {
      if (!input.priorCutoffStatutoryLines || input.priorCutoffStatutoryLines.length === 0) {
        throw new StatutoryDomainError(
          'MISSING_PRIOR_CUTOFF_DATA',
          `ACTUAL_ACCUMULATED rule ${rule.code} on cutoff 2 requires persisted priorCutoffStatutoryLines`,
          { ruleCode: rule.code }
        );
      }

      const matchingPrior = input.priorCutoffStatutoryLines.filter(
        (l) => l.ruleCode.toUpperCase() === rule.code.toUpperCase()
      );

      if (matchingPrior.length === 0) {
        throw new StatutoryDomainError(
          'MISSING_PRIOR_CUTOFF_DATA',
          `Missing prior cutoff snapshot for rule ${rule.code} in period ${periodKey}`,
          { ruleCode: rule.code }
        );
      }
      if (matchingPrior.length > 1) {
        throw new StatutoryDomainError(
          'DUPLICATE_PRIOR_CUTOFF_DATA',
          `Multiple prior cutoff snapshots found for rule ${rule.code} in period ${periodKey}`,
          { ruleCode: rule.code }
        );
      }

      priorLine = matchingPrior[0];
      if (
        priorLine.organizationId !== input.organizationId ||
        priorLine.employeeId !== input.employee.employeeId ||
        priorLine.payrollPeriodKey !== periodKey ||
        priorLine.cutoffNumber !== 1
      ) {
        throw new StatutoryDomainError(
          'INCONSISTENT_PRIOR_CUTOFF_DATA',
          `Prior cutoff snapshot for rule ${rule.code} does not match organization, employee, period (${periodKey}), or cutoff 1`,
          { ruleCode: rule.code }
        );
      }

      let priorBaseContribution: Decimal;
      if (priorBases) {
        priorBaseContribution = selectBase(priorBases, Decimal.ZERO);
      } else if (rule.salaryBaseType === 'BASIC_PAY' && priorLine.priorBasicPay !== undefined) {
        priorBaseContribution = Decimal.from(priorLine.priorBasicPay);
      } else if (rule.salaryBaseType === 'GROSS_COMPENSATION' && priorLine.priorGrossCompensation !== undefined) {
        priorBaseContribution = Decimal.from(priorLine.priorGrossCompensation);
      } else if (rule.salaryBaseType === 'TAXABLE_INCOME' && priorLine.priorTaxableIncome !== undefined) {
        priorBaseContribution = Decimal.from(priorLine.priorTaxableIncome);
      } else {
        priorBaseContribution = Decimal.from(priorLine.computationBase);
      }

      effectiveInputBase = priorBaseContribution.add(currentRuleBase);
    }

    // Evaluate core formula
    const raw = evaluateRuleFormula(rule, effectiveInputBase);

    // Apply contribution mode & eligibility mask BEFORE cutoff schedule
    const rawEe = eligibility.applyEeShare ? raw.eeAmount : Decimal.ZERO;
    const rawEr = eligibility.applyErShare ? raw.erAmount : Decimal.ZERO;

    const fullMonthlyEe = rawEe.round(precision, roundingMode);
    const fullMonthlyEr = rawEr.round(precision, roundingMode);

    // Stage 7 — Apply cutoff schedule
    let finalEe = Decimal.ZERO;
    let finalEr = Decimal.ZERO;
    let overDeductionEe: Decimal | undefined;
    let overDeductionEr: Decimal | undefined;

    if (rule.calculationMethod === 'FLAT_AMOUNT' && rule.periodType === 'PER_CUTOFF') {
      // Per-cutoff flat amount: never split in half and never multiplied by cutoff count
      if (rule.deductionSchedule === 'FIRST_CUTOFF' && input.cutoffNumber !== 1) {
        finalEe = Decimal.ZERO;
        finalEr = Decimal.ZERO;
      } else if (rule.deductionSchedule === 'SECOND_CUTOFF' && input.cutoffNumber !== 2) {
        finalEe = Decimal.ZERO;
        finalEr = Decimal.ZERO;
      } else {
        finalEe = fullMonthlyEe;
        finalEr = fullMonthlyEr;
      }
    } else {
      switch (rule.deductionSchedule) {
        case 'SPLIT_EQUAL':
          finalEe = applySplitEqual(fullMonthlyEe, input.cutoffNumber, precision, roundingMode);
          finalEr = applySplitEqual(fullMonthlyEr, input.cutoffNumber, precision, roundingMode);
          break;

        case 'FIRST_CUTOFF':
          if (input.cutoffNumber === 1) {
            finalEe = fullMonthlyEe;
            finalEr = fullMonthlyEr;
          }
          break;

        case 'SECOND_CUTOFF':
          if (input.cutoffNumber === 2) {
            finalEe = fullMonthlyEe;
            finalEr = fullMonthlyEr;
          }
          break;

        case 'ACTUAL_ACCUMULATED':
          if (input.cutoffNumber === 1) {
            finalEe = fullMonthlyEe;
            finalEr = fullMonthlyEr;
          } else {
            const priorEe = Decimal.from(priorLine!.eeAmount).round(precision, roundingMode);
            const priorEr = Decimal.from(priorLine!.erAmount).round(precision, roundingMode);
            const remainingEe = fullMonthlyEe.sub(priorEe);
            const remainingEr = fullMonthlyEr.sub(priorEr);

            if (remainingEe.isNegative()) {
              overDeductionEe = remainingEe.abs();
              finalEe = Decimal.ZERO;
              warnings.push({
                code: 'OVER_DEDUCTION_ADJUSTMENT',
                ruleCode: rule.code,
                message: `First cutoff EE deduction (${priorEe.toFixed(precision)}) exceeded full monthly amount (${fullMonthlyEe.toFixed(precision)}) by ${overDeductionEe.toFixed(precision)}; second cutoff EE clamped to 0.00 pending explicit adjustment`,
                details: {
                  overDeductionEe: overDeductionEe.toNumber(precision, roundingMode),
                  priorEe: priorEe.toNumber(precision, roundingMode),
                  fullMonthlyEe: fullMonthlyEe.toNumber(precision, roundingMode),
                },
              });
            } else {
              finalEe = remainingEe;
            }

            if (remainingEr.isNegative()) {
              overDeductionEr = remainingEr.abs();
              finalEr = Decimal.ZERO;
              warnings.push({
                code: 'OVER_DEDUCTION_ADJUSTMENT_ER',
                ruleCode: rule.code,
                message: `First cutoff ER contribution (${priorEr.toFixed(precision)}) exceeded full monthly amount (${fullMonthlyEr.toFixed(precision)}) by ${overDeductionEr.toFixed(precision)}; second cutoff ER clamped to 0.00`,
                details: {
                  overDeductionEr: overDeductionEr.toNumber(precision, roundingMode),
                },
              });
            } else {
              finalEr = remainingEr;
            }
          }
          break;
      }
    }

    // Stage 6 — Accumulate tax-deductible EMPLOYEE deductions only (never ER!)
    if (rule.isTaxDeductible && !finalEe.isZero()) {
      cumulativeTaxDeductibleEe = cumulativeTaxDeductibleEe.add(finalEe);
    }

    totalEe = totalEe.add(finalEe);
    totalEr = totalEr.add(finalEr);

    const snapshot: AppliedBracketSnapshot = {
      calculationMethod: rule.calculationMethod,
      contributionMode: rule.contributionMode,
      salaryBaseType: rule.salaryBaseType,
      deductionSchedule: rule.deductionSchedule,
      periodType: rule.periodType,
      versionNumber: rule.versionNumber,
      effectiveFrom: rule.effectiveFrom,
      effectiveTo: rule.effectiveTo,
      eeRate: raw.effectiveEeRate,
      eeFixed: raw.effectiveEeFixed,
      erRate: raw.effectiveErRate,
      erFixed: raw.effectiveErFixed,
      floorAmount: rule.floorAmount,
      ceilingAmount: rule.ceilingAmount,
      matchedBracket: raw.matchedBracket
        ? {
            id: raw.matchedBracket.id,
            sortOrder: raw.matchedBracket.sortOrder,
            minAmount: raw.matchedBracket.minAmount,
            maxAmount: raw.matchedBracket.maxAmount,
            creditedBase: raw.matchedBracket.creditedBase,
            eeRate: raw.matchedBracket.eeRate,
            eeFixed: raw.matchedBracket.eeFixed,
            erRate: raw.matchedBracket.erRate,
            erFixed: raw.matchedBracket.erFixed,
          }
        : null,
      progressiveBreakdown: raw.progressiveBreakdown,
      cutoffAdjustment: {
        schedule: rule.deductionSchedule,
        cutoffNumber: input.cutoffNumber,
        fullMonthlyEeAmount: fullMonthlyEe.toNumber(precision, roundingMode),
        fullMonthlyErAmount: fullMonthlyEr.toNumber(precision, roundingMode),
        priorCutoffEeAmount: priorLine ? priorLine.eeAmount : undefined,
        priorCutoffErAmount: priorLine ? priorLine.erAmount : undefined,
        overDeductionAdjustmentEe: overDeductionEe?.toNumber(precision, roundingMode),
        overDeductionAdjustmentEr: overDeductionEr?.toNumber(precision, roundingMode),
      },
    };

    allLines.push({
      ruleId: rule.id,
      ruleCode: rule.code,
      ruleName: rule.name,
      calculationMethod: rule.calculationMethod,
      contributionMode: rule.contributionMode,
      salaryBaseType: rule.salaryBaseType,
      originalSalaryBase: effectiveInputBase.toNumber(precision, roundingMode),
      adjustedCalculationBase: raw.adjustedBase.toNumber(precision, roundingMode),
      appliedBracket: snapshot,
      eeRate: raw.effectiveEeRate,
      eeFixed: raw.effectiveEeFixed,
      erRate: raw.effectiveErRate,
      erFixed: raw.effectiveErFixed,
      employeeAmount: finalEe.toNumber(precision, roundingMode),
      employerAmount: finalEr.toNumber(precision, roundingMode),
      cutoffSchedule: rule.deductionSchedule,
      effectiveRuleVersion: rule.versionNumber,
      isTaxDeductible: rule.isTaxDeductible,
      eligibilityApplied: eligibility,
      calculationExplanation: `${raw.explanation} | schedule=${rule.deductionSchedule} (cutoff ${input.cutoffNumber}) | eligibility(EE=${eligibility.applyEeShare}, ER=${eligibility.applyErShare}, ${eligibility.source})`,
    });
  }

  const netTaxable = currentBases.initialTaxableIncome.sub(cumulativeTaxDeductibleEe);
  const clampedNetTaxable = netTaxable.isNegative() ? Decimal.ZERO : netTaxable;

  // Stage 9 — Return structured result
  return {
    organizationId: input.organizationId,
    payrollDate: input.payrollDate,
    cutoffNumber: input.cutoffNumber,
    currency: (input.currency || 'PHP').trim().toUpperCase(),
    countryCode: input.countryCode.trim().toUpperCase(),
    sector: input.sector,
    employeeDeductions: allLines.filter((l) => l.employeeAmount > 0 || l.contributionMode !== 'EMPLOYER_ONLY'),
    employerContributions: allLines.filter((l) => l.employerAmount > 0 || l.contributionMode !== 'EMPLOYEE_ONLY'),
    allLines,
    totalEmployeeDeductions: totalEe.toNumber(currencyPrecision, 'HALF_UP'),
    totalEmployerContributions: totalEr.toNumber(currencyPrecision, 'HALF_UP'),
    basicPay: currentBases.basicPay.toNumber(currencyPrecision, 'HALF_UP'),
    grossCompensation: currentBases.grossCompensation.toNumber(currencyPrecision, 'HALF_UP'),
    taxableIncomeBeforeStatutoryDeductions: currentBases.initialTaxableIncome.toNumber(currencyPrecision, 'HALF_UP'),
    taxDeductibleEmployeeContributions: cumulativeTaxDeductibleEe.toNumber(currencyPrecision, 'HALF_UP'),
    netTaxableIncome: clampedNetTaxable.toNumber(currencyPrecision, 'HALF_UP'),
    calculationWarnings: warnings,
    calculationMetadata: {
      resolvedRuleCount: resolvedRules.length,
      executedRuleCodes: resolvedRules.map((r) => r.code),
      computedAt: new Date().toISOString(),
    },
  };
}
