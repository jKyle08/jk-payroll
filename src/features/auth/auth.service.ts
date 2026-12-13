// ==============================================================================
// JK-PAYROLL: AUTH FEATURE SERVICE
// File: src/features/auth/auth.service.ts
// ==============================================================================

import jwt from 'jsonwebtoken';
import {
  createStatelessSupabaseAnonClient,
  getSupabaseAnonClient,
  getSupabaseClient,
} from '../../server/db/supabase.js';
import { db } from '../../server/db/repository.js';
import { extractOrganizationAuthVersionClaim, generateTestToken } from '../../server/middleware/auth.middleware.js';
import { ENV } from '../../server/config/env.js';
import { createHash } from 'node:crypto';
import {
  fetchEligibleActiveMemberships,
  fetchOrganizationById,
  isValidOrganizationIdentifier,
  resolveActiveOrganizationAdminStatus,
  validateOrganizationEligibility,
  validateUserOrganizationMembership,
} from '../organizations/organization-context.service.js';
import { OrganizationMember, Tenant } from '../../shared/types/index.js';
import { LoginInput, RegisterInput, UserSessionData } from './types.js';

export type AuthErrorCategory =
  | 'AUTH_REJECTED'
  | 'REFRESH_INVALID_OR_REVOKED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export class AuthOperationError extends Error {
  public readonly statusCode: 401 | 503 | 500;
  public readonly code: string;
  public readonly category: AuthErrorCategory;
  public readonly clearRefreshCookie: boolean;
  /**
   * R2-01: When Supabase Auth has already rotated RT_1 -> RT_2 but a subsequent
   * application-level step (resolveUserSession) fails with a transient/internal error,
   * carry RT_2 strictly in memory so AuthController can persist it via Set-Cookie.
   * NEVER serialize in JSON or logs.
   */
  public readonly rotatedRefreshToken?: string;

  constructor(params: {
    message: string;
    statusCode: 401 | 503 | 500;
    code: string;
    category: AuthErrorCategory;
    clearRefreshCookie: boolean;
    rotatedRefreshToken?: string;
  }) {
    super(params.message);
    this.name = 'AuthOperationError';
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.category = params.category;
    this.clearRefreshCookie = params.clearRefreshCookie;
    this.rotatedRefreshToken = params.rotatedRefreshToken;
  }
}

const UPSTREAM_NETWORK_PATTERN =
  /\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|EPIPE|ENETUNREACH)\b/i;

const UPSTREAM_AVAILABILITY_MSG_PATTERN =
  /(fetch failed|network\s*(error|request failed)|timed?\s*out|socket hang up|service unavailable|bad gateway|gateway timeout|temporarily unavailable|too many requests|rate limit|over_request_rate_limit|hook_timeout|unexpected_failure)/i;

const CONFIRMED_LOGIN_REJECTION_CODES = new Set([
  'invalid_credentials',
  'email_not_confirmed',
  'phone_not_confirmed',
  'user_banned',
  'user_not_found',
  'invalid_grant',
]);

const CONFIRMED_LOGIN_REJECTION_MSG_PATTERN =
  /\b(invalid login credentials|invalid email or password|email not confirmed|phone not confirmed|user is banned|invalid_grant)\b/i;

const CONFIRMED_REFRESH_REJECTION_CODES = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'invalid_grant',
  'session_not_found',
  'session_expired',
  'bad_jwt',
  'user_not_found',
  'user_banned',
]);

const CONFIRMED_REFRESH_REJECTION_MSG_PATTERN =
  /\b(invalid refresh token|refresh token not found|refresh token already used|already used|token has been revoked|refresh token expired|session not found|session from session_id claim in jwt does not exist|invalid_grant|user is banned)\b/i;

const DOMAIN_SESSION_REJECTION_CODES = new Set([
  'USER_ACCOUNT_INACTIVE',
  'ORGANIZATION_NOT_FOUND',
  'ORGANIZATION_ACCESS_DENIED',
  'INACTIVE_OR_EXPIRED_ORGANIZATION',
  'SESSION_TOKEN_REQUIRED',
]);

function isUpstreamAvailabilityError(err: any): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = typeof err.name === 'string' ? err.name : '';
  const code = typeof err.code === 'string' ? err.code : '';
  const message = typeof err.message === 'string' ? err.message : '';
  const status = typeof err.status === 'number' ? err.status : typeof err.statusCode === 'number' ? err.statusCode : undefined;
  const causeCode = typeof err.cause?.code === 'string' ? err.cause.code : '';
  const causeMsg = typeof err.cause?.message === 'string' ? err.cause.message : '';

  if (name === 'AuthRetryableFetchError' || name === 'AbortError') {
    return true;
  }
  // R2-02: 408 Request Timeout, 429 Too Many Requests, 0, and 5xx are recoverable upstream failures
  if (typeof status === 'number' && (status === 0 || status === 408 || status === 429 || status >= 500)) {
    return true;
  }
  if (
    UPSTREAM_NETWORK_PATTERN.test(code) ||
    UPSTREAM_NETWORK_PATTERN.test(message) ||
    UPSTREAM_NETWORK_PATTERN.test(causeCode) ||
    UPSTREAM_NETWORK_PATTERN.test(causeMsg)
  ) {
    return true;
  }
  if (
    UPSTREAM_AVAILABILITY_MSG_PATTERN.test(code) ||
    UPSTREAM_AVAILABILITY_MSG_PATTERN.test(message) ||
    UPSTREAM_AVAILABILITY_MSG_PATTERN.test(causeMsg)
  ) {
    return true;
  }
  return false;
}

/**
 * R1-03 / R1-05 / R2-02: Precisely distinguishes confirmed Supabase credential/refresh
 * rejections (401, clearRefreshCookie=true) from recoverable upstream failures (503,
 * clearRefreshCookie=false) and unexpected internal failures (500, clearRefreshCookie=false).
 *
 * R2-02: Never treats generic HTTP 400, 401 with unknown code, 403, 404, 408, 429, or bare
 * AuthApiError class names as confirmed invalid credentials without an explicit recognized
 * authentication/refresh rejection code or message.
 */
export function classifySupabaseAuthFailure(
  err: unknown,
  operation: 'login' | 'refresh',
  thrown: boolean
): AuthOperationError {
  if (err instanceof AuthOperationError) {
    return err;
  }

  if (isUpstreamAvailabilityError(err)) {
    return new AuthOperationError({
      message: 'Authentication service is temporarily unavailable. Please try again.',
      statusCode: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      category: 'UPSTREAM_UNAVAILABLE',
      clearRefreshCookie: false,
    });
  }

  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const status =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
        ? errObj.statusCode
        : undefined;
  const normalizedCode = typeof errObj?.code === 'string' ? errObj.code.trim().toLowerCase() : '';
  const message = typeof errObj?.message === 'string' ? errObj.message : '';

  const confirmedCodes =
    operation === 'login' ? CONFIRMED_LOGIN_REJECTION_CODES : CONFIRMED_REFRESH_REJECTION_CODES;
  const confirmedMsgPattern =
    operation === 'login' ? CONFIRMED_LOGIN_REJECTION_MSG_PATTERN : CONFIRMED_REFRESH_REJECTION_MSG_PATTERN;

  const isConfirmedRejection =
    !thrown &&
    (confirmedCodes.has(normalizedCode) || confirmedMsgPattern.test(message));

  if (isConfirmedRejection) {
    if (operation === 'login') {
      return new AuthOperationError({
        message: 'Invalid email or password',
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        category: 'AUTH_REJECTED',
        clearRefreshCookie: true,
      });
    }
    return new AuthOperationError({
      message: 'Your session has expired. Please sign in again.',
      statusCode: 401,
      code: 'REFRESH_FAILED',
      category: 'REFRESH_INVALID_OR_REVOKED',
      clearRefreshCookie: true,
    });
  }

  // Unrecognized HTTP 4xx (generic 400, 401 with unknown code, 403/404 upstream/config/hook)
  // is treated as an uncertain recoverable upstream error (503) and NEVER clears paypulse_rt.
  if (!thrown && typeof status === 'number' && status >= 400 && status < 500) {
    return new AuthOperationError({
      message: 'Authentication service is temporarily unavailable. Please try again.',
      statusCode: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      category: 'UPSTREAM_UNAVAILABLE',
      clearRefreshCookie: false,
    });
  }

  return new AuthOperationError({
    message: 'An unexpected authentication error occurred. Please try again later.',
    statusCode: 500,
    code: 'INTERNAL_AUTH_ERROR',
    category: 'INTERNAL_ERROR',
    clearRefreshCookie: false,
  });
}

function classifyResolveSessionFailure(err: unknown, operation: 'login' | 'refresh'): AuthOperationError {
  if (err instanceof AuthOperationError) {
    return err;
  }

  if (isUpstreamAvailabilityError(err)) {
    return new AuthOperationError({
      message: 'Authentication service is temporarily unavailable. Please try again.',
      statusCode: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      category: 'UPSTREAM_UNAVAILABLE',
      clearRefreshCookie: false,
    });
  }

  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const code = typeof errObj?.code === 'string' ? errObj.code : '';
  const statusCode = typeof errObj?.statusCode === 'number' ? errObj.statusCode : undefined;
  const message = typeof errObj?.message === 'string' ? errObj.message : '';

  const isConfirmedDomainRejection =
    DOMAIN_SESSION_REJECTION_CODES.has(code) ||
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 404 ||
    message.startsWith('Profile not found');

  if (isConfirmedDomainRejection) {
    if (operation === 'login') {
      return new AuthOperationError({
        message: 'Invalid email or password',
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        category: 'AUTH_REJECTED',
        clearRefreshCookie: true,
      });
    }
    return new AuthOperationError({
      message: 'Your session has expired. Please sign in again.',
      statusCode: 401,
      code: 'REFRESH_FAILED',
      category: 'REFRESH_INVALID_OR_REVOKED',
      clearRefreshCookie: true,
    });
  }

  return new AuthOperationError({
    message: 'An unexpected authentication error occurred. Please try again later.',
    statusCode: 500,
    code: 'INTERNAL_AUTH_ERROR',
    category: 'INTERNAL_ERROR',
    clearRefreshCookie: false,
  });
}

export type UpstreamRevocationStatus =
  | 'revoked'
  | 'already_revoked_or_expired'
  | 'missing_credential'
  | 'provider_timeout'
  | 'provider_unavailable'
  | 'provider_error';

export interface UpstreamRevocationResult {
  attempted: boolean;
  confirmed: boolean;
  scope: 'local';
  status: UpstreamRevocationStatus;
  message: string;
}

export const UPSTREAM_REVOCATION_TIMEOUT_MS = 5_000;

const EXPIRED_JWT_PATTERN = /\b(jwt expired|token is expired|expired jwt|bad_jwt)\b/i;

function isAlreadyRevokedOrExpiredError(err: any): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = typeof err.code === 'string' ? err.code.toLowerCase().trim() : '';
  const message = typeof err.message === 'string' ? err.message : '';
  if (CONFIRMED_REFRESH_REJECTION_CODES.has(code)) {
    return true;
  }
  return CONFIRMED_REFRESH_REJECTION_MSG_PATTERN.test(message);
}

function isExpiredJwtError(err: any): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = typeof err.code === 'string' ? err.code.toLowerCase().trim() : '';
  const message = typeof err.message === 'string' ? err.message : '';
  return code === 'bad_jwt' || EXPIRED_JWT_PATTERN.test(message);
}

async function withBoundedTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error('Upstream Supabase revocation timed out.');
          timeoutErr.name = 'AbortError';
          (timeoutErr as any).code = 'UPSTREAM_REVOCATION_TIMEOUT';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }
}

export class AuthService {
  /**
   * Authenticates a user with email and password via an isolated stateless Supabase anonymous client.
   * Strictly enforces credentials against the identity provider;
   * no backdoor credentials or auto-provisioning logic allowed.
   * Returns `{ session, refreshToken }` internally so AuthController can set `paypulse_rt`
   * exclusively as an HttpOnly cookie (never in JSON).
   */
  public async login(input: LoginInput): Promise<{ session: UserSessionData; refreshToken: string }> {
    // Explicitly reject deprecated/hardcoded backdoor credentials (SEC-FIND-02)
    const normalizedEmail = input.email.trim().toLowerCase();
    if (
      (normalizedEmail === 'superadmin@jkpayroll.com' && input.password === 'SuperAdmin123!') ||
      (normalizedEmail === 'admin@apexcorp.com' && input.password === 'Password123!')
    ) {
      throw new AuthOperationError({
        message: 'Invalid email or password',
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        category: 'AUTH_REJECTED',
        clearRefreshCookie: true,
      });
    }

    let authData: any;
    let authError: any;
    try {
      const supabaseAnon = createStatelessSupabaseAnonClient();
      const result = await supabaseAnon.auth.signInWithPassword({
        email: input.email,
        password: input.password,
      });
      authData = result?.data;
      authError = result?.error;
    } catch (err) {
      throw classifySupabaseAuthFailure(err, 'login', true);
    }

    if (authError) {
      throw classifySupabaseAuthFailure(authError, 'login', false);
    }

    const accessToken =
      typeof authData?.session?.access_token === 'string' && authData.session.access_token.trim()
        ? authData.session.access_token.trim()
        : null;
    const refreshToken =
      typeof authData?.session?.refresh_token === 'string' && authData.session.refresh_token.trim()
        ? authData.session.refresh_token.trim()
        : null;

    if (!authData?.user?.id || !accessToken || !refreshToken) {
      throw new AuthOperationError({
        message: 'Authentication service is temporarily unavailable. Please try again.',
        statusCode: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        category: 'UPSTREAM_UNAVAILABLE',
        clearRefreshCookie: false,
      });
    }

    try {
      const session = await this.resolveUserSession(authData.user.id, accessToken);
      return { session, refreshToken };
    } catch (err) {
      throw classifyResolveSessionFailure(err, 'login');
    }
  }

  /** Register an invited organization member; org, department and role come only from the token. */
  public async register(input: RegisterInput): Promise<{
    session: UserSessionData | null;
    refreshToken: string | null;
    requiresEmailConfirmation: boolean;
  }> {
    const email = input.email.trim().toLowerCase();
    const tokenHash = createHash('sha256').update(input.invitationToken).digest('hex');
    const adminClient = getSupabaseClient();
    const anonClient = createStatelessSupabaseAnonClient();

    const { data: invitation, error: invitationError } = await adminClient
      .from('organization_member_invitations')
      .select('invited_email,expires_at,redeemed_at,redeemed_by')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (invitationError || !invitation || invitation.invited_email.toLowerCase() !== email) {
      throw new Error('Invalid invitation or invited email mismatch');
    }
    if (!invitation.redeemed_at && new Date(invitation.expires_at).getTime() <= Date.now()) {
      throw new Error('Invitation has expired');
    }

    let userId: string | undefined;
    let createdAuthUser = false;
    let databaseCommitted = false;
    let authSession: any = null;

    // Existing invited accounts may accept an invitation by authenticating normally.
    const existingLogin = await anonClient.auth.signInWithPassword({ email, password: input.password });
    if (!existingLogin.error && existingLogin.data.user) {
      userId = existingLogin.data.user.id;
      authSession = existingLogin.data.session;
    } else {
      if (invitation.redeemed_at) throw new Error('Invitation has already been used');
      const { data, error } = await adminClient.auth.admin.createUser({
        email,
        password: input.password,
        email_confirm: true,
        user_metadata: { full_name: input.fullName },
      });
      if (error || !data.user) throw new Error(error?.message || 'Could not create the invited account');
      userId = data.user.id;
      createdAuthUser = true;
    }
    if (invitation.redeemed_at && invitation.redeemed_by !== userId) {
      throw new Error('Invitation has already been used');
    }

    try {
      const { error } = await adminClient.rpc('provision_organization_member_from_invitation', {
        p_token_hash: tokenHash,
        p_user_id: userId,
        p_full_name: input.fullName,
      });
      if (error) throw new Error(error.message || 'Membership provisioning failed');
      databaseCommitted = true;

      if (!authSession) {
        const signInClient = createStatelessSupabaseAnonClient();
        const signIn = await signInClient.auth.signInWithPassword({ email, password: input.password });
        if (signIn.error) {
          // Handle email-confirmation / pending-session flows without manufacturing a session
          const errMsg = (signIn.error.message || '').toLowerCase();
          if (errMsg.includes('confirm') || errMsg.includes('not confirmed')) {
            return { session: null, refreshToken: null, requiresEmailConfirmation: true };
          }
          throw new Error('Membership was created but a session could not be started');
        }
        authSession = signIn.data?.session ?? null;
      }

      const accessToken =
        typeof authSession?.access_token === 'string' && authSession.access_token.trim()
          ? authSession.access_token.trim()
          : null;
      const refreshToken =
        typeof authSession?.refresh_token === 'string' && authSession.refresh_token.trim()
          ? authSession.refresh_token.trim()
          : null;

      // Never manufacture a session or refresh cookie if Supabase did not issue both tokens
      if (!accessToken || !refreshToken) {
        return { session: null, refreshToken: null, requiresEmailConfirmation: true };
      }

      const session = await this.resolveUserSession(userId, accessToken);
      return { session, refreshToken, requiresEmailConfirmation: false };
    } catch (error) {
      // Supabase Auth and PostgreSQL are separate services. The membership RPC is
      // transactional; remove a new Auth identity if that transaction fails.
      if (createdAuthUser && userId && !databaseCommitted) {
        const { error: cleanupError } = await adminClient.auth.admin.deleteUser(userId);
        if (cleanupError) console.error('Unable to remove unprovisioned Auth identity:', cleanupError.message);
      }
      throw error;
    }
  }

  /**
   * Resolves complete user session from database by Supabase User ID.
   *
   * Security guarantees (P1-03, P1-04, P1-05):
   * - Validates profile exists and is_active === true.
   * - Never fabricates a "Default Organization" for users without active membership.
   * - Validates organization existence, active status, and subscription end_date.
   * - Supports multi-organization users without silently choosing an arbitrary org when >1 active org exists.
   * - Resolves Organization Admin status from authoritative membership + role (never stale profile boolean).
   * - Resolves department strictly from organization_members.department_id (never profiles.department_id).
   */
  public async resolveUserSession(
    userId: string,
    accessToken?: string,
    requestedOrganizationId?: string
  ): Promise<UserSessionData> {
    let adminClient: ReturnType<typeof getSupabaseClient> | null = null;
    const getAdminClient = () => {
      if (!adminClient) {
        adminClient = getSupabaseClient();
      }
      return adminClient;
    };

    const isOfflineTest =
      ENV.NODE_ENV !== 'production' &&
      process.env.RUN_HOSTED_SUPABASE_TESTS !== 'true' &&
      Boolean(process.env.NODE_ENV === 'test' || process.env.VITEST === 'true' || process.env.VITEST_WORKER_ID);

    // 1. Fetch Profile (Offline unit-test fixture ONLY; live runtimes query PostgreSQL)
    const localProfile = isOfflineTest ? db.getProfileById(userId) : undefined;
    let profile = localProfile
      ? {
          id: localProfile.id,
          full_name: localProfile.fullName,
          email: localProfile.email,
          organization_id: localProfile.tenantId,
          is_active: localProfile.isActive,
          is_super_admin: localProfile.isSuperAdmin,
        }
      : null;

    if (!profile) {
      const { data: remoteProfile } = await getAdminClient()
        .from('profiles')
        .select('id, full_name, email, organization_id, is_active, is_super_admin')
        .eq('id', userId)
        .single();
      if (remoteProfile) {
        profile = remoteProfile;
      }
    }

    // If not found by ID, attempt lookup by auth email
    if (!profile) {
      const { data: authUser } = await getAdminClient().auth.admin.getUserById(userId);
      if (authUser?.user?.email) {
        const email = authUser.user.email.toLowerCase();
        const { data: profileByEmail } = await getAdminClient()
          .from('profiles')
          .select('id, full_name, email, organization_id, is_active, is_super_admin')
          .eq('email', email)
          .single();

        if (profileByEmail) {
          profile = profileByEmail;
        }
      }
    }

    if (!profile) {
      throw new Error(`Profile not found for user: ${userId}`);
    }

    // P1-04 / P1-REV-02: Require explicit is_active === true (reject false, null, undefined)
    if (profile.is_active !== true) {
      throw Object.assign(new Error('User account is inactive'), {
        statusCode: 403,
        code: 'USER_ACCOUNT_INACTIVE',
      });
    }

    const isSuperAdmin = Boolean(profile.is_super_admin);

    // 2. Resolve Organization & Membership Context (P1-04)
    let activeOrg: Tenant | undefined;
    let activeMembership: OrganizationMember | undefined;
    let eligibleMemberships: Array<{ member: OrganizationMember; organization: Tenant }> = [];
    let requiresOrganizationSelection = false;

    if (isSuperAdmin) {
      const targetOrgId = requestedOrganizationId || profile.organization_id;
      if (targetOrgId) {
        activeOrg = await fetchOrganizationById(targetOrgId);
      }
    } else if (requestedOrganizationId) {
      // Explicit organization selection: validate membership AND org eligibility strictly
      const org = await fetchOrganizationById(requestedOrganizationId);
      if (!org) {
        throw Object.assign(new Error('Organization not found'), {
          statusCode: 404,
          code: 'ORGANIZATION_NOT_FOUND',
        });
      }
      const membershipResult = await validateUserOrganizationMembership(requestedOrganizationId, profile.id);
      if (!membershipResult.valid || !membershipResult.member) {
        throw Object.assign(
          new Error(membershipResult.error || 'Access denied to requested organization'),
          {
            statusCode: 403,
            code: membershipResult.code || 'ORGANIZATION_ACCESS_DENIED',
          }
        );
      }
      const eligibility = validateOrganizationEligibility(org);
      if (!eligibility.valid) {
        throw Object.assign(new Error(eligibility.error || 'Organization access blocked'), {
          statusCode: 403,
          code: eligibility.code || 'INACTIVE_OR_EXPIRED_ORGANIZATION',
        });
      }
      activeOrg = org;
      activeMembership = membershipResult.member;
      eligibleMemberships = await fetchEligibleActiveMemberships(profile.id);
    } else {
      // Initial authentication without explicit organization selection:
      // Retrieve all active memberships in active, unexpired organizations.
      eligibleMemberships = await fetchEligibleActiveMemberships(profile.id);

      if (eligibleMemberships.length === 1) {
        activeOrg = eligibleMemberships[0].organization;
        activeMembership = eligibleMemberships[0].member;
      } else if (eligibleMemberships.length > 1) {
        // Multi-organization user: do NOT silently pick an arbitrary organization.
        // Return eligible organizations so the user selects their active organization explicitly.
        requiresOrganizationSelection = true;
      } else {
        // Zero eligible active memberships: check if profile's historical org is expired/inactive
        // or if the user's membership was deactivated, and fail closed without fabricating a default org.
        if (profile.organization_id) {
          const historicalOrg = await fetchOrganizationById(profile.organization_id);
          if (historicalOrg) {
            const eligibility = validateOrganizationEligibility(historicalOrg);
            if (!eligibility.valid) {
              throw Object.assign(new Error(eligibility.error || 'Organization access blocked'), {
                statusCode: 403,
                code: eligibility.code || 'INACTIVE_OR_EXPIRED_ORGANIZATION',
              });
            }
          }
          const membershipCheck = await validateUserOrganizationMembership(profile.organization_id, profile.id);
          if (membershipCheck.member && membershipCheck.member.isActive === false) {
            throw Object.assign(new Error('Organization membership is inactive'), {
              statusCode: 403,
              code: 'ORGANIZATION_ACCESS_DENIED',
            });
          }
        }
        // Auth account with zero memberships: return explicit empty org context (no fabricated default org)
      }
    }

    const activeOrgId = activeOrg?.id || '';
    const tenantName = activeOrg?.name || '';
    const tenantCode = activeOrg?.code || '';

    // 3. Resolve Authoritative Department strictly from organization_members.department_id (P1-05)
    const activeDepartmentId: string | null = activeMembership?.departmentId ?? null;
    let departmentName = '';
    if (activeDepartmentId && activeOrgId) {
      const localDept = isOfflineTest ? db.getDepartmentById(activeDepartmentId) : undefined;
      if (localDept && (localDept.organizationId || localDept.tenantId) === activeOrgId) {
        departmentName = localDept.name;
      } else if (!isOfflineTest) {
        const { data: dept } = await getAdminClient()
          .from('departments')
          .select('id, name, code, organization_id')
          .eq('id', activeDepartmentId)
          .eq('organization_id', activeOrgId)
          .maybeSingle();
        if (dept) {
          departmentName = dept.name;
        }
      }
    }

    // 4. Resolve Authoritative Owner & Organization Admin Flags (P1-03)
    const isOrganizationOwner = Boolean(
      !isSuperAdmin && activeMembership && activeMembership.isActive !== false && activeMembership.isOwner
    );
    const isOrganizationAdmin = activeOrgId
      ? await resolveActiveOrganizationAdminStatus(activeOrgId, profile.id, activeMembership)
      : false;

    // 5. Fetch Effective Permissions
    let permissions: string[] = [];
    if (isSuperAdmin) {
      if (isOfflineTest && activeOrgId) {
        permissions = db.getUserEffectivePermissions(activeOrgId, profile.id);
      } else {
        const { data: allActions } = await getAdminClient()
          .from('module_actions')
          .select('full_key');
        permissions = Array.isArray(allActions) ? allActions.map((a: { full_key: string }) => a.full_key) : [];
      }
    } else if (activeOrgId && activeMembership) {
      if (isOfflineTest) {
        permissions = db.getUserEffectivePermissions(activeOrgId, profile.id);
      } else {
        try {
          const { data: rpcPerms, error: rpcError } = await getAdminClient().rpc('get_user_effective_permissions', {
            p_organization_id: activeOrgId,
            p_user_id: profile.id,
          });
          permissions = !rpcError && Array.isArray(rpcPerms) ? rpcPerms : [];
        } catch {
          permissions = [];
        }
      }
    }

    const orgAuthVersions: Record<string, number> = {};
    for (const item of eligibleMemberships) {
      if (typeof item.member.authVersion === 'number' && Number.isInteger(item.member.authVersion) && item.member.authVersion >= 1) {
        orgAuthVersions[item.organization.id] = item.member.authVersion;
      }
    }
    if (
      activeOrgId &&
      activeMembership &&
      typeof activeMembership.authVersion === 'number' &&
      Number.isInteger(activeMembership.authVersion) &&
      activeMembership.authVersion >= 1
    ) {
      orgAuthVersions[activeOrgId] = activeMembership.authVersion;
    }

    const allowLocalTokenMint =
      process.env.NODE_ENV !== 'production' &&
      ENV.NODE_ENV !== 'production' &&
      ENV.ALLOW_LOCAL_JWT;

    let token: string;
    if (accessToken) {
      token = accessToken;
    } else if (allowLocalTokenMint) {
      token = generateTestToken({
        userId: profile.id,
        tenantId: activeOrgId || undefined,
        departmentId: activeDepartmentId,
        isTenantAdmin: isOrganizationAdmin,
        isSuperAdmin,
        authVersion: activeMembership?.authVersion,
        orgAuthVersions: Object.keys(orgAuthVersions).length > 0 ? orgAuthVersions : undefined,
      });
    } else {
      throw Object.assign(
        new Error('Production authentication requires a verified Supabase Auth session token'),
        { statusCode: 401, code: 'SESSION_TOKEN_REQUIRED' }
      );
    }

    return {
      userId: profile.id,
      email: profile.email || '',
      fullName: profile.full_name || '',
      tenantId: activeOrgId,
      organizationId: activeOrgId,
      tenantName,
      tenantCode,
      departmentId: activeDepartmentId,
      departmentName,
      isOrganizationOwner,
      isOrganizationAdmin,
      isTenantAdmin: isOrganizationAdmin,
      isSuperAdmin,
      requiresOrganizationSelection,
      organizations: eligibleMemberships.map(({ member, organization }) => ({
        id: organization.id,
        name: organization.name,
        code: organization.code,
        isOwner: Boolean(member.isOwner),
        departmentId: member.departmentId ?? null,
      })),
      token,
      effectivePermissions: permissions,
    };
  }

  /**
   * Explicit administrative seeding helper strictly for development / test environments.
   * Prohibited in production.
   */
  public async provisionTestSuperAdmin(
    email: string,
    pass: string,
    fullName: string = 'Master Super Admin'
  ): Promise<string> {
    if (ENV.NODE_ENV === 'production') {
      throw new Error('Security Violation: provisionTestSuperAdmin is forbidden in production.');
    }

    const adminClient = getSupabaseClient();
    const { data: createData, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password: pass,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });

    let userId = createData?.user?.id;
    if (createError && createError.message.includes('already registered')) {
      const { data: list } = await adminClient.auth.admin.listUsers();
      const existing = (list?.users as Array<{ id: string; email?: string }>)?.find((u) => u.email === email);
      if (existing) userId = existing.id;
    }

    if (!userId) {
      throw new Error(`Failed to provision test super admin user: ${createError?.message}`);
    }

    const rootTenantId = '00000000-0000-0000-0000-000000000000';
    await adminClient
      .from('organizations')
      .upsert({ id: rootTenantId, name: 'System Root', code: 'ROOT', is_active: true });

    await adminClient.from('profiles').upsert({
      id: userId,
      organization_id: rootTenantId,
      department_id: null,
      full_name: fullName,
      email,
      is_active: true,
      is_organization_admin: true,
      is_super_admin: true,
    });

    return userId;
  }

  /**
   * Switches active organization context for the authenticated user.
   * Enforces membership validity, organization status, expiration, and cookie-backed refresh recovery.
   *
   * P5.6A.4 Cookie-Backed Organization Switching Contract:
   * - Validates active membership BEFORE revealing organization existence for non-SuperAdmins.
   * - Reuses the caller's verified Supabase JWT when `org_auth_versions[targetOrgId]` already
   *   matches live `organization_members.auth_version` (no unnecessary refresh-token rotation).
   * - When the current JWT is missing, stale (`AUTH_VERSION_STALE`/`AUTH_VERSION_MISSING`), or
   *   bound to a different singular organization (`TOKEN_REFRESH_REQUIRED`), exchanges the
   *   server-side HttpOnly `paypulse_rt` cookie via an isolated `createStatelessSupabaseAnonClient()`,
   *   re-verifies membership & org eligibility post-refresh (Scenario 10: revocation during switch),
   *   validates the newly minted JWT claims, and returns `rotatedRefreshToken` strictly in-memory
   *   so `AuthController` can persist it via `Set-Cookie` (never in JSON or logs).
   * - Local HS256 test-token minting is strictly restricted to non-production test/dev mode.
   */
  public async switchOrganization(
    userId: string,
    targetOrgId: string,
    currentAccessToken?: string,
    refreshToken?: string
  ): Promise<{
    success: boolean;
    message: string;
    token: string;
    /** Strictly internal for AuthController HttpOnly Set-Cookie; NEVER serialized to JSON. */
    rotatedRefreshToken?: string;
    organization: {
      id: string;
      name: string;
      code: string;
      slug?: string;
      status: string;
      isActive: boolean;
    };
    user: {
      userId: string;
      tenantId: string;
      organizationId: string;
      tenantName: string;
      tenantCode: string;
      departmentId: string | null;
      departmentName: string;
      isOrganizationOwner: boolean;
      isOrganizationAdmin: boolean;
      isTenantAdmin: boolean;
      isSuperAdmin: boolean;
      requiresOrganizationSelection: boolean;
      organizations?: Array<{
        id: string;
        name: string;
        code: string;
        isOwner: boolean;
        departmentId: string | null;
      }>;
      effectivePermissions: string[];
    };
  }> {
    if (!isValidOrganizationIdentifier(targetOrgId)) {
      throw Object.assign(new Error('Invalid organization identifier format'), {
        statusCode: 400,
        code: 'INVALID_ORGANIZATION_ID',
      });
    }

    const isOfflineTest =
      ENV.NODE_ENV !== 'production' &&
      process.env.RUN_HOSTED_SUPABASE_TESTS !== 'true' &&
      Boolean(process.env.NODE_ENV === 'test' || process.env.VITEST === 'true' || process.env.VITEST_WORKER_ID);

    // 1. Fetch profile (Offline unit-test fixture ONLY; live runtimes query PostgreSQL)
    let profile = isOfflineTest ? db.getProfileById(userId) : undefined;
    if (!profile) {
      const { data: remoteProfile } = await getSupabaseClient()
        .from('profiles')
        .select('id, full_name, email, organization_id, is_active, is_organization_admin, is_super_admin, created_at, updated_at')
        .eq('id', userId)
        .maybeSingle();
      if (remoteProfile) {
        profile = {
          id: remoteProfile.id,
          tenantId: remoteProfile.organization_id,
          departmentId: null,
          fullName: remoteProfile.full_name,
          email: remoteProfile.email,
          isTenantAdmin: Boolean(remoteProfile.is_organization_admin),
          isSuperAdmin: Boolean(remoteProfile.is_super_admin),
          isActive: remoteProfile.is_active === true,
          createdAt: new Date(remoteProfile.created_at),
          updatedAt: new Date(remoteProfile.updated_at),
        };
      }
    }
    if (!profile) {
      throw Object.assign(new Error('User profile not found'), {
        statusCode: 401,
        code: 'UNAUTHORIZED',
      });
    }

    if (!profile.isActive) {
      throw Object.assign(new Error('User account is inactive'), {
        statusCode: 403,
        code: 'ORGANIZATION_ACCESS_DENIED',
      });
    }

    // 2. Validate Membership BEFORE disclosing organization existence (non-SuperAdmin)
    let membership: OrganizationMember | undefined;
    if (!profile.isSuperAdmin) {
      const membershipResult = await validateUserOrganizationMembership(targetOrgId, userId);
      if (!membershipResult.valid || !membershipResult.member) {
        throw Object.assign(
          new Error('Forbidden: Access denied to requested organization'),
          {
            statusCode: membershipResult.code === 'AUTH_VERSION_INVALID' ? 401 : 403,
            code: membershipResult.code || 'ORGANIZATION_ACCESS_DENIED',
          }
        );
      }
      membership = membershipResult.member;
    } else {
      membership = isOfflineTest ? db.getOrganizationMember(targetOrgId, userId) : undefined;
    }

    // 3. Fetch target organization
    const org = await fetchOrganizationById(targetOrgId);
    if (!org) {
      if (!profile.isSuperAdmin) {
        // Consistent error for non-SuperAdmins so callers cannot enumerate organization existence
        throw Object.assign(new Error('Forbidden: Access denied to requested organization'), {
          statusCode: 403,
          code: 'ORGANIZATION_ACCESS_DENIED',
        });
      }
      throw Object.assign(new Error('Organization not found'), {
        statusCode: 404,
        code: 'ORGANIZATION_NOT_FOUND',
      });
    }

    // 4. Validate Organization Eligibility (Status and Expiration)
    // Non-superadmin cannot access expired or inactive organizations
    if (!profile.isSuperAdmin) {
      const eligibility = validateOrganizationEligibility(org);
      if (!eligibility.valid) {
        throw Object.assign(new Error(eligibility.error || 'Organization access blocked'), {
          statusCode: 403,
          code: eligibility.code || 'INACTIVE_OR_EXPIRED_ORGANIZATION',
        });
      }
    }

    const allowLocalTokenMint =
      process.env.NODE_ENV !== 'production' &&
      ENV.NODE_ENV !== 'production' &&
      ENV.ALLOW_LOCAL_JWT;

    const validateSupabaseTokenForTargetOrg = (
      candidateToken: string,
      expectedAuthVersion: number | undefined
    ): string => {
      const decoded = jwt.decode(candidateToken) as jwt.JwtPayload | null;
      if (!decoded || typeof decoded !== 'object' || typeof decoded.sub !== 'string' || decoded.sub !== userId) {
        throw Object.assign(new Error('Unauthorized: Session token subject mismatch or malformed token'), {
          statusCode: 401,
          code: 'INVALID_SESSION_TOKEN',
        });
      }
      if (decoded.iss === ENV.JWT_ISSUER) {
        throw Object.assign(new Error('Unauthorized: Local JWT tokens are not permitted in production'), {
          statusCode: 401,
          code: 'LOCAL_JWT_FORBIDDEN',
        });
      }

      if (!profile.isSuperAdmin) {
        const jwtAppMeta =
          decoded.app_metadata && typeof decoded.app_metadata === 'object'
            ? (decoded.app_metadata as Record<string, unknown>)
            : undefined;
        const singularOrg =
          typeof jwtAppMeta?.organization_id === 'string' && jwtAppMeta.organization_id.trim()
            ? jwtAppMeta.organization_id.trim()
            : typeof decoded.organization_id === 'string' && decoded.organization_id.trim()
              ? decoded.organization_id.trim()
              : undefined;

        if (singularOrg && singularOrg !== targetOrgId) {
          throw Object.assign(
            new Error('Session token is bound to a different organization; refresh session to switch organizations'),
            { statusCode: 409, code: 'TOKEN_REFRESH_REQUIRED' }
          );
        }

        const extracted = extractOrganizationAuthVersionClaim(decoded, targetOrgId);
        if (extracted.status === 'missing') {
          throw Object.assign(
            new Error('Session token is missing signed auth_version claim for target organization; refresh required'),
            { statusCode: 401, code: 'AUTH_VERSION_MISSING' }
          );
        }
        if (extracted.status === 'invalid' || extracted.version === undefined) {
          throw Object.assign(
            new Error('Session token carries an invalid auth_version claim for target organization'),
            { statusCode: 401, code: 'AUTH_VERSION_INVALID' }
          );
        }
        if (expectedAuthVersion === undefined || extracted.version !== expectedAuthVersion) {
          throw Object.assign(
            new Error('Session token auth_version is stale for target organization; refresh required'),
            { statusCode: 401, code: 'AUTH_VERSION_STALE' }
          );
        }
      }

      return candidateToken;
    };

    const decodedCurrent = currentAccessToken ? (jwt.decode(currentAccessToken) as jwt.JwtPayload | null) : null;
    const isSupabaseSession = Boolean(
      decodedCurrent && typeof decodedCurrent.iss === 'string' && decodedCurrent.iss.includes('supabase.co')
    );

    const trimmedCookieRt =
      typeof refreshToken === 'string' && refreshToken.trim().length >= 8
        ? refreshToken.trim()
        : undefined;

    let switchedAuthVersion =
      typeof membership?.authVersion === 'number' && Number.isInteger(membership.authVersion) && membership.authVersion >= 1
        ? membership.authVersion
        : undefined;

    let token: string;
    let rotatedRefreshToken: string | undefined;

    if (!allowLocalTokenMint || isSupabaseSession) {
      let currentTokenValidated = false;
      let currentTokenError: any = null;

      if (currentAccessToken) {
        try {
          token = validateSupabaseTokenForTargetOrg(currentAccessToken, switchedAuthVersion);
          currentTokenValidated = true;
        } catch (err) {
          currentTokenError = err;
        }
      }

      const isRefreshableClaimError =
        !currentAccessToken ||
        currentTokenError?.code === 'TOKEN_REFRESH_REQUIRED' ||
        currentTokenError?.code === 'AUTH_VERSION_STALE' ||
        currentTokenError?.code === 'AUTH_VERSION_MISSING';

      if (!currentTokenValidated) {
        if (!trimmedCookieRt || !isRefreshableClaimError) {
          if (currentTokenError) {
            throw currentTokenError;
          }
          throw Object.assign(
            new Error('Production organization switch requires a verified Supabase Auth session token or refresh cookie'),
            { statusCode: 401, code: 'SESSION_TOKEN_REQUIRED' }
          );
        }

        // Cookie-backed upstream refresh recovery using isolated stateless Supabase anon client
        let refreshedData: any;
        let refreshError: any;
        try {
          const supabaseAnon = createStatelessSupabaseAnonClient();
          const res = await supabaseAnon.auth.refreshSession({
            refresh_token: trimmedCookieRt,
          });
          refreshedData = res?.data;
          refreshError = res?.error;
        } catch (err) {
          throw classifySupabaseAuthFailure(err, 'refresh', true);
        }

        if (refreshError) {
          throw classifySupabaseAuthFailure(refreshError, 'refresh', false);
        }

        const newAccessToken =
          typeof refreshedData?.session?.access_token === 'string' && refreshedData.session.access_token.trim()
            ? refreshedData.session.access_token.trim()
            : null;
        const newRefreshToken =
          typeof refreshedData?.session?.refresh_token === 'string' && refreshedData.session.refresh_token.trim()
            ? refreshedData.session.refresh_token.trim()
            : null;

        if (!refreshedData?.user?.id || !newAccessToken || !newRefreshToken) {
          throw new AuthOperationError({
            message: 'Authentication service is temporarily unavailable. Please try again.',
            statusCode: 503,
            code: 'AUTH_SERVICE_UNAVAILABLE',
            category: 'UPSTREAM_UNAVAILABLE',
            clearRefreshCookie: false,
          });
        }

        if (refreshedData.user.id !== userId) {
          throw new AuthOperationError({
            message: 'Refresh token does not match authenticated user',
            statusCode: 401,
            code: 'INVALID_SESSION_TOKEN',
            category: 'REFRESH_INVALID_OR_REVOKED',
            clearRefreshCookie: true,
          });
        }

        rotatedRefreshToken = newRefreshToken;

        // Scenario 10: Re-verify active membership & org eligibility AFTER async upstream refresh
        // so a membership revoked mid-switch can NEVER establish an unauthorized active context.
        if (!profile.isSuperAdmin) {
          const postRefreshMembership = await validateUserOrganizationMembership(targetOrgId, userId);
          if (!postRefreshMembership.valid || !postRefreshMembership.member) {
            throw Object.assign(
              new Error('Forbidden: Access denied to requested organization'),
              {
                statusCode: postRefreshMembership.code === 'AUTH_VERSION_INVALID' ? 401 : 403,
                code: postRefreshMembership.code || 'ORGANIZATION_ACCESS_DENIED',
                rotatedRefreshToken,
              }
            );
          }
          membership = postRefreshMembership.member;
          switchedAuthVersion =
            typeof membership.authVersion === 'number' && Number.isInteger(membership.authVersion) && membership.authVersion >= 1
              ? membership.authVersion
              : undefined;

          const postRefreshOrg = await fetchOrganizationById(targetOrgId);
          const postRefreshEligibility = validateOrganizationEligibility(postRefreshOrg);
          if (!postRefreshOrg || !postRefreshEligibility.valid) {
            throw Object.assign(
              new Error(postRefreshEligibility.error || 'Organization access blocked'),
              {
                statusCode: 403,
                code: postRefreshEligibility.code || 'INACTIVE_OR_EXPIRED_ORGANIZATION',
                rotatedRefreshToken,
              }
            );
          }
        }

        try {
          token = validateSupabaseTokenForTargetOrg(newAccessToken, switchedAuthVersion);
        } catch (claimErr: any) {
          // Always carry rotatedRefreshToken so AuthController persists RT_2 via Set-Cookie (R2-01)
          throw Object.assign(claimErr instanceof Error ? claimErr : new Error('Invalid refreshed session token'), {
            statusCode: claimErr?.statusCode || 401,
            code: claimErr?.code || 'INVALID_SESSION_TOKEN',
            rotatedRefreshToken,
          });
        }
      }
    } else {
      // Offline test / local dev mode with local HS256 JWT
      const isTenantAdminLocal = await resolveActiveOrganizationAdminStatus(targetOrgId, userId, membership);
      token = generateTestToken({
        userId,
        tenantId: targetOrgId,
        departmentId: membership?.departmentId ?? null,
        isTenantAdmin: isTenantAdminLocal,
        isSuperAdmin: Boolean(profile.isSuperAdmin),
        authVersion: switchedAuthVersion,
        orgAuthVersions: switchedAuthVersion ? { [targetOrgId]: switchedAuthVersion } : undefined,
      });
    }

    // 5. Compute effective permissions, authoritative ORG_ADMIN status, and department context for target org
    let permissions: string[] = [];
    if (profile.isSuperAdmin) {
      if (isOfflineTest) {
        permissions = db.getUserEffectivePermissions(targetOrgId, userId);
      } else {
        const { data: allActions } = await getSupabaseClient()
          .from('module_actions')
          .select('full_key');
        permissions = Array.isArray(allActions) ? allActions.map((a: { full_key: string }) => a.full_key) : [];
      }
    } else if (isOfflineTest) {
      permissions = db.getUserEffectivePermissions(targetOrgId, userId);
    } else {
      try {
        const { data: rpcPerms, error: rpcError } = await getSupabaseClient().rpc('get_user_effective_permissions', {
          p_organization_id: targetOrgId,
          p_user_id: userId,
        });
        permissions = !rpcError && Array.isArray(rpcPerms) ? rpcPerms : [];
      } catch {
        permissions = [];
      }
    }

    const isOrganizationOwner = Boolean(!profile.isSuperAdmin && membership?.isActive === true && membership?.isOwner);
    const isTenantAdmin = await resolveActiveOrganizationAdminStatus(targetOrgId, userId, membership);
    const activeDepartmentId = membership?.departmentId ?? null;

    let departmentName = '';
    if (activeDepartmentId) {
      const localDept = isOfflineTest ? db.getDepartmentById(activeDepartmentId) : undefined;
      if (localDept && (localDept.organizationId || localDept.tenantId) === targetOrgId) {
        departmentName = localDept.name;
      } else if (!isOfflineTest) {
        try {
          const { data: dept } = await getSupabaseClient()
            .from('departments')
            .select('id, name, organization_id')
            .eq('id', activeDepartmentId)
            .eq('organization_id', targetOrgId)
            .maybeSingle();
          if (dept?.name) {
            departmentName = dept.name;
          }
        } catch {
          departmentName = '';
        }
      }
    }

    const eligibleMemberships = profile.isSuperAdmin
      ? []
      : await fetchEligibleActiveMemberships(userId);

    return {
      success: true,
      message: 'Organization switched successfully',
      token: token!,
      ...(rotatedRefreshToken ? { rotatedRefreshToken } : {}),
      organization: {
        id: org.id,
        name: org.name,
        code: org.code,
        slug: org.slug,
        status: org.status || (org.isActive ? 'Active' : 'Suspended'),
        isActive: org.isActive,
      },
      user: {
        userId,
        tenantId: org.id,
        organizationId: org.id,
        tenantName: org.name,
        tenantCode: org.code,
        departmentId: activeDepartmentId,
        departmentName,
        isOrganizationOwner,
        isOrganizationAdmin: isTenantAdmin,
        isTenantAdmin,
        isSuperAdmin: Boolean(profile.isSuperAdmin),
        requiresOrganizationSelection: false,
        ...(eligibleMemberships.length > 0
          ? {
              organizations: eligibleMemberships.map(({ member, organization }) => ({
                id: organization.id,
                name: organization.name,
                code: organization.code,
                isOwner: Boolean(member.isOwner),
                departmentId: member.departmentId ?? null,
              })),
            }
          : {}),
        effectivePermissions: permissions,
      },
    };
  }

  /**
   * R1-03 / R1-04 / R1-05: Cookie-only refresh flow for `POST /api/auth/refresh`.
   * - Uses an isolated per-request stateless Supabase anonymous client.
   * - Requires BOTH a valid new `access_token` AND a rotated `refresh_token` from Supabase.
   * - Distinguishes confirmed invalid/revoked refresh tokens (401, clearRefreshCookie=true)
   *   from upstream availability failures / incomplete responses (503, clearRefreshCookie=false)
   *   and unexpected internal failures (500, clearRefreshCookie=false).
   * - Never accepts access tokens or local HS256 JWTs as refresh credentials.
   */
  public async refreshSessionFromCookie(
    refreshToken: string,
    requestedOrganizationId?: string
  ): Promise<{ token: string; refreshToken: string; user: UserSessionData }> {
    const trimmedRt = typeof refreshToken === 'string' ? refreshToken.trim() : '';
    if (!trimmedRt || trimmedRt.length < 8) {
      throw new AuthOperationError({
        message: 'Your session has expired. Please sign in again.',
        statusCode: 401,
        code: 'REFRESH_FAILED',
        category: 'REFRESH_INVALID_OR_REVOKED',
        clearRefreshCookie: true,
      });
    }

    let data: any;
    let error: any;
    try {
      const supabaseAnon = createStatelessSupabaseAnonClient();
      const res = await supabaseAnon.auth.refreshSession({ refresh_token: trimmedRt });
      data = res?.data;
      error = res?.error;
    } catch (err) {
      throw classifySupabaseAuthFailure(err, 'refresh', true);
    }

    if (error) {
      throw classifySupabaseAuthFailure(error, 'refresh', false);
    }

    const newAccessToken =
      typeof data?.session?.access_token === 'string' && data.session.access_token.trim()
        ? data.session.access_token.trim()
        : null;
    const newRefreshToken =
      typeof data?.session?.refresh_token === 'string' && data.session.refresh_token.trim()
        ? data.session.refresh_token.trim()
        : null;

    // Uncertain / incomplete upstream rotation response: fail closed without issuing a session
    // and without clearing the refresh cookie (R1-03, R1-05).
    if (!data?.user?.id || !newAccessToken || !newRefreshToken) {
      throw new AuthOperationError({
        message: 'Authentication service is temporarily unavailable. Please try again.',
        statusCode: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        category: 'UPSTREAM_UNAVAILABLE',
        clearRefreshCookie: false,
      });
    }

    const orgHint =
      typeof requestedOrganizationId === 'string' &&
      isValidOrganizationIdentifier(requestedOrganizationId.trim())
        ? requestedOrganizationId.trim()
        : undefined;

    try {
      let user: UserSessionData | null = null;

      if (orgHint) {
        try {
          const hintedUser = await this.resolveUserSession(data.user.id, newAccessToken, orgHint);

          // For non-SuperAdmins with a Supabase JWT carrying org_auth_versions, also ensure
          // the refreshed JWT carries a valid auth_version claim for the hinted organization.
          let hintClaimsValid = true;
          if (!hintedUser.isSuperAdmin) {
            const decodedNew = jwt.decode(newAccessToken) as jwt.JwtPayload | null;
            const isSupabaseJwt = Boolean(
              decodedNew && typeof decodedNew.iss === 'string' && decodedNew.iss.includes('supabase.co')
            );
            if (isSupabaseJwt) {
              const extracted = extractOrganizationAuthVersionClaim(decodedNew, orgHint);
              if (extracted.status !== 'valid') {
                hintClaimsValid = false;
              }
            }
          }

          if (hintClaimsValid) {
            user = hintedUser;
          }
        } catch (hintErr: any) {
          // A4-REV-01: If the previously active organization hint is revoked, inactive,
          // ineligible, nonexistent, or forged, NEVER preserve it — fall back safely to
          // organization-selection resolution (unless the user account itself is inactive
          // or a transient upstream error occurred).
          const hintCode = typeof hintErr?.code === 'string' ? hintErr.code : '';
          const isRevokedOrIneligibleHint =
            hintCode === 'ORGANIZATION_NOT_FOUND' ||
            hintCode === 'ORGANIZATION_ACCESS_DENIED' ||
            hintCode === 'TENANT_ACCESS_DENIED' ||
            hintCode === 'INACTIVE_ORGANIZATION' ||
            hintCode === 'INACTIVE_OR_EXPIRED_ORGANIZATION' ||
            hintCode === 'AUTH_VERSION_INVALID';

          if (!isRevokedOrIneligibleHint) {
            throw hintErr;
          }
        }
      }

      if (!user) {
        user = await this.resolveUserSession(data.user.id, newAccessToken);
      }

      return { token: newAccessToken, refreshToken: newRefreshToken, user };
    } catch (err) {
      const classified = classifyResolveSessionFailure(err, 'refresh');
      // R2-01: Supabase has already rotated RT_1 -> newRefreshToken (RT_2).
      // On transient/internal session-resolution failures (clearRefreshCookie === false),
      // attach RT_2 so AuthController can persist it via Set-Cookie without issuing a session.
      if (!classified.clearRefreshCookie) {
        throw new AuthOperationError({
          message: classified.message,
          statusCode: classified.statusCode,
          code: classified.code,
          category: classified.category,
          clearRefreshCookie: false,
          rotatedRefreshToken: newRefreshToken,
        });
      }
      throw classified;
    }
  }

  /**
   * P5.6A.3: Revokes ONLY the current upstream Supabase session (`scope = 'local'`) via
   * `getSupabaseClient().auth.admin.signOut(jwt, 'local')`.
   *
   * Security & Failure Semantics:
   * - Always passes explicit `'local'` scope so sibling devices/sessions are NEVER globally revoked.
   * - Uses the request's short-lived Bearer JWT when available; if absent or rejected as expired
   *   and a server-side HttpOnly `paypulse_rt` cookie is present, exchanges `paypulse_rt` via an
   *   isolated stateless anon client strictly in-memory to obtain a revocable session JWT, then
   *   immediately revokes that session with `'local'` scope (never returning or logging any token).
   * - Enforces a bounded timeout (`UPSTREAM_REVOCATION_TIMEOUT_MS`) so logout never stalls.
   * - Never throws to block local cookie clearance; returns an honest structured outcome
   *   distinguishing confirmed revocation from already-expired/missing/timeout/unavailable states.
   */
  public async revokeUpstreamSession(params: {
    accessToken?: string | null;
    refreshToken?: string | null;
    timeoutMs?: number;
  }): Promise<UpstreamRevocationResult> {
    const effectiveTimeoutMs =
      typeof params.timeoutMs === 'number' && params.timeoutMs > 0
        ? params.timeoutMs
        : UPSTREAM_REVOCATION_TIMEOUT_MS;

    const candidateJwt =
      typeof params.accessToken === 'string' && params.accessToken.trim().split('.').length === 3
        ? params.accessToken.trim()
        : null;
    const candidateRt =
      typeof params.refreshToken === 'string' && params.refreshToken.trim().length >= 8
        ? params.refreshToken.trim()
        : null;

    if (!candidateJwt && !candidateRt) {
      return {
        attempted: false,
        confirmed: false,
        scope: 'local',
        status: 'missing_credential',
        message: 'Local session cleared. No upstream session credential was available to revoke.',
      };
    }

    const invokeAdminLocalSignOut = async (
      jwt: string
    ): Promise<{ ok: true } | { ok: false; error: unknown; thrown: boolean }> => {
      try {
        const supabaseAdmin = getSupabaseClient();
        const res = await withBoundedTimeout(
          supabaseAdmin.auth.admin.signOut(jwt, 'local'),
          effectiveTimeoutMs
        );
        if (!res || typeof res !== 'object') {
          return { ok: false, error: new Error('Unexpected empty signOut response'), thrown: false };
        }
        if (res.error) {
          return { ok: false, error: res.error, thrown: false };
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err, thrown: true };
      }
    };

    let activeJwt = candidateJwt;
    let firstAttemptFailure: { error: unknown; thrown: boolean } | null = null;

    // 1. Primary path: revoke current session directly using the request's Bearer access token
    if (activeJwt) {
      const signOutRes = await invokeAdminLocalSignOut(activeJwt);
      if (signOutRes.ok) {
        return {
          attempted: true,
          confirmed: true,
          scope: 'local',
          status: 'revoked',
          message: 'Local session cleared and upstream Supabase session revoked.',
        };
      }
      firstAttemptFailure = { error: signOutRes.error, thrown: signOutRes.thrown };

      // Only fall back to server-side RT exchange when JWT was rejected as expired and RT cookie exists
      if (!candidateRt || !isExpiredJwtError(signOutRes.error)) {
        return this.classifyRevocationFailure(signOutRes.error);
      }
    }

    // 2. Fallback path: access token absent or expired, but HttpOnly paypulse_rt cookie is present
    if (candidateRt) {
      let exchangedJwt: string | null = null;
      try {
        const supabaseAnon = createStatelessSupabaseAnonClient();
        const refreshRes = await withBoundedTimeout(
          supabaseAnon.auth.refreshSession({ refresh_token: candidateRt }),
          effectiveTimeoutMs
        );
        if (refreshRes?.error) {
          return this.classifyRevocationFailure(refreshRes.error);
        }
        const token = refreshRes?.data?.session?.access_token;
        if (typeof token === 'string' && token.trim().split('.').length === 3) {
          exchangedJwt = token.trim();
        } else {
          return {
            attempted: true,
            confirmed: false,
            scope: 'local',
            status: 'provider_error',
            message: 'Local session cleared, but upstream session revocation could not be confirmed.',
          };
        }
      } catch (err) {
        return this.classifyRevocationFailure(err);
      }

      const fallbackSignOut = await invokeAdminLocalSignOut(exchangedJwt);
      if (fallbackSignOut.ok) {
        return {
          attempted: true,
          confirmed: true,
          scope: 'local',
          status: 'revoked',
          message: 'Local session cleared and upstream Supabase session revoked.',
        };
      }
      return this.classifyRevocationFailure(fallbackSignOut.error);
    }

    return this.classifyRevocationFailure(firstAttemptFailure?.error);
  }

  private classifyRevocationFailure(err: unknown): UpstreamRevocationResult {
    const errCode =
      err && typeof err === 'object' && typeof (err as any).code === 'string'
        ? (err as any).code
        : '';
    const errName =
      err && typeof err === 'object' && typeof (err as any).name === 'string'
        ? (err as any).name
        : '';

    if (errCode === 'UPSTREAM_REVOCATION_TIMEOUT' || errName === 'AbortError') {
      console.warn('[AuthService] supabase_logout_revocation_unconfirmed', {
        status: 'provider_timeout',
        scope: 'local',
      });
      return {
        attempted: true,
        confirmed: false,
        scope: 'local',
        status: 'provider_timeout',
        message: 'Local session cleared, but upstream session revocation timed out.',
      };
    }

    if (isAlreadyRevokedOrExpiredError(err)) {
      return {
        attempted: true,
        confirmed: false,
        scope: 'local',
        status: 'already_revoked_or_expired',
        message: 'Local session cleared. Upstream Supabase session was already expired or revoked.',
      };
    }

    if (isUpstreamAvailabilityError(err)) {
      console.warn('[AuthService] supabase_logout_revocation_unconfirmed', {
        status: 'provider_unavailable',
        scope: 'local',
      });
      return {
        attempted: true,
        confirmed: false,
        scope: 'local',
        status: 'provider_unavailable',
        message:
          'Local session cleared, but upstream session revocation could not be confirmed because the authentication provider was unavailable.',
      };
    }

    console.warn('[AuthService] supabase_logout_revocation_unconfirmed', {
      status: 'provider_error',
      scope: 'local',
    });
    return {
      attempted: true,
      confirmed: false,
      scope: 'local',
      status: 'provider_error',
      message: 'Local session cleared, but upstream session revocation could not be confirmed.',
    };
  }

  /**
   * Service-level refresh helper (retained for P1 service-level unit tests).
   * The HTTP `POST /api/auth/refresh` controller does NOT call the legacy access-token
   * branch; it calls `refreshSessionFromCookie()` exclusively (R1-04).
   */
  public async refreshToken(
    token?: string,
    refreshToken?: string
  ): Promise<{ token: string; refreshToken: string | null; user: UserSessionData }> {
    if (refreshToken) {
      return this.refreshSessionFromCookie(refreshToken);
    }

    if (!token) {
      throw Object.assign(new Error('Your session has expired. Please sign in again.'), {
        statusCode: 401,
        code: 'REFRESH_FAILED',
      });
    }

    // Production NEVER accepts an access token as a refresh token or local HS256 JWTs
    if (process.env.NODE_ENV === 'production' || ENV.NODE_ENV === 'production' || !ENV.ALLOW_LOCAL_JWT) {
      throw Object.assign(new Error('Valid refresh token is required'), {
        statusCode: 401,
        code: 'REFRESH_FAILED',
      });
    }

    if (!ENV.JWT_SECRET) {
      throw Object.assign(new Error('JWT verification secret is not configured'), {
        statusCode: 401,
        code: 'REFRESH_FAILED',
      });
    }

    // Cryptographically verify local JWT (signature, HS256 algorithm, issuer, audience, exp, nbf)
    let decoded: jwt.JwtPayload;
    try {
      const verified = jwt.verify(token, ENV.JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: ENV.JWT_ISSUER,
        audience: ENV.JWT_AUDIENCE,
      });
      if (!verified || typeof verified !== 'object') {
        throw new Error('Invalid token payload');
      }
      decoded = verified as jwt.JwtPayload;
    } catch {
      throw Object.assign(new Error('Invalid or expired authentication token'), {
        statusCode: 401,
        code: 'REFRESH_FAILED',
      });
    }

    if (!decoded.sub || typeof decoded.sub !== 'string' || !decoded.sub.trim()) {
      throw Object.assign(new Error('Token missing verified subject claim'), {
        statusCode: 401,
        code: 'REFRESH_FAILED',
      });
    }

    const tokenOrgId =
      typeof decoded.tenant_id === 'string' && decoded.tenant_id.trim()
        ? decoded.tenant_id.trim()
        : typeof decoded.organization_id === 'string' && decoded.organization_id.trim()
          ? decoded.organization_id.trim()
          : typeof decoded.app_metadata?.organization_id === 'string' && decoded.app_metadata.organization_id.trim()
            ? decoded.app_metadata.organization_id.trim()
            : undefined;

    // Validate that profile, membership, and organization remain active and eligible
    const user = await this.resolveUserSession(decoded.sub, undefined, tokenOrgId);
    return { token: user.token, refreshToken: null, user };
  }
}

export const authService = new AuthService();
