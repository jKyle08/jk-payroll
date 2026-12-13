import { describe, it, expect } from 'vitest';
import { Decimal } from '../src/shared/utils/decimal.js';
import {
  calculateStatutoryDeductions,
  deriveSalaryBases,
} from '../src/features/statutory/statutory-calculation.service.js';
import {
  resolveStatutoryRulesFromCandidates,
  resolveEligibilityForRule,
} from '../src/features/statutory/statutory-resolver.service.js';
import {
  exportBracketsToCsv,
  generateBracketCsvTemplate,
  parseAndValidateBracketCsv,
  validateBracketSet,
} from '../src/features/statutory/statutory-validation.js';
import type {
  StatutoryBracket,
  StatutoryEligibility,
  StatutoryRule,
} from '../src/features/statutory/types.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const EMP_ID = '22222222-2222-4222-8222-222222222222';

function makeRule(overrides: Partial<StatutoryRule>): StatutoryRule {
  return {
    id: overrides.id ?? 'rule-1',
    organizationId: overrides.organizationId ?? null,
    parentSystemRuleId: null,
    previousVersionId: null,
    versionNumber: 1,
    code: 'TEST_RULE',
    name: 'Test Rule',
    description: null,
    countryCode: 'PH',
    sector: 'PRIVATE',
    contributionMode: 'SHARED',
    calculationMethod: 'PERCENTAGE_CAPPED',
    salaryBaseType: 'BASIC_PAY',
    deductionSchedule: 'SPLIT_EQUAL',
    periodType: 'MONTHLY',
    computationOrder: 10,
    isTaxDeductible: false,
    floorAmount: null,
    ceilingAmount: null,
    eeRate: 0,
    eeFixed: 0,
    erRate: 0,
    erFixed: 0,
    flatEeAmount: 0,
    flatErAmount: 0,
    roundingPrecision: 2,
    roundingMode: 'HALF_UP',
    effectiveFrom: '2025-01-01',
    effectiveTo: null,
    isActive: true,
    sourceReference: null,
    sourceUrl: null,
    sourceEffectiveDate: null,
    verifiedAt: null,
    createdBy: null,
    updatedBy: null,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    brackets: [],
    ...overrides,
  };
}

function makePhilHealthRule(overrides: Partial<StatutoryRule> = {}): StatutoryRule {
  return makeRule({
    id: 'sys-philhealth',
    code: 'PHILHEALTH',
    name: 'PhilHealth',
    sector: 'ALL',
    contributionMode: 'SHARED',
    calculationMethod: 'PERCENTAGE_CAPPED',
    salaryBaseType: 'BASIC_PAY',
    deductionSchedule: 'FIRST_CUTOFF',
    computationOrder: 20,
    isTaxDeductible: true,
    floorAmount: 10000,
    ceilingAmount: 100000,
    eeRate: 0.025,
    erRate: 0.025,
    ...overrides,
  });
}

function makeSssRule(overrides: Partial<StatutoryRule> = {}): StatutoryRule {
  const brackets: StatutoryBracket[] = [
    { id: 'b1', ruleId: 'sys-sss', sortOrder: 1, minAmount: 0, maxAmount: 5249.99, creditedBase: 5000, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 10 },
    { id: 'b2', ruleId: 'sys-sss', sortOrder: 2, minAmount: 5250, maxAmount: 14749.99, creditedBase: 10000, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 10 },
    { id: 'b3', ruleId: 'sys-sss', sortOrder: 3, minAmount: 14750, maxAmount: 34749.99, creditedBase: 20000, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 30 },
    { id: 'b4', ruleId: 'sys-sss', sortOrder: 4, minAmount: 34750, maxAmount: null, creditedBase: 35000, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 30 },
  ];
  return makeRule({
    id: 'sys-sss',
    code: 'SSS',
    name: 'SSS',
    sector: 'PRIVATE',
    contributionMode: 'SHARED',
    calculationMethod: 'BRACKET_MSC',
    salaryBaseType: 'GROSS_COMPENSATION',
    deductionSchedule: 'FIRST_CUTOFF',
    computationOrder: 10,
    isTaxDeductible: true,
    brackets,
    ...overrides,
  });
}

function makeBirRule(overrides: Partial<StatutoryRule> = {}): StatutoryRule {
  const brackets: StatutoryBracket[] = [
    { id: 't1', ruleId: 'sys-bir', sortOrder: 1, minAmount: 0, maxAmount: 20833, creditedBase: null, eeRate: 0, eeFixed: 0, erRate: 0, erFixed: 0 },
    { id: 't2', ruleId: 'sys-bir', sortOrder: 2, minAmount: 20833, maxAmount: 33333, creditedBase: null, eeRate: 0.15, eeFixed: 0, erRate: 0, erFixed: 0 },
    { id: 't3', ruleId: 'sys-bir', sortOrder: 3, minAmount: 33333, maxAmount: 66667, creditedBase: null, eeRate: 0.2, eeFixed: 0, erRate: 0, erFixed: 0 },
    { id: 't4', ruleId: 'sys-bir', sortOrder: 4, minAmount: 66667, maxAmount: 166667, creditedBase: null, eeRate: 0.25, eeFixed: 0, erRate: 0, erFixed: 0 },
    { id: 't5', ruleId: 'sys-bir', sortOrder: 5, minAmount: 166667, maxAmount: 666667, creditedBase: null, eeRate: 0.3, eeFixed: 0, erRate: 0, erFixed: 0 },
    { id: 't6', ruleId: 'sys-bir', sortOrder: 6, minAmount: 666667, maxAmount: null, creditedBase: null, eeRate: 0.35, eeFixed: 0, erRate: 0, erFixed: 0 },
  ];
  return makeRule({
    id: 'sys-bir',
    code: 'BIR_WTAX',
    name: 'BIR Withholding Tax',
    sector: 'ALL',
    contributionMode: 'EMPLOYEE_ONLY',
    calculationMethod: 'PROGRESSIVE_TAX',
    salaryBaseType: 'TAXABLE_INCOME',
    deductionSchedule: 'FIRST_CUTOFF',
    computationOrder: 90,
    isTaxDeductible: false,
    brackets,
    ...overrides,
  });
}

describe('Exact Decimal Arithmetic (BigInt-backed)', () => {
  it('avoids IEEE-754 floating-point drift on 0.1 + 0.2 and rounding modes', () => {
    expect(Decimal.from('0.1').add('0.2').toFixed(2)).toBe('0.30');
    expect(Decimal.from('100.005').toFixed(2, 'HALF_UP')).toBe('100.01');
    expect(Decimal.from('100.005').toFixed(2, 'HALF_EVEN')).toBe('100.00');
    expect(Decimal.from('100.015').toFixed(2, 'HALF_EVEN')).toBe('100.02');
    expect(Decimal.from('100.009').toFixed(2, 'DOWN')).toBe('100.00');
    expect(Decimal.from('100.001').toFixed(2, 'UP')).toBe('100.01');
  });
});

describe('Statutory Calculation Engine — All 4 Formula Methods', () => {
  it('PERCENTAGE_CAPPED: clamps below floor, mid-range, and above ceiling', () => {
    const rule = makePhilHealthRule();

    // Below floor (8,000 -> clamped to 10,000 -> EE 250, ER 250)
    const below = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 8000 },
      },
      [rule]
    );
    expect(below.allLines[0].adjustedCalculationBase).toBe(10000);
    expect(below.totalEmployeeDeductions).toBe(250);
    expect(below.totalEmployerContributions).toBe(250);

    // Mid-range (30,000 -> EE 750, ER 750)
    const mid = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 30000 },
      },
      [rule]
    );
    expect(mid.totalEmployeeDeductions).toBe(750);
    expect(mid.totalEmployerContributions).toBe(750);

    // Above ceiling (150,000 -> clamped to 100,000 -> EE 2500, ER 2500)
    const above = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 150000 },
      },
      [rule]
    );
    expect(above.allLines[0].adjustedCalculationBase).toBe(100000);
    expect(above.totalEmployeeDeductions).toBe(2500);
    expect(above.totalEmployerContributions).toBe(2500);
  });

  it('BRACKET_MSC: resolves exact bracket boundaries, open-ended final bracket, and fixed EC levy', () => {
    const sss = makeSssRule();

    // Exact boundary 5249.99 -> MSC 5000, EE 250, ER 500 + 10 EC = 510
    const b1 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 5249.99 },
      },
      [sss]
    );
    expect(b1.allLines[0].adjustedCalculationBase).toBe(5000);
    expect(b1.allLines[0].employeeAmount).toBe(250);
    expect(b1.allLines[0].employerAmount).toBe(510);
    expect(b1.allLines[0].appliedBracket.matchedBracket?.sortOrder).toBe(1);

    // Open-ended final bracket 80,000 -> MSC 35000, EE 1750, ER 3500 + 30 EC = 3530
    const b4 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 80000 },
      },
      [sss]
    );
    expect(b4.allLines[0].adjustedCalculationBase).toBe(35000);
    expect(b4.allLines[0].employeeAmount).toBe(1750);
    expect(b4.allLines[0].employerAmount).toBe(3530);
    expect(b4.allLines[0].appliedBracket.matchedBracket?.maxAmount).toBeNull();
  });

  it('PROGRESSIVE_TAX: calculates BIR marginal tax progressively and preserves bracket breakdown', () => {
    const bir = makeBirRule();
    // Taxable = 50,000:
    // [0..20833): 0
    // [20833..33333): 12,500 * 15% = 1,875.00
    // [33333..50000): 16,667 * 20% = 3,333.40
    // Total = 5,208.40
    const res = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 50000 },
      },
      [bir]
    );
    expect(res.totalEmployeeDeductions).toBe(5208.4);
    expect(res.totalEmployerContributions).toBe(0);
    expect(res.allLines[0].appliedBracket.progressiveBreakdown).toHaveLength(3);
  });

  it('FLAT_AMOUNT: supports monthly vs PER_CUTOFF without double multiplication', () => {
    const perCutoffLevy = makeRule({
      id: 'flat-1',
      code: 'UNION_DUES',
      name: 'Union Dues',
      contributionMode: 'EMPLOYEE_ONLY',
      calculationMethod: 'FLAT_AMOUNT',
      salaryBaseType: 'BASIC_PAY',
      deductionSchedule: 'SPLIT_EQUAL',
      periodType: 'PER_CUTOFF',
      flatEeAmount: 150,
      flatErAmount: 0,
    });
    const r1 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 25000 },
      },
      [perCutoffLevy]
    );
    expect(r1.totalEmployeeDeductions).toBe(150);
    expect(r1.totalEmployerContributions).toBe(0);
  });

  it('Tax-deductible EE shares reduce taxable income while ER shares NEVER reduce taxable income', () => {
    const sss = makeSssRule({ computationOrder: 10, isTaxDeductible: true });
    const philhealth = makePhilHealthRule({ computationOrder: 20, isTaxDeductible: true });
    const erLevy = makeRule({
      id: 'er-only',
      code: 'EC_EXTRA',
      name: 'Employer Levy',
      contributionMode: 'EMPLOYER_ONLY',
      calculationMethod: 'FLAT_AMOUNT',
      salaryBaseType: 'BASIC_PAY',
      deductionSchedule: 'FIRST_CUTOFF',
      computationOrder: 25,
      isTaxDeductible: false,
      flatErAmount: 500,
    });
    const bir = makeBirRule({ computationOrder: 90 });

    // Basic = 40,000:
    // SSS: MSC 35,000 -> EE = 1,750, ER = 3,530
    // PhilHealth: 40,000 * 2.5% -> EE = 1,000, ER = 1,000
    // ER Levy: EE = 0, ER = 500
    // Tax-deductible EE = 2,750 -> Net taxable = 37,250
    // BIR on 37,250: 1,875 + (37,250 - 33,333) * 0.20 = 1,875 + 783.40 = 2,658.40
    const res = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 40000 },
      },
      [bir, philhealth, erLevy, sss] // intentionally unsorted to test computationOrder sorting
    );

    expect(res.calculationMetadata.executedRuleCodes).toEqual([
      'SSS',
      'PHILHEALTH',
      'EC_EXTRA',
      'BIR_WTAX',
    ]);
    expect(res.taxDeductibleEmployeeContributions).toBe(2750);
    expect(res.netTaxableIncome).toBe(37250);
    const birLine = res.allLines.find((l) => l.ruleCode === 'BIR_WTAX')!;
    expect(birLine.employeeAmount).toBe(2658.4);
    expect(res.totalEmployerContributions).toBe(5030);
  });

  it('respects employment eligibility overrides (disabling EE or ER share independently)', () => {
    const ph = makePhilHealthRule();
    const override: StatutoryEligibility = {
      id: 'el-1',
      organizationId: ORG_ID,
      ruleCode: 'PHILHEALTH',
      employmentType: 'GOV_JO_COS',
      applyEeShare: true,
      applyErShare: false,
      notes: 'JO/COS shoulders EE only',
      createdAt: '',
      updatedAt: '',
    };

    const res = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'GOVERNMENT',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'GOV_JO_COS' },
        earnings: { basicPay: 20000 },
      },
      [ph],
      [override]
    );

    expect(res.allLines[0].employeeAmount).toBe(500);
    expect(res.allLines[0].employerAmount).toBe(0);
    expect(res.allLines[0].eligibilityApplied.source).toBe('ORGANIZATION_OVERRIDE');
  });

  it('handles zero earnings safely and rejects negative earnings', () => {
    const ph = makePhilHealthRule();
    const zeroRes = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 0 },
      },
      [ph]
    );
    expect(zeroRes.totalEmployeeDeductions).toBe(0);
    expect(zeroRes.totalEmployerContributions).toBe(0);

    expect(() => deriveSalaryBases({ basicPay: -100 })).toThrow(/cannot be negative/i);
  });
});

describe('Cutoff Schedules (SPLIT_EQUAL, FIRST_CUTOFF, SECOND_CUTOFF, ACTUAL_ACCUMULATED)', () => {
  it('SPLIT_EQUAL reconciles odd centavos deterministically so cutoff1 + cutoff2 === full monthly', () => {
    // 10,001 * 2.5% = 250.025 -> rounded HALF_UP = 250.03
    // cutoff1 = round(250.03 / 2) = 125.02; cutoff2 = 250.03 - 125.02 = 125.01; sum = 250.03
    const ph = makePhilHealthRule({ deductionSchedule: 'SPLIT_EQUAL' });

    const c1 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 10001 },
      },
      [ph]
    );
    const c2 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-30',
        cutoffNumber: 2,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 10001 },
      },
      [ph]
    );

    expect(c1.totalEmployeeDeductions).toBe(125.02);
    expect(c2.totalEmployeeDeductions).toBe(125.01);
    expect(Decimal.from(c1.totalEmployeeDeductions).add(c2.totalEmployeeDeductions).toNumber(2)).toBe(250.03);
  });

  it('FIRST_CUTOFF and SECOND_CUTOFF apply strictly to their designated cutoff', () => {
    const first = makePhilHealthRule({ id: 'r1', code: 'R1', deductionSchedule: 'FIRST_CUTOFF' });
    const second = makePhilHealthRule({ id: 'r2', code: 'R2', deductionSchedule: 'SECOND_CUTOFF', computationOrder: 21 });

    const cut1 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-15',
        cutoffNumber: 1,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 20000 },
      },
      [first, second]
    );
    expect(cut1.allLines.find((l) => l.ruleCode === 'R1')!.employeeAmount).toBe(500);
    expect(cut1.allLines.find((l) => l.ruleCode === 'R2')!.employeeAmount).toBe(0);

    const cut2 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-30',
        cutoffNumber: 2,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 20000 },
      },
      [first, second]
    );
    expect(cut2.allLines.find((l) => l.ruleCode === 'R1')!.employeeAmount).toBe(0);
    expect(cut2.allLines.find((l) => l.ruleCode === 'R2')!.employeeAmount).toBe(500);
  });

  it('ACTUAL_ACCUMULATED reconciles monthly total minus prior cutoff snapshot, rejects missing data, and flags over-deduction', () => {
    const sss = makeSssRule({ deductionSchedule: 'ACTUAL_ACCUMULATED' });

    // Cutoff 2 without prior snapshot -> rejected
    expect(() =>
      calculateStatutoryDeductions(
        {
          organizationId: ORG_ID,
          payrollDate: '2026-06-30',
          payrollPeriodKey: '2026-06',
          cutoffNumber: 2,
          countryCode: 'PH',
          sector: 'PRIVATE',
          currency: 'PHP',
          employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
          earnings: { basicPay: 10000 },
        },
        [sss]
      )
    ).toThrow(/requires persisted priorCutoffStatutoryLines/i);

    // Cutoff 1 earned 10,000 (MSC 10,000 -> EE 500, ER 1010)
    // Cutoff 2 earned 10,000 -> Accumulated 20,000 (MSC 20,000 -> Full EE 1,000, Full ER 2,030)
    // Remaining due: EE 500, ER 1,020
    const cut2 = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-30',
        payrollPeriodKey: '2026-06',
        cutoffNumber: 2,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 10000 },
        priorCutoffEarnings: { basicPay: 10000 },
        priorCutoffStatutoryLines: [
          {
            organizationId: ORG_ID,
            employeeId: EMP_ID,
            payrollPeriodKey: '2026-06',
            cutoffNumber: 1,
            ruleId: sss.id,
            ruleCode: 'SSS',
            computationBase: 10000,
            eeAmount: 500,
            erAmount: 1010,
          },
        ],
      },
      [sss]
    );
    expect(cut2.totalEmployeeDeductions).toBe(500);
    expect(cut2.totalEmployerContributions).toBe(1020);
    expect(cut2.calculationWarnings).toHaveLength(0);

    // Over-deduction case: prior EE = 1,200 > full monthly EE = 1,000 -> clamped to 0 + warning
    const overDeducted = calculateStatutoryDeductions(
      {
        organizationId: ORG_ID,
        payrollDate: '2026-06-30',
        payrollPeriodKey: '2026-06',
        cutoffNumber: 2,
        countryCode: 'PH',
        sector: 'PRIVATE',
        currency: 'PHP',
        employee: { employeeId: EMP_ID, employmentType: 'REGULAR' },
        earnings: { basicPay: 10000 },
        priorCutoffEarnings: { basicPay: 10000 },
        priorCutoffStatutoryLines: [
          {
            organizationId: ORG_ID,
            employeeId: EMP_ID,
            payrollPeriodKey: '2026-06',
            cutoffNumber: 1,
            ruleId: sss.id,
            ruleCode: 'SSS',
            computationBase: 10000,
            eeAmount: 1200,
            erAmount: 1010,
          },
        ],
      },
      [sss]
    );
    expect(overDeducted.totalEmployeeDeductions).toBe(0);
    expect(overDeducted.calculationWarnings.some((w) => w.code === 'OVER_DEDUCTION_ADJUSTMENT')).toBe(true);
  });
});

describe('Rule Resolution & Precedence', () => {
  it('prefers org customization over system default, exact sector over ALL, respects effective dates, and preserves unrelated system rules', () => {
    const sysAllPh = makePhilHealthRule({ id: 'sys-ph-all', sector: 'ALL', effectiveFrom: '2024-01-01' });
    const sysPrivPh = makePhilHealthRule({ id: 'sys-ph-priv', sector: 'PRIVATE', effectiveFrom: '2024-01-01' });
    const orgPrivPh = makePhilHealthRule({ id: 'org-ph-priv', organizationId: ORG_ID, sector: 'PRIVATE', effectiveFrom: '2025-01-01' });
    const futurePh = makePhilHealthRule({ id: 'org-ph-future', organizationId: ORG_ID, sector: 'PRIVATE', effectiveFrom: '2027-01-01' });
    const expiredSss = makeSssRule({ id: 'sys-sss-old', effectiveFrom: '2023-01-01', effectiveTo: '2024-12-31' });
    const activeSss = makeSssRule({ id: 'sys-sss-new', effectiveFrom: '2025-01-01', effectiveTo: null });

    const resolved2026 = resolveStatutoryRulesFromCandidates(
      [sysAllPh, sysPrivPh, orgPrivPh, futurePh, expiredSss, activeSss],
      { organizationId: ORG_ID, payrollDate: '2026-06-15', countryCode: 'PH', sector: 'PRIVATE' }
    );

    expect(resolved2026.map((r) => r.id)).toEqual(['sys-sss-new', 'org-ph-priv']);

    // Historical date 2024-06-15 falls back to sysPrivPh (exact sector over ALL) & expiredSss
    const resolved2024 = resolveStatutoryRulesFromCandidates(
      [sysAllPh, sysPrivPh, orgPrivPh, futurePh, expiredSss, activeSss],
      { organizationId: ORG_ID, payrollDate: '2024-06-15', countryCode: 'PH', sector: 'PRIVATE' }
    );
    expect(resolved2024.map((r) => r.id)).toEqual(['sys-sss-old', 'sys-ph-priv']);
  });

  it('rejects ambiguous overlapping rules in the same precedence tier', () => {
    const r1 = makePhilHealthRule({ id: 'org-1', organizationId: ORG_ID, sector: 'PRIVATE', effectiveFrom: '2025-01-01' });
    const r2 = makePhilHealthRule({ id: 'org-2', organizationId: ORG_ID, sector: 'PRIVATE', effectiveFrom: '2025-06-01' });

    expect(() =>
      resolveStatutoryRulesFromCandidates([r1, r2], {
        organizationId: ORG_ID,
        payrollDate: '2026-01-15',
        countryCode: 'PH',
        sector: 'PRIVATE',
      })
    ).toThrow(/Ambiguous statutory rule resolution/i);
  });

  it('resolves eligibility defaults correctly per contribution mode', () => {
    const eeOnly = makeBirRule();
    expect(resolveEligibilityForRule(eeOnly, 'REGULAR', [])).toEqual({
      applyEeShare: true,
      applyErShare: false,
      source: 'DEFAULT',
    });
  });
});

describe('Bracket Validation & CSV Import/Export', () => {
  it('round-trips brackets via CSV export and import cleanly', () => {
    const template = generateBracketCsvTemplate();
    const parsed = parseAndValidateBracketCsv(template, 'BRACKET_MSC', 'SHARED');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(2);

    const exported = exportBracketsToCsv(parsed.rows);
    const reparsed = parseAndValidateBracketCsv(exported, 'BRACKET_MSC', 'SHARED');
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.rows).toEqual(parsed.rows);
  });

  it('rejects forbidden authorization/tenant columns, overlapping ranges, and missing credited_base', () => {
    const forbidden = parseAndValidateBracketCsv(
      'organization_id,sort_order,min_amount,max_amount,credited_base,ee_rate,ee_fixed,er_rate,er_fixed\norg1,1,0,5000,5000,0.05,0,0.1,10',
      'BRACKET_MSC',
      'SHARED'
    );
    expect(forbidden.errors[0].message).toMatch(/Forbidden column/i);

    const overlap = validateBracketSet('BRACKET_MSC', 'SHARED', [
      { sortOrder: 1, minAmount: 0, maxAmount: 5500, creditedBase: 5000, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 10 },
      { sortOrder: 2, minAmount: 5250, maxAmount: null, creditedBase: 5500, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 10 },
    ]);
    expect(overlap.some((i) => /overlaps/i.test(i.message))).toBe(true);

    const missingMsc = validateBracketSet('BRACKET_MSC', 'SHARED', [
      { sortOrder: 1, minAmount: 0, maxAmount: null, creditedBase: null, eeRate: 0.05, eeFixed: 0, erRate: 0.1, erFixed: 10 },
    ]);
    expect(missingMsc.some((i) => /creditedBase/i.test(i.message))).toBe(true);
  });
});
