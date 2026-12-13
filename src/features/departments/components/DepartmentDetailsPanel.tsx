// ==============================================================================
// JK-PAYROLL: DEPARTMENT DETAILS PANEL
// Contextual side panel (desktop split-pane) and slide-over drawer (mobile/tablet)
// Displays Overview, Placement, Leadership, Sub-Departments, Modules, and Actions.
// Design System: Balanced Glossy Graphite
// File: src/features/departments/components/DepartmentDetailsPanel.tsx
// ==============================================================================

import React, { useEffect } from 'react';
import {
  Building2,
  GitBranch,
  User,
  Layers,
  X,
  Edit2,
  Plus,
  Power,
  RotateCcw,
  ArrowRightLeft,
  ChevronRight,
  Info,
  FolderTree,
} from 'lucide-react';
import { DepartmentItem } from '../types.js';
import {
  Button,
  Badge,
  StatusIndicator,
} from '../../../client/components/ui/index.js';

export interface DepartmentDetailsPanelProps {
  department: DepartmentItem | null;
  allDepartments: DepartmentItem[];
  isLoading?: boolean;
  /** When true, renders as a modal slide-over drawer regardless of viewport */
  asDrawer?: boolean;
  onClose: () => void;
  onSelectDepartment: (deptId: string) => void;
  onEdit: (dept: DepartmentItem) => void;
  onAddSubDepartment: (parentDept: DepartmentItem) => void;
  onMove: (dept: DepartmentItem) => void;
  onDeactivate?: (dept: DepartmentItem) => void;
  onReactivate?: (dept: DepartmentItem) => void;
}

const DetailsContent: React.FC<{
  department: DepartmentItem | null;
  allDepartments: DepartmentItem[];
  isLoading?: boolean;
  onClose: () => void;
  onSelectDepartment: (deptId: string) => void;
  onEdit: (dept: DepartmentItem) => void;
  onAddSubDepartment: (parentDept: DepartmentItem) => void;
  onMove: (dept: DepartmentItem) => void;
  onDeactivate?: (dept: DepartmentItem) => void;
  onReactivate?: (dept: DepartmentItem) => void;
}> = ({
  department,
  allDepartments,
  isLoading,
  onClose,
  onSelectDepartment,
  onEdit,
  onAddSubDepartment,
  onMove,
  onDeactivate,
  onReactivate,
}) => {
    if (isLoading && !department) {
      return (
        <div className="p-8 text-center">
          <div className="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-[#0F172A] dark:border-[#CBD5E1] mb-2" />
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
            Loading department details...
          </p>
        </div>
      );
    }

    if (!department) {
      return (
        <div className="p-8 text-center flex flex-col items-center justify-center min-h-[300px]">
          <div className="w-11 h-11 rounded-xl bg-[#F8FAFC] dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 text-[#64748B] dark:text-[#94A3B8] flex items-center justify-center mb-3">
            <FolderTree className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F8FAFC]">
            Select a Department
          </h3>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-1 max-w-[240px]">
            Choose any department from the hierarchy to inspect its placement, leadership, sub-departments, and actions.
          </p>
        </div>
      );
    }

    const directChildren = allDepartments
      .filter((d) => d.parentDepartmentId === department.id)
      .sort((a, b) => a.name.localeCompare(b.name));

    const parentDept = department.parentDepartmentId
      ? allDepartments.find((d) => d.id === department.parentDepartmentId)
      : null;

    const hasChildren = department.childrenCount > 0 || directChildren.length > 0;

    return (
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#E5E7EB] dark:border-white/10">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F8FAFC] dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 text-[#0F172A] dark:text-[#CBD5E1] flex items-center justify-center flex-shrink-0">
              {department.depth === 0 ? (
                <Building2 className="w-4 h-4" />
              ) : (
                <GitBranch className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                {department.name}
              </h3>
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#181D2A] text-[#0F172A] dark:text-[#CBD5E1] border border-transparent dark:border-white/10">
                  {department.code}
                </span>
                <StatusIndicator isActive={department.isActive} />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close department details"
            title="Close details"
            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] hover:bg-[#F8FAFC] dark:hover:bg-white/10 transition-colors cursor-pointer flex-shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* A. Overview */}
          <section className="space-y-1.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
              Overview
            </h4>
            <p className="text-xs text-[#374151] dark:text-[#CBD5E1] leading-relaxed">
              {department.description?.trim()
                ? department.description
                : 'No description has been provided for this department.'}
            </p>
          </section>

          {/* B. Organizational Placement */}
          <section className="space-y-2.5 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
              Organizational Placement
            </h4>
            <dl className="grid grid-cols-1 gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#6B7280] dark:text-[#94A3B8]">Organization</dt>
                <dd className="font-medium text-[#111827] dark:text-[#F8FAFC] text-right truncate">
                  {department.organizationName}{' '}
                  <span className="font-mono text-[10px] text-[#6B7280] dark:text-[#64748B]">
                    ({department.organizationCode})
                  </span>
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#6B7280] dark:text-[#94A3B8]">Parent Department</dt>
                <dd className="text-right">
                  {parentDept ? (
                    <button
                      type="button"
                      onClick={() => onSelectDepartment(parentDept.id)}
                      className="font-medium text-[#0F172A] dark:text-[#CBD5E1] hover:underline cursor-pointer"
                    >
                      {parentDept.name} ({parentDept.code})
                    </button>
                  ) : department.parentDepartmentName ? (
                    <span className="font-medium text-[#111827] dark:text-[#F8FAFC]">
                      {department.parentDepartmentName}
                    </span>
                  ) : (
                    <span className="text-[#6B7280] dark:text-[#94A3B8]">
                      Top-Level Head Department
                    </span>
                  )}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#6B7280] dark:text-[#94A3B8]">Hierarchy Depth</dt>
                <dd>
                  <Badge variant="neutral" size="sm">
                    Depth {department.depth}: {department.depthLabel}
                  </Badge>
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#6B7280] dark:text-[#94A3B8]">Tree Path</dt>
                <dd className="min-w-0">
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#F8FAFC] dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 text-[#0F172A] dark:text-[#CBD5E1] select-all break-all">
                    {department.treePath}
                  </span>
                </dd>
              </div>

              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#6B7280] dark:text-[#94A3B8]">Active Members</dt>
                <dd className="font-mono font-semibold text-[#111827] dark:text-[#F8FAFC] tabular-nums">
                  {typeof department.memberCount === 'number' ? department.memberCount : 0}
                </dd>
              </div>
            </dl>
          </section>

          {/* C. Department Leadership */}
          <section className="space-y-2.5 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
              Department Leadership
            </h4>
            {department.headUserName ? (
              <div className="flex items-center gap-3 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10">
                <div className="w-8 h-8 rounded-full bg-[#0F172A] dark:bg-[#202637] text-white dark:text-[#F8FAFC] text-[11px] font-bold flex items-center justify-center flex-shrink-0">
                  {department.headUserName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                    {department.headUserName}
                  </div>
                  {department.headUserEmail && (
                    <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                      {department.headUserEmail}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#181D2A]/60 border border-dashed border-[#E5E7EB] dark:border-white/10 text-[#6B7280] dark:text-[#94A3B8]">
                <User className="w-4 h-4 flex-shrink-0 opacity-60" />
                <span>No department lead currently assigned</span>
              </div>
            )}
          </section>

          {/* D. Sub-Departments */}
          <section className="space-y-2.5 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
            <div className="flex items-center justify-between">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                Sub-Departments
              </h4>
              <Badge variant="neutral" size="sm">
                {directChildren.length}
              </Badge>
            </div>

            {directChildren.length > 0 ? (
              <div className="space-y-1.5">
                {directChildren.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onSelectDepartment(child.id)}
                    className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20 transition-colors cursor-pointer text-left"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                        {child.name}
                      </div>
                      <div className="font-mono text-[10px] text-[#6B7280] dark:text-[#94A3B8]">
                        {child.code}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span
                        className={`w-2 h-2 rounded-full ${child.isActive ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        title={child.isActive ? 'Active' : 'Inactive'}
                      />
                      <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                No direct sub-departments under this unit.
              </p>
            )}
          </section>

          {/* E. Allocated Modules */}
          <section className="space-y-2 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
            <div className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#64748B]" />
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#64748B]">
                Allocated Modules
              </h4>
            </div>
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#181D2A]/60 border border-[#E5E7EB] dark:border-white/10 flex items-start gap-2.5 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
              <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-slate-400" />
              <p className="leading-relaxed">
                Department module allocation write rules are enforced on the server, but a read endpoint for currently allocated and licensed organization modules is not yet exposed by the API.
              </p>
            </div>
          </section>
        </div>

        {/* F. Footer Actions */}
        <div className="p-4 border-t border-[#E5E7EB] dark:border-white/10 bg-[#FBFBFC] dark:bg-[#141924] rounded-b-xl space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={() => onEdit(department)}
              leftIcon={<Edit2 className="w-3.5 h-3.5" />}
            >
              Edit Department
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={!department.isActive}
              onClick={() => onAddSubDepartment(department)}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              title={
                department.isActive
                  ? 'Add Sub-Department'
                  : 'Reactivate department before adding sub-departments'
              }
            >
              Add Sub-Department
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onMove(department)}
              leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
            >
              Move Department
            </Button>
            {department.isActive ? (
              onDeactivate && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onDeactivate(department)}
                  leftIcon={<Power className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />}
                  className="text-rose-600 dark:text-rose-400 hover:border-rose-300 dark:hover:border-rose-500/40"
                  title="Deactivate Department (preserves historical records)"
                >
                  Deactivate
                </Button>
              )
            ) : (
              onReactivate && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onReactivate(department)}
                  leftIcon={<RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
                  className="text-emerald-700 dark:text-emerald-400 hover:border-emerald-300 dark:hover:border-emerald-500/40"
                  title="Reactivate Department"
                >
                  Reactivate
                </Button>
              )
            )}
          </div>
        </div>
      </div>
    );
  };

export const DepartmentDetailsPanel: React.FC<DepartmentDetailsPanelProps> = ({
  department,
  allDepartments,
  isLoading,
  asDrawer = false,
  onClose,
  onSelectDepartment,
  onEdit,
  onAddSubDepartment,
  onMove,
  onDeactivate,
  onReactivate,
}) => {
  useEffect(() => {
    if (!department) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [department, onClose]);

  const sharedProps = {
    department,
    allDepartments,
    isLoading,
    onClose,
    onSelectDepartment,
    onEdit,
    onAddSubDepartment,
    onMove,
    onDeactivate,
    onReactivate,
  };

  if (asDrawer) {
    if (!department) return null;
    return (
      <div
        className="fixed inset-0 z-40 flex justify-end"
        role="dialog"
        aria-modal="true"
        aria-label={`Details for ${department.name}`}
      >
        <div
          className="fixed inset-0 bg-[#0B0E14]/60 backdrop-blur-xs"
          onClick={onClose}
          aria-hidden="true"
        />
        <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#121620] border-l border-[#E5E7EB] dark:border-white/10 shadow-2xl h-full flex flex-col">
          <DetailsContent {...sharedProps} />
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Desktop Split-Pane Sticky Card */}
      <aside
        aria-label="Department details"
        className="hidden lg:flex lg:flex-col lg:w-[380px] xl:w-[410px] flex-shrink-0 bg-white dark:bg-[#121620] rounded-xl border border-[#E5E7EB] dark:border-white/10 shadow-xs lg:sticky lg:top-6 max-h-[calc(100vh-6rem)]"
      >
        <DetailsContent {...sharedProps} />
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer when a department is selected */}
      {department && (
        <div
          className="fixed inset-0 z-40 flex justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={`Details for ${department.name}`}
        >
          <div
            className="fixed inset-0 bg-[#0B0E14]/60 backdrop-blur-xs"
            onClick={onClose}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#121620] border-l border-[#E5E7EB] dark:border-white/10 shadow-2xl h-full flex flex-col">
            <DetailsContent {...sharedProps} />
          </div>
        </div>
      )}
    </>
  );
};

export default DepartmentDetailsPanel;
