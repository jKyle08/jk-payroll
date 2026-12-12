// ==============================================================================
// JK-PAYROLL: DEPARTMENT MAIN VIEW COMPONENT
// Top-level page container with KPIs, Toolbar, Split-Pane Tree + Details / Table views,
// ConfirmDialog, MoveDepartmentModal, and Page-Driven Form Switcher.
// Design System: Balanced Glossy Graphite (aligned with OrganizationMain & RoleMain)
// File: src/features/departments/components/DepartmentMain.tsx
// ==============================================================================

import React, { useState } from 'react';
import {
  Building2,
  GitBranch,
  CheckCircle2,
  AlertCircle,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  DepartmentItem,
  DepartmentNode,
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from '../types.js';
import {
  useDepartments,
  useDepartmentMutations,
} from '../hooks/use-departments.js';
import { DepartmentToolbar } from './DepartmentToolbar.js';
import { DepartmentTable } from './DepartmentTable.js';
import { DepartmentTree } from './department-tree.js';
import { DepartmentDetailsPanel } from './DepartmentDetailsPanel.js';
import { MoveDepartmentModal } from './MoveDepartmentModal.js';
import { DepartmentFormPage } from './DepartmentFormPage.js';
import { KpiCard } from '../../../client/components/ui/KpiCard.js';
import { ConfirmDialog } from '../../../client/components/ui/ConfirmDialog.js';
import { Button, toast } from '../../../client/components/ui/index.js';
import {
  Pagination,
  usePagination,
} from '../../../client/components/ui/Pagination.js';
import { useAuth } from '../../auth/hooks/use-auth.js';

export interface DepartmentMainProps {
  isSuperAdmin?: boolean;
}

export const DepartmentMain: React.FC<DepartmentMainProps> = ({
  isSuperAdmin: propIsSuperAdmin,
}) => {
  const { user } = useAuth();
  const isSuperAdmin =
    propIsSuperAdmin !== undefined
      ? propIsSuperAdmin
      : Boolean(user?.isSuperAdmin);

  const {
    departments,
    allDepartments,
    departmentTree,
    organizations,
    meta,
    page: serverPage,
    setPage: setServerPage,
    pageSize: serverPageSize,
    setPageSize: setServerPageSize,
    selectedDepartmentId,
    selectedDepartment,
    selectDepartment,
    filters,
    setFilters,
    isLoading,
    error,
    refresh,
  } = useDepartments();

  const { create, update, deactivate, reactivate, isMutating } = useDepartmentMutations();

  const [viewMode, setViewMode] = useState<'tree' | 'table'>('tree');
  const [pageState, setPageState] = useState<'list' | 'create' | 'edit'>('list');
  const [activeEditingDept, setActiveEditingDept] =
    useState<DepartmentItem | null>(null);
  const [defaultParentId, setDefaultParentId] = useState<string | null>(null);
  const [pendingDeactivate, setPendingDeactivate] = useState<DepartmentItem | null>(null);
  const [pendingReactivate, setPendingReactivate] = useState<DepartmentItem | null>(null);
  const [pendingMove, setPendingMove] = useState<DepartmentItem | null>(null);

  const pagination = usePagination(departments, serverPageSize, meta.total);

  const resolveDepartmentItem = (
    target: DepartmentItem | DepartmentNode
  ): DepartmentItem | null => {
    const found = allDepartments.find((d) => d.id === target.id);
    if (found) return found;
    if ('organizationName' in target && target.organizationName) {
      return target as DepartmentItem;
    }
    return null;
  };

  const handleOpenCreate = (parentDeptId?: string | null) => {
    setActiveEditingDept(null);
    setDefaultParentId(parentDeptId || null);
    setPageState('create');
  };

  const handleOpenEdit = (target: DepartmentItem | DepartmentNode) => {
    const item = resolveDepartmentItem(target);
    if (!item) return;
    setActiveEditingDept(item);
    setDefaultParentId(item.parentDepartmentId);
    setPageState('edit');
  };

  const handleRequestDeactivate = (target: DepartmentItem | DepartmentNode) => {
    const item = resolveDepartmentItem(target);
    if (!item || !item.isActive) return;
    setPendingDeactivate(item);
  };

  const handleConfirmDeactivate = async () => {
    if (!pendingDeactivate) return;
    try {
      await deactivate(pendingDeactivate.id);
      toast.info('employees.department_deactivated', {
        name: pendingDeactivate.name,
      });
      setPendingDeactivate(null);
      await refresh();
    } catch (err: any) {
      toast.fromError(err, `Failed to deactivate department '${pendingDeactivate.name}'`);
      setPendingDeactivate(null);
    }
  };

  const handleRequestReactivate = (target: DepartmentItem | DepartmentNode) => {
    const item = resolveDepartmentItem(target);
    if (!item || item.isActive) return;
    setPendingReactivate(item);
  };

  const handleConfirmReactivate = async () => {
    if (!pendingReactivate) return;
    try {
      await reactivate(pendingReactivate.id);
      toast.success('employees.department_reactivated', {
        name: pendingReactivate.name,
      });
      setPendingReactivate(null);
      await refresh();
    } catch (err: any) {
      toast.fromError(err, `Failed to reactivate department '${pendingReactivate.name}'`);
      setPendingReactivate(null);
    }
  };

  const handleRequestMove = (target: DepartmentItem | DepartmentNode) => {
    const item = resolveDepartmentItem(target);
    if (!item) return;
    setPendingMove(item);
  };

  const handleConfirmMove = async (
    departmentId: string,
    newParentDepartmentId: string | null
  ) => {
    await update(departmentId, { parentDepartmentId: newParentDepartmentId });
    const moved = allDepartments.find((d) => d.id === departmentId);
    toast.success('employees.department_updated', {
      name: moved?.name || 'Department',
    });
    await refresh();
  };

  const handleCreateDepartment = async (data: CreateDepartmentInput) => {
    await create(data);
    toast.success('employees.department_created', {
      name: data.name || 'Department',
      code: data.code || '',
    });
    setPageState('list');
    await refresh();
  };

  const handleUpdateDepartment = async (
    id: string,
    data: UpdateDepartmentInput
  ) => {
    await update(id, data);
    toast.success('employees.department_updated', {
      name: data.name || activeEditingDept?.name || 'Department',
    });
    setPageState('list');
    await refresh();
  };

  if (pageState === 'create' || pageState === 'edit') {
    return (
      <DepartmentFormPage
        mode={pageState}
        initialData={activeEditingDept}
        defaultParentId={defaultParentId}
        organizations={organizations}
        parentDepartmentOptions={allDepartments}
        isSuperAdmin={isSuperAdmin}
        onCreate={handleCreateDepartment}
        onUpdate={handleUpdateDepartment}
        onCancel={() => setPageState('list')}
      />
    );
  }

  return (
    <div className="space-y-6 pb-12 text-[#111827] dark:text-[#F8FAFC] font-sans">
      {/* Top Header (aligned with OrganizationMain & RoleMain) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E5E7EB] dark:border-white/10">
        <div>
          <div className="flex items-center space-x-2 mb-1.5 text-xs">
            <span className="font-semibold text-[#6B7280] dark:text-[#64748B]">
              Administration
            </span>
            <span className="text-[#E5E7EB] dark:text-white/10">/</span>
            <span className="font-semibold text-[#111827] dark:text-[#CBD5E1]">
              Department Directory
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC]">
            Department Hierarchy
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
            Organize company divisions, parent-child reporting structures, department leads, and operational status.
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          size="lg"
          onClick={() => handleOpenCreate()}
          leftIcon={<Plus className="w-4 h-4" />}
          className="self-start sm:self-auto"
        >
          New Department
        </Button>
      </div>

      {/* KPI Metric Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Total Departments"
          value={isLoading && meta.total === 0 ? '—' : meta.total}
          suffix="units"
          tone="slate"
          icon={<Building2 className="w-4 h-4" />}
        />
        <KpiCard
          label="Active Departments"
          value={isLoading && meta.total === 0 ? '—' : meta.activeCount}
          suffix="Operational"
          tone="emerald"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <KpiCard
          label="Head Departments"
          value={isLoading && meta.total === 0 ? '—' : meta.rootCount}
          suffix="Depth 0"
          tone="blue"
          icon={<Building2 className="w-4 h-4" />}
        />
        <KpiCard
          label="Sub-Departments"
          value={isLoading && meta.total === 0 ? '—' : meta.subCount}
          suffix="sub-branches"
          tone="purple"
          icon={<GitBranch className="w-4 h-4" />}
        />
      </div>

      {/* Search & Filter Toolbar */}
      <DepartmentToolbar
        filters={filters}
        organizations={organizations}
        isSuperAdmin={isSuperAdmin}
        viewMode={viewMode}
        onSearchChange={(search) => setFilters({ ...filters, search })}
        onOrganizationChange={(organizationId) =>
          setFilters({ ...filters, organizationId })
        }
        onDepthChange={(depth) => setFilters({ ...filters, depth })}
        onStatusChange={(status) => setFilters({ ...filters, status })}
        onApplyFilters={(nextFilters) => setFilters(nextFilters)}
        onViewModeChange={setViewMode}
        onReset={() => setFilters({})}
        onAddNew={() => handleOpenCreate()}
      />

      {/* Error Alert */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => refresh()}
            className="flex items-center gap-1.5 font-semibold hover:underline cursor-pointer flex-shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Main Workspace: Tree + Details Split-Pane vs Table + Drawer */}
      {viewMode === 'tree' ? (
        <div className="flex flex-col lg:flex-row items-start gap-6">
          <div className="flex-1 min-w-0 w-full">
            <DepartmentTree
              nodes={departmentTree}
              selectedDepartmentId={selectedDepartmentId}
              isLoading={isLoading}
              groupByOrganization={isSuperAdmin}
              organizations={organizations}
              onSelectDepartment={(node) => selectDepartment(node.id)}
              onAddSubDepartment={(parent) => handleOpenCreate(parent.id)}
              onEditDepartment={handleOpenEdit}
              onMoveDepartment={handleRequestMove}
              onDeactivateDepartment={handleRequestDeactivate}
              onReactivateDepartment={handleRequestReactivate}
            />
          </div>

          <DepartmentDetailsPanel
            department={selectedDepartment}
            allDepartments={allDepartments}
            isLoading={isLoading}
            onClose={() => selectDepartment(null)}
            onSelectDepartment={(id) => selectDepartment(id)}
            onEdit={handleOpenEdit}
            onAddSubDepartment={(parent) => handleOpenCreate(parent.id)}
            onMove={handleRequestMove}
            onDeactivate={handleRequestDeactivate}
            onReactivate={handleRequestReactivate}
          />
        </div>
      ) : (
        <>
          <DepartmentTable
            departments={pagination.pageItems}
            selectedDepartmentId={selectedDepartmentId}
            startIndex={(serverPage - 1) * serverPageSize}
            pagination={
              <Pagination
                page={serverPage}
                pageSize={serverPageSize}
                total={meta.total}
                onPageChange={(nextPage) => {
                  pagination.setPage(nextPage);
                  setServerPage(nextPage);
                }}
                onPageSizeChange={(nextSize) => {
                  pagination.setPageSize(nextSize);
                  setServerPageSize(nextSize);
                }}
                itemLabel="departments"
              />
            }
            isLoading={isLoading || pagination.isPaging}
            onSelect={(dept) => selectDepartment(dept.id)}
            onEdit={handleOpenEdit}
            onMove={handleRequestMove}
            onDeactivate={handleRequestDeactivate}
            onReactivate={handleRequestReactivate}
            onAddSubDepartment={(parent) => handleOpenCreate(parent.id)}
          />

          <DepartmentDetailsPanel
            department={selectedDepartment}
            allDepartments={allDepartments}
            isLoading={isLoading}
            asDrawer
            onClose={() => selectDepartment(null)}
            onSelectDepartment={(id) => selectDepartment(id)}
            onEdit={handleOpenEdit}
            onAddSubDepartment={(parent) => handleOpenCreate(parent.id)}
            onMove={handleRequestMove}
            onDeactivate={handleRequestDeactivate}
            onReactivate={handleRequestReactivate}
          />
        </>
      )}

      {/* ADR-012 ConfirmDialog for Department Deactivation */}
      <ConfirmDialog
        isOpen={pendingDeactivate !== null}
        onClose={() => setPendingDeactivate(null)}
        onConfirm={handleConfirmDeactivate}
        title="Deactivate Department?"
        description={
          pendingDeactivate
            ? `"${pendingDeactivate.name}" (${pendingDeactivate.code}) will no longer be available for new ordinary assignments. All historical records, relationships, and department identity will be retained, and the department can be reactivated later subject to parent department validation.`
            : ''
        }
        confirmLabel="Deactivate Department"
        isDestructive
        isLoading={isMutating}
      />

      {/* ADR-012 ConfirmDialog for Department Reactivation */}
      <ConfirmDialog
        isOpen={pendingReactivate !== null}
        onClose={() => setPendingReactivate(null)}
        onConfirm={handleConfirmReactivate}
        title="Reactivate Department?"
        description={
          pendingReactivate
            ? `"${pendingReactivate.name}" (${pendingReactivate.code}) will be restored to active operational status with its original ID and historical relationships preserved. Its parent department (if any) must be active.`
            : ''
        }
        confirmLabel="Reactivate Department"
        isLoading={isMutating}
      />

      {/* Controlled Move Department Modal */}
      <MoveDepartmentModal
        isOpen={pendingMove !== null}
        department={pendingMove}
        allDepartments={allDepartments}
        isSubmitting={isMutating}
        onClose={() => setPendingMove(null)}
        onConfirmMove={handleConfirmMove}
      />
    </div>
  );
};

export default DepartmentMain;
