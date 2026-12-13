// ==============================================================================
// JK-PAYROLL (PAYPULSE): ROLE PERMISSION MATRIX PAGE
// Standalone workspace for managing role-level module action grants (/admin/permissions)
// File: src/features/access-control/components/RolePermissionMatrixMain.tsx
// ==============================================================================

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Shield, ShieldCheck, Search, Lock, RefreshCw, AlertCircle } from 'lucide-react';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { usePermission } from '../hooks/use-permission.js';
import { PERMISSIONS } from '../../../shared/constants/permissions.js';
import { fetchRoles } from '../../roles/services/role.client.js';
import type { RoleItem } from '../../roles/types.js';
import {
  fetchRolePermissionMatrix,
  updateRolePermissionMatrix,
} from '../services/access-control.client.js';
import type { RolePermissionMatrixData } from '../types.js';
import { PermissionMatrix } from './permission-matrix.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Skeleton,
  useToast,
} from '../../../client/components/ui/index.js';

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as any).name === 'AbortError');
}

export const RolePermissionMatrixMain: React.FC = () => {
  const { user } = useAuth();
  const { hasPermission } = usePermission();
  const toast = useToast();

  const organizationKey = user?.tenantId || user?.organizationId || '';
  const isSuperAdmin = Boolean(user?.isSuperAdmin);
  const canEditRoles = isSuperAdmin || hasPermission(PERMISSIONS.ROLE_PERMISSION.EDIT);

  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [roleSearch, setRoleSearch] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);

  const [matrix, setMatrix] = useState<RolePermissionMatrixData | null>(null);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [matrixVersion, setMatrixVersion] = useState(0);

  const orgEpochRef = useRef(0);
  const matrixAbortRef = useRef<AbortController | null>(null);

  const loadRoles = useCallback(async () => {
    const epoch = ++orgEpochRef.current;
    setRolesLoading(true);
    setRolesError(null);
    try {
      const result = await fetchRoles({ limit: 100 });
      if (orgEpochRef.current !== epoch) return;
      const items = Array.isArray(result.items) ? result.items : [];
      setRoles(items);
      setSelectedRoleId((prev) => {
        if (prev && items.some((r: RoleItem) => r.id === prev)) return prev;
        return items[0]?.id ?? null;
      });
    } catch (err: any) {
      if (orgEpochRef.current !== epoch) return;
      setRoles([]);
      setSelectedRoleId(null);
      setRolesError(err?.message || 'Failed to load roles for this organization.');
    } finally {
      if (orgEpochRef.current === epoch) {
        setRolesLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setRoles([]);
    setSelectedRoleId(null);
    setMatrix(null);
    setMatrixError(null);
    void loadRoles();
  }, [organizationKey, loadRoles]);

  const loadMatrix = useCallback(async (roleId: string) => {
    matrixAbortRef.current?.abort();
    const controller = new AbortController();
    matrixAbortRef.current = controller;

    setMatrixLoading(true);
    setMatrixError(null);
    try {
      const data = await fetchRolePermissionMatrix(roleId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setMatrix(data);
      setMatrixVersion((v) => v + 1);
    } catch (err: any) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setMatrix(null);
      setMatrixError(err?.message || 'Failed to load permission matrix for the selected role.');
    } finally {
      if (!controller.signal.aborted) {
        setMatrixLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!selectedRoleId) {
      setMatrix(null);
      return;
    }
    void loadMatrix(selectedRoleId);
    return () => {
      matrixAbortRef.current?.abort();
    };
  }, [selectedRoleId, loadMatrix]);

  const filteredRoles = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
    );
  }, [roles, roleSearch]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || null,
    [roles, selectedRoleId]
  );

  const isSelectedRoleSystem = Boolean(
    selectedRole && (selectedRole.roleType === 'SYSTEM' || selectedRole.organizationId === null)
  );
  const isReadOnlyMatrix = !canEditRoles || (isSelectedRoleSystem && !isSuperAdmin);

  const handleSaveMatrix = async (grantedActionIds: string[]) => {
    if (!selectedRoleId || isReadOnlyMatrix) return;
    try {
      const result = await updateRolePermissionMatrix(selectedRoleId, grantedActionIds);
      toast.success('Role permissions updated', {
        description: `Saved ${result.grantedCount} permission grant(s) for ${selectedRole?.name || 'role'}.`,
      });
      await loadMatrix(selectedRoleId);
    } catch (err: any) {
      toast.error('Failed to save permissions', {
        description: err?.message || 'Could not update role permissions.',
      });
      throw err;
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Role Permission Matrix
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure module and action permissions per role within your organization&apos;s licensed modules.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            void loadRoles();
            if (selectedRoleId) void loadMatrix(selectedRoleId);
          }}
          disabled={rolesLoading || matrixLoading}
        >
          <RefreshCw className={`h-4 w-4 ${rolesLoading || matrixLoading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {rolesError && (
        <Alert variant="destructive" title="Could not load roles">
          {rolesError}
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Role Selector */}
        <Card className="lg:col-span-4 xl:col-span-3 p-4 space-y-4 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Organization Roles
            </h2>
            <Badge variant="neutral">{roles.length}</Badge>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              id="role-matrix-search"
              value={roleSearch}
              onChange={(e) => setRoleSearch(e.target.value)}
              placeholder="Search roles..."
              aria-label="Search roles"
              className="pl-9"
            />
          </div>

          {rolesLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-14 w-full rounded-lg" />
              <Skeleton className="h-14 w-full rounded-lg" />
              <Skeleton className="h-14 w-full rounded-lg" />
            </div>
          ) : filteredRoles.length === 0 ? (
            <EmptyState
              icon={<Shield className="h-6 w-6" />}
              title="No roles found"
              description={
                roleSearch
                  ? 'No roles match your search query.'
                  : 'No roles are available in this organization.'
              }
            />
          ) : (
            <ul className="space-y-1.5" role="listbox" aria-label="Select a role to configure">
              {filteredRoles.map((role) => {
                const isSelected = role.id === selectedRoleId;
                const isSystem = role.roleType === 'SYSTEM' || role.organizationId === null;
                return (
                  <li key={role.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => setSelectedRoleId(role.id)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900'
                          : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-200 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{role.name}</span>
                        {isSystem && (
                          <Lock
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isSelected ? 'opacity-90' : 'text-slate-400'
                            }`}
                          />
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs opacity-80">
                        <span className="font-mono truncate">{role.code}</span>
                        <span>•</span>
                        <span>{isSystem ? 'System' : 'Custom'}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Right Permission Matrix */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4">
          {isSelectedRoleSystem && !isSuperAdmin && (
            <Alert variant="info" title="System Role (Read-Only)">
              Global system roles can only be modified by a Platform Super Admin. Select a custom organization role to edit permissions.
            </Alert>
          )}

          {!canEditRoles && (
            <Alert variant="info" title="Read-Only View">
              You have view access (`RolePermission.View`) only. Request `RolePermission.Edit` to modify role grants.
            </Alert>
          )}

          {matrixError && (
            <Alert variant="destructive" title="Failed to load matrix">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{matrixError}</span>
              </div>
            </Alert>
          )}

          {matrixLoading ? (
            <Card className="p-6 space-y-4">
              <Skeleton className="h-8 w-64 rounded" />
              <Skeleton className="h-64 w-full rounded-lg" />
            </Card>
          ) : !selectedRoleId ? (
            <Card className="p-8">
              <EmptyState
                icon={<ShieldCheck className="h-8 w-8" />}
                title="Select a Role"
                description="Choose a role from the left panel to inspect or edit its module permissions."
              />
            </Card>
          ) : matrix ? (
            <PermissionMatrix
              key={`${organizationKey}-${selectedRoleId}-${matrixVersion}`}
              title={`${matrix.roleName} Permissions`}
              subtitle={`Role code: ${matrix.roleCode || selectedRole?.code || selectedRoleId} — mutating actions automatically grant View access.`}
              modules={matrix.modules}
              initialGrantedActionIds={matrix.grantedActionIds}
              readOnly={isReadOnlyMatrix}
              onSave={handleSaveMatrix}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default RolePermissionMatrixMain;
