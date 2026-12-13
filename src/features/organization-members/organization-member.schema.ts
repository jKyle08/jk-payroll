// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P3: ORGANIZATION MEMBERS SCHEMAS
// File: src/features/organization-members/organization-member.schema.ts
// Strict Zod contracts rejecting caller-supplied actorId, organizationId,
// isOwner, or roleId (PO-DEC-08 Option A trusted-backend boundary).
// ==============================================================================

import { z } from 'zod';

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const membershipIdParamSchema = z
  .object({
    membershipId: z.string().regex(uuidRegex, 'Valid membership UUID is required'),
  })
  .strict();

export const deactivateOrganizationMemberSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(500, 'Deactivation reason must not exceed 500 characters')
      .optional()
      .nullable(),
  })
  .strict();

export const reactivateOrganizationMemberSchema = z.object({}).strict();

export const listOrganizationMembersQuerySchema = z
  .object({
    status: z.enum(['all', 'active', 'inactive']).optional().default('all'),
    departmentId: z.string().regex(uuidRegex, 'Valid department UUID is required').optional(),
    search: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    offset: z.coerce.number().int().min(0).optional().default(0),
  })
  .strict();
