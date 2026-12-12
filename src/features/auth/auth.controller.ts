// ==============================================================================
// JK-PAYROLL: AUTH FEATURE CONTROLLER
// File: src/features/auth/auth.controller.ts
// ==============================================================================

import { Request, Response } from 'express';
import { z } from 'zod';
import { AuthOperationError, authService } from './auth.service.js';
import { LoginInput, RegisterInput } from './types.js';
import {
  clearCsrfCookie,
  clearRefreshTokenCookie,
  readSingleCookieStrict,
  REFRESH_TOKEN_COOKIE_NAME,
  setCsrfCookie,
  setRefreshTokenCookie,
} from '../../server/middleware/csrf.middleware.js';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2).max(100),
  invitationToken: z.string().min(40).max(200),
}).strict();

const SwitchOrganizationSchema = z.object({
  organizationId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
}).strict().refine(
  (data) => {
    const hasOrg = Boolean(data.organizationId);
    const hasTenant = Boolean(data.tenantId);
    if (!hasOrg && !hasTenant) return false;
    if (hasOrg && hasTenant && data.organizationId !== data.tenantId) return false;
    return true;
  },
  { message: 'A single valid organizationId is required' }
);

export class AuthController {
  /**
   * GET /api/auth/csrf
   * Safe CSRF bootstrap endpoint (P5.6A.1).
   * Sets `paypulse_csrf` cookie without issuing any authentication credential or exposing secrets.
   */
  public issueCsrfToken(_req: Request, res: Response): void {
    setCsrfCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ csrfTokenIssued: true });
  }

  /**
   * POST /api/auth/login
   */
  public async login(req: Request, res: Response): Promise<void> {
    try {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation Error', details: parsed.error.format() });
        return;
      }

      const { session, refreshToken } = await authService.login(parsed.data as LoginInput);
      setRefreshTokenCookie(res, refreshToken);
      setCsrfCookie(res);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        token: session.token,
        user: session,
      });
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (error instanceof AuthOperationError) {
        if (error.rotatedRefreshToken) {
          // R2-01: Deliver newly rotated refresh token via HttpOnly Set-Cookie so the browser
          // never retains an already-consumed token after post-rotation session resolution fails.
          setRefreshTokenCookie(res, error.rotatedRefreshToken);
          setCsrfCookie(res);
        } else if (error.clearRefreshCookie) {
          clearRefreshTokenCookie(res);
        }
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }
      res.status(500).json({
        error: 'An unexpected authentication error occurred. Please try again later.',
        code: 'INTERNAL_AUTH_ERROR',
      });
    }
  }

  /**
   * POST /api/auth/register
   */
  public async register(req: Request, res: Response): Promise<void> {
    try {
      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invitation token, email, full name, and password are required.' });
        return;
      }
      const result = await authService.register(parsed.data as RegisterInput);
      setCsrfCookie(res);
      res.setHeader('Cache-Control', 'no-store');

      if (result.requiresEmailConfirmation || !result.session || !result.refreshToken) {
        clearRefreshTokenCookie(res);
        res.status(201).json({
          message: 'Account registered. Please confirm your email before signing in.',
          requiresEmailConfirmation: true,
        });
        return;
      }

      setRefreshTokenCookie(res, result.refreshToken);
      res.status(201).json({
        message: 'Account registered and organization membership activated.',
        token: result.session.token,
        user: result.session,
      });
    } catch (error: any) {
      clearRefreshTokenCookie(res);
      const safeMessage =
        error?.message === 'Invalid invitation or invited email mismatch' ||
        error?.message === 'Invitation has expired' ||
        error?.message === 'Invitation has already been used'
          ? error.message
          : 'Registration failed';
      res.status(400).json({ error: safeMessage, code: 'INVITATION_REGISTRATION_FAILED' });
    }
  }

  /**
   * GET /api/auth/me
   */
  public async me(req: Request, res: Response): Promise<void> {
    try {
      const authUser = req.user;
      if (!authUser) {
        res.status(401).json({ error: 'Unauthorized: Session missing' });
        return;
      }

      const authHeader = req.headers.authorization;
      const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : undefined;

      const session = await authService.resolveUserSession(
        authUser.userId,
        bearerToken,
        authUser.organizationId || authUser.tenantId || undefined
      );
      res.status(200).json({ user: session });
    } catch (error: any) {
      const statusCode = error.statusCode || 400;
      res.status(statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
  }

  /**
   * POST /api/auth/logout
   * P5.6A.3 Upstream Supabase Session Revocation Contract:
   * - Protected by `requireCsrfProtection` (rejects invalid CSRF/Origin with 403 without clearing cookies).
   * - Revokes ONLY the current upstream Supabase session (`scope = 'local'`) using the request's
   *   Bearer access token (or HttpOnly `paypulse_rt` cookie fallback if access token is missing/expired).
   * - Always clears local HttpOnly `paypulse_rt` and `paypulse_csrf` cookies (`Max-Age=0`) even if
   *   upstream revocation fails or times out, so the user is never trapped logged in locally.
   * - Accurately distinguishes `applicationLogout` from `upstreamRevocation` without exposing tokens.
   */
  public async logout(req: Request, res: Response): Promise<void> {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;

    const rtCookie = readSingleCookieStrict(req, REFRESH_TOKEN_COOKIE_NAME);
    const refreshToken = !rtCookie.duplicate && !rtCookie.malformed && !rtCookie.empty ? rtCookie.value : null;

    const revocation = await authService.revokeUpstreamSession({
      accessToken: bearerToken,
      refreshToken,
    });

    clearRefreshTokenCookie(res);
    clearCsrfCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      localSessionCleared: true,
      upstreamSessionRevoked: revocation.confirmed,
      revocationStatus: revocation.status,
      revocationScope: revocation.scope,
      applicationLogout: {
        cleared: true,
        cookiesCleared: true,
      },
      upstreamRevocation: {
        attempted: revocation.attempted,
        confirmed: revocation.confirmed,
        scope: revocation.scope,
        status: revocation.status,
      },
      message: revocation.message,
    });
  }

  /**
   * POST /api/auth/refresh
   * P5.6A.1-R1:
   * - Uses HttpOnly `paypulse_rt` cookie as the ONLY refresh credential (R1-04).
   * - Rotates `paypulse_rt` and `paypulse_csrf` on success, never exposing refresh tokens in JSON.
   * - Clears `paypulse_rt` ONLY on confirmed invalid/revoked session (401), never on uncertain
   *   upstream/network (503) or internal (500) failures (R1-03, R1-05).
   */
  public async refresh(req: Request, res: Response): Promise<void> {
    try {
      const rtCookie = readSingleCookieStrict(req, REFRESH_TOKEN_COOKIE_NAME);
      if (rtCookie.duplicate || rtCookie.malformed || rtCookie.empty) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(403).json({
          error: 'Request rejected by security policy.',
          code: 'CSRF_VALIDATION_FAILED',
        });
        return;
      }

      const refreshToken = rtCookie.value;
      if (!refreshToken) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(401).json({
          error: 'Your session has expired. Please sign in again.',
          code: 'REFRESH_FAILED',
        });
        return;
      }

      const rawOrgHint =
        typeof req.body?.organizationId === 'string' && req.body.organizationId.trim()
          ? req.body.organizationId.trim()
          : undefined;

      const result = await authService.refreshSessionFromCookie(refreshToken, rawOrgHint);
      setRefreshTokenCookie(res, result.refreshToken);
      setCsrfCookie(res);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        token: result.token,
        user: result.user,
      });
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (error instanceof AuthOperationError) {
        if (error.rotatedRefreshToken) {
          // R2-01: Deliver newly rotated refresh token via HttpOnly Set-Cookie so the browser
          // never retains an already-consumed token after post-rotation session resolution fails.
          setRefreshTokenCookie(res, error.rotatedRefreshToken);
          setCsrfCookie(res);
        } else if (error.clearRefreshCookie) {
          clearRefreshTokenCookie(res);
        }
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }
      res.status(500).json({
        error: 'An unexpected authentication error occurred. Please try again later.',
        code: 'INTERNAL_AUTH_ERROR',
      });
    }
  }

  /**
   * POST /api/auth/switch-organization
   * P5.6A.4 Cookie-Backed Organization Switching Contract:
   * - Protected by `requireCsrfProtection` (Origin/Referer + double-submit CSRF) and `authenticateJwt`.
   * - Validates strict request body schema (`organizationId` / `tenantId` only; never accepts `refreshToken` in body).
   * - Reads HttpOnly `paypulse_rt` cookie strictly via `readSingleCookieStrict` for server-side refresh recovery
   *   when the current JWT requires refreshed claims (`TOKEN_REFRESH_REQUIRED` / `AUTH_VERSION_STALE`).
   * - Rotates `paypulse_rt` and `paypulse_csrf` cookies ONLY when upstream refresh occurs; never exposes
   *   any refresh token in JSON responses.
   */
  public async switchOrganization(req: Request, res: Response): Promise<void> {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Cache-Control', 'no-store');
    }
    try {
      const authUser = req.user;
      if (!authUser) {
        res.status(401).json({ error: 'Unauthorized: Session missing', code: 'UNAUTHORIZED' });
        return;
      }

      const parsed = SwitchOrganizationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'A single valid organization ID is required',
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
        });
        return;
      }

      const requestedOrgId = (parsed.data.organizationId || parsed.data.tenantId)!;

      const rtCookie = readSingleCookieStrict(req, REFRESH_TOKEN_COOKIE_NAME);
      if (rtCookie.duplicate || rtCookie.malformed || rtCookie.empty) {
        res.status(403).json({
          error: 'Request rejected by security policy.',
          code: 'CSRF_VALIDATION_FAILED',
        });
        return;
      }

      const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;

      const result = await authService.switchOrganization(
        authUser.userId,
        requestedOrgId,
        bearerToken,
        rtCookie.value
      );

      if (result.rotatedRefreshToken) {
        setRefreshTokenCookie(res, result.rotatedRefreshToken);
        setCsrfCookie(res);
      }

      const { rotatedRefreshToken: _omitRefreshToken, ...safeResponse } = result;
      res.status(200).json(safeResponse);
    } catch (error: any) {
      if (error instanceof AuthOperationError) {
        if (error.rotatedRefreshToken) {
          setRefreshTokenCookie(res, error.rotatedRefreshToken);
          setCsrfCookie(res);
        } else if (error.clearRefreshCookie) {
          clearRefreshTokenCookie(res);
        }
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }

      if (typeof error?.rotatedRefreshToken === 'string' && error.rotatedRefreshToken.trim()) {
        setRefreshTokenCookie(res, error.rotatedRefreshToken.trim());
        setCsrfCookie(res);
      }

      const statusCode =
        typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
          ? error.statusCode
          : 500;
      const safeMessage =
        statusCode >= 500
          ? 'An unexpected authentication error occurred. Please try again later.'
          : typeof error?.message === 'string' && error.message.trim()
            ? error.message.trim()
            : 'Unable to switch organization';
      const safeCode =
        statusCode >= 500
          ? 'INTERNAL_AUTH_ERROR'
          : typeof error?.code === 'string'
            ? error.code
            : 'ORGANIZATION_SWITCH_FAILED';

      res.status(statusCode).json({ error: safeMessage, code: safeCode });
    }
  }
}

export const authController = new AuthController();
