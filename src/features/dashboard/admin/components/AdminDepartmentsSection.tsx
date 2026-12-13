// ==============================================================================
// PAYPULSE: ADMIN DASHBOARD — DEPARTMENT OVERVIEW TABLE
// File: src/features/dashboard/admin/components/AdminDepartmentsSection.tsx
// ==============================================================================

import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../../client/components/ui/Button.js';
import { Card } from '../../../../client/components/ui/Card.js';
import type { DashboardQueryState } from '../../hooks/useDashboardQuery.js';
import type { DepartmentOverview } from '../../types.js';
import { DashboardTableRowsSkeleton } from '../../components/DashboardSkeletons.js';
import { formatNumber } from '../../components/format.js';

const COLUMN_SKELETONS = ['w-36', 'w-16', 'w-28', 'w-14', 'w-10'];

export const AdminDepartmentsSection: React.FC<{ query: DashboardQueryState<DepartmentOverview> }> = ({ query }) => {
  const navigate = useNavigate();
  const { data, isLoading, error, refetch, isFetching } = query;
  const empty = !isLoading && !error && (data?.rows.length ?? 0) === 0;

  return (
    <Card className="p-5 min-w-0">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-[#111827] dark:text-[#F8FAFC]">Department Overview</h2>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
            {data
              ? `${data.totals.rootDepartments} root · ${data.totals.active} active · max depth ${data.totals.maxDepth}`
              : 'Department hierarchy, heads, and headcount'}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
          onClick={() => navigate('/admin/departments')}
        >
          Manage Departments
        </Button>
      </div>

      <div className="overflow-x-auto -mx-5 px-5">
        <table className="w-full min-w-[32rem] text-xs text-left">
          <thead>
            <tr className="border-b border-[#E5E7EB] dark:border-white/10 text-[#6B7280] dark:text-[#94A3B8]">
              <th className="px-4 py-2.5 font-semibold">Department</th>
              <th className="px-4 py-2.5 font-semibold">Code</th>
              <th className="px-4 py-2.5 font-semibold">Department Head</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 font-semibold text-right">Staff</th>
            </tr>
          </thead>
          <tbody className={isFetching && !isLoading ? 'opacity-60' : ''}>
            {isLoading && <DashboardTableRowsSkeleton columns={COLUMN_SKELETONS} rows={5} />}
            {!isLoading &&
              data?.rows.slice(0, 10).map((dept) => (
                <tr
                  key={dept.id}
                  onClick={() => navigate(`/admin/departments/${encodeURIComponent(dept.id)}/edit`)}
                  className="border-b border-[#F1F5F9] dark:border-white/5 last:border-0 hover:bg-[#F8FAFC] dark:hover:bg-white/[0.03] cursor-pointer"
                >
                  <td className="px-4 py-3 font-semibold text-[#111827] dark:text-[#F8FAFC] max-w-[14rem] truncate">
                    <span style={{ paddingLeft: `${Math.min(dept.depth, 3) * 12}px` }} className="inline-flex items-center gap-1.5">
                      {dept.depth > 0 && <span className="text-[#94A3B8]">↳</span>}
                      <span>{dept.name}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[#475569] dark:text-[#94A3B8]">{dept.code}</td>
                  <td className="px-4 py-3 text-[#475569] dark:text-[#94A3B8] max-w-[10rem] truncate">{dept.headName ?? 'Unassigned'}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md border border-[#E2E8F0] dark:border-white/10 bg-[#F1F5F9] dark:bg-[#202637] text-[#475569] dark:text-[#CBD5E1]">
                      <span className={`w-1.5 h-1.5 rounded-full ${dept.isActive ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      {dept.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(dept.employeeCount)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {error && (
        <div role="alert" className="mt-3 p-3 rounded-xl border border-rose-200 dark:border-rose-500/20 bg-rose-50/60 dark:bg-rose-500/5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <span>Could not load departments: {error.message}</span>
          <button type="button" onClick={refetch} className="font-semibold hover:underline cursor-pointer">Retry</button>
        </div>
      )}
      {empty && (
        <p className="py-10 text-center text-xs text-[#6B7280] dark:text-[#94A3B8]">No departments in your authorized scope.</p>
      )}
    </Card>
  );
};
