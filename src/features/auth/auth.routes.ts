// ==============================================================================
// JK-PAYROLL: AUTH FEATURE ROUTES
// File: src/features/auth/auth.routes.ts
// ==============================================================================

import { Router } from 'express';
import { authController } from './auth.controller.js';
import { authenticateJwt } from '../../server/middleware/auth.middleware.js';
import {
  requireCsrfProtection,
  requireOriginValidation,
} from '../../server/middleware/csrf.middleware.js';

export const authRoutes = Router();

authRoutes.get('/csrf', (req, res) => authController.issueCsrfToken(req, res));
authRoutes.post('/login', requireOriginValidation, (req, res) => authController.login(req, res));
authRoutes.post('/register', requireOriginValidation, (req, res) => authController.register(req, res));
authRoutes.get('/me', authenticateJwt, (req, res) => authController.me(req, res));
authRoutes.post('/switch-organization', requireCsrfProtection, authenticateJwt, (req, res) => authController.switchOrganization(req, res));
authRoutes.post('/refresh', requireCsrfProtection, (req, res) => authController.refresh(req, res));
authRoutes.post('/logout', requireCsrfProtection, (req, res) => authController.logout(req, res));

export default authRoutes;
