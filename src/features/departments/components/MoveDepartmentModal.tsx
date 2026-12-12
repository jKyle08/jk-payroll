// ==============================================================================
// JK-PAYROLL: CONTROLLED MOVE DEPARTMENT MODAL
// Reparents a department within the same organization, strictly excluding itself
// and all descendants to prevent circular hierarchy assignments.
// Design System: Balanced Glossy Graphite
// File: src/features/departments/components/MoveDepartmentModal.tsx
// ==============================================================================

import React, { useState, useEffect, useMemo } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { DepartmentItem } from '../types.js';
import {
  getDescendantDepartmentIds,
  hasActiveDepartmentLineage,
} from '../services/department.client.js';
import {
  Modal,
  Button,
  Alert,
  FormField,
  SearchableSelect,
  type SearchableOption,
} from '../../../client/components/ui/index.js';

export interface MoveDepartmentModalProps {
  isOpen: boolean;
  department: DepartmentItem | null;
  allDepartments: DepartmentItem[];
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirmMove: (departmentId: string, newParentDepartmentId: string | null) => Promise<void>;
}

const ROOT_VALUE = '__ROOT__';

export const MoveDepartmentModal: React.FC<MoveDepartmentModalProps> = ({
  isOpen,
  department,
  allDepartments,
  isSubmitting = false,
  onClose,
  onConfirmMove,
}) => {
  const [selectedParent, setSelectedParent] = useState<string>(ROOT_VALUE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && department) {
      setSelectedParent(department.parentDepartmentId || ROOT_VALUE);
      setError(null);
    }
  }, [isOpen, department]);

  const eligibleParentOptions: SearchableOption[] = useMemo(() => {
    if (!department) return [];
    const descendantIds = getDescendantDepartmentIds(allDepartments, department.id);

    const eligible = allDepartments
      .filter(
        (d) =>
          d.organizationId === department.organizationId &&
          hasActiveDepartmentLineage(allDepartments, d.id) &&
          d.id !== department.id &&
          !descendantIds.has(d.id)
      )
      .sort((a, b) => a.treePath.localeCompare(b.treePath));

    return [
      {
        value: ROOT_VALUE,
        label: 'None — Top-Level Head Department (Depth 0)',
        sublabel: 'Root level',
        avatarText: '0',
        avatarColor: 'bg-[#0F172A]',
      },
      ...eligible.map((d) => ({
        value: d.id,
        label: `${d.name} (${d.code})`,
        sublabel: `Depth ${d.depth} • ${d.treePath}`,
        avatarText: `D${d.depth}`,
        avatarColor: 'bg-slate-600',
      })),
    ];
  }, [department, allDepartments]);

  const currentParentValue = department?.parentDepartmentId || ROOT_VALUE;
  const hasChanged = selectedParent !== currentParentValue;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!department || !hasChanged) return;
    setError(null);
    try {
      const nextParentId = selectedParent === ROOT_VALUE ? null : selectedParent;
      await onConfirmMove(department.id, nextParentId);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to move department');
    }
  };

  if (!department) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Move Department"
      description={`Reassign the parent branch for ${department.name} (${department.code}) within ${department.organizationName}.`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <Alert variant="destructive" onDismiss={() => setError(null)}>
            {error}
          </Alert>
        )}

        <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#141924] border border-[#E5E7EB] dark:border-white/10 text-xs space-y-1">
          <div className="text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8]">
            Current Tree Path
          </div>
          <div className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
            {department.treePath}
          </div>
        </div>

        <FormField
          label="New Parent Department"
          description="Only eligible departments in the same organization are listed. Descendants are excluded to prevent hierarchy cycles."
        >
          <SearchableSelect
            value={selectedParent}
            onChange={setSelectedParent}
            searchPlaceholder="Search eligible parent departments..."
            options={eligibleParentOptions}
          />
        </FormField>

        <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={!hasChanged || isSubmitting}
            isLoading={isSubmitting}
            leftIcon={<ArrowRightLeft className="w-4 h-4" />}
          >
            Move Department
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default MoveDepartmentModal;
