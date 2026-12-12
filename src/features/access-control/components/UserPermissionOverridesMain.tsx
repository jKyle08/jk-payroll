// ==============================================================================
// JK-PAYROLL (PAYPULSE): USER PERMISSION OVERRIDES PAGE
// 3-State (Inherit / Grant / Deny) Per-User Override Workspace (/admin/security/user-overrides)
// File: src/features/access-control/components/UserPermissionOverridesMain.tsx
// ==============================================================================

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  UserCheck,
  Search,
  RotateCcw,
  Save,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Building2,
  Crown,
  Check,
  Ban,
  Minus,
} from 'lucide-react';
import { useAuth } from '../../auth/hooks/use-auth.js';
import { usePermission } from '../hooks/use-permission.js';
import { PERMISSIONS } from '../../../shared/constants/permissions.js';
import {
  fetchUserOverrideMembers,
  fetchUserPermissionOverrides,
  updateUserPermissionOverrides,
  resetUserPermissionOverrides,
} from '../services/access-control.client.js';
import type {
  ModuleData,
  PermissionOverrideEffect,
  UserOverrideMemberSummary,
  UserPermissionOverrideEntry,
  UserPermissionOverridesDetail,
} from '../types.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Skeleton,
  useToast,
} from '../../../client/components/ui/index.js';

type OverrideSelection = 'INHERIT' | PermissionOverrideEffect;

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as any).name === 'AbortError');
}

function serializeOverrideMap(map: Map<string, PermissionOverrideEffect>): string {
  return JSON.stringify(
    Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b))
  );
}

export const UserPermissionOverridesMain: React.FC = () => {
  const { user } = useAuth();
  const { hasPermission } = usePermission();
  const toast = useToast();

  const organizationKey = user?.tenantId || user?.organizationId || '';
  const isSuperAdmin = Boolean(user?.isSuperAdmin);
  const canEditOverrides = isSuperAdmin || hasPermission(PERMISSIONS.USER_PERMISSION.EDIT);

  const [members, setMembers] = useState<UserOverrideMemberSummary[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const [detail, setDetail] = useState<UserPermissionOverridesDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [draftOverrides, setDraftOverrides] = useState<Map<string, PermissionOverrideEffect>>(
    () => new Map()
  );
  const [initialOverridesSnapshot, setInitialOverridesSnapshot] = useState<string>('[]');
  const [moduleSearch, setModuleSearch] = useState('');
  const [onlyOverridden, setOnlyOverridden] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showResetDialog, setShowResetDialog] = useState(false);

  const membersAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const loadMembers = useCallback(async () => {
    membersAbortRef.current?.abort();
    const controller = new AbortController();
    membersAbortRef.current = controller;

    setMembersLoading(true);
    setMembersError(null);
    try {
      const list = await fetchUserOverrideMembers({ signal: controller.signal });
      if (controller.signal.aborted) return;
      setMembers(list);
      setSelectedUserId((prev) => {
        if (prev && list.some((m) => m.userId === prev)) return prev;
        return list[0]?.userId ?? null;
      });
    } catch (err: any) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setMembers([]);
      setSelectedUserId(null);
      setMembersError(err?.message || 'Failed to load organization members.');
    } finally {
      if (!controller.signal.aborted) {
        setMembersLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setMembers([]);
    setSelectedUserId(null);
    setDetail(null);
    setDetailError(null);
    void loadMembers();
    return () => {
      membersAbortRef.current?.abort();
    };
  }, [organizationKey, loadMembers]);

  const loadUserDetail = useCallback(async (userId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setDetailLoading(true);
    setDetailError(null);
    try {
      const data = await fetchUserPermissionOverrides(userId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setDetail(data);
      const nextMap = new Map<string, PermissionOverrideEffect>();
      for (const ov of data.overrides) {
        nextMap.set(ov.moduleActionId, ov.effect);
      }
      setDraftOverrides(nextMap);
      setInitialOverridesSnapshot(serializeOverrideMap(nextMap));
    } catch (err: any) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setDetail(null);
      setDetailError(err?.message || 'Failed to load permission overrides for this member.');
    } finally {
      if (!controller.signal.aborted) {
        setDetailLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!selectedUserId) {
      setDetail(null);
      return;
    }
    void loadUserDetail(selectedUserId);
    return () => {
      detailAbortRef.current?.abort();
    };
  }, [selectedUserId, loadUserDetail]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.fullName.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        (m.roleName || '').toLowerCase().includes(q) ||
        (m.departmentName || '').toLowerCase().includes(q)
    );
  }, [members, memberSearch]);

  const roleGrantedSet = useMemo(
    () => new Set(detail?.roleGrantedActionIds || []),
    [detail?.roleGrantedActionIds]
  );

  const isDirty = useMemo(
    () => serializeOverrideMap(draftOverrides) !== initialOverridesSnapshot,
    [draftOverrides, initialOverridesSnapshot]
  );

  const draftCounts = useMemo(() => {
    let grants = 0;
    let denies = 0;
    for (const effect of draftOverrides.values()) {
      if (effect === 'DENY') denies += 1;
      else grants += 1;
    }
    return { grants, denies, total: grants + denies };
  }, [draftOverrides]);

  const filteredModules = useMemo(() => {
    if (!detail) return [];
    const q = moduleSearch.trim().toLowerCase();
    return detail.modules.filter((mod) => {
      const matchesSearch =
        !q ||
        mod.name.toLowerCase().includes(q) ||
        mod.code.toLowerCase().includes(q) ||
        (mod.actions || []).some((a) => a.fullKey.toLowerCase().includes(q));
      if (!matchesSearch) return false;
      if (!onlyOverridden) return true;
      return (mod.actions || []).some((a) => draftOverrides.has(a.id));
    });
  }, [detail, moduleSearch, onlyOverridden, draftOverrides]);

  const setActionOverride = (actionId: string, state: OverrideSelection) => {
    if (!canEditOverrides) return;
    setDraftOverrides((prev) => {
      const next = new Map(prev);
      if (state === 'INHERIT') {
        next.delete(actionId);
      } else {
        next.set(actionId, state);
      }
      return next;
    });
  };

  const handleSaveOverrides = async () => {
    if (!selectedUserId || !canEditOverrides || !isDirty) return;
    setIsSaving(true);
    try {
      const payload: UserPermissionOverrideEntry[] = Array.from(draftOverrides.entries()).map(
        ([moduleActionId, effect]) => ({ moduleActionId, effect })
      );
      const result = await updateUserPermissionOverrides(selectedUserId, payload);
      toast.success('User overrides saved', {
        description: `Applied ${result.grantCount} Grant and ${result.denyCount} Deny override(s).`,
      });
      await Promise.all([loadUserDetail(selectedUserId), loadMembers()]);
    } catch (err: any) {
      toast.error('Failed to save overrides', {
        description: err?.message || 'Could not save user permission overrides.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    if (!selectedUserId || !canEditOverrides) return;
    setIsSaving(true);
    try {
      await resetUserPermissionOverrides(selectedUserId);
      setShowResetDialog(false);
      toast.success('Overrides reset to role defaults', {
        description: `Cleared all direct permission overrides for ${detail?.user.fullName || 'member'}.`,
      });
      await Promise.all([loadUserDetail(selectedUserId), loadMembers()]);
    } catch (err: any) {
      toast.error('Failed to reset overrides', {
        description: err?.message || 'Could not reset user permission overrides.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDiscardDraft = () => {
    if (!detail) return;
    const restored = new Map<string, PermissionOverrideEffect>();
    for (const ov of detail.overrides) {
      restored.set(ov.moduleActionId, ov.effect);
    }
    setDraftOverrides(restored);
  };

  const isViewDeniedForModule = (mod: ModuleData): boolean => {
    const viewAction = (mod.actions || []).find((a) => a.action === 'View');
    return Boolean(viewAction && draftOverrides.get(viewAction.id) === 'DENY');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs">
              <UserCheck className="h-5 w-5" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              User Permission Overrides
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Grant or explicitly deny individual permissions per member on top of their assigned role, bounded by organization and department module ceilings.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            void loadMembers();
            if (selectedUserId) void loadUserDetail(selectedUserId);
          }}
          disabled={membersLoading || detailLoading}
        >
          <RefreshCw className={`h-4 w-4 ${membersLoading || detailLoading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {membersError && (
        <Alert variant="destructive" title="Could not load organization members">
          {membersError}
        </Alert>
      )}

      {!canEditOverrides && (
        <Alert variant="info" title="Read-Only View">
          You have view access (`UserPermission.View`) only. Request `UserPermission.Edit` to modify per-user permission overrides.
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Member Selector */}
        <Card className="lg:col-span-4 xl:col-span-3 p-4 space-y-4 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Active Members
            </h2>
            <Badge variant="neutral">{members.length}</Badge>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              id="user-overrides-member-search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search members..."
              aria-label="Search organization members"
              className="pl-9"
            />
          </div>

          {membersLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
            </div>
          ) : filteredMembers.length === 0 ? (
            <EmptyState
              icon={<UserCheck className="h-6 w-6" />}
              title="No members found"
              description={
                memberSearch
                  ? 'No active members match your search.'
                  : 'No active members exist in this organization.'
              }
            />
          ) : (
            <ul className="space-y-1.5 max-h-[620px] overflow-y-auto pr-0.5" role="listbox" aria-label="Select a member">
              {filteredMembers.map((member) => {
                const isSelected = member.userId === selectedUserId;
                return (
                  <li key={member.userId}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => setSelectedUserId(member.userId)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900'
                          : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-200 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{member.fullName}</span>
                        {member.isOwner && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                      </div>
                      <p className="truncate text-xs opacity-75">{member.email}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {member.roleName && (
                          <span className="rounded bg-black/10 px-1.5 py-0.5 dark:bg-white/10">
                            {member.roleName}
                          </span>
                        )}
                        {member.grantCount > 0 && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                            +{member.grantCount} Grant
                          </span>
                        )}
                        {member.denyCount > 0 && (
                          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-medium text-rose-700 dark:text-rose-300">
                            -{member.denyCount} Deny
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Right Override Workspace */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4">
          {detailError && (
            <Alert variant="destructive" title="Could not load user overrides">
              {detailError}
            </Alert>
          )}

          {detailLoading ? (
            <Card className="p-6 space-y-4">
              <Skeleton className="h-12 w-full rounded" />
              <Skeleton className="h-72 w-full rounded-lg" />
            </Card>
          ) : !detail ? (
            <Card className="p-8">
              <EmptyState
                icon={<UserCheck className="h-8 w-8" />}
                title="Select a Member"
                description="Choose an active organization member on the left to inspect or configure per-user Grant/Deny overrides."
              />
            </Card>
          ) : (
            <Card className="p-5 space-y-5">
              {/* Selected Member Summary & Actions */}
              <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                      {detail.user.fullName}
                    </h2>
                    {detail.user.isOwner && (
                      <Badge variant="warning">Owner</Badge>
                    )}
                    {detail.user.roleName && (
                      <Badge variant="neutral">{detail.user.roleName}</Badge>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <span>{detail.user.email}</span>
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5" />
                      {detail.user.departmentName || 'No assigned department'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {detail.effectivePermissions.length} effective permission(s)
                    </span>
                  </div>
                </div>

                {canEditOverrides && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isSaving || detail.overrides.length === 0}
                      onClick={() => setShowResetDialog(true)}
                    >
                      <RotateCcw className="h-4 w-4" />
                      Reset to Role Defaults
                    </Button>
                    {isDirty && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isSaving}
                        onClick={handleDiscardDraft}
                      >
                        Discard
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!isDirty || isSaving}
                      onClick={() => void handleSaveOverrides()}
                    >
                      <Save className="h-4 w-4" />
                      {isSaving ? 'Saving...' : 'Save Overrides'}
                    </Button>
                  </div>
                )}
              </div>

              {/* Filter Bar & Override Summary */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    id="user-overrides-module-search"
                    value={moduleSearch}
                    onChange={(e) => setModuleSearch(e.target.value)}
                    placeholder="Filter modules or permission keys..."
                    aria-label="Filter modules or permissions"
                    className="pl-9"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setOnlyOverridden((v) => !v)}
                    className={`rounded-md border px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                      onlyOverridden
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Only Overridden ({draftCounts.total})
                  </button>
                  <Badge variant="success">+{draftCounts.grants} Grant</Badge>
                  <Badge variant="error">-{draftCounts.denies} Deny</Badge>
                </div>
              </div>

              {/* Module Action Override List */}
              {filteredModules.length === 0 ? (
                <EmptyState
                  icon={<ShieldAlert className="h-6 w-6" />}
                  title="No matching modules"
                  description={
                    onlyOverridden
                      ? 'This member has no active overrides. Turn off the filter to add one.'
                      : 'No modules match your search filter.'
                  }
                />
              ) : (
                <div className="space-y-4">
                  {filteredModules.map((mod) => {
                    const deptEligible = Boolean(detail.user.isOwner || mod.isDepartmentEligible);
                    const viewDenied = isViewDeniedForModule(mod);

                    return (
                      <div
                        key={mod.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-4 py-2.5 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {mod.name}
                            </span>
                            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                              {mod.code}
                            </span>
                            <Badge variant="neutral">{mod.category}</Badge>
                          </div>

                          <div className="flex items-center gap-2">
                            {!deptEligible && (
                              <Badge variant="warning">Outside Department Ceiling</Badge>
                            )}
                            {viewDenied && (
                              <Badge variant="error">View Denied (Module Blocked)</Badge>
                            )}
                          </div>
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {(mod.actions || []).map((act) => {
                            const fromRole = roleGrantedSet.has(act.id);
                            const currentOverride = draftOverrides.get(act.id);
                            const currentState: OverrideSelection = currentOverride || 'INHERIT';
                            const grantDisabled = !canEditOverrides || !deptEligible;

                            return (
                              <div
                                key={act.id}
                                className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between bg-white dark:bg-slate-950/40"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                                    {act.action}
                                  </span>
                                  <span className="font-mono text-xs text-slate-400">
                                    {act.fullKey}
                                  </span>
                                  {fromRole ? (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                      Role: Granted
                                    </span>
                                  ) : (
                                    <span className="rounded bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-400 dark:bg-slate-900 dark:text-slate-500">
                                      Role: None
                                    </span>
                                  )}
                                </div>

                                <div
                                  className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden"
                                  role="group"
                                  aria-label={`Override state for ${act.fullKey}`}
                                >
                                  <button
                                    type="button"
                                    disabled={!canEditOverrides}
                                    onClick={() => setActionOverride(act.id, 'INHERIT')}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                                      currentState === 'INHERIT'
                                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                        : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    <Minus className="h-3 w-3" />
                                    Inherit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={grantDisabled}
                                    title={
                                      !deptEligible
                                        ? 'Module is not allocated to this member’s active department lineage'
                                        : 'Explicitly grant this permission'
                                    }
                                    onClick={() => setActionOverride(act.id, 'GRANT')}
                                    className={`inline-flex items-center gap-1 border-l border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                                      currentState === 'GRANT'
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-white text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-emerald-950/50'
                                    }`}
                                  >
                                    <Check className="h-3 w-3" />
                                    Grant
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canEditOverrides}
                                    onClick={() => setActionOverride(act.id, 'DENY')}
                                    className={`inline-flex items-center gap-1 border-l border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                                      currentState === 'DENY'
                                        ? 'bg-rose-600 text-white'
                                        : 'bg-white text-slate-600 hover:bg-rose-50 hover:text-rose-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-rose-950/50'
                                    }`}
                                  >
                                    <Ban className="h-3 w-3" />
                                    Deny
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={showResetDialog}
        onClose={() => setShowResetDialog(false)}
        onConfirm={() => void handleConfirmReset()}
        title="Reset User Permission Overrides"
        description={`Clear all direct Grant and Deny overrides for ${detail?.user.fullName || 'this member'} and restore pure role-based permissions?`}
        confirmLabel="Reset Overrides"
        isDestructive
        isLoading={isSaving}
      />
    </div>
  );
};

export default UserPermissionOverridesMain;
