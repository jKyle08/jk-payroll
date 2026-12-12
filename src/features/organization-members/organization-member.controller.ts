// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P3: ORGANIZATION MEMBERS CONTROLLER
// File: src/features/organization-members/organization-member.controller.ts
// ==============================================================================

import { isIP } from 'node:net';
import { Request, Response } from 'express';
import {
  deactivateOrganizationMemberSchema,
  listOrganizationMembersQuerySchema,
  membershipIdParamSchema,
  reactivateOrganizationMemberSchema,
} from './organization-member.schema.js';
import {
  organizationMemberService,
  OrganizationMemberServiceError,
} from './organization-member.service.js';

/**
 * Validates and normalizes an IPv4 or IPv6 address suitable for PostgreSQL `INET`.
 * Returns `null` for missing or malformed inputs so client input can never cause
 * a PostgreSQL `22P02` INET parse failure.
 */
export function normalizeClientIp(rawIp: string | null | undefined): string | null {
  if (!rawIp || typeof rawIp !== 'string') {
    return null;
  }

  let candidate = rawIp.trim();
  if (!candidate) {
    return null;
  }

  // Strip IPv6 brackets (e.g. "[::1]")
  if (candidate.startsWith('[') && candidate.endsWith(']')) {
    candidate = candidate.slice(1, -1).trim();
  }

  // Strip IPv6 zone identifier (e.g. "fe80::1%eth0")
  const zoneIdx = candidate.indexOf('%');
  if (zoneIdx !== -1) {
    candidate = candidate.slice(0, zoneIdx);
  }

  // Normalize IPv4-mapped IPv6 addresses (e.g. "::ffff:192.0.2.10" -> "192.0.2.10")
  if (candidate.toLowerCase().startsWith('::ffff:')) {
    const mappedIpv4 = candidate.slice(7);
    if (isIP(mappedIpv4) === 4) {
      return mappedIpv4;
    }
  }

  return isIP(candidate) !== 0 ? candidate : null;
}

/**
 * Resolves the trusted client IP strictly via Express `req.ip` (which honors
 * `app.get('trust proxy')` configured from `ENV.TRUST_PROXY`) with socket fallback.
 * Never trusts raw `X-Forwarded-For` headers directly (P3-REV-05).
 */
export function resolveClientIp(req: Request): string | null {
  const expressIp = typeof req.ip === 'string' && req.ip.trim() ? req.ip : null;
  const socketIp = typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress : null;
  return normalizeClientIp(expressIp ?? socketIp);
}

export class OrganizationMemberController {
  public async listMembers(req: Request, res: Response): Promise<void> {
    try {
      const organizationId = req.organization?.id || req.user?.organizationId;
      if (!organizationId) {
        res.status(403).json({
          success: false,
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
          error: 'Forbidden: Organization context required',
        });
        return;
      }

      const parsedQuery = listOrganizationMembersQuerySchema.safeParse(req.query || {});
      if (!parsedQuery.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid query parameters',
          details: parsedQuery.error.flatten(),
        });
        return;
      }

      const result = await organizationMemberService.listOrganizationMembers(organizationId, parsedQuery.data);
      res.status(200).json({
        success: true,
        data: result.items,
        meta: {
          total: result.total,
          limit: parsedQuery.data.limit,
          offset: parsedQuery.data.offset,
        },
      });
    } catch (err: any) {
      if (err instanceof OrganizationMemberServiceError) {
        res.status(err.statusCode).json({ success: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: 'Failed to list organization members' });
    }
  }

  public async getMember(req: Request, res: Response): Promise<void> {
    try {
      const organizationId = req.organization?.id || req.user?.organizationId;
      if (!organizationId) {
        res.status(403).json({
          success: false,
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
          error: 'Forbidden: Organization context required',
        });
        return;
      }

      const parsedParams = membershipIdParamSchema.safeParse(req.params || {});
      if (!parsedParams.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid membership identifier',
          details: parsedParams.error.flatten(),
        });
        return;
      }

      const member = await organizationMemberService.getOrganizationMemberById(
        organizationId,
        parsedParams.data.membershipId
      );
      res.status(200).json({ success: true, data: member });
    } catch (err: any) {
      if (err instanceof OrganizationMemberServiceError) {
        res.status(err.statusCode).json({ success: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: 'Failed to load organization member' });
    }
  }

  public async deactivateMember(req: Request, res: Response): Promise<void> {
    try {
      const actorId = req.user?.userId;
      const organizationId = req.organization?.id || req.user?.organizationId;
      if (!actorId || !organizationId) {
        res.status(403).json({
          success: false,
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
          error: 'Forbidden: Verified actor and organization context are required',
        });
        return;
      }

      const parsedParams = membershipIdParamSchema.safeParse(req.params || {});
      if (!parsedParams.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid membership identifier',
          details: parsedParams.error.flatten(),
        });
        return;
      }

      const parsedBody = deactivateOrganizationMemberSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid deactivation payload',
          details: parsedBody.error.flatten(),
        });
        return;
      }

      const result = await organizationMemberService.deactivateOrganizationMember(
        {
          actorId,
          organizationId,
          clientIp: resolveClientIp(req),
          userAgent: req.headers['user-agent'] || null,
        },
        parsedParams.data.membershipId,
        parsedBody.data.reason ?? null
      );

      res.status(200).json({ success: true, data: result });
    } catch (err: any) {
      if (err instanceof OrganizationMemberServiceError) {
        res.status(err.statusCode).json({ success: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: 'Failed to deactivate organization member' });
    }
  }

  public async reactivateMember(req: Request, res: Response): Promise<void> {
    try {
      const actorId = req.user?.userId;
      const organizationId = req.organization?.id || req.user?.organizationId;
      if (!actorId || !organizationId) {
        res.status(403).json({
          success: false,
          code: 'ORGANIZATION_CONTEXT_REQUIRED',
          error: 'Forbidden: Verified actor and organization context are required',
        });
        return;
      }

      const parsedParams = membershipIdParamSchema.safeParse(req.params || {});
      if (!parsedParams.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid membership identifier',
          details: parsedParams.error.flatten(),
        });
        return;
      }

      const parsedBody = reactivateOrganizationMemberSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: 'Invalid reactivation payload',
          details: parsedBody.error.flatten(),
        });
        return;
      }

      const result = await organizationMemberService.reactivateOrganizationMember(
        {
          actorId,
          organizationId,
          clientIp: resolveClientIp(req),
          userAgent: req.headers['user-agent'] || null,
        },
        parsedParams.data.membershipId
      );

      res.status(200).json({ success: true, data: result });
    } catch (err: any) {
      if (err instanceof OrganizationMemberServiceError) {
        res.status(err.statusCode).json({ success: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: 'Failed to reactivate organization member' });
    }
  }
}

export const organizationMemberController = new OrganizationMemberController();
