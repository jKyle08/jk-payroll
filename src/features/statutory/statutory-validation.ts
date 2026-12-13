// ==============================================================================
// JK-PAYROLL (PAYPULSE): STATUTORY DOMAIN VALIDATION & CSV IMPORT/EXPORT
// File: src/features/statutory/statutory-validation.ts
// Pure, deterministic validators for rules, brackets, computation order, and CSV.
// ==============================================================================

import { Decimal } from '../../shared/utils/decimal.js';
import {
  CalculationMethod,
  ContributionMode,
  StatutoryBracketInput,
  StatutoryDomainError,
  StatutoryRule,
} from './types.js';

export interface BracketValidationIssue {
  rowIndex: number; // 1-based for UI/CSV display
  field: string;
  message: string;
}

export function validateRuleConfiguration(rule: {
  code: string;
  calculationMethod: CalculationMethod;
  contributionMode: ContributionMode;
  salaryBaseType: string;
  isTaxDeductible: boolean;
  floorAmount?: number | null;
  ceilingAmount?: number | null;
  eeRate: number;
  eeFixed: number;
  erRate: number;
  erFixed: number;
  flatEeAmount: number;
  flatErAmount: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  brackets?: StatutoryBracketInput[];
}): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.effectiveFrom)) {
    throw new StatutoryDomainError('INVALID_EFFECTIVE_DATE', 'effectiveFrom must be YYYY-MM-DD', {
      ruleCode: rule.code,
    });
  }
  if (rule.effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(rule.effectiveTo)) {
    throw new StatutoryDomainError('INVALID_EFFECTIVE_DATE', 'effectiveTo must be YYYY-MM-DD', {
      ruleCode: rule.code,
    });
  }
  if (rule.effectiveTo && rule.effectiveTo < rule.effectiveFrom) {
    throw new StatutoryDomainError(
      'INVALID_EFFECTIVE_RANGE',
      'effectiveTo cannot precede effectiveFrom',
      { ruleCode: rule.code }
    );
  }

  if (
    rule.floorAmount !== null &&
    rule.floorAmount !== undefined &&
    rule.ceilingAmount !== null &&
    rule.ceilingAmount !== undefined &&
    Decimal.from(rule.ceilingAmount).lt(rule.floorAmount)
  ) {
    throw new StatutoryDomainError(
      'INVALID_FLOOR_CEILING',
      'ceilingAmount cannot be less than floorAmount',
      { ruleCode: rule.code }
    );
  }

  if (rule.contributionMode === 'EMPLOYEE_ONLY') {
    if (
      !Decimal.from(rule.erRate).isZero() ||
      !Decimal.from(rule.erFixed).isZero() ||
      !Decimal.from(rule.flatErAmount).isZero()
    ) {
      throw new StatutoryDomainError(
        'CONTRIBUTION_MODE_MISMATCH',
        'EMPLOYEE_ONLY rule cannot define non-zero employer rates or fixed amounts',
        { ruleCode: rule.code }
      );
    }
  } else if (rule.contributionMode === 'EMPLOYER_ONLY') {
    if (
      !Decimal.from(rule.eeRate).isZero() ||
      !Decimal.from(rule.eeFixed).isZero() ||
      !Decimal.from(rule.flatEeAmount).isZero()
    ) {
      throw new StatutoryDomainError(
        'CONTRIBUTION_MODE_MISMATCH',
        'EMPLOYER_ONLY rule cannot define non-zero employee rates or fixed amounts',
        { ruleCode: rule.code }
      );
    }
  }

  if (rule.isTaxDeductible) {
    if (rule.salaryBaseType === 'TAXABLE_INCOME') {
      throw new StatutoryDomainError(
        'CIRCULAR_TAX_DEDUCTION',
        'A rule calculated on TAXABLE_INCOME cannot also be marked isTaxDeductible=true',
        { ruleCode: rule.code }
      );
    }
    if (rule.contributionMode === 'EMPLOYER_ONLY') {
      throw new StatutoryDomainError(
        'INVALID_TAX_DEDUCTIBLE_EMPLOYER_ONLY',
        'An EMPLOYER_ONLY rule cannot be marked isTaxDeductible=true',
        { ruleCode: rule.code }
      );
    }
  }

  if (rule.brackets !== undefined) {
    const issues = validateBracketSet(
      rule.calculationMethod,
      rule.contributionMode,
      rule.brackets
    );
    if (issues.length > 0) {
      throw new StatutoryDomainError(
        'INVALID_BRACKETS',
        `Bracket validation failed for ${rule.code}: ${issues[0].message}`,
        { ruleCode: rule.code, details: { issues } }
      );
    }
  }
}

/**
 * Validates an entire bracket set for ordering, overlaps, gaps, creditedBase, and mode consistency.
 *
 * Boundary semantics:
 * - BRACKET_MSC: closed intervals [minAmount, maxAmount] (e.g. 0.00 - 5249.99, 5250.00 - 5749.99)
 * - PROGRESSIVE_TAX: half-open intervals [minAmount, maxAmount) (e.g. 0 - 20833, 20833 - 33333)
 */
export function validateBracketSet(
  calculationMethod: CalculationMethod,
  contributionMode: ContributionMode,
  brackets: StatutoryBracketInput[]
): BracketValidationIssue[] {
  const issues: BracketValidationIssue[] = [];

  if (calculationMethod === 'PERCENTAGE_CAPPED' || calculationMethod === 'FLAT_AMOUNT') {
    if (brackets.length > 0) {
      issues.push({
        rowIndex: 1,
        field: 'brackets',
        message: `Brackets are not allowed for calculation method ${calculationMethod}`,
      });
    }
    return issues;
  }

  if (brackets.length === 0) {
    issues.push({
      rowIndex: 1,
      field: 'brackets',
      message: `${calculationMethod} rules require at least one bracket`,
    });
    return issues;
  }

  const sorted = [...brackets].sort((a, b) => a.sortOrder - b.sortOrder);
  const seenSortOrders = new Set<number>();

  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    const rowNum = i + 1;

    if (!Number.isInteger(row.sortOrder) || row.sortOrder < 1) {
      issues.push({ rowIndex: rowNum, field: 'sortOrder', message: 'sortOrder must be a positive integer' });
    } else if (seenSortOrders.has(row.sortOrder)) {
      issues.push({ rowIndex: rowNum, field: 'sortOrder', message: `Duplicate sortOrder ${row.sortOrder}` });
    } else {
      seenSortOrders.add(row.sortOrder);
    }

    if (!Number.isFinite(row.minAmount) || row.minAmount < 0) {
      issues.push({ rowIndex: rowNum, field: 'minAmount', message: 'minAmount must be >= 0' });
    }

    if (row.maxAmount !== null && row.maxAmount !== undefined) {
      if (!Number.isFinite(row.maxAmount)) {
        issues.push({ rowIndex: rowNum, field: 'maxAmount', message: 'maxAmount must be a finite number or null' });
      } else if (calculationMethod === 'PROGRESSIVE_TAX' && Decimal.from(row.maxAmount).lte(row.minAmount)) {
        issues.push({
          rowIndex: rowNum,
          field: 'maxAmount',
          message: 'For PROGRESSIVE_TAX, maxAmount must be strictly greater than minAmount',
        });
      } else if (Decimal.from(row.maxAmount).lt(row.minAmount)) {
        issues.push({ rowIndex: rowNum, field: 'maxAmount', message: 'maxAmount cannot be less than minAmount' });
      }
    } else if (i < sorted.length - 1) {
      issues.push({
        rowIndex: rowNum,
        field: 'maxAmount',
        message: 'Only the final bracket may be open-ended (maxAmount = null)',
      });
    }

    if (calculationMethod === 'BRACKET_MSC') {
      if (row.creditedBase === null || row.creditedBase === undefined || !Number.isFinite(row.creditedBase) || row.creditedBase <= 0) {
        issues.push({
          rowIndex: rowNum,
          field: 'creditedBase',
          message: 'BRACKET_MSC brackets require a positive creditedBase',
        });
      }
    }

    // Validate rates and fixed amounts
    for (const rateField of ['eeRate', 'erRate'] as const) {
      if (!Number.isFinite(row[rateField]) || row[rateField] < 0 || row[rateField] > 1) {
        issues.push({ rowIndex: rowNum, field: rateField, message: `${rateField} must be between 0 and 1` });
      }
    }
    for (const fixedField of ['eeFixed', 'erFixed'] as const) {
      if (!Number.isFinite(row[fixedField]) || row[fixedField] < 0) {
        issues.push({ rowIndex: rowNum, field: fixedField, message: `${fixedField} must be >= 0` });
      }
    }

    if (contributionMode === 'EMPLOYEE_ONLY' && (row.erRate !== 0 || row.erFixed !== 0)) {
      issues.push({
        rowIndex: rowNum,
        field: 'erRate',
        message: 'EMPLOYEE_ONLY rule cannot have non-zero employer rate or fixed amount',
      });
    }
    if (contributionMode === 'EMPLOYER_ONLY' && (row.eeRate !== 0 || row.eeFixed !== 0)) {
      issues.push({
        rowIndex: rowNum,
        field: 'eeRate',
        message: 'EMPLOYER_ONLY rule cannot have non-zero employee rate or fixed amount',
      });
    }

    // Overlap & ordering check against previous bracket
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.maxAmount === null) {
        issues.push({
          rowIndex: rowNum,
          field: 'minAmount',
          message: 'Cannot define additional brackets after an open-ended bracket',
        });
      } else {
        const prevMax = Decimal.from(prev.maxAmount);
        const currMin = Decimal.from(row.minAmount);
        if (calculationMethod === 'BRACKET_MSC') {
          if (currMin.lte(prevMax)) {
            issues.push({
              rowIndex: rowNum,
              field: 'minAmount',
              message: `Bracket range overlaps previous bracket (minAmount ${row.minAmount} <= previous maxAmount ${prev.maxAmount})`,
            });
          } else {
            // Check for unexpected large gap (> 0.01) in continuous MSC schedules
            const gap = currMin.sub(prevMax);
            if (gap.gt(Decimal.from('0.01'))) {
              issues.push({
                rowIndex: rowNum,
                field: 'minAmount',
                message: `Invalid gap detected between previous maxAmount (${prev.maxAmount}) and minAmount (${row.minAmount})`,
              });
            }
          }
        } else if (calculationMethod === 'PROGRESSIVE_TAX') {
          if (currMin.lt(prevMax)) {
            issues.push({
              rowIndex: rowNum,
              field: 'minAmount',
              message: `Progressive tax bracket overlaps previous bracket (minAmount ${row.minAmount} < previous maxAmount ${prev.maxAmount})`,
            });
          } else if (currMin.gt(prevMax)) {
            issues.push({
              rowIndex: rowNum,
              field: 'minAmount',
              message: `Gap detected in progressive tax brackets: minAmount (${row.minAmount}) must equal previous maxAmount (${prev.maxAmount})`,
            });
          }
        }
      }
    }
  }

  return issues;
}

/**
 * Validates computation ordering across an active rule set:
 * - No tax-deductible rule may execute AFTER a rule whose salaryBaseType is TAXABLE_INCOME.
 * - No rule with salaryBaseType=TAXABLE_INCOME may have isTaxDeductible=true.
 */
export function validateComputationOrder(rules: StatutoryRule[]): void {
  const ordered = [...rules].sort((a, b) => a.computationOrder - b.computationOrder);
  let earliestTaxableRule: StatutoryRule | null = null;

  for (const rule of ordered) {
    if (rule.isTaxDeductible && rule.salaryBaseType === 'TAXABLE_INCOME') {
      throw new StatutoryDomainError(
        'CIRCULAR_TAX_DEDUCTION',
        `Rule ${rule.code} cannot be both TAXABLE_INCOME-based and isTaxDeductible=true`,
        { ruleCode: rule.code }
      );
    }

    if (rule.salaryBaseType === 'TAXABLE_INCOME') {
      if (!earliestTaxableRule) {
        earliestTaxableRule = rule;
      }
    } else if (rule.isTaxDeductible && earliestTaxableRule) {
      if (rule.computationOrder >= earliestTaxableRule.computationOrder) {
        throw new StatutoryDomainError(
          'INVALID_COMPUTATION_ORDER',
          `Tax-deductible rule ${rule.code} (order ${rule.computationOrder}) cannot execute at or after TAXABLE_INCOME rule ${earliestTaxableRule.code} (order ${earliestTaxableRule.computationOrder})`,
          { ruleCode: rule.code }
        );
      }
    }
  }
}

// ==============================================================================
// CSV IMPORT / EXPORT FOR STATUTORY BRACKETS
// ==============================================================================

export const BRACKET_CSV_COLUMNS = [
  'sort_order',
  'min_amount',
  'max_amount',
  'credited_base',
  'ee_rate',
  'ee_fixed',
  'er_rate',
  'er_fixed',
] as const;

export const FORBIDDEN_CSV_COLUMNS = new Set([
  'organization_id',
  'rule_id',
  'id',
  'is_super_admin',
  'role_id',
  'created_by',
  'updated_by',
]);

export interface CsvBracketParseResult {
  rows: StatutoryBracketInput[];
  errors: BracketValidationIssue[];
}

export function generateBracketCsvTemplate(): string {
  return `${BRACKET_CSV_COLUMNS.join(',')}\n1,0,5249.99,5000,0.05,0,0.10,10\n2,5250,5749.99,5500,0.05,0,0.10,10\n`;
}

export function exportBracketsToCsv(brackets: StatutoryBracketInput[]): string {
  const sorted = [...brackets].sort((a, b) => a.sortOrder - b.sortOrder);
  const header = BRACKET_CSV_COLUMNS.join(',');
  const lines = sorted.map((b) =>
    [
      b.sortOrder,
      b.minAmount,
      b.maxAmount === null ? '' : b.maxAmount,
      b.creditedBase === null ? '' : b.creditedBase,
      b.eeRate,
      b.eeFixed,
      b.erRate,
      b.erFixed,
    ].join(',')
  );
  return `${header}\n${lines.join('\n')}${lines.length > 0 ? '\n' : ''}`;
}

export function parseAndValidateBracketCsv(
  csvText: string,
  calculationMethod: CalculationMethod,
  contributionMode: ContributionMode
): CsvBracketParseResult {
  const errors: BracketValidationIssue[] = [];
  const rawLines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length < 2) {
    return {
      rows: [],
      errors: [{ rowIndex: 1, field: 'csv', message: 'CSV must include a header row and at least one bracket row' }],
    };
  }

  const headers = rawLines[0].split(',').map((h) => h.trim().toLowerCase());

  for (const h of headers) {
    if (FORBIDDEN_CSV_COLUMNS.has(h)) {
      return {
        rows: [],
        errors: [
          {
            rowIndex: 1,
            field: h,
            message: `Forbidden column "${h}" is not permitted in bracket CSV import`,
          },
        ],
      };
    }
  }

  for (const requiredCol of BRACKET_CSV_COLUMNS) {
    if (!headers.includes(requiredCol)) {
      errors.push({
        rowIndex: 1,
        field: requiredCol,
        message: `Missing required CSV column "${requiredCol}"`,
      });
    }
  }

  if (errors.length > 0) {
    return { rows: [], errors };
  }

  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => colIndex.set(h, idx));

  const parseRequiredNum = (val: string, rowNum: number, field: string): number => {
    if (val === '') {
      errors.push({ rowIndex: rowNum, field, message: `Missing required numeric value for ${field}` });
      return Number.NaN;
    }
    const num = Number(val);
    if (!Number.isFinite(num)) {
      errors.push({ rowIndex: rowNum, field, message: `Invalid numeric value "${val}" for ${field}` });
      return Number.NaN;
    }
    return num;
  };

  const parseOptionalNum = (val: string, rowNum: number, field: string): number | null => {
    if (val === '' || val.toLowerCase() === 'null') {
      return null;
    }
    const num = Number(val);
    if (!Number.isFinite(num)) {
      errors.push({ rowIndex: rowNum, field, message: `Invalid numeric value "${val}" for ${field}` });
      return Number.NaN;
    }
    return num;
  };

  const rows: StatutoryBracketInput[] = [];

  for (let i = 1; i < rawLines.length; i++) {
    const rowNum = i; // 1-based data row
    const cells = rawLines[i].split(',').map((c) => c.trim());
    if (cells.length !== headers.length) {
      errors.push({
        rowIndex: rowNum,
        field: 'row',
        message: `Expected ${headers.length} columns but found ${cells.length}`,
      });
      continue;
    }

    const getCell = (col: string) => cells[colIndex.get(col)!] ?? '';

    rows.push({
      sortOrder: parseRequiredNum(getCell('sort_order'), rowNum, 'sortOrder'),
      minAmount: parseRequiredNum(getCell('min_amount'), rowNum, 'minAmount'),
      maxAmount: parseOptionalNum(getCell('max_amount'), rowNum, 'maxAmount'),
      creditedBase: parseOptionalNum(getCell('credited_base'), rowNum, 'creditedBase'),
      eeRate: parseRequiredNum(getCell('ee_rate'), rowNum, 'eeRate'),
      eeFixed: parseRequiredNum(getCell('ee_fixed'), rowNum, 'eeFixed'),
      erRate: parseRequiredNum(getCell('er_rate'), rowNum, 'erRate'),
      erFixed: parseRequiredNum(getCell('er_fixed'), rowNum, 'erFixed'),
    });
  }

  if (errors.length === 0) {
    const domainIssues = validateBracketSet(calculationMethod, contributionMode, rows);
    errors.push(...domainIssues);
  }

  return { rows, errors };
}
