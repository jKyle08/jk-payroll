// ==============================================================================
// PAYPULSE: SYSTEM STATE & MODULE AVAILABILITY SERVICE
// File: src/features/system-state/system-state.service.ts
//
// Authoritative backend resolver for global maintenance, organization maintenance,
// module maintenance, module release status, and organization module allocation.
// Reads from environment variables (zero extra DB tables) and supports controlled
// runtime overrides for testing and operations.
// ==============================================================================

import { db } from '../../server/db/repository.js';
import { isPlatformOnlyModule } from '../../shared/constants/permissions.js';
import type { AuthUserContext, Tenant } from '../../shared/types/index.js';
import {
  MODULE_RELEASE_REGISTRY,
  type MaintenanceInfo,
  type ModuleAvailabilityEntry,
  type PublicSystemStatusResponse,
  type SystemAvailabilityResponse,
} from './types.js';

export interface MaintenanceOverrideConfig {
  global?: boolean;
  announcement?: string | null;
  expectedRestoration?: string | null;
  supportContact?: string | null;
  modules?: Record<string, { announcement?: string | null; expectedRestoration?: string | null }>;
  organizations?: Record<string, { announcement?: string | null; expectedRestoration?: string | null }>;
}

function parseCsvSet(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export class SystemStateService {
  private runtimeOverride: MaintenanceOverrideConfig | null = null;

  /** Programmatic override for tests or controlled operational toggles. */
  public setMaintenanceOverride(override: MaintenanceOverrideConfig | null): void {
    this.runtimeOverride = override;
  }

  public clearMaintenanceOverride(): void {
    this.runtimeOverride = null;
  }

  private getSupportContact(): string | null {
    const contact =
      this.runtimeOverride?.supportContact !== undefined
        ? this.runtimeOverride.supportContact
        : process.env.MAINTENANCE_SUPPORT_CONTACT || process.env.SUPPORT_CONTACT_EMAIL || null;
    return contact && contact.trim() ? contact.trim() : null;
  }

  public getGlobalMaintenance(): MaintenanceInfo {
    const active =
      this.runtimeOverride?.global !== undefined
        ? Boolean(this.runtimeOverride.global)
        : process.env.MAINTENANCE_MODE === 'true' || process.env.MAINTENANCE_MODE === '1';

    if (!active) {
      return { active: false, scope: 'platform' };
    }

    return {
      active: true,
      scope: 'platform',
      announcement:
        this.runtimeOverride?.announcement ??
        (process.env.MAINTENANCE_MESSAGE?.trim() || null),
      expectedRestoration:
        this.runtimeOverride?.expectedRestoration ??
        (process.env.MAINTENANCE_EXPECTED_RESTORATION?.trim() || null),
      supportContact: this.getSupportContact(),
    };
  }

  public getOrganizationMaintenance(organizationId: string): MaintenanceInfo {
    const overrideEntry = this.runtimeOverride?.organizations?.[organizationId];
    const envSet = parseCsvSet(process.env.MAINTENANCE_ORGANIZATIONS);
    const active = Boolean(overrideEntry) || envSet.has(organizationId);

    if (!active) {
      return { active: false, scope: 'organization' };
    }

    return {
      active: true,
      scope: 'organization',
      announcement:
        overrideEntry?.announcement ??
        (process.env.MAINTENANCE_MESSAGE?.trim() || null),
      expectedRestoration:
        overrideEntry?.expectedRestoration ??
        (process.env.MAINTENANCE_EXPECTED_RESTORATION?.trim() || null),
      supportContact: this.getSupportContact(),
    };
  }

  public getModuleMaintenance(moduleCode: string, displayName?: string): MaintenanceInfo {
    const overrideEntry = this.runtimeOverride?.modules?.[moduleCode];
    const envSet = parseCsvSet(process.env.MAINTENANCE_MODULES);
    const active = Boolean(overrideEntry) || envSet.has(moduleCode);

    if (!active) {
      return { active: false, scope: 'module' };
    }

    return {
      active: true,
      scope: 'module',
      affectedService: displayName || MODULE_RELEASE_REGISTRY[moduleCode]?.displayName || moduleCode,
      announcement:
        overrideEntry?.announcement ??
        (process.env.MAINTENANCE_MESSAGE?.trim() || null),
      expectedRestoration:
        overrideEntry?.expectedRestoration ??
        (process.env.MAINTENANCE_EXPECTED_RESTORATION?.trim() || null),
      supportContact: this.getSupportContact(),
    };
  }

  public getPublicStatus(): PublicSystemStatusResponse {
    return {
      checkedAt: new Date().toISOString(),
      maintenance: this.getGlobalMaintenance(),
    };
  }

  /**
   * Computes authoritative module availability for the authenticated principal and their
   * server-validated organization. Never trusts client-provided organization IDs or module lists.
   */
  public getAvailabilityForUser(
    user: AuthUserContext,
    organization: Tenant | undefined
  ): SystemAvailabilityResponse {
    const globalMaintenance = this.getGlobalMaintenance();
    const supportContact = this.getSupportContact();

    // Platform Super Admin: platform-scoped, never blocked by organization module allocation
    if (user.isSuperAdmin === true) {
      const modules: Record<string, ModuleAvailabilityEntry> = {};
      for (const mod of db.modules.values()) {
        const reg = MODULE_RELEASE_REGISTRY[mod.code];
        const releaseStatus = reg?.status ?? 'RELEASED';
        const modMaint = this.getModuleMaintenance(mod.code, reg?.displayName || mod.name);
        modules[mod.code] = {
          code: mod.code,
          name: reg?.displayName || mod.name,
          status: modMaint.active
            ? 'MAINTENANCE'
            : releaseStatus === 'UNDER_DEVELOPMENT'
              ? 'UNDER_DEVELOPMENT'
              : 'AVAILABLE',
          releaseStatus,
          ...(modMaint.active ? { maintenance: modMaint } : {}),
          ...(releaseStatus === 'UNDER_DEVELOPMENT' && reg?.announcement
            ? { releaseAnnouncement: reg.announcement }
            : {}),
        };
      }

      return {
        checkedAt: new Date().toISOString(),
        globalMaintenance,
        organizationMaintenance: { active: false, scope: 'organization' },
        organization: organization
          ? {
              id: organization.id,
              name: organization.name,
              code: organization.code,
              hasAllocatedModules: true,
              allocatedModules: Array.from(db.modules.values())
                .filter((m) => !isPlatformOnlyModule(m.code))
                .map((m) => m.code),
            }
          : null,
        modules,
        supportContact,
      };
    }

    // Organization-scoped user: verify actual module allocation for this organization
    const orgId = organization?.id || user.organizationId || user.tenantId;
    const orgMaintenance = orgId
      ? this.getOrganizationMaintenance(orgId)
      : { active: false, scope: 'organization' as const };

    const allocatedRecords = orgId ? db.getTenantModules(orgId) : [];
    // Never include platform-only modules in organization availability
    const allocatedCodes = allocatedRecords
      .map((m) => m.code)
      .filter((code) => !isPlatformOnlyModule(code));

    const modules: Record<string, ModuleAvailabilityEntry> = {};
    for (const mod of allocatedRecords) {
      if (isPlatformOnlyModule(mod.code)) continue;
      const reg = MODULE_RELEASE_REGISTRY[mod.code];
      const releaseStatus = reg?.status ?? 'RELEASED';
      const modMaint = this.getModuleMaintenance(mod.code, reg?.displayName || mod.name);
      modules[mod.code] = {
        code: mod.code,
        name: reg?.displayName || mod.name,
        status: modMaint.active
          ? 'MAINTENANCE'
          : releaseStatus === 'UNDER_DEVELOPMENT'
            ? 'UNDER_DEVELOPMENT'
            : 'AVAILABLE',
        releaseStatus,
        ...(modMaint.active ? { maintenance: modMaint } : {}),
        ...(releaseStatus === 'UNDER_DEVELOPMENT' && reg?.announcement
          ? { releaseAnnouncement: reg.announcement }
          : {}),
      };
    }

    return {
      checkedAt: new Date().toISOString(),
      globalMaintenance,
      organizationMaintenance: orgMaintenance,
      organization: organization
        ? {
            id: organization.id,
            name: organization.name,
            code: organization.code,
            hasAllocatedModules: allocatedCodes.length > 0,
            allocatedModules: allocatedCodes,
          }
        : null,
      modules,
      supportContact,
    };
  }
}

export const systemStateService = new SystemStateService();
