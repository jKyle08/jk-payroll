// ==============================================================================
// JK PAYROLL: AUTHENTICATION & TENANT MIDDLEWARE (SUPABASE INTEGRATED)
// File: src/server/middleware/auth.middleware.ts
// ==============================================================================
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env.js';
import { db } from '../db/repository.js';
import { getSupabaseClient } from '../db/supabase.js';
import { permissionService } from '../../features/access-control/services/permission.service.js';
import { AuthUserContext } from '../../shared/types/index.js';
import {
  requireTenantAdmin as rbacRequireTenantAdmin,
  requireSuperAdmin as rbacRequireSuperAdmin,
  requireOrganizationOwner as rbacRequireOrganizationOwner,
  isSuperAdmin,
} from './rbac.guard.js';
import {
  isOfflineUnitTestMode,
  isValidPositiveAuthVersion,
  resolveOrganizationContext,
  resolveActiveOrganizationAdminStatus,
  validateOrganizationEligibility,
  validateUserOrganizationMembership,
} from '../../features/organizations/organization-context.service.js';
import { authInvalidationOutboxService } from '../../features/organizations/auth-invalidation-outbox.service.js';

export { isSuperAdmin } from './rbac.guard.js';
export {
  resolveOrganizationContext,
  validateOrganizationEligibility,
  validateUserOrganizationMembership,
} from '../../features/organizations/organization-context.service.js';

export interface TokenAuthVersionExtraction {
  status: 'valid' | 'missing' | 'invalid';
  version?: number;
}

/**
 * Extracts the immutable organization-scoped `auth_version` claim from a verified JWT payload.
 * Never reads mutable `auth.users` metadata returned by `getUser()`.
 * Fails closed on missing, null, string, fractional, negative, or non-finite values.
 */
export function extractOrganizationAuthVersionClaim(
  verifiedPayload: jwt.JwtPayload | null | undefined,
  organizationId: string
): TokenAuthVersionExtraction {
  if (!verifiedPayload || typeof verifiedPayload !== 'object') {
    return { status: 'missing' };
  }

  const appMeta =
    verifiedPayload.app_metadata && typeof verifiedPayload.app_metadata === 'object'
      ? (verifiedPayload.app_metadata as Record<string, unknown>)
      : undefined;

  const hasTopOrgMap = Object.prototype.hasOwnProperty.call(verifiedPayload, 'org_auth_versions');
  const hasAppOrgMap = appMeta ? Object.prototype.hasOwnProperty.call(appMeta, 'org_auth_versions') : false;

  if (hasTopOrgMap || hasAppOrgMap) {
    const rawMap = hasTopOrgMap ? verifiedPayload.org_auth_versions : appMeta?.org_auth_versions;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
      return { status: 'invalid' };
    }
    const mapRecord = rawMap as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(mapRecord, organizationId)) {
      return { status: 'missing' };
    }
    const orgVer = mapRecord[organizationId];
    if (!isValidPositiveAuthVersion(orgVer)) {
      return { status: 'invalid' };
    }
    return { status: 'valid', version: orgVer };
  }

  const hasTopVer = Object.prototype.hasOwnProperty.call(verifiedPayload, 'auth_version');
  const hasAppVer = appMeta ? Object.prototype.hasOwnProperty.call(appMeta, 'auth_version') : false;

  if (!hasTopVer && !hasAppVer) {
    return { status: 'missing' };
  }

  const rawVer = hasTopVer ? verifiedPayload.auth_version : appMeta?.auth_version;
  if (rawVer === undefined) {
    return { status: 'missing' };
  }
  if (!isValidPositiveAuthVersion(rawVer)) {
    return { status: 'invalid' };
  }
  return { status: 'valid', version: rawVer };
}

export function generateTestToken(payload: {
  userId: string;
  email?: string;
  tenantId?: string;
  departmentId?: string | null;
  isTenantAdmin?: boolean;
  isSuperAdmin?: boolean;
  authVersion?: number | null;
  orgAuthVersions?: Record<string, number>;
  omitAuthVersion?: boolean;
  appMetadata?: Record<string, any>;
}): string {
  // P3.2-A (P3.1-REV-01): Test-token generation is strictly prohibited in production.
  if (process.env.NODE_ENV === 'production' || ENV.NODE_ENV === 'production' || !ENV.ALLOW_LOCAL_JWT) {
    throw new Error('Security Violation: generateTestToken is prohibited in production or when ALLOW_LOCAL_JWT is disabled.');
  }

  if (!ENV.JWT_SECRET) {
    throw new Error('JWT_SECRET must be configured for token generation.');
  }

  const claims: Record<string, any> = {
    sub: payload.userId,
    email: payload.email || 'user@example.com',
    tenant_id: payload.tenantId,
    department_id: payload.departmentId,
    isTenantAdmin: payload.isTenantAdmin,
    isSuperAdmin: payload.isSuperAdmin,
  };

  const mergedAppMeta: Record<string, any> | undefined =
    payload.appMetadata || payload.orgAuthVersions
      ? {
          ...(payload.appMetadata || {}),
          ...(payload.orgAuthVersions ? { org_auth_versions: payload.orgAuthVersions } : {}),
        }
      : undefined;

  if (mergedAppMeta) {
    claims.app_metadata = mergedAppMeta;
  }

  if (!payload.omitAuthVersion) {
    if (payload.authVersion !== undefined) {
      claims.auth_version = payload.authVersion;
    } else if (!payload.orgAuthVersions && !payload.isSuperAdmin) {
      // Preserve compatibility for historical pre-P3 offline test fixtures that do not pass authVersion
      claims.auth_version = 1;
    }
  }

  return jwt.sign(
    claims,
    ENV.JWT_SECRET,
    {
      algorithm: 'HS256',
      issuer: ENV.JWT_ISSUER,
      audience: ENV.JWT_AUDIENCE,
      expiresIn: '1d',
    }
  );
}

// Middleware adapter supporting both direct (req, res, next) and factory ()
export const requireTenantAdmin = (req?: Request, res?: Response, next?: NextFunction) => {
  const guard = rbacRequireTenantAdmin();
  if (req && res && next) {
    return guard(req, res, next);
  }
  return guard;
};

export const requireSuperAdmin = (req?: Request, res?: Response, next?: NextFunction) => {
  const guard = rbacRequireSuperAdmin();
  if (req && res && next) {
    return guard(req, res, next);
  }
  return guard;
};

export const requireOrganizationOwner = (req?: Request, res?: Response, next?: NextFunction) => {
  const guard = rbacRequireOrganizationOwner();
  if (req && res && next) {
    return guard(req, res, next);
  }
  return guard;
};

export const requireOrganizationAdmin = requireTenantAdmin;
export const organizationContextMiddleware = (req: Request, res: Response, next: NextFunction) => authMiddleware(req, res, next);

export async function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing or invalid Authorization header' });
      return;
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Missing token' });
      return;
    }

    let userId: string | null = null;
    let decodedEmail: string | undefined;
    let tokenTenantId: string | undefined;
    let verifiedJwtPayload: jwt.JwtPayload | null = null;

    // Decode token header & payload to determine token family and inspect claims safely
    const unverified = jwt.decode(token, { complete: true }) as {
      header?: { alg?: string; typ?: string };
      payload?: jwt.JwtPayload | string;
    } | null;

    if (!unverified || typeof unverified !== 'object' || !unverified.payload || typeof unverified.payload !== 'object') {
      res.status(401).json({ error: 'Unauthorized: Malformed token' });
      return;
    }

    const rawPayload = unverified.payload as jwt.JwtPayload;

    // 1. In production, local JWT authentication is strictly prohibited
    if (ENV.NODE_ENV === 'production' && rawPayload.iss === ENV.JWT_ISSUER) {
      res.status(401).json({ error: 'Unauthorized: Local JWT tokens are not permitted in production' });
      return;
    }

    // 2. Local JWT verification: Allowed ONLY in development/test when explicitly enabled
    // and token does not indicate a remote Supabase token
    const isSupabaseToken = Boolean(
      typeof rawPayload.iss === 'string' && rawPayload.iss.includes('supabase.co')
    );

    if (ENV.ALLOW_LOCAL_JWT && ENV.NODE_ENV !== 'production' && !isSupabaseToken) {
      try {
        const decoded = jwt.verify(token, ENV.JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: ENV.JWT_ISSUER,
          audience: ENV.JWT_AUDIENCE,
        }) as jwt.JwtPayload;

        if (!decoded.sub || typeof decoded.sub !== 'string') {
          res.status(401).json({ error: 'Unauthorized: Token missing subject claim' });
          return;
        }

        userId = decoded.sub;
        decodedEmail = decoded.email;
        verifiedJwtPayload = decoded;
        const rawOrg =
          decoded.tenant_id ||
          decoded.organization_id ||
          decoded.tenantId ||
          decoded.organizationId ||
          decoded.app_metadata?.organization_id;
        tokenTenantId = typeof rawOrg === 'string' && rawOrg.trim() ? rawOrg.trim() : undefined;
      } catch (jwtErr: any) {
        res.status(401).json({
          error: 'Unauthorized: Invalid or expired token',
          message: jwtErr.message,
        });
        return;
      }
    }

    // 3. Fallback to Supabase Auth identity provider
    if (!userId) {
      try {
        const supabase = getSupabaseClient();
        const { data: authData, error: authError } = await supabase.auth.getUser(token);
        if (authError || !authData.user) {
          res.status(401).json({
            error: 'Unauthorized: Invalid Supabase Auth token',
            code: 'SESSION_EXPIRED',
            message: authError?.message || 'The authentication token has expired or is invalid. Please log in again.',
          });
          return;
        }
        userId = authData.user.id;
        decodedEmail = authData.user.email;
        // P3-REV-01: Extract immutable claims strictly from the verified JWT payload (rawPayload),
        // NEVER from mutable authData.user.app_metadata or client-writable user_metadata.
        verifiedJwtPayload = rawPayload;
        const jwtAppMeta =
          rawPayload.app_metadata && typeof rawPayload.app_metadata === 'object'
            ? (rawPayload.app_metadata as Record<string, unknown>)
            : undefined;
        const rawOrg = jwtAppMeta?.organization_id ?? rawPayload.organization_id;
        tokenTenantId = typeof rawOrg === 'string' && rawOrg.trim() ? rawOrg.trim() : undefined;
      } catch (err: any) {
        res.status(401).json({ error: 'Unauthorized: Could not verify token', details: err.message });
        return;
      }
    }

    if (!userId) {
      res.status(401).json({ error: 'Unauthorized: User ID missing from token' });
      return;
    }

    // 4. Resolve user profile (Offline unit-test fixture ONLY; live runtimes always query PostgreSQL)
    // P1-04 / P1-REV-02 / P1-REV-03 / WP2-REV-04: Never trust stale process-local profile cache in live runtimes.
    const isOfflineTest = isOfflineUnitTestMode();

    let profile = isOfflineTest ? db.getProfileById(userId) : undefined;

    if (!profile) {
      try {
        const supabase = getSupabaseClient();
        const { data: remoteProfile } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle();

        if (remoteProfile) {
          profile = {
            id: remoteProfile.id,
            tenantId: remoteProfile.organization_id,
            departmentId: null, // P1-05: profiles.department_id is never used for authorization
            fullName: remoteProfile.full_name,
            email: remoteProfile.email,
            isTenantAdmin: Boolean(remoteProfile.is_organization_admin),
            isSuperAdmin: Boolean(remoteProfile.is_super_admin),
            // P1-REV-02: Strict boolean check (null/undefined fails closed)
            isActive: remoteProfile.is_active === true,
            createdAt: new Date(remoteProfile.created_at),
            updatedAt: new Date(remoteProfile.updated_at),
          };
        }
      } catch (err) {
        console.error('Error fetching remote profile from Supabase:', err);
      }
    }

    if (!profile) {
      res.status(401).json({
        error: 'Unauthorized: User profile does not exist in JK Payroll',
        userId,
        email: decodedEmail,
        suggestion: 'Please register your tenant and profile or run demo seed.',
      });
      return;
    }

    // 5. Enforce user active status
    if (!profile.isActive) {
      res.status(403).json({ error: 'Forbidden: User account is inactive', code: 'ORGANIZATION_ACCESS_DENIED' });
      return;
    }

    // 6. Centralized Organization Context & Membership Resolution (SEC-FIND-04 & SEC-FIND-08)
    const effectiveOrgId = tokenTenantId || profile.tenantId;
    const initialUserContext: AuthUserContext = {
      userId: profile.id,
      organizationId: effectiveOrgId,
      tenantId: effectiveOrgId,
      departmentId: null, // P1-05: Never seed authorization context from profiles.department_id
      fullName: profile.fullName,
      isOrganizationAdmin: false,
      isTenantAdmin: false,
      isSuperAdmin: Boolean(profile.isSuperAdmin),
      isActive: Boolean(profile.isActive),
    };

    const orgResolution = await resolveOrganizationContext(req, initialUserContext, {
      hasExplicitTokenOrg: Boolean(tokenTenantId),
      tokenOrganizationId: tokenTenantId,
    });
    if (!orgResolution.valid) {
      res.status(orgResolution.statusCode || 403).json({
        error: orgResolution.error || 'Forbidden: Organization access denied',
        code: orgResolution.code,
      });
      return;
    }

    // P3-REV-04: Exempt auth routes (/api/auth/me, /api/auth/switch-organization, /api/auth/logout)
    // when multi-org selection is pending: establish authenticated user identity with NO tenant data.
    if (orgResolution.selectionPending) {
      req.user = {
        userId: profile.id,
        organizationId: '',
        tenantId: '',
        departmentId: null,
        fullName: profile.fullName,
        isOrganizationOwner: false,
        isOrganizationAdmin: false,
        isTenantAdmin: false,
        isSuperAdmin: Boolean(profile.isSuperAdmin),
        isActive: profile.isActive === true,
      };
      req.organization = undefined;
      req.tenant = undefined;
      req.effectivePermissions = [];
      next();
      return;
    }

    if (!orgResolution.organization) {
      res.status(orgResolution.statusCode || 403).json({
        error: orgResolution.error || 'Forbidden: Organization access denied',
        code: orgResolution.code,
      });
      return;
    }

    const validatedTenant = orgResolution.organization;
    const membership = orgResolution.membership;

    // OM-HIGH-05 / P3-REV-01 / P3-REV-06: Strict fail-closed organization-scoped auth_version enforcement
    if (!profile.isSuperAdmin) {
      if (!membership || !isValidPositiveAuthVersion(membership.authVersion)) {
        res.status(401).json({
          error: 'Unauthorized: Invalid organization membership authorization version',
          code: 'AUTH_VERSION_INVALID',
        });
        return;
      }

      const extractedVersion = extractOrganizationAuthVersionClaim(verifiedJwtPayload, validatedTenant.id);
      if (extractedVersion.status === 'missing') {
        res.status(401).json({
          error: 'Unauthorized: Token is missing required organization auth_version claim',
          code: 'AUTH_VERSION_MISSING',
        });
        return;
      }

      if (extractedVersion.status === 'invalid' || extractedVersion.version === undefined) {
        res.status(401).json({
          error: 'Unauthorized: Token carries an invalid auth_version claim',
          code: 'AUTH_VERSION_INVALID',
        });
        return;
      }

      if (
        authInvalidationOutboxService.isVersionStale(
          validatedTenant.id,
          profile.id,
          extractedVersion.version,
          membership.authVersion
        )
      ) {
        res.status(401).json({
          error: 'Unauthorized: Session authorization version is stale',
          code: 'AUTH_VERSION_STALE',
        });
        return;
      }
    }

    // P1-03 / OM-HIGH-03: Derive Organization Admin strictly from authoritative active membership & role
    // (owner or active ORG_ADMIN role in organization_members / user_roles), never stale profiles.isTenantAdmin.
    const isOrgAdmin = await resolveActiveOrganizationAdminStatus(
      validatedTenant.id,
      profile.id,
      membership
    );

    // 7. Establish unified, authoritative request context
    const userContext: AuthUserContext = {
      userId: profile.id,
      organizationId: validatedTenant.id,
      tenantId: validatedTenant.id,
      // P1-05 / OM-HIGH-07: Sole authoritative department is organization_members.department_id (null = unassigned)
      departmentId: membership?.departmentId ?? null,
      fullName: profile.fullName,
      isOrganizationOwner: Boolean(membership?.isActive === true && membership?.isOwner),
      isOrganizationAdmin: isOrgAdmin,
      isTenantAdmin: isOrgAdmin,
      isSuperAdmin: Boolean(profile.isSuperAdmin),
      isActive: profile.isActive === true,
      authVersion: membership?.authVersion,
    };

    req.user = userContext;
    req.organization = validatedTenant;
    req.tenant = validatedTenant;

    // Preload effective permissions for fast evaluation against validated tenant
    // P1-REV-03: All live runtimes (production, staging, live development) use PostgreSQL.
    // In-memory permission resolution is strictly restricted to offline unit-test isolation.
    if (!isOfflineUnitTestMode()) {
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase.rpc('get_user_effective_permissions', {
          p_organization_id: userContext.organizationId,
          p_user_id: userContext.userId,
        });
        req.effectivePermissions = !error && Array.isArray(data) ? data : [];
      } catch {
        req.effectivePermissions = [];
      }
    } else {
      req.effectivePermissions = permissionService.getUserEffectivePermissions(
        userContext.tenantId,
        userContext.userId
      );
    }

    next();
  } catch (error: any) {
    res.status(500).json({ error: 'Internal Auth Error', message: error.message });
  }
}

export const authenticateJwt = authMiddleware;
