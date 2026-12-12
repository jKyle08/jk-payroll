// ==============================================================================
// JK-PAYROLL: ACCESS CONTROL VALIDATION SCHEMAS (ZOD V3.24)
// File: src/features/access-control/access-control.schema.ts
// ==============================================================================

import { z } from 'zod';

export const evaluatePermissionSchema = z.object({
  userId: z.string().min(1, 'User ID must be a non-empty string').optional(),
  permissionKey: z.string().min(1, 'Permission key is required'),
  departmentId: z.string().optional(),
});

export type EvaluatePermissionInput = z.infer<typeof evaluatePermissionSchema>;

export const updateRoleMatrixSchema = z.object({
  grantedActionIds: z.array(z.string().min(1)).default([]),
});

export type UpdateRoleMatrixInput = z.infer<typeof updateRoleMatrixSchema>;

export const userPermissionOverrideItemSchema = z.object({
  moduleActionId: z.string().min(1, 'Module action ID is required'),
  effect: z.enum(['GRANT', 'DENY']),
});

export const updateUserOverridesSchema = z.object({
  overrides: z.array(userPermissionOverrideItemSchema).default([]),
});

export type UpdateUserOverridesInput = z.infer<typeof updateUserOverridesSchema>;

export const allocateDeptModulesSchema = z.object({
  departmentId: z.string().min(1, 'Department ID is required'),
  moduleIds: z.array(z.string()).min(1, 'At least one module must be allocated'),
});

export type AllocateDeptModulesInput = z.infer<typeof allocateDeptModulesSchema>;
