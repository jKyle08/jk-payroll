// ==============================================================================
// JK-PAYROLL (PAYPULSE) — MODULE 3, PHASE P4: ORGANIZATION MEMBERS TOOLBAR
// Balanced Glossy Graphite search, status filter, optional department filter,
// and active filter dismissal chips.
// File: src/features/organization-members/components/OrganizationMembersToolbar.tsx
// ==============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { Filter, RefreshCw, Search, X } from 'lucide-react';
import {
  Badge,
  Button,
  CustomSelect,
  Input,
  SearchButton,
} from '../../../client/components/ui/index.js';
import {
  OrganizationMemberDepartmentOption,
  OrganizationMemberFilterState,
  OrganizationMemberStatusFilter,
} from '../types.js';

export interface OrganizationMembersToolbarProps {
  filters: OrganizationMemberFilterState;
  departments?: OrganizationMemberDepartmentOption[];
  isLoading?: boolean;
  onSearchSubmit: (search: string) => void;
  onStatusChange: (status: OrganizationMemberStatusFilter) => void;
  onDepartmentChange: (departmentId: string) => void;
  onResetFilters: () => void;
  onRefresh: () => void;
}

export const OrganizationMembersToolbar: React.FC<OrganizationMembersToolbarProps> = ({
  filters,
  departments = [],
  isLoading = false,
  onSearchSubmit,
  onStatusChange,
  onDepartmentChange,
  onResetFilters,
  onRefresh,
}) => {
  const [searchInput, setSearchInput] = useState(filters.search);

  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  const departmentOptions = useMemo(() => {
    return [
      { value: 'all', label: 'All Departments' },
      ...departments.map((dept) => ({
        value: dept.id,
        label: dept.code ? `${dept.name} (${dept.code})` : dept.name,
      })),
    ];
  }, [departments]);

  const activeChips: Array<{ key: 'search' | 'status' | 'department'; label: string }> = [];

  if (filters.search.trim()) {
    activeChips.push({
      key: 'search',
      label: `Search: "${filters.search.trim()}"`,
    });
  }
  if (filters.status !== 'all') {
    activeChips.push({
      key: 'status',
      label: `Status: ${filters.status === 'active' ? 'Active' : 'Inactive'}`,
    });
  }
  if (filters.departmentId && filters.departmentId !== 'all') {
    const dept = departments.find((d) => d.id === filters.departmentId);
    activeChips.push({
      key: 'department',
      label: `Department: ${dept ? dept.name : 'Selected Department'}`,
    });
  }

  const handleExecuteSearch = () => {
    onSearchSubmit(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    onSearchSubmit('');
  };

  const handleRemoveChip = (key: 'search' | 'status' | 'department') => {
    if (key === 'search') {
      handleClearSearch();
    } else if (key === 'status') {
      onStatusChange('all');
    } else if (key === 'department') {
      onDepartmentChange('all');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 bg-white dark:bg-[#121620] rounded-xl border border-[#E5E7EB] dark:border-white/10 shadow-2xs">
        {/* Search Input + Search Button */}
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="flex-1 min-w-0">
            <label htmlFor="org-members-search" className="sr-only">
              Search organization members by name or email
            </label>
            <Input
              id="org-members-search"
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleExecuteSearch();
                }
              }}
              aria-label="Search organization members by name or email"
              placeholder="Search members by name or email..."
              maxLength={120}
              leftIcon={<Search className="w-4 h-4" />}
              rightElement={
                searchInput ? (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="p-1 text-[#6B7280] hover:text-[#111827] dark:text-[#64748B] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : undefined
              }
            />
          </div>

          <SearchButton onClick={handleExecuteSearch} disabled={isLoading} />
        </div>

        {/* Status Filter + Optional Department Filter + Refresh */}
        <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
          <div className="w-40">
            <label htmlFor="org-members-status-filter-trigger" className="sr-only">
              Filter by membership status
            </label>
            <CustomSelect
              id="org-members-status-filter"
              ariaLabel="Filter by membership status"
              size="md"
              value={filters.status}
              onChange={(v) => onStatusChange(v as OrganizationMemberStatusFilter)}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'active', label: 'Active Only' },
                { value: 'inactive', label: 'Inactive Only' },
              ]}
            />
          </div>

          {departments.length > 0 && (
            <div className="w-52">
              <label htmlFor="org-members-department-filter-trigger" className="sr-only">
                Filter by department
              </label>
              <CustomSelect
                id="org-members-department-filter"
                ariaLabel="Filter by department"
                size="md"
                value={filters.departmentId || 'all'}
                onChange={(v) => onDepartmentChange(v)}
                options={departmentOptions}
              />
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={onRefresh}
            disabled={isLoading}
            aria-label="Refresh organization members"
            title="Refresh member list"
            leftIcon={
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            }
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Active Filter Chips */}
      {activeChips.length > 0 && (
        <div className="flex items-center flex-wrap gap-1.5 py-0.5 text-xs">
          <span className="text-[11px] font-semibold text-[#6B7280] dark:text-[#64748B] mr-1 flex items-center gap-1">
            <Filter className="w-3 h-3" aria-hidden="true" />
            <span>Active Filters:</span>
          </span>
          {activeChips.map((chip) => (
            <Badge key={chip.key} variant="neutral" size="md">
              <span>{chip.label}</span>
              <button
                type="button"
                onClick={() => handleRemoveChip(chip.key)}
                className="w-3.5 h-3.5 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] hover:bg-slate-200 dark:hover:bg-white/10 transition-colors cursor-pointer ml-1"
                title={`Remove ${chip.label} filter`}
                aria-label={`Remove ${chip.label} filter`}
              >
                ×
              </button>
            </Badge>
          ))}
          <button
            type="button"
            onClick={() => {
              setSearchInput('');
              onResetFilters();
            }}
            className="text-xs font-semibold text-[#0F172A] dark:text-[#CBD5E1] dark:hover:text-[#F8FAFC] hover:underline ml-1.5 cursor-pointer"
          >
            Clear All
          </button>
        </div>
      )}
    </div>
  );
};

export default OrganizationMembersToolbar;
