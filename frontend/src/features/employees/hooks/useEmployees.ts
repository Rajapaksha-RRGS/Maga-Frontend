/**
 * useEmployees.ts
 *
 * State management hook for the employees feature.
 * Handles: fetching, search, filtering (business partner, trade group),
 * CRUD operations. All business logic lives here, not in the page.
 */
import { useState, useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Employee, EmployeeFormData } from '../services/employeeService';
import * as employeeService from '../services/employeeService';
import { getCurrentTenantId } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';
import { downloadImportErrorReportExcel } from '../../../utils/importErrorReport';

export const EMPLOYEES_STALE_TIME_MS = 3 * 60 * 1000; // 3m: avoid refetching on page navigation

export const siteEmployeeKeys = {
  all: ['site-employees'] as const,
  list: (tenantId: string) => ['site-employees', tenantId] as const,
};

interface UseEmployeesReturn {
  employees: Employee[];
  filteredEmployees: Employee[];
  isLoading: boolean;
  error: string | null;
  search: string;
  setSearch: (v: string) => void;
  businessPartnerFilter: string;
  setBusinessPartnerFilter: (v: string) => void;
  tradeGroupFilter: string;
  setTradeGroupFilter: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  clearFilters: () => void;
  businessPartners: string[];
  tradeGroups: string[];
  batchEnrollEmployees: (items: any[]) => Promise<any>;
  addEmployee: (data: EmployeeFormData) => Promise<void>;
  updateEmployee: (id: string, data: Partial<EmployeeFormData>) => Promise<void>;
  activateEmployee: (id: string) => Promise<void>;
  deactivateEmployee: (id: string) => Promise<void>;
  resignEmployee: (id: string, payload: employeeService.ResignEmployeePayload) => Promise<employeeService.ResignEmployeeResult>;
  toggleStatus: (id: string, currentStatus: 'active' | 'inactive') => Promise<void>;
  deleteEmployee: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useEmployees(): UseEmployeesReturn {
  const queryClient = useQueryClient();
  const tenantId = getCurrentTenantId() || 'default';
  const listQueryKey = useMemo(() => siteEmployeeKeys.list(tenantId), [tenantId]);

  const {
    data: employees = [],
    isLoading,
    error: queryError,
    refetch,
  } = useQuery<Employee[]>({
    queryKey: listQueryKey,
    queryFn: () => employeeService.getAll(undefined, true),
    staleTime: EMPLOYEES_STALE_TIME_MS,
    gcTime: 15 * 60 * 1000,
  });

  const error = queryError
    ? queryError instanceof Error
      ? queryError.message
      : 'Failed to load employees from backend'
    : null;

  const [search, setSearch] = useState('');
  const [businessPartnerFilter, setBusinessPartnerFilter] = useState('');
  const [tradeGroupFilter, setTradeGroupFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Derived unique filter lists directly from backend employees
  const businessPartners = useMemo(() => {
    return employeeService.getBusinessPartners(employees);
  }, [employees]);

  const tradeGroups = useMemo(() => {
    return employeeService.getTradeGroups(employees);
  }, [employees]);

  // Filter + search
  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        (e.callingName && e.callingName.toLowerCase().includes(q)) ||
        (e.fullName && e.fullName.toLowerCase().includes(q)) ||
        (e.employeeCode && e.employeeCode.toLowerCase().includes(q)) ||
        (e.id && e.id.toLowerCase().includes(q)) ||
        (e.tradeGroup && e.tradeGroup.toLowerCase().includes(q)) ||
        (e.nicNo && e.nicNo.toLowerCase().includes(q)) ||
        (e.businessPartner && e.businessPartner.toLowerCase().includes(q)) ||
        (e.businessPartnerCode && e.businessPartnerCode.toLowerCase().includes(q));

      const matchesBP =
        !businessPartnerFilter ||
        e.businessPartner.toLowerCase() === businessPartnerFilter.toLowerCase() ||
        (e.businessPartnerCode && e.businessPartnerCode.toLowerCase() === businessPartnerFilter.toLowerCase());
      const matchesTG = !tradeGroupFilter || e.tradeGroup.toLowerCase() === tradeGroupFilter.toLowerCase();
      const matchesStatus = !statusFilter || e.status === statusFilter;

      return matchesSearch && matchesBP && matchesTG && matchesStatus;
    });
  }, [employees, search, businessPartnerFilter, tradeGroupFilter, statusFilter]);

  const clearFilters = useCallback(() => {
    setSearch('');
    setBusinessPartnerFilter('');
    setTradeGroupFilter('');
    setStatusFilter('');
  }, []);

  const batchEnrollEmployees = async (items: any[]) => {
    try {
      const result = await employeeService.batchEnroll(items);
      if (result.committed === false || result.failedCount > 0) {
        const downloaded = await downloadImportErrorReportExcel({
          entityName: 'site_employee_enroll',
          errors: result.errors,
        });
        toast.error(
          `${result.error || `Import rejected: ${result.failedCount} error(s) found. No employees were enrolled.`}${
            downloaded ? ` Error report downloaded: ${downloaded}` : ''
          }`,
          { title: 'Import Rejected (0 Enrolled)' }
        );
        return result;
      }
      await queryClient.invalidateQueries({ queryKey: listQueryKey });
      toast.success(`Enrolled ${result.enrolledCount ?? items.length} employee(s).`, { title: 'Enrolled' });
      return result;
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to enroll employees'));
      throw err;
    }
  };

  const applyUpdatedEmployee = useCallback(
    (updated: Employee) => {
      queryClient.setQueryData<Employee[]>(listQueryKey, (prev = []) =>
        prev.map((e) => (e.id === updated.id ? updated : e))
      );
    },
    [queryClient, listQueryKey]
  );

  const addEmployee = async (data: EmployeeFormData) => {
    try {
      const created = await employeeService.create(data);
      queryClient.setQueryData<Employee[]>(listQueryKey, (prev = []) =>
        [...prev, created].sort((a, b) =>
          (a.employeeCode || a.id).localeCompare(b.employeeCode || b.id)
        )
      );
      toast.success(`Employee ${data.callingName || data.fullName} added.`, { title: 'Saved' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add employee'));
      throw err;
    }
  };

  const updateEmployee = async (id: string, data: Partial<EmployeeFormData>) => {
    try {
      const updated = await employeeService.update(id, data);
      applyUpdatedEmployee(updated);
      toast.success('Employee updated.', { title: 'Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update employee'));
      throw err;
    }
  };

  const activateEmployee = async (id: string) => {
    try {
      const updated = await employeeService.activate(id);
      applyUpdatedEmployee(updated);
      toast.success('Employee activated.', { title: 'Activated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to activate employee'));
      throw err;
    }
  };

  const deactivateEmployee = async (id: string) => {
    try {
      const updated = await employeeService.deactivate(id);
      applyUpdatedEmployee(updated);
      toast.info('Employee deactivated.', { title: 'Deactivated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to deactivate employee'));
      throw err;
    }
  };

  const resignEmployee = async (id: string, payload: employeeService.ResignEmployeePayload) => {
    try {
      const result = await employeeService.resignEmployee(id, payload);
      applyUpdatedEmployee(result.employee);
      // Keep Head Office global employee pool & pending transfer caches in sync after a site
      // resignation so re-registering the resigned NIC in Super Admin never hits a stale cache.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['sa-corporate-employees'] }),
        queryClient.invalidateQueries({ queryKey: ['sa-corporate-employees-pending'] }),
        queryClient.invalidateQueries({ queryKey: ['corporate-transfers-pending'] }),
      ]);
      const warnTotal =
        (result.warnings?.futureAssignments || 0) +
        (result.warnings?.futureOperatorAssignments || 0) +
        (result.warnings?.futureTimeEntries || 0);
      if (warnTotal > 0) {
        toast.warning(
          `${result.message} Note: ${warnTotal} record(s) exist after ${payload.lastWorkingDate}.`,
          { title: 'Employee Resigned' }
        );
      } else {
        toast.success(result.message, { title: 'Employee Resigned' });
      }
      return result;
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to resign employee'));
      throw err;
    }
  };

  const toggleStatus = async (id: string, currentStatus: 'active' | 'inactive') => {
    const nextStatus = currentStatus === 'active' ? 'inactive' : 'active';
    try {
      const updated = await employeeService.updateStatus(id, nextStatus);
      applyUpdatedEmployee(updated);
      toast.success(`Employee marked ${nextStatus}.`, { title: 'Status Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update employee status'));
      throw err;
    }
  };

  const deleteEmployee = async (id: string) => {
    try {
      const result = await employeeService.deleteEmployee(id);
      queryClient.setQueryData<Employee[]>(listQueryKey, (prev = []) =>
        prev.filter((e) => e.id !== id)
      );
      toast.success(result.message || 'Temporary employee deleted.', { title: 'Deleted' });
    } catch (err: any) {
      if (err?.code === 'HAS_TIME_ENTRIES' || err?.status === 409) {
        toast.warning(getErrorMessage(err, 'Cannot delete employee with time entries.'), {
          title: 'Cannot Delete',
        });
      } else {
        toast.error(getErrorMessage(err, 'Failed to delete employee'));
      }
      throw err;
    }
  };

  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return {
    employees,
    filteredEmployees,
    isLoading,
    error,
    search,
    setSearch,
    businessPartnerFilter,
    setBusinessPartnerFilter,
    tradeGroupFilter,
    setTradeGroupFilter,
    statusFilter,
    setStatusFilter,
    clearFilters,
    businessPartners,
    tradeGroups,
    batchEnrollEmployees,
    addEmployee,
    updateEmployee,
    activateEmployee,
    deactivateEmployee,
    resignEmployee,
    toggleStatus,
    deleteEmployee,
    refresh,
  };
}

