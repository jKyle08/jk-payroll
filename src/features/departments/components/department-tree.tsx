// ==============================================================================
// JK-PAYROLL: DEPARTMENT TREE VISUAL COMPONENT
// Redesigned hierarchical tree with Expand/Collapse All, SuperAdmin organization
// grouping, keyboard navigation, selection, and contextual node actions.
// Design System: Balanced Glossy Graphite
// File: src/features/departments/components/department-tree.tsx
// ==============================================================================

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Building2,
  GitBranch,
  FolderTree,
  Plus,
  Edit2,
  Power,
  RotateCcw,
  Eye,
  ChevronsUpDown,
  ChevronsDownUp,
  User,
  ArrowRightLeft,
} from 'lucide-react';
import { DepartmentNode, DepartmentOrganizationOption } from '../types.js';
import {
  Button,
  Badge,
  EmptyState,
  TableActionMenu,
  type TableActionItem,
} from '../../../client/components/ui/index.js';

export interface DepartmentTreeProps {
  nodes: DepartmentNode[];
  selectedDepartmentId?: string | null;
  isLoading?: boolean;
  groupByOrganization?: boolean;
  organizations?: DepartmentOrganizationOption[];
  onSelectDepartment?: (dept: DepartmentNode) => void;
  onAddSubDepartment?: (parentDept: DepartmentNode) => void;
  onEditDepartment?: (dept: DepartmentNode) => void;
  onMoveDepartment?: (dept: DepartmentNode) => void;
  onDeactivateDepartment?: (dept: DepartmentNode) => void;
  onReactivateDepartment?: (dept: DepartmentNode) => void;
}

function collectExpandableIds(nodes: DepartmentNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: DepartmentNode[]) => {
    for (const n of list) {
      if (n.children && n.children.length > 0) {
        ids.push(n.id);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

function countTreeNodes(nodes: DepartmentNode[]): number {
  let total = 0;
  const walk = (list: DepartmentNode[]) => {
    for (const n of list) {
      total += 1;
      if (n.children && n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return total;
}

interface TreeNodeItemProps {
  node: DepartmentNode;
  depth?: number;
  selectedId?: string | null;
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  onSelect?: (dept: DepartmentNode) => void;
  onAddSub?: (parentDept: DepartmentNode) => void;
  onEdit?: (dept: DepartmentNode) => void;
  onMove?: (dept: DepartmentNode) => void;
  onDeactivate?: (dept: DepartmentNode) => void;
  onReactivate?: (dept: DepartmentNode) => void;
}

const TreeNodeItem: React.FC<TreeNodeItemProps> = ({
  node,
  depth = 0,
  selectedId,
  expandedIds,
  onToggleExpand,
  onSelect,
  onAddSub,
  onEdit,
  onMove,
  onDeactivate,
  onReactivate,
}) => {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const isOpen = expandedIds.has(node.id);
  const isSelected = selectedId === node.id;
  const isRoot = depth === 0 && !node.parentDepartmentId;

  const actions: TableActionItem[] = [];
  if (onSelect) {
    actions.push({
      label: 'View Details',
      icon: <Eye className="w-3.5 h-3.5" />,
      onClick: () => onSelect(node),
    });
  }
  if (onAddSub && node.isActive) {
    actions.push({
      label: 'Add Sub-Department',
      icon: <Plus className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />,
      onClick: () => onAddSub(node),
    });
  }
  if (onEdit) {
    actions.push({
      label: 'Edit Department',
      icon: <Edit2 className="w-3.5 h-3.5" />,
      onClick: () => onEdit(node),
    });
  }
  if (onMove) {
    actions.push({
      label: 'Move Department',
      icon: <ArrowRightLeft className="w-3.5 h-3.5" />,
      onClick: () => onMove(node),
    });
  }
  if (node.isActive && onDeactivate) {
    actions.push({
      label: 'Deactivate Department',
      icon: <Power className="w-3.5 h-3.5" />,
      variant: 'danger',
      divider: true,
      onClick: () => onDeactivate(node),
    });
  }
  if (!node.isActive && onReactivate) {
    actions.push({
      label: 'Reactivate Department',
      icon: <RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />,
      divider: true,
      onClick: () => onReactivate(node),
    });
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect?.(node);
    } else if (e.key === 'ArrowRight' && hasChildren && !isOpen) {
      e.preventDefault();
      onToggleExpand(node.id);
    } else if (e.key === 'ArrowLeft' && hasChildren && isOpen) {
      e.preventDefault();
      onToggleExpand(node.id);
    }
  };

  return (
    <div
      role="treeitem"
      aria-expanded={hasChildren ? isOpen : undefined}
      aria-selected={isSelected}
      className="flex flex-col select-none"
    >
      <div
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => onSelect?.(node)}
        className={`flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl transition-all group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 dark:focus-visible:ring-white/30 ${
          isSelected
            ? 'bg-[#0F172A] text-white dark:bg-[#202637] dark:text-[#F8FAFC] border border-[#0F172A] dark:border-white/20 shadow-xs'
            : 'border border-transparent hover:bg-[#F8FAFC] dark:hover:bg-white/[0.04] text-[#111827] dark:text-[#CBD5E1]'
        }`}
      >
        {/* Left: Expander + Icon + Department Identity */}
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(node.id);
              }}
              aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
              className={`w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 transition-colors cursor-pointer ${
                isSelected
                  ? 'hover:bg-white/15 text-slate-200'
                  : 'hover:bg-slate-200/70 dark:hover:bg-white/10 text-slate-500 dark:text-[#94A3B8]'
              }`}
            >
              {isOpen ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>
          ) : (
            <span className="w-6 flex-shrink-0" aria-hidden="true" />
          )}

          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
              isSelected
                ? 'bg-white/15 text-white border border-white/15'
                : isRoot
                  ? 'bg-slate-100 dark:bg-[#181D2A] text-[#0F172A] dark:text-[#CBD5E1] border border-[#E5E7EB] dark:border-white/10'
                  : 'bg-[#F8FAFC] dark:bg-[#141924] text-[#64748B] dark:text-[#94A3B8] border border-[#E5E7EB]/70 dark:border-white/5'
            }`}
          >
            {isRoot ? (
              <Building2 className="w-4 h-4" />
            ) : (
              <GitBranch className="w-3.5 h-3.5" />
            )}
          </div>

          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`font-semibold text-xs sm:text-[13px] truncate leading-tight ${
                  isSelected
                    ? 'text-white dark:text-[#F8FAFC]'
                    : 'text-[#111827] dark:text-[#F8FAFC]'
                }`}
              >
                {node.name}
              </span>
              <span
                className={`inline-block w-2 h-2 rounded-full flex-shrink-0 ${
                  node.isActive
                    ? 'bg-emerald-500'
                    : 'bg-slate-400 dark:bg-slate-500'
                }`}
                title={node.isActive ? 'Active' : 'Inactive'}
                aria-label={node.isActive ? 'Active' : 'Inactive'}
              />
            </div>

            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              <span
                className={`font-mono text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded ${
                  isSelected
                    ? 'bg-white/15 text-slate-200'
                    : 'bg-slate-100 dark:bg-[#181D2A] text-[#475569] dark:text-[#94A3B8] border border-transparent dark:border-white/10'
                }`}
              >
                {node.code}
              </span>

              {node.headUserName && (
                <span
                  className={`hidden sm:inline-flex items-center gap-1 text-[11px] truncate max-w-[180px] ${
                    isSelected
                      ? 'text-slate-300'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  <User className="w-3 h-3 flex-shrink-0 opacity-75" />
                  <span className="truncate">{node.headUserName}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Sub-dept count & Actions */}
        <div
          className="flex items-center gap-1.5 flex-shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {hasChildren && (
            <span
              className={`text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md ${
                isSelected
                  ? 'bg-white/15 text-slate-100'
                  : 'bg-[#F1F5F9] dark:bg-[#181D2A] text-[#475569] dark:text-[#94A3B8] border border-[#E2E8F0] dark:border-white/10'
              }`}
            >
              {node.children.length} sub
            </span>
          )}

          {onAddSub && node.isActive && (
            <button
              type="button"
              onClick={() => onAddSub(node)}
              title={`Add sub-department under ${node.name}`}
              aria-label={`Add sub-department under ${node.name}`}
              className={`p-1.5 rounded-lg opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer ${
                isSelected
                  ? 'text-slate-200 hover:bg-white/15 hover:text-white'
                  : 'text-[#64748B] hover:bg-slate-200/70 dark:text-[#94A3B8] dark:hover:bg-white/10 hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}

          {actions.length > 0 && (
            <TableActionMenu
              actions={actions}
              title={`Actions for ${node.name}`}
            />
          )}
        </div>
      </div>

      {/* Children branches with subtle connector lines */}
      {hasChildren && isOpen && (
        <div
          role="group"
          className="flex flex-col border-l border-[#E5E7EB] dark:border-white/10 ml-5 pl-3 space-y-1 my-1"
        >
          {node.children.map((child) => (
            <TreeNodeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              onSelect={onSelect}
              onAddSub={onAddSub}
              onEdit={onEdit}
              onMove={onMove}
              onDeactivate={onDeactivate}
              onReactivate={onReactivate}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface OrgGroupSection {
  organizationId: string;
  organizationName: string;
  organizationCode: string;
  nodes: DepartmentNode[];
  totalCount: number;
}

export const DepartmentTree: React.FC<DepartmentTreeProps> = ({
  nodes,
  selectedDepartmentId,
  isLoading = false,
  groupByOrganization = false,
  organizations = [],
  onSelectDepartment,
  onAddSubDepartment,
  onEditDepartment,
  onMoveDepartment,
  onDeactivateDepartment,
  onReactivateDepartment,
}) => {
  const allExpandableIds = useMemo(() => collectExpandableIds(nodes), [nodes]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(allExpandableIds)
  );
  const [collapsedOrgIds, setCollapsedOrgIds] = useState<Set<string>>(
    () => new Set()
  );

  // Ensure newly loaded expandable nodes default to expanded
  useEffect(() => {
    setExpandedIds(new Set(allExpandableIds));
  }, [allExpandableIds]);

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleExpandAll = () => {
    setExpandedIds(new Set(allExpandableIds));
    setCollapsedOrgIds(new Set());
  };

  const handleCollapseAll = () => {
    setExpandedIds(new Set());
  };

  const allExpanded =
    allExpandableIds.length > 0 &&
    allExpandableIds.every((id) => expandedIds.has(id)) &&
    collapsedOrgIds.size === 0;
  const allCollapsed =
    allExpandableIds.length > 0 && expandedIds.size === 0;

  // Group root nodes by organization when SuperAdmin views multi-organization results
  const orgGroups: OrgGroupSection[] = useMemo(() => {
    if (!groupByOrganization) return [];
    const orgLookup = new Map(organizations.map((o) => [o.id, o]));
    const groupsMap = new Map<string, OrgGroupSection>();

    for (const node of nodes) {
      const orgId = node.organizationId || node.tenantId || 'unassigned';
      const existing = groupsMap.get(orgId);
      if (existing) {
        existing.nodes.push(node);
      } else {
        const orgRef = orgLookup.get(orgId);
        groupsMap.set(orgId, {
          organizationId: orgId,
          organizationName:
            node.organizationName || orgRef?.name || 'Organization',
          organizationCode: node.organizationCode || orgRef?.code || 'ORG',
          nodes: [node],
          totalCount: 0,
        });
      }
    }

    const list = Array.from(groupsMap.values());
    for (const group of list) {
      group.totalCount = countTreeNodes(group.nodes);
    }
    list.sort((a, b) => a.organizationName.localeCompare(b.organizationName));
    return list;
  }, [groupByOrganization, nodes, organizations]);

  const shouldRenderGrouped = groupByOrganization && orgGroups.length > 1;

  const toggleOrgGroup = (orgId: string) => {
    setCollapsedOrgIds((prev) => {
      const next = new Set(prev);
      if (next.has(orgId)) next.delete(orgId);
      else next.add(orgId);
      return next;
    });
  };

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#121620] rounded-xl border border-[#E5E7EB] dark:border-white/10 p-12 text-center shadow-xs">
        <div className="inline-block animate-spin rounded-full h-7 w-7 border-b-2 border-[#0F172A] dark:border-[#CBD5E1] mb-3" />
        <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
          Loading organizational hierarchy...
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#121620] rounded-xl border border-[#E5E7EB] dark:border-white/10 shadow-xs">
      {/* Single Clean Section Header with Expand All / Collapse All */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-[#E5E7EB] dark:border-white/10">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#F8FAFC] dark:bg-[#181D2A] border border-[#E5E7EB] dark:border-white/10 text-[#475569] dark:text-[#CBD5E1] flex items-center justify-center flex-shrink-0 mt-0.5">
            <FolderTree className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#111827] dark:text-[#F8FAFC]">
              Organizational Hierarchy
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
              Explore departments and their reporting structure. Select any department to inspect details.
            </p>
          </div>
        </div>

        {nodes.length > 0 && allExpandableIds.length > 0 && (
          <div className="flex items-center gap-1.5 self-end sm:self-auto flex-shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={allExpanded}
              onClick={handleExpandAll}
              leftIcon={<ChevronsUpDown className="w-3.5 h-3.5" />}
            >
              Expand All
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={allCollapsed}
              onClick={handleCollapseAll}
              leftIcon={<ChevronsDownUp className="w-3.5 h-3.5" />}
            >
              Collapse All
            </Button>
          </div>
        )}
      </div>

      {/* Tree Content */}
      <div className="p-4">
        {!nodes || nodes.length === 0 ? (
          <EmptyState
            icon={<FolderTree className="w-6 h-6" />}
            title="No Departments Found"
            description="No department records match your current search or filter criteria. Try resetting filters or create a new department."
          />
        ) : shouldRenderGrouped ? (
          <div className="space-y-4">
            {orgGroups.map((group) => {
              const isGroupCollapsed = collapsedOrgIds.has(group.organizationId);
              return (
                <div
                  key={group.organizationId}
                  className="rounded-xl border border-[#E5E7EB] dark:border-white/10 bg-[#FBFBFC] dark:bg-[#141924]/60 overflow-hidden"
                >
                  <button
                    type="button"
                    aria-expanded={!isGroupCollapsed}
                    onClick={() => toggleOrgGroup(group.organizationId)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-2.5 bg-[#F8FAFC] dark:bg-[#181D2A] border-b border-[#E5E7EB] dark:border-white/10 hover:bg-slate-100/70 dark:hover:bg-[#202637] transition-colors cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isGroupCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-[#64748B] flex-shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#64748B] flex-shrink-0" />
                      )}
                      <Building2 className="w-4 h-4 text-[#475569] dark:text-[#94A3B8] flex-shrink-0" />
                      <span className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                        {group.organizationName}
                      </span>
                      <span className="font-mono text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-white dark:bg-[#121620] text-[#475569] dark:text-[#94A3B8] border border-[#E5E7EB] dark:border-white/10">
                        {group.organizationCode}
                      </span>
                    </div>
                    <Badge variant="neutral" size="sm">
                      {group.totalCount} {group.totalCount === 1 ? 'dept' : 'depts'}
                    </Badge>
                  </button>

                  {!isGroupCollapsed && (
                    <div role="tree" aria-label={`${group.organizationName} departments`} className="p-2.5 space-y-1">
                      {group.nodes.map((rootNode) => (
                        <TreeNodeItem
                          key={rootNode.id}
                          node={rootNode}
                          selectedId={selectedDepartmentId}
                          expandedIds={expandedIds}
                          onToggleExpand={handleToggleExpand}
                          onSelect={onSelectDepartment}
                          onAddSub={onAddSubDepartment}
                          onEdit={onEditDepartment}
                          onMove={onMoveDepartment}
                          onDeactivate={onDeactivateDepartment}
                          onReactivate={onReactivateDepartment}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div role="tree" aria-label="Department hierarchy" className="space-y-1">
            {nodes.map((rootNode) => (
              <TreeNodeItem
                key={rootNode.id}
                node={rootNode}
                selectedId={selectedDepartmentId}
                expandedIds={expandedIds}
                onToggleExpand={handleToggleExpand}
                onSelect={onSelectDepartment}
                onAddSub={onAddSubDepartment}
                onEdit={onEditDepartment}
                onMove={onMoveDepartment}
                onDeactivate={onDeactivateDepartment}
                onReactivate={onReactivateDepartment}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default DepartmentTree;
