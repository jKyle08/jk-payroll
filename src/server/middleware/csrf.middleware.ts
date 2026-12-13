// ==============================================================================
// PAYPULSE (JK PAYROLL): COOKIE & LAYERED CSRF PROTECTION MIDDLEWARE
// File: src/server/middleware/csrf.middleware.ts
//
// Phase P5.6A.1 — Approved Topology 1 (Same-Origin SPA and API):
// - Refresh cookie: `paypulse_rt` (HttpOnly, Secure in deployed mode, SameSite=Lax,
//   Path=/api/auth, host-only with no Domain attribute).
// - CSRF cookie: `paypulse_csrf` (HttpOnly=false, Secure in deployed mode,
//   SameSite=Lax, Path=/, 32-byte cryptographically random hex).
// - Layered CSRF validation: strict Origin (with Referer fallback) + constant-time
//   double-submit comparison (`paypulse_csrf` cookie vs `X-CSRF-Token` header).
// ==============================================================================

import crypto from 'node:crypto';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { ENV } from '../config/env.js';

export const REFRESH_TOKEN_COOKIE_NAME = 'paypulse_rt';
export const CSRF_COOKIE_NAME = 'paypulse_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';
export const REFRESH_COOKIE_PATH = '/api/auth';
export const CSRF_COOKIE_PATH = '/';
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7-day browser cookie Max-Age cap (604800s); hosted Supabase session TTL requires hosted verification
export const CSRF_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

const CSRF_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;

export interface ParsedCookieResult {
  value?: string;
  duplicate: boolean;
  malformed: boolean;
  empty: boolean;
}

/**
 * Determines whether cookies MUST set the `Secure` attribute.
 *
 * Security rule (P5.6A.1):
 * - In deployed environments (`NODE_ENV === 'production'`), `Secure` is ALWAYS `true`
 *   and CANNOT be disabled by any untrusted HTTP request header.
 * - `Secure: false` is permitted ONLY under explicit non-production localhost development/test.
 */
export function isDeployedSecureCookieMode(): boolean {
  return process.env.NODE_ENV === 'production' || ENV.NODE_ENV === 'production';
}

export function getRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: isDeployedSecureCookieMode(),
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS * 1000,
  };
}

export function getRefreshCookieClearOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: isDeployedSecureCookieMode(),
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: 0,
  };
}

export function getCsrfCookieOptions(): CookieOptions {
  return {
    httpOnly: false,
    secure: isDeployedSecureCookieMode(),
    sameSite: 'lax',
    path: CSRF_COOKIE_PATH,
    maxAge: CSRF_COOKIE_MAX_AGE_SECONDS * 1000,
  };
}

export function getCsrfCookieClearOptions(): CookieOptions {
  return {
    httpOnly: false,
    secure: isDeployedSecureCookieMode(),
    sameSite: 'lax',
    path: CSRF_COOKIE_PATH,
    maxAge: 0,
  };
}

/**
 * Generates a cryptographically random 32-byte (256-bit) CSRF token encoded as 64 hex chars.
 * Independent of any user ID, timestamp, refresh token, or static secret.
 */
export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function isValidCsrfTokenFormat(value: unknown): value is string {
  return typeof value === 'string' && CSRF_HEX_PATTERN.test(value);
}

/**
 * Constant-time comparison of two equal-length CSRF token strings.
 * Rejects non-strings, malformed tokens, or length mismatches without calling timingSafeEqual
 * on unequal buffers.
 */
export function constantTimeCompareCsrfTokens(cookieToken: unknown, headerToken: unknown): boolean {
  if (!isValidCsrfTokenFormat(cookieToken) || !isValidCsrfTokenFormat(headerToken)) {
    return false;
  }
  const cookieBuf = Buffer.from(cookieToken.toLowerCase(), 'utf8');
  const headerBuf = Buffer.from(headerToken.toLowerCase(), 'utf8');
  if (cookieBuf.length !== headerBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(cookieBuf, headerBuf);
}

/**
 * Parses a specific cookie name from `req.headers.cookie` while strictly detecting
 * duplicate cookie definitions, malformed percent-encoding, control characters, and
 * empty values. Always fails closed without falling back to raw unparsed values.
 */
export function readSingleCookieStrict(req: Request, cookieName: string): ParsedCookieResult {
  const rawHeader = req.headers.cookie;
  const combinedHeader = Array.isArray(rawHeader)
    ? rawHeader.join('; ')
    : typeof rawHeader === 'string'
      ? rawHeader
      : '';

  if (!combinedHeader) {
    return { value: undefined, duplicate: false, malformed: false, empty: false };
  }

  let matchCount = 0;
  let matchedValue: string | undefined;
  let hasMalformed = false;
  let hasEmpty = false;

  for (const segment of combinedHeader.split(';')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx === -1) continue;
    const name = segment.slice(0, eqIdx).trim();
    if (name === cookieName) {
      matchCount += 1;
      const rawVal = segment.slice(eqIdx + 1).trim();
      if (rawVal.length === 0) {
        hasEmpty = true;
        matchedValue = undefined;
        continue;
      }
      try {
        const decoded = decodeURIComponent(rawVal);
        if (CONTROL_CHAR_PATTERN.test(decoded)) {
          hasMalformed = true;
          matchedValue = undefined;
        } else if (decoded.trim().length === 0) {
          hasEmpty = true;
          matchedValue = undefined;
        } else {
          matchedValue = decoded.trim();
        }
      } catch {
        // R1-08: Reject malformed percent-encoding instead of falling back to rawVal
        hasMalformed = true;
        matchedValue = undefined;
      }
    }
  }

  if (matchCount > 1) {
    return { value: undefined, duplicate: true, malformed: hasMalformed, empty: false };
  }

  if (hasMalformed) {
    return { value: undefined, duplicate: false, malformed: true, empty: false };
  }

  if (matchCount === 1 && (hasEmpty || !matchedValue)) {
    return { value: undefined, duplicate: false, malformed: false, empty: true };
  }

  return {
    value: matchedValue,
    duplicate: false,
    malformed: false,
    empty: false,
  };
}

export function setRefreshTokenCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
}

export function clearRefreshTokenCookie(res: Response): void {
  res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, getRefreshCookieClearOptions());
}

export function setCsrfCookie(res: Response, csrfToken: string = generateCsrfToken()): string {
  res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());
  return csrfToken;
}

export function clearCsrfCookie(res: Response): void {
  res.clearCookie(CSRF_COOKIE_NAME, getCsrfCookieClearOptions());
}

function normalizeOrigin(raw: string, mode: 'origin' | 'referer' | 'config' = 'origin'): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (mode === 'origin' || mode === 'config') {
      if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
        return null;
      }
      if (mode === 'origin' && parsed.origin.toLowerCase() !== trimmed.toLowerCase()) {
        return null;
      }
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * R1-02: Builds the trusted origin allowlist strictly from validated `ALLOWED_ORIGINS`
 * configuration. Never trusts arbitrary `Host`, `X-Forwarded-Host`, or `X-Forwarded-Proto`
 * request headers.
 */
export function getConfiguredAllowedOriginSet(): Set<string> {
  const allowed = new Set<string>();
  const isProd = isDeployedSecureCookieMode();

  const rawEntries =
    process.env.ALLOWED_ORIGINS !== undefined
      ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
      : ENV.ALLOWED_ORIGINS;

  for (const entry of rawEntries) {
    const normalized = normalizeOrigin(entry, 'config');
    if (!normalized) continue;
    if (isProd && !normalized.startsWith('https://')) {
      continue;
    }
    allowed.add(normalized);
  }

  return allowed;
}

/**
 * Validates Origin (with Referer fallback when Origin is absent) strictly against
 * configured `ALLOWED_ORIGINS` (and explicit non-production localhost loopback only).
 * Never trusts `Host`, `X-Forwarded-Host`, or `X-Forwarded-Proto`.
 */
export function isRequestOriginAllowed(
  req: Request,
  options: { requirePresentHeader: boolean }
): { allowed: boolean; reason?: string } {
  const rawOrigin = req.headers.origin;
  const rawReferer = req.headers.referer;

  if (Array.isArray(rawOrigin)) {
    return { allowed: false, reason: 'duplicate_origin_header' };
  }
  if (Array.isArray(rawReferer)) {
    return { allowed: false, reason: 'duplicate_referer_header' };
  }

  let candidateRaw: string | undefined;
  let source: 'origin' | 'referer' | 'none' = 'none';

  // R2-06: If Origin header is present (even if empty/whitespace-only), validate it strictly
  // and NEVER fall back to Referer. Referer fallback applies ONLY when Origin is genuinely absent.
  if (rawOrigin !== undefined) {
    if (typeof rawOrigin !== 'string' || rawOrigin.trim().length === 0) {
      return { allowed: false, reason: 'malformed_origin' };
    }
    candidateRaw = rawOrigin.trim();
    source = 'origin';
  } else if (rawReferer !== undefined) {
    if (typeof rawReferer !== 'string' || rawReferer.trim().length === 0) {
      return { allowed: false, reason: 'malformed_referer' };
    }
    candidateRaw = rawReferer.trim();
    source = 'referer';
  }

  if (!candidateRaw || source === 'none') {
    if (options.requirePresentHeader) {
      return { allowed: false, reason: 'missing_origin_and_referer' };
    }
    return { allowed: true };
  }

  if (candidateRaw.toLowerCase() === 'null') {
    return { allowed: false, reason: `null_${source}` };
  }

  if (source === 'origin' && candidateRaw.includes(',')) {
    return { allowed: false, reason: 'malformed_origin' };
  }

  const normalized = normalizeOrigin(candidateRaw, source);
  if (!normalized) {
    return { allowed: false, reason: `malformed_${source}` };
  }

  const allowedSet = getConfiguredAllowedOriginSet();
  if (allowedSet.has(normalized)) {
    return { allowed: true };
  }

  // Localhost exception strictly limited to explicit non-production dev/test mode
  if (
    !isDeployedSecureCookieMode() &&
    (/^http:\/\/localhost(:\d+)?$/.test(normalized) || /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(normalized))
  ) {
    return { allowed: true };
  }

  return { allowed: false, reason: `untrusted_${source}` };
}

/**
 * Middleware enforcing strict canonical Origin/Referer validation for login & registration
 * endpoints (R1-09: login and registration enforce Origin/Referer validation, NOT pre-auth
 * double-submit CSRF tokens; a fresh `paypulse_csrf` cookie is issued upon success).
 */
export function requireOriginValidation(req: Request, res: Response, next: NextFunction): void {
  const check = isRequestOriginAllowed(req, {
    requirePresentHeader: isDeployedSecureCookieMode(),
  });
  if (!check.allowed) {
    res.status(403).json({
      error: 'Request rejected by security policy.',
      code: 'CSRF_VALIDATION_FAILED',
    });
    return;
  }
  next();
}

/**
 * Middleware enforcing layered CSRF protection (strict canonical Origin/Referer +
 * constant-time double-submit `paypulse_csrf` cookie vs `X-CSRF-Token` header) on
 * cookie-backed auth endpoints (`/refresh`, `/logout`).
 *
 * R1-01: Zero bypass exceptions (no bearer/body-token bypass).
 * R1-08: Rejects duplicate cookies, malformed percent-encoding, empty values, and duplicate headers.
 */
export function requireCsrfProtection(req: Request, res: Response, next: NextFunction): void {
  const rtCookie = readSingleCookieStrict(req, REFRESH_TOKEN_COOKIE_NAME);
  const csrfCookie = readSingleCookieStrict(req, CSRF_COOKIE_NAME);
  const rawHeader = req.headers[CSRF_HEADER_NAME];
  const hasDuplicateHeader =
    Array.isArray(rawHeader) || (typeof rawHeader === 'string' && rawHeader.includes(','));
  const csrfHeader = typeof rawHeader === 'string' ? rawHeader.trim() : undefined;

  // Reject duplicate, malformed, or empty cookie/header tampering unconditionally in all modes
  if (
    rtCookie.duplicate ||
    rtCookie.malformed ||
    rtCookie.empty ||
    csrfCookie.duplicate ||
    csrfCookie.malformed ||
    csrfCookie.empty ||
    hasDuplicateHeader
  ) {
    res.status(403).json({
      error: 'Request rejected by security policy.',
      code: 'CSRF_VALIDATION_FAILED',
    });
    return;
  }

  const isProd = isDeployedSecureCookieMode();

  // 1. Strict canonical Origin/Referer validation
  const originCheck = isRequestOriginAllowed(req, {
    requirePresentHeader: isProd,
  });
  if (!originCheck.allowed) {
    res.status(403).json({
      error: 'Request rejected by security policy.',
      code: 'CSRF_VALIDATION_FAILED',
    });
    return;
  }

  // 2. Constant-time double-submit CSRF token validation (mandatory for all requests)
  if (!constantTimeCompareCsrfTokens(csrfCookie.value, csrfHeader)) {
    res.status(403).json({
      error: 'Request rejected by security policy.',
      code: 'CSRF_VALIDATION_FAILED',
    });
    return;
  }

  next();
}
