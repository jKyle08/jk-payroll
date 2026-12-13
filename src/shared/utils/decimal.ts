// ==============================================================================
// JK-PAYROLL (PAYPULSE): EXACT DECIMAL ARITHMETIC ENGINE (BIGINT-BACKED)
// File: src/shared/utils/decimal.ts
// Zero-dependency arbitrary-precision decimal arithmetic for financial accuracy.
// Never uses IEEE-754 floating-point math for monetary calculations.
// ==============================================================================

export type RoundingMode = 'HALF_UP' | 'HALF_EVEN' | 'DOWN' | 'UP';

const TEN = 10n;

function pow10(exp: number): bigint {
  if (exp <= 0) return 1n;
  return TEN ** BigInt(exp);
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

export class Decimal {
  readonly unscaled: bigint;
  readonly scale: number;

  private constructor(unscaled: bigint, scale: number) {
    if (!Number.isInteger(scale) || scale < 0) {
      throw new Error(`Invalid decimal scale: ${scale}`);
    }
    this.unscaled = unscaled;
    this.scale = scale;
  }

  static readonly ZERO = new Decimal(0n, 0);
  static readonly ONE = new Decimal(1n, 0);

  static from(input: Decimal | number | string | bigint): Decimal {
    if (input instanceof Decimal) {
      return input;
    }
    if (typeof input === 'bigint') {
      return new Decimal(input, 0);
    }
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) {
        throw new Error(`Invalid non-finite numeric input: ${input}`);
      }
      // Convert cleanly avoiding scientific notation where possible
      return Decimal.parse(input.toString());
    }
    if (typeof input === 'string') {
      return Decimal.parse(input);
    }
    throw new Error(`Unsupported Decimal input type: ${typeof input}`);
  }

  static parse(raw: string): Decimal {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new Error('Cannot parse empty string as Decimal');
    }

    // Handle optional scientific notation (e.g. 1.5e-4 or 2e3)
    const match = /^([+-])?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(trimmed);
    if (!match) {
      throw new Error(`Invalid decimal string: "${raw}"`);
    }

    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2];
    const fracPart = match[3] ?? '';
    const expPart = match[4] ? Number.parseInt(match[4], 10) : 0;

    let digits = `${intPart}${fracPart}`;
    let scale = fracPart.length - expPart;

    if (scale < 0) {
      digits = `${digits}${'0'.repeat(-scale)}`;
      scale = 0;
    }

    const unscaled = BigInt(digits) * sign;
    return new Decimal(unscaled, scale);
  }

  private static align(a: Decimal, b: Decimal): [bigint, bigint, number] {
    if (a.scale === b.scale) {
      return [a.unscaled, b.unscaled, a.scale];
    }
    if (a.scale < b.scale) {
      return [a.unscaled * pow10(b.scale - a.scale), b.unscaled, b.scale];
    }
    return [a.unscaled, b.unscaled * pow10(a.scale - b.scale), a.scale];
  }

  add(other: Decimal | number | string | bigint): Decimal {
    const b = Decimal.from(other);
    const [au, bu, scale] = Decimal.align(this, b);
    return new Decimal(au + bu, scale);
  }

  sub(other: Decimal | number | string | bigint): Decimal {
    const b = Decimal.from(other);
    const [au, bu, scale] = Decimal.align(this, b);
    return new Decimal(au - bu, scale);
  }

  mul(other: Decimal | number | string | bigint): Decimal {
    const b = Decimal.from(other);
    return new Decimal(this.unscaled * b.unscaled, this.scale + b.scale);
  }

  /**
   * Divides this Decimal by `other` with `precision` decimal places using `roundingMode`.
   */
  div(
    other: Decimal | number | string | bigint,
    precision = 10,
    roundingMode: RoundingMode = 'HALF_UP'
  ): Decimal {
    const b = Decimal.from(other);
    if (b.unscaled === 0n) {
      throw new Error('Division by zero in Decimal.div');
    }
    if (!Number.isInteger(precision) || precision < 0) {
      throw new Error(`Invalid division precision: ${precision}`);
    }

    // Compute (a.unscaled / 10^a.scale) / (b.unscaled / 10^b.scale) * 10^precision
    const shift = precision + b.scale - this.scale;
    let numerator = this.unscaled;
    let denominator = b.unscaled;
    if (shift >= 0) {
      numerator *= pow10(shift);
    } else {
      denominator *= pow10(-shift);
    }

    const negative = (numerator < 0n) !== (denominator < 0n);
    const absNum = absBigInt(numerator);
    const absDen = absBigInt(denominator);

    const quotient = absNum / absDen;
    const remainder = absNum % absDen;
    const roundedAbs = Decimal.applyRounding(quotient, remainder, absDen, roundingMode);

    return new Decimal(negative && roundedAbs !== 0n ? -roundedAbs : roundedAbs, precision);
  }

  round(precision: number, roundingMode: RoundingMode = 'HALF_UP'): Decimal {
    if (!Number.isInteger(precision) || precision < 0) {
      throw new Error(`Invalid rounding precision: ${precision}`);
    }
    if (this.scale <= precision) {
      return new Decimal(this.unscaled * pow10(precision - this.scale), precision);
    }
    const factor = pow10(this.scale - precision);
    const negative = this.unscaled < 0n;
    const absVal = absBigInt(this.unscaled);
    const quotient = absVal / factor;
    const remainder = absVal % factor;
    const roundedAbs = Decimal.applyRounding(quotient, remainder, factor, roundingMode);
    return new Decimal(negative && roundedAbs !== 0n ? -roundedAbs : roundedAbs, precision);
  }

  private static applyRounding(
    quotient: bigint,
    remainder: bigint,
    divisor: bigint,
    mode: RoundingMode
  ): bigint {
    if (remainder === 0n) return quotient;
    switch (mode) {
      case 'DOWN':
        return quotient;
      case 'UP':
        return quotient + 1n;
      case 'HALF_UP': {
        const twiceRem = remainder * 2n;
        return twiceRem >= divisor ? quotient + 1n : quotient;
      }
      case 'HALF_EVEN': {
        const twiceRem = remainder * 2n;
        if (twiceRem > divisor) return quotient + 1n;
        if (twiceRem < divisor) return quotient;
        // Exact tie: round to even
        return quotient % 2n === 0n ? quotient : quotient + 1n;
      }
    }
  }

  cmp(other: Decimal | number | string | bigint): -1 | 0 | 1 {
    const b = Decimal.from(other);
    const [au, bu] = Decimal.align(this, b);
    if (au < bu) return -1;
    if (au > bu) return 1;
    return 0;
  }

  eq(other: Decimal | number | string | bigint): boolean {
    return this.cmp(other) === 0;
  }

  lt(other: Decimal | number | string | bigint): boolean {
    return this.cmp(other) < 0;
  }

  lte(other: Decimal | number | string | bigint): boolean {
    return this.cmp(other) <= 0;
  }

  gt(other: Decimal | number | string | bigint): boolean {
    return this.cmp(other) > 0;
  }

  gte(other: Decimal | number | string | bigint): boolean {
    return this.cmp(other) >= 0;
  }

  isZero(): boolean {
    return this.unscaled === 0n;
  }

  isNegative(): boolean {
    return this.unscaled < 0n;
  }

  neg(): Decimal {
    return new Decimal(-this.unscaled, this.scale);
  }

  abs(): Decimal {
    return this.unscaled < 0n ? new Decimal(-this.unscaled, this.scale) : this;
  }

  static min(a: Decimal, b: Decimal): Decimal {
    return a.lte(b) ? a : b;
  }

  static max(a: Decimal, b: Decimal): Decimal {
    return a.gte(b) ? a : b;
  }

  clamp(minVal: Decimal | null | undefined, maxVal: Decimal | null | undefined): Decimal {
    let result: Decimal = this;
    if (minVal !== null && minVal !== undefined && result.lt(minVal)) {
      result = minVal;
    }
    if (maxVal !== null && maxVal !== undefined && result.gt(maxVal)) {
      result = maxVal;
    }
    return result;
  }

  toFixed(precision: number, roundingMode: RoundingMode = 'HALF_UP'): string {
    const r = this.round(precision, roundingMode);
    const negative = r.unscaled < 0n;
    const digits = absBigInt(r.unscaled).toString();
    if (precision === 0) {
      return `${negative ? '-' : ''}${digits}`;
    }
    const padded = digits.padStart(precision + 1, '0');
    const intPart = padded.slice(0, padded.length - precision);
    const fracPart = padded.slice(padded.length - precision);
    return `${negative ? '-' : ''}${intPart}.${fracPart}`;
  }

  toString(): string {
    return this.toFixed(this.scale, 'DOWN');
  }

  toNumber(precision?: number, roundingMode: RoundingMode = 'HALF_UP'): number {
    const str = precision !== undefined ? this.toFixed(precision, roundingMode) : this.toString();
    return Number(str);
  }
}
