// ==============================================================================
// JK-PAYROLL: DEPARTMENTS FEATURE ROUTES
// File: src/features/departments/department.routes.ts
// ==============================================================================

import { Router } from 'express';
import { departmentController } from './department.controller.js';
import { authenticateJwt, requireTenantAdmin } from '../../server/middleware/auth.middleware.js';
import { requirePermission } from '../../server/middleware/rbac.guard.js';

export const departmentRoutes = Router();

departmentRoutes.use(authenticateJwt);

// Query & Read operations (organization-scoped in controller & service)
departmentRoutes.get('/', (req, res) => departmentController.listDepartments(req, res));
departmentRoutes.get('/tree', (req, res) => departmentController.getDepartmentTree(req, res));
departmentRoutes.get('/:id', (req, res) => departmentController.getDepartment(req, res));
departmentRoutes.get('/:id/sub-tree', (req, res) => departmentController.getDepartmentSubTree(req, res));

// F-01 / ADR-012: Granular Department permission enforcement (replaces coarse requireTenantAdmin)
departmentRoutes.post('/', requirePermission('Department.Add'), (req, res) => departmentController.createDepartment(req, res));
departmentRoutes.put('/:id', requirePermission('Department.Edit'), (req, res) => departmentController.updateDepartment(req, res));
departmentRoutes.patch('/:id', requirePermission('Department.Edit'), (req, res) => departmentController.updateDepartment(req, res));
departmentRoutes.post('/:id/deactivate', requirePermission('Department.Edit'), (req, res) => departmentController.deactivateDepartment(req, res));
departmentRoutes.post('/:id/reactivate', requirePermission('Department.Edit'), (req, res) => departmentController.reactivateDepartment(req, res));
// ADR-012: Physical deletion is prohibited (returns 405 Method Not Allowed)
departmentRoutes.delete('/:id', requirePermission('Department.Edit'), (req, res) => departmentController.deleteDepartment(req, res));
departmentRoutes.put('/:id/modules', requireTenantAdmin, (req, res) => departmentController.allocateDepartmentModules(req, res));

export default departmentRoutes;
