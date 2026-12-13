// ==============================================================================
// JK-PAYROLL: CLIENT USE-DEPARTMENTS HOOK
// File: src/features/departments/hooks/use-departments.ts
// ==============================================================================

import { useState, useCallback, useEffect, useMemo } from 'react';
import {
  DepartmentItem,
  DepartmentNode,
  DepartmentFilterState,
  DepartmentOrganizationOption,
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from '../types.js';
import {
  fetchDepartments,
  fetchAllDepartments,
  fetchDepartmentOrganizations,
  buildDepartmentTreeFromItems,
  createDepartment as apiCreateDepartment,
  updateDepartment as apiUpdateDepartment,
  deactivateDepartment as apiDeactivateDepartment,
  reactivateDepartment as apiReactivateDepartment,
} from '../services/department.client.js';

export function useDepartments(initialFilters?: DepartmentFilterState) {
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [allDepartments, setAllDepartments] = useState<DepartmentItem[]>([]);
  const [filteredAllDepartments, setFilteredAllDepartments] = useState<DepartmentItem[]>([]);
  const [organizations, setOrganizations] = useState<DepartmentOrganizationOption[]>([]);
  const [isLoadingOrganizations, setIsLoadingOrganizations] = useState<boolean>(false);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(null);
  const [filters, setFiltersState] = useState<DepartmentFilterState>(initialFilters || {});
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [meta, setMeta] = useState({
    total: 0,
    activeCount: 0,
    rootCount: 0,
    subCount: 0,
  });
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const setFilters = useCallback((nextFilters: DepartmentFilterState) => {
    setPage(1);
    setFiltersState(nextFilters);
  }, []);

  const loadOrganizations = useCallback(async () => {
    setIsLoadingOrganizations(true);
    try {
      const orgs = await fetchDepartmentOrganizations();
      setOrganizations(orgs);
    } catch {
      // Organizations list falls back to empty array; never inject fake/hardcoded orgs
      setOrganizations([]);
    } finally {
      setIsLoadingOrganizations(false);
    }
  }, []);

  useEffect(() => {
    loadOrganizations();
  }, [loadOrganizations]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    const startTime = Date.now();
    try {
      const hasActiveFilters = Boolean(
        (filters.search && filters.search.trim()) ||
          (filters.organizationId && filters.organizationId !== 'All') ||
          (filters.status && filters.status !== 'All') ||
          (filters.depth !== undefined && filters.depth !== 'All')
      );

      const [pagedRes, filteredAllRes, unfilteredAllRes] = await Promise.all([
        fetchDepartments({
          ...filters,
          page,
          limit: pageSize,
        }),
        fetchAllDepartments({
          search: filters.search,
          organizationId: filters.organizationId,
          status: filters.status,
          depth: filters.depth,
        }),
        hasActiveFilters ? fetchAllDepartments() : Promise.resolve(null),
      ]);

      const elapsed = Date.now() - startTime;
      if (elapsed < 200) {
        await new Promise((r) => setTimeout(r, 200 - elapsed));
      }

      setDepartments(pagedRes.items);
      setFilteredAllDepartments(filteredAllRes.items);
      setAllDepartments(unfilteredAllRes ? unfilteredAllRes.items : filteredAllRes.items);
      setMeta({
        total: pagedRes.total,
        activeCount: pagedRes.activeCount,
        rootCount: pagedRes.rootCount,
        subCount: pagedRes.subCount,
      });
    } catch (err: any) {
      setError(err.message || 'Failed to load departments');
    } finally {
      setIsLoading(false);
    }
  }, [filters, page, pageSize]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const departmentTree: DepartmentNode[] = useMemo(
    () => buildDepartmentTreeFromItems(filteredAllDepartments),
    [filteredAllDepartments]
  );

  const selectedDepartment: DepartmentItem | null = useMemo(() => {
    if (!selectedDepartmentId) return null;
    return (
      allDepartments.find((d) => d.id === selectedDepartmentId) ||
      filteredAllDepartments.find((d) => d.id === selectedDepartmentId) ||
      departments.find((d) => d.id === selectedDepartmentId) ||
      null
    );
  }, [selectedDepartmentId, allDepartments, filteredAllDepartments, departments]);

  const selectDepartment = useCallback((id: string | null) => {
    setSelectedDepartmentId(id);
  }, []);

  return {
    departments,
    allDepartments,
    filteredAllDepartments,
    departmentTree,
    organizations,
    isLoadingOrganizations,
    meta,
    page,
    setPage,
    pageSize,
    setPageSize: (size: number) => {
      setPageSize(size);
      setPage(1);
    },
    selectedDepartmentId,
    selectedDepartment,
    selectDepartment,
    filters,
    setFilters,
    isLoading,
    error,
    refresh: loadData,
  };
}

export function useDepartmentMutations() {
  const [isMutating, setIsMutating] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const create = async (data: CreateDepartmentInput) => {
    setIsMutating(true);
    setMutationError(null);
    try {
      return await apiCreateDepartment(data);
    } catch (err: any) {
      setMutationError(err.message);
      throw err;
    } finally {
      setIsMutating(false);
    }
  };

  const update = async (id: string, data: UpdateDepartmentInput) => {
    setIsMutating(true);
    setMutationError(null);
    try {
      return await apiUpdateDepartment(id, data);
    } catch (err: any) {
      setMutationError(err.message);
      throw err;
    } finally {
      setIsMutating(false);
    }
  };

  const deactivate = async (id: string, reason?: string) => {
    setIsMutating(true);
    setMutationError(null);
    try {
      return await apiDeactivateDepartment(id, reason);
    } catch (err: any) {
      setMutationError(err.message);
      throw err;
    } finally {
      setIsMutating(false);
    }
  };

  const reactivate = async (id: string) => {
    setIsMutating(true);
    setMutationError(null);
    try {
      return await apiReactivateDepartment(id);
    } catch (err: any) {
      setMutationError(err.message);
      throw err;
    } finally {
      setIsMutating(false);
    }
  };

  return {
    create,
    update,
    deactivate,
    reactivate,
    isMutating,
    mutationError,
  };
}

export default useDepartments;
