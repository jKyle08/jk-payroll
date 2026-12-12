// ==============================================================================
// JK-PAYROLL: DEPARTMENT FORM PAGE COMPONENT
// Page-Driven CRUD Form for Creating and Editing Departments
// Aligned with RoleFormPage & OrganizationFormPage (Balanced Glossy Graphite)
// File: src/features/departments/components/DepartmentFormPage.tsx
// ==============================================================================

import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  ArrowLeft,
  Check,
  GitBranch,
  UserCheck,
} from 'lucide-react';
import {
  SearchableSelect,
  type SearchableOption,
} from '../../../client/components/ui/SearchableSelect.js';
import {
  Button,
  Input,
  Textarea,
  Checkbox,
  Alert,
  FormField,
} from '../../../client/components/ui/index.js';
import {
  DepartmentItem,
  DepartmentOrganizationOption,
  DepartmentLeadOption,
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from '../types.js';
import {
  fetchDepartmentOrganizations,
  fetchDepartmentLeadOptions,
  getDescendantDepartmentIds,
  hasActiveDepartmentLineage,
} from '../services/department.client.js';
import { useAuth } from '../../auth/hooks/use-auth.js';

export interface DepartmentFormPageProps {
  mode: 'create' | 'edit';
  initialData?: DepartmentItem | null;
  defaultParentId?: string | null;
  organizations?: DepartmentOrganizationOption[];
  /** Complete unpaginated list of departments for parent selection & cycle prevention */
  parentDepartmentOptions?: DepartmentItem[];
  leadUserOptions?: DepartmentLeadOption[];
  isSuperAdmin?: boolean;
  onCreate?: (data: CreateDepartmentInput) => Promise<void>;
  onUpdate?: (id: string, data: UpdateDepartmentInput) => Promise<void>;
  /** Backward-compatible fallback handler */
  onSave?: (data: CreateDepartmentInput | UpdateDepartmentInput) => Promise<void>;
  onCancel: () => void;
}

const ROOT_PARENT_VALUE = '__ROOT__';
const UNASSIGNED_LEAD_VALUE = '__UNASSIGNED__';
const CODE_PATTERN = /^[A-Za-z0-9_-]+$/;

interface FieldErrors {
  organizationId?: string;
  code?: string;
  name?: string;
  description?: string;
  parentDepartmentId?: string;
}

export const DepartmentFormPage: React.FC<DepartmentFormPageProps> = ({
  mode,
  initialData,
  defaultParentId,
  organizations: propOrganizations,
  parentDepartmentOptions = [],
  leadUserOptions: propLeadUsers,
  isSuperAdmin: propIsSuperAdmin,
  onCreate,
  onUpdate,
  onSave,
  onCancel,
}) => {
  const { user } = useAuth();
  const isSuperAdmin =
    propIsSuperAdmin !== undefined
      ? propIsSuperAdmin
      : Boolean(user?.isSuperAdmin);
  const isEditMode = mode === 'edit';
  const userOrgId = user?.organizationId || user?.tenantId || '';

  // Live organizations (populated from parent or fetched when mounted standalone)
  const [orgList, setOrgList] = useState<DepartmentOrganizationOption[]>(
    propOrganizations && propOrganizations.length > 0 ? propOrganizations : []
  );
  const [isLoadingOrgs, setIsLoadingOrgs] = useState(false);

  useEffect(() => {
    if (propOrganizations && propOrganizations.length > 0) {
      setOrgList(propOrganizations);
      return;
    }
    let mounted = true;
    setIsLoadingOrgs(true);
    fetchDepartmentOrganizations()
      .then((list) => {
        if (mounted) setOrgList(list);
      })
      .catch(() => {
        if (mounted) setOrgList([]);
      })
      .finally(() => {
        if (mounted) setIsLoadingOrgs(false);
      });
    return () => {
      mounted = false;
    };
  }, [propOrganizations]);

  // Resolve initial organizationId without hardcoded IDs
  const defaultParentRecord = useMemo(
    () =>
      defaultParentId
        ? parentDepartmentOptions.find((d) => d.id === defaultParentId)
        : undefined,
    [defaultParentId, parentDepartmentOptions]
  );

  const initialOrgId =
    initialData?.organizationId ||
    defaultParentRecord?.organizationId ||
    (!isSuperAdmin ? userOrgId : orgList[0]?.id || userOrgId || '');

  const [organizationId, setOrganizationId] = useState<string>(initialOrgId);
  const [parentDepartmentId, setParentDepartmentId] = useState<string>(
    initialData?.parentDepartmentId || defaultParentId || ROOT_PARENT_VALUE
  );
  const [code, setCode] = useState(initialData?.code || '');
  const [name, setName] = useState(initialData?.name || '');
  const [description, setDescription] = useState(initialData?.description || '');
  const [headUserId, setHeadUserId] = useState<string>(
    initialData?.headUserId || UNASSIGNED_LEAD_VALUE
  );
  const [isActive, setIsActive] = useState<boolean>(
    initialData ? initialData.isActive : true
  );

  // Sync organizationId once live orgList finishes loading (create mode only)
  useEffect(() => {
    if (!isEditMode && !organizationId && orgList.length > 0) {
      setOrganizationId(isSuperAdmin ? orgList[0].id : userOrgId || orgList[0].id);
    }
  }, [isEditMode, organizationId, orgList, isSuperAdmin, userOrgId]);

  // Live department lead options scoped to selected organization
  const [leadUsers, setLeadUsers] = useState<DepartmentLeadOption[]>(
    propLeadUsers && propLeadUsers.length > 0 ? propLeadUsers : []
  );
  const [isLoadingLeads, setIsLoadingLeads] = useState(false);

  useEffect(() => {
    if (propLeadUsers && propLeadUsers.length > 0) {
      setLeadUsers(propLeadUsers);
      return;
    }
    if (!organizationId) {
      setLeadUsers([]);
      return;
    }
    let mounted = true;
    setIsLoadingLeads(true);
    fetchDepartmentLeadOptions(organizationId)
      .then((list) => {
        if (mounted) setLeadUsers(list);
      })
      .catch(() => {
        if (mounted) setLeadUsers([]);
      })
      .finally(() => {
        if (mounted) setIsLoadingLeads(false);
      });
    return () => {
      mounted = false;
    };
  }, [propLeadUsers, organizationId]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);

  // Compute excluded IDs (self + all descendants) to prevent circular hierarchy
  const excludedParentIds = useMemo(() => {
    if (!isEditMode || !initialData?.id) return new Set<string>();
    const descendants = getDescendantDepartmentIds(
      parentDepartmentOptions,
      initialData.id
    );
    descendants.add(initialData.id);
    return descendants;
  }, [isEditMode, initialData?.id, parentDepartmentOptions]);

  // Eligible parent departments within selected organization (F-05: complete active lineage required; preserve current parent if already inactive)
  const eligibleParentOptions: SearchableOption[] = useMemo(() => {
    const filtered = parentDepartmentOptions
      .filter(
        (d) =>
          (d.organizationId === organizationId ||
            (d as any).tenantId === organizationId) &&
          !excludedParentIds.has(d.id) &&
          (hasActiveDepartmentLineage(parentDepartmentOptions, d.id) ||
            (isEditMode && d.id === initialData?.parentDepartmentId))
      )
      .sort((a, b) => a.treePath.localeCompare(b.treePath));

    return [
      {
        value: ROOT_PARENT_VALUE,
        label: 'None — Top-Level Head Department (Depth 0)',
        sublabel: 'Root level',
        avatarText: '0',
        avatarColor: 'bg-[#0F172A]',
      },
      ...filtered.map((parent) => ({
        value: parent.id,
        label: parent.isActive === false ? `${parent.name} (${parent.code}) — Inactive` : `${parent.name} (${parent.code})`,
        sublabel: `Depth ${parent.depth} • ${parent.treePath}`,
        avatarText: `D${parent.depth}`,
        avatarColor: parent.isActive === false ? 'bg-slate-400' : 'bg-slate-600',
      })),
    ];
  }, [parentDepartmentOptions, organizationId, excludedParentIds, isEditMode, initialData?.parentDepartmentId]);

  const orgSelectOptions: SearchableOption[] = useMemo(() => {
    const options = orgList.map((org) => ({
      value: org.id,
      label: `${org.name} (${org.code})`,
      sublabel: org.code,
      avatarText: String(org.name || '?').slice(0, 2).toUpperCase(),
      avatarColor: 'bg-[#0F172A]',
    }));
    // Ensure currently edited organization appears even if orgList is still loading
    if (
      initialData?.organizationId &&
      !options.some((o) => o.value === initialData.organizationId)
    ) {
      options.unshift({
        value: initialData.organizationId,
        label: `${initialData.organizationName} (${initialData.organizationCode})`,
        sublabel: initialData.organizationCode,
        avatarText: String(initialData.organizationName || '?')
          .slice(0, 2)
          .toUpperCase(),
        avatarColor: 'bg-[#0F172A]',
      });
    }
    return options;
  }, [orgList, initialData]);

  const leadSelectOptions: SearchableOption[] = useMemo(() => {
    const options: SearchableOption[] = [
      {
        value: UNASSIGNED_LEAD_VALUE,
        label: isLoadingLeads
          ? 'Loading organization users...'
          : 'Unassigned (No lead appointed)',
        sublabel: 'Optional',
        avatarText: '—',
        avatarColor: 'bg-slate-400',
      },
      ...leadUsers.map((u) => ({
        value: u.id,
        label: u.fullName,
        sublabel: u.email,
        avatarText: String(u.fullName || 'U').slice(0, 2).toUpperCase(),
        avatarColor: 'bg-[#0F172A]',
      })),
    ];

    // Preserve currently assigned lead in edit mode while user list loads
    if (
      initialData?.headUserId &&
      initialData.headUserName &&
      !options.some((o) => o.value === initialData.headUserId)
    ) {
      options.push({
        value: initialData.headUserId,
        label: initialData.headUserName,
        sublabel: initialData.headUserEmail || '',
        avatarText: initialData.headUserName.slice(0, 2).toUpperCase(),
        avatarColor: 'bg-[#0F172A]',
      });
    }

    return options;
  }, [leadUsers, isLoadingLeads, initialData]);

  const validateForm = (): FieldErrors => {
    const errs: FieldErrors = {};
    const trimmedCode = code.trim().toUpperCase();
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();

    if (!isEditMode && !organizationId) {
      errs.organizationId = 'Organization scope is required';
    }

    if (!isEditMode) {
      if (!trimmedCode) {
        errs.code = 'Department code is required';
      } else if (trimmedCode.length < 2) {
        errs.code = 'Department code must be at least 2 characters';
      } else if (trimmedCode.length > 64) {
        errs.code = 'Department code cannot exceed 64 characters';
      } else if (!CODE_PATTERN.test(trimmedCode)) {
        errs.code =
          'Department code may only contain letters, numbers, hyphens, and underscores';
      }
    }

    if (!trimmedName) {
      errs.name = 'Department name is required';
    } else if (trimmedName.length < 2) {
      errs.name = 'Department name must be at least 2 characters';
    } else if (trimmedName.length > 128) {
      errs.name = 'Department name cannot exceed 128 characters';
    }

    if (trimmedDesc.length > 1000) {
      errs.description = 'Description cannot exceed 1000 characters';
    }

    if (
      isEditMode &&
      parentDepartmentId !== ROOT_PARENT_VALUE &&
      excludedParentIds.has(parentDepartmentId)
    ) {
      errs.parentDepartmentId =
        'Cannot assign this department or one of its descendants as parent';
    }

    return errs;
  };

  const handleReset = () => {
    setFieldErrors({});
    setServerError(null);
    if (isEditMode && initialData) {
      setOrganizationId(initialData.organizationId);
      setParentDepartmentId(initialData.parentDepartmentId || ROOT_PARENT_VALUE);
      setCode(initialData.code);
      setName(initialData.name);
      setDescription(initialData.description || '');
      setHeadUserId(initialData.headUserId || UNASSIGNED_LEAD_VALUE);
      setIsActive(initialData.isActive);
    } else {
      setOrganizationId(initialOrgId);
      setParentDepartmentId(defaultParentId || ROOT_PARENT_VALUE);
      setCode('');
      setName('');
      setDescription('');
      setHeadUserId(UNASSIGNED_LEAD_VALUE);
      setIsActive(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setServerError(null);
    const errs = validateForm();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const resolvedParentId =
      parentDepartmentId === ROOT_PARENT_VALUE ? null : parentDepartmentId;
    const resolvedHeadUserId =
      headUserId === UNASSIGNED_LEAD_VALUE ? null : headUserId;

    setIsSubmitting(true);
    try {
      if (isEditMode && initialData) {
        const updatePayload: UpdateDepartmentInput = {
          parentDepartmentId: resolvedParentId,
          name: name.trim(),
          description: description.trim() || undefined,
          headUserId: resolvedHeadUserId,
        };
        if (onUpdate) {
          await onUpdate(initialData.id, updatePayload);
        } else if (onSave) {
          await onSave(updatePayload);
        }
      } else {
        const createPayload: CreateDepartmentInput = {
          organizationId,
          parentDepartmentId: resolvedParentId,
          code: code.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim() || undefined,
          headUserId: resolvedHeadUserId,
          isActive,
        };
        if (onCreate) {
          await onCreate(createPayload);
        } else if (onSave) {
          await onSave(createPayload);
        }
      }
    } catch (err: any) {
      setServerError(err.message || 'Failed to save department');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-12 text-[#111827] dark:text-[#F8FAFC] font-sans">
      {/* Top Breadcrumb & Header (aligned with RoleFormPage & OrganizationFormPage) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E5E7EB] dark:border-white/10">
        <div>
          <div className="flex items-center space-x-2 mb-1.5 text-xs">
            <button
              type="button"
              onClick={onCancel}
              className="font-semibold text-[#6B7280] dark:text-[#64748B] hover:underline cursor-pointer"
            >
              Administration
            </button>
            <span className="text-[#E5E7EB] dark:text-white/10">/</span>
            <button
              type="button"
              onClick={onCancel}
              className="font-semibold text-[#6B7280] dark:text-[#64748B] hover:underline cursor-pointer"
            >
              Department Directory
            </button>
            <span className="text-[#E5E7EB] dark:text-white/10">/</span>
            <span className="font-semibold text-[#111827] dark:text-[#CBD5E1]">
              {isEditMode ? `Edit ${initialData?.code || 'Department'}` : 'New Department'}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-[#111827] dark:text-[#F8FAFC] flex items-center gap-2.5 tracking-tight">
            <Building2 className="w-6 h-6 text-[#0F172A] dark:text-[#F8FAFC]" />
            <span>{isEditMode ? 'Edit Department' : 'New Department'}</span>
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
            Define organizational hierarchy, parent placement, department leadership, and operational status.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={onCancel}
          leftIcon={<ArrowLeft className="w-4 h-4" />}
          className="self-start sm:self-auto"
        >
          Back to Directory
        </Button>
      </div>

      {/* Server Error Alert */}
      {serverError && (
        <Alert variant="destructive" onDismiss={() => setServerError(null)}>
          {serverError}
        </Alert>
      )}

      {/* Main Form Card */}
      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <div className="bg-white dark:bg-[#181D2A] rounded-2xl p-6 sm:p-8 border border-[#E5E7EB] dark:border-white/10 shadow-xs dark:shadow-[0_4px_20px_-2px_rgba(0,0,0,0.5)] space-y-6 relative overflow-hidden before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/20 before:to-transparent">
          {/* Section 1: Organizational Hierarchy & Placement */}
          <div className="space-y-5">
            <div className="flex items-center space-x-3 pb-3 border-b border-slate-100 dark:border-white/10">
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#121620] text-[#0F172A] dark:text-[#CBD5E1] border border-transparent dark:border-white/10 flex items-center justify-center">
                <GitBranch className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Organizational Hierarchy &amp; Placement
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Assign organization scope and parent reporting branch
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Organization Scope */}
              <FormField
                label="Organization Scope"
                required
                error={fieldErrors.organizationId}
                description={
                  isEditMode
                    ? 'Organization scope cannot be changed after creation.'
                    : isLoadingOrgs
                      ? 'Loading authorized organizations...'
                      : 'Select the owning organization for this department.'
                }
              >
                <SearchableSelect
                  value={organizationId}
                  onChange={(v) => {
                    setOrganizationId(v);
                    setParentDepartmentId(ROOT_PARENT_VALUE);
                    setHeadUserId(UNASSIGNED_LEAD_VALUE);
                    setFieldErrors((prev) => ({ ...prev, organizationId: undefined }));
                  }}
                  disabled={!isSuperAdmin || isEditMode || isLoadingOrgs}
                  searchPlaceholder="Search organizations by name or code..."
                  options={orgSelectOptions}
                />
              </FormField>

              {/* Parent Department */}
              <FormField
                label="Parent Department (Optional)"
                error={fieldErrors.parentDepartmentId}
                description="Leave as Top-Level Head Department (Depth 0) or choose an eligible parent in this organization."
              >
                <SearchableSelect
                  value={parentDepartmentId}
                  onChange={(v) => {
                    setParentDepartmentId(v);
                    setFieldErrors((prev) => ({
                      ...prev,
                      parentDepartmentId: undefined,
                    }));
                  }}
                  disabled={!organizationId}
                  searchPlaceholder="Search parent departments..."
                  options={eligibleParentOptions}
                />
              </FormField>
            </div>
          </div>

          {/* Section 2: Department Identification & Leadership */}
          <div className="space-y-5 pt-6 border-t border-slate-100 dark:border-white/10">
            <div className="flex items-center space-x-3 pb-3 border-b border-slate-100 dark:border-white/10">
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#121620] text-[#0F172A] dark:text-[#CBD5E1] border border-transparent dark:border-white/10 flex items-center justify-center">
                <UserCheck className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                  Department Identification &amp; Leadership
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Configure unique code, display name, department head, and operational status
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Department Code */}
              <FormField
                label="Department Code"
                required
                error={fieldErrors.code}
                description={
                  isEditMode
                    ? 'Department code is locked after creation to preserve tree paths.'
                    : '2–64 characters: letters, numbers, hyphens (-), or underscores (_).'
                }
              >
                <Input
                  type="text"
                  required
                  minLength={2}
                  maxLength={64}
                  disabled={isEditMode}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase());
                    if (fieldErrors.code) {
                      setFieldErrors((prev) => ({ ...prev, code: undefined }));
                    }
                  }}
                  placeholder="e.g. OPG, OPG-ITD, HR_OPS"
                  isMonospace
                  className="uppercase"
                />
              </FormField>

              {/* Department Name */}
              <FormField
                label="Department Name"
                required
                error={fieldErrors.name}
                description="2–128 characters. Shown across directory views and user profiles."
              >
                <Input
                  type="text"
                  required
                  minLength={2}
                  maxLength={128}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (fieldErrors.name) {
                      setFieldErrors((prev) => ({ ...prev, name: undefined }));
                    }
                  }}
                  placeholder="e.g. Information Technology Division"
                />
              </FormField>

              {/* Department Head / Lead */}
              <FormField
                label="Department Head / Lead"
                description={
                  isLoadingLeads
                    ? 'Loading authorized users for this organization...'
                    : 'Optional lead user from the selected organization.'
                }
              >
                <SearchableSelect
                  value={headUserId}
                  onChange={(v) => setHeadUserId(v)}
                  disabled={!organizationId || isLoadingLeads}
                  searchPlaceholder="Search users by name or email..."
                  options={leadSelectOptions}
                />
              </FormField>

              {/* Operational Status */}
              <div className="flex items-center pt-5">
                <div className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-[#141924]">
                  {isEditMode ? (
                    <div className="text-xs text-[#475569] dark:text-[#94A3B8]">
                      <span className="font-semibold text-[#111827] dark:text-[#F8FAFC]">
                        Status: {isActive ? 'Active' : 'Inactive'}
                      </span>
                      <p className="text-[11px] mt-0.5">
                        Use Deactivate or Reactivate from the Department Directory to change lifecycle status.
                      </p>
                    </div>
                  ) : (
                    <Checkbox
                      id="dept-active-toggle"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      label="Department is active and operational"
                    />
                  )}
                </div>
              </div>

              {/* Description */}
              <div className="md:col-span-2">
                <FormField
                  label="Description & Operational Scope"
                  error={fieldErrors.description}
                  description={`Optional summary of responsibilities and jurisdiction (${description.length}/1000).`}
                >
                  <Textarea
                    rows={3}
                    maxLength={1000}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      if (fieldErrors.description) {
                        setFieldErrors((prev) => ({
                          ...prev,
                          description: undefined,
                        }));
                      }
                    }}
                    placeholder="Describe the department's primary responsibilities, functional jurisdiction, and organizational objectives..."
                  />
                </FormField>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Action Bar (aligned with RoleFormPage) */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E7EB] dark:border-white/10">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            onClick={handleReset}
            disabled={isSubmitting}
          >
            Reset
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={isSubmitting}
            isLoading={isSubmitting}
            leftIcon={<Check className="w-4 h-4" />}
          >
            {isEditMode ? 'Save Changes' : 'Create Department'}
          </Button>
        </div>
      </form>
    </div>
  );
};

export default DepartmentFormPage;
