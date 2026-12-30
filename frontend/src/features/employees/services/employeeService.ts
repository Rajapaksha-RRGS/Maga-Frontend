/**
 * employeeService.ts
 *
 * Real API service for employee CRUD connected to backend PostgreSQL,
 * with fallback to in-memory mock data when backend is offline.
 *
 * Backend endpoints:
 *   GET    /api/employees          → getAll()
 *   GET    /api/employees/:id      → getById(id)
 *   POST   /api/employees          → create(data)
 *   PUT    /api/employees/:id      → update(id, data)
 *   PATCH  /api/employees/:id/status → deactivate(id)
 *   DELETE /api/employees/:id      → deleteEmployee(id)
 *
 * Field mapping note:
 *   Backend returns `businessPartner: { id, name, ... }` (Prisma include).
 *   Frontend Employee interface uses `businessPartner: string` (the name).
 *   The `mapEmployee()` helper handles this flattening.
 */

export interface Employee {
  id: string;
  employeeCode?: string;
  callingName: string;
  fullName: string;
  businessPartner: string;
  businessPartnerId?: string;
  businessPartnerCode?: string;
  businessPartnerStatus?: string;
  tradeGroup: string;
  tradeGroupId?: string;
  nicNo: string;
  dailyRate?: number;
  hasSpecialRate?: boolean;
  epfNo?: string;
  isOperator?: boolean;
  licenseNo?: string;
  employeeType?: string;
  skillLevel?: string;
  documentUrl?: string | null;
  isDirectRegistered?: boolean;
  hoEmailSentAt?: string | null;
  registeredAt?: string | null;
  status: 'active' | 'inactive' | 'resigned' | 'pending_approval' | 'pending_transfer' | 'rejected' | string;
  resignedAt?: string | null;
  lastWorkingDate?: string | null;
  resignationReason?: string | null;
  resignationRemarks?: string | null;
  corporateStatus?: string;
  isApproved?: boolean;
  isPendingTransfer?: boolean;
  isPayable?: boolean;
  payrollStatus?: 'PAYABLE' | 'HOLD_PENDING_HO_APPROVAL' | 'HOLD_PENDING_TRANSFER' | string;
  lockReason?: string | null;
}

export interface EmployeeFormData {
  employeeCode?: string;
  callingName?: string;
  fullName?: string;
  businessPartnerId?: string;
  businessPartner?: string;
  businessPartnerBrNumber?: string;
  businessPartnerNicNo?: string;
  businessPartnerDocumentUrl?: string;
  tradeGroup: string;
  nicNo: string;
  dailyRate: number;
  resetToTradeGroupRate?: boolean;
  epfNo?: string;
  isOperator?: boolean;
  licenseNo?: string;
  employeeType?: string;
  skillLevel?: string;
  documentUrl?: string;
  status?: string;
  isSiteWalkIn?: boolean;
}

import { API_URL, apiFetch } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';


function mapEmployee(raw: any): Employee {
  return {
    id: raw.id,
    employeeCode: raw.employeeCode || raw.employee_code || raw.id,
    callingName: raw.callingName || raw.calling_name || '',
    fullName: raw.fullName || raw.full_name || '',
    businessPartnerId: raw.businessPartnerId || raw.business_partner_id || (raw.businessPartner?.id ?? undefined),
    businessPartnerCode: typeof raw.businessPartner === 'object' && raw.businessPartner !== null
      ? raw.businessPartner.code
      : raw.businessPartnerCode || undefined,
    businessPartnerStatus: typeof raw.businessPartner === 'object' && raw.businessPartner !== null
      ? raw.businessPartner.status
      : undefined,
    // Backend returns nested businessPartner object OR just a string name
    businessPartner:
      typeof raw.businessPartner === 'object' && raw.businessPartner !== null
        ? raw.businessPartner.name
        : (raw.businessPartner as string) || '',
    tradeGroup: raw.tradeGroup || raw.trade_group || '',
    tradeGroupId: raw.tradeGroupId || raw.trade_group_id || undefined,
    nicNo: raw.nicNo || raw.nic_no || '',
    dailyRate: raw.dailyRate !== undefined && raw.dailyRate !== null ? Number(raw.dailyRate) : 0,
    hasSpecialRate: Boolean(raw.hasSpecialRate),
    epfNo: raw.epfNo || raw.epf_no || '',
    isOperator: Boolean(raw.isOperator ?? raw.is_operator ?? (raw.tradeGroup?.toLowerCase() === 'operator')),
    licenseNo: raw.licenseNo || raw.license_no || undefined,
    employeeType: raw.employeeType || (raw.businessPartnerId || raw.businessPartner ? 'SUPPLY' : 'INTERNAL'),
    skillLevel: raw.skillLevel || raw.skill_level || 'SKILLED',
    documentUrl: raw.documentUrl || raw.document_url || null,
    isDirectRegistered: Boolean(raw.isDirectRegistered),
    hoEmailSentAt: raw.hoEmailSentAt || null,
    registeredAt: raw.registeredAt || null,
    status: raw.status || 'active',
    resignedAt: raw.resignedAt || null,
    lastWorkingDate: raw.lastWorkingDate || null,
    resignationReason: raw.resignationReason || null,
    resignationRemarks: raw.resignationRemarks || null,
    corporateStatus: raw.corporateStatus || raw.status || 'active',
    isApproved: raw.isApproved ?? (raw.status === 'active'),
    isPendingTransfer: Boolean(raw.isPendingTransfer ?? raw.status === 'pending_transfer'),
    isPayable: raw.isPayable ?? (raw.status === 'active'),
    payrollStatus:
      raw.payrollStatus ||
      (raw.status === 'pending_transfer'
        ? 'HOLD_PENDING_TRANSFER'
        : raw.status === 'active'
        ? 'PAYABLE'
        : 'HOLD_PENDING_HO_APPROVAL'),
    lockReason: raw.lockReason || null,
  };
}

// ── Service functions (Backend Only) ──────────────────────────────────────────

export interface EmployeeQueryFilters {
  status?: string;
  tradeGroup?: string;
  businessPartner?: string;
  date?: string;
}

/** Fetch all employees from backend with optional filters (Cached for session) */
export async function getAll(filters?: EmployeeQueryFilters, forceRefresh: boolean = false): Promise<Employee[]> {
  const cacheKey = `employees:list:${JSON.stringify(filters || {})}`;

  return cacheManager.fetchWithCache(
    cacheKey,
    async () => {
      const params = new URLSearchParams();
      if (filters?.status) params.append('status', filters.status);
      if (filters?.tradeGroup) params.append('tradeGroup', filters.tradeGroup);
      if (filters?.businessPartner) params.append('businessPartner', filters.businessPartner);
      if (filters?.date) params.append('date', filters.date);

      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch(`${API_URL}/employees${query}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Failed to fetch employees (${res.status})`);
      }
      const data = await res.json();
      if (Array.isArray(data)) {
        return data.map(mapEmployee);
      }
      return [];
    },
    null,
    forceRefresh
  );
}

/** Fetch a single employee by ID from backend (Cached) */
export async function getById(id: string): Promise<Employee | undefined> {
  const cacheKey = `employees:id:${id}`;

  return cacheManager.fetchWithCache(cacheKey, async () => {
    const res = await apiFetch(`${API_URL}/employees/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(errData?.error || `Failed to fetch employee (${res.status})`);
    }
    const data = await res.json();
    return mapEmployee(data);
  });
}


export async function create(data: EmployeeFormData): Promise<Employee> {
  const response = await apiFetch(`${API_URL}/employees`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to create employee');
  }
  const newEmployee = await response.json();
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return mapEmployee(newEmployee);
}

/** Update employee on backend */
export async function update(id: string, data: Partial<EmployeeFormData>): Promise<Employee> {
  const res = await apiFetch(`${API_URL}/employees/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to update employee');
  }
  const updated = await res.json();
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return mapEmployee(updated);
}

/** Update employee status on backend ('active' | 'inactive') */
export async function updateStatus(id: string, status: 'active' | 'inactive'): Promise<Employee> {
  const res = await apiFetch(`${API_URL}/employees/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || `Failed to ${status === 'active' ? 'activate' : 'deactivate'} employee`);
  }
  const updated = await res.json();
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return mapEmployee(updated);
}

/** Activate employee on backend */
export async function activate(id: string): Promise<Employee> {
  return updateStatus(id, 'active');
}

/** Deactivate employee on backend */
export async function deactivate(id: string): Promise<Employee> {
  return updateStatus(id, 'inactive');
}

export interface ResignEmployeePayload {
  lastWorkingDate: string;
  reason: string;
  remarks?: string;
}

export interface ResignEmployeeResult {
  success: boolean;
  message: string;
  employee: Employee;
  warnings?: {
    futureAssignments: number;
    futureOperatorAssignments: number;
    futureTimeEntries: number;
  };
}

/** Formally resign an employee (keeps NIC pure — no trailing '0' mutation) */
export async function resignEmployee(
  id: string,
  payload: ResignEmployeePayload
): Promise<ResignEmployeeResult> {
  const res = await apiFetch(`${API_URL}/employees/${encodeURIComponent(id)}/resign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to resign employee');
  }
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return {
    success: true,
    message: data?.message || 'Employee marked as resigned.',
    employee: mapEmployee(data.employee),
    warnings: data?.warnings,
  };
}

export interface BatchEnrollResult {
  success: boolean;
  committed?: boolean;
  error?: string;
  total: number;
  enrolledCount: number;
  failedCount: number;
  errors: Array<{ row?: number; code: string; name?: string; field?: string; reason: string; suggestion?: string }>;
}

export interface BatchDirectRegisterRowInput {
  fullName: string;
  callingName: string;
  nicNo: string;
  epfNo?: string;
  tradeGroupId: string;
  tradeGroup: string;
  businessPartnerId?: string;
  dailyRate?: number;
  isOperator: boolean;
  documentUrl?: string;
}

export interface BatchDirectRegisterRowError {
  rowIndex: number;
  nicNo: string;
  field?: string;
  reason: string;
}

export interface BatchDirectRegisterResult {
  success: boolean;
  total: number;
  createdCount: number;
  employees: Employee[];
}

/** Bulk direct site walk-in registration (All-or-Nothing transactional insert) */
export async function batchDirectRegister(
  employees: BatchDirectRegisterRowInput[]
): Promise<BatchDirectRegisterResult> {
  const res = await apiFetch(`${API_URL}/employees/batch-direct-register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employees }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || 'Bulk direct registration failed') as Error & {
      errors?: BatchDirectRegisterRowError[];
      status?: number;
    };
    err.errors = Array.isArray(data?.errors) ? data.errors : undefined;
    err.status = res.status;
    throw err;
  }
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return data;
}

export interface PendingHoDispatchItem {
  id: string;
  corporateEmployeeId: string;
  employeeCode: string;
  fullName: string;
  callingName: string;
  nicNo: string;
  epfNo: string | null;
  tradeGroupCode: string;
  tradeGroupName: string;
  employeeType: string;
  skillLevel: string;
  isExternal: boolean;
  businessPartnerCode: string | null;
  businessPartnerName: string | null;
  dailyRate: number;
  isOperator: boolean;
  registeredAt: string;
  documentUrl: string | null;
  projectCode: string;
  projectName: string;
}

export interface PendingHoDispatchResponse {
  items: PendingHoDispatchItem[];
  internal: PendingHoDispatchItem[];
  external: PendingHoDispatchItem[];
  total: number;
  internalCount: number;
  externalCount: number;
  config: {
    internalEmailConfigured: boolean;
    externalEmailConfigured: boolean;
    smtpConfigured: boolean;
  };
}

export interface SendToHoResponse {
  success: boolean;
  partial?: boolean;
  sentCount: number;
  totalCount?: number;
  results: {
    internal: { count: number; sent: boolean; mock?: boolean; error?: string };
    external: { count: number; sent: boolean; mock?: boolean; error?: string };
  };
  errors: string[];
  message?: string;
  error?: string;
}

export async function getPendingHoDispatch(): Promise<PendingHoDispatchResponse> {
  const res = await apiFetch(`${API_URL}/employees/ho-dispatch-pending`);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to fetch unsent Head Office registration list');
  }
  return data;
}

export async function sendEmployeesToHeadOffice(employeeIds?: string[]): Promise<SendToHoResponse> {
  const res = await apiFetch(`${API_URL}/employees/send-to-ho`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(employeeIds && employeeIds.length > 0 ? { employeeIds } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to send employee details to Head Office');
  }
  cacheManager.invalidate('employees');
  return data;
}

/** Bulk enroll corporate employees to current site atomically (all-or-nothing) */
export async function batchEnroll(items: any[]): Promise<BatchEnrollResult> {
  const res = await apiFetch(`${API_URL}/employees/batch-enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employees: items }),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 422 && data) {
    return {
      success: false,
      committed: false,
      error: data.error || 'Import rejected due to validation errors. No employees were enrolled.',
      total: data.total ?? items.length,
      enrolledCount: 0,
      failedCount: data.failedCount ?? (Array.isArray(data.errors) ? data.errors.length : 0),
      errors: Array.isArray(data.errors) ? data.errors : [],
    };
  }
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to batch enroll employees');
  }
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return data;
}

export interface DeleteEmployeeError extends Error {
  status?: number;
  code?: string;
  counts?: {
    timeEntries: number;
    assignments: number;
    operatorAssignments: number;
    adjustments: number;
  };
}

/** Delete a temporary (TMP) employee by ID on backend */
export async function deleteEmployee(id: string): Promise<{ message: string; deletedCorporateRecord?: boolean }> {
  const res = await apiFetch(`${API_URL}/employees/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || 'Failed to delete employee') as DeleteEmployeeError;
    err.status = res.status;
    err.code = data?.code;
    err.counts = data?.counts;
    throw err;
  }
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return {
    message: data?.message || 'Employee deleted successfully.',
    deletedCorporateRecord: Boolean(data?.deletedCorporateRecord),
  };
}

/** Unique business partners derived dynamically from employee data */
export function getBusinessPartners(employees?: Employee[]): string[] {
  if (!employees || employees.length === 0) return [];
  return [...new Set(employees.map((e) => e.businessPartner).filter((bp): bp is string => Boolean(bp?.trim())))].sort();
}

/** Unique trade groups derived dynamically from employee data */
export function getTradeGroups(employees?: Employee[]): string[] {
  if (!employees || employees.length === 0) return [];
  return [...new Set(employees.map((e) => e.tradeGroup).filter((tg): tg is string => Boolean(tg?.trim())))].sort();
}

export interface CrossTenantStatus {
  status: 'in_current_site' | 'in_other_site' | 'available';
  currentSiteName?: string;
  currentSiteCode?: string;
  currentTenantId?: string;
  employeeId?: string;
}

export interface EmployeeTransferParams {
  employeeCode?: string;
  callingName: string;
  fullName?: string;
  nicNo: string;
  businessPartnerName?: string;
  tradeGroup?: string;
  dailyRate?: number;
  epfNo?: string;
  previousTenantId?: string;
}

export interface NicLookupSiteHistoryItem {
  source: 'enrollment' | 'current_project';
  projectId: string;
  projectCode: string;
  projectName: string;
  callingName: string | null;
  status: string;
  tradeGroupCode: string | null;
  tradeGroupName: string | null;
  businessPartnerCode: string | null;
  businessPartnerName: string | null;
  enrolledAt: string | null;
  resignedAt: string | null;
  lastWorkingDate: string | null;
  resignationReason: string | null;
  resignationRemarks: string | null;
  isCurrentSite: boolean;
}

export interface NicLookupTransferItem {
  id: string;
  fromProjectCode: string | null;
  fromProjectName: string | null;
  toProjectCode: string;
  toProjectName: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
  remarks: string | null;
}

export interface NicLookupMatch {
  id: string;
  employeeCode: string;
  fullName: string;
  nicNo: string;
  matchedViaVariant: boolean;
  epfNo: string | null;
  status: string;
  isOperator: boolean;
  employeeType: string;
  skillLevel: string;
  tradeGroupCode: string | null;
  tradeGroupName: string | null;
  businessPartnerCode: string | null;
  businessPartnerName: string | null;
  registeredAt: string | null;
  resignedAt: string | null;
  lastWorkingDate: string | null;
  resignationReason: string | null;
  resignationRemarks: string | null;
  currentProject: { id: string; projectCode: string; projectName: string } | null;
  siteHistory: NicLookupSiteHistoryItem[];
  transfers: NicLookupTransferItem[];
}

export type NicRegistrationStatus =
  | 'INVALID'
  | 'NEW'
  | 'WARNING_REHIRE'
  | 'WARNING_OTHER_SITE'
  | 'BLOCKED_INTERNAL'
  | 'BLOCKED_SAME_SITE';

export interface NicLookupResult {
  inputNic: string;
  normalizedNic: string;
  canonicalNic: string;
  isValid: boolean;
  isSriLankanNic: boolean;
  variants: string[];
  equivalentNic: string | null;
  registrationStatus: NicRegistrationStatus;
  canRegister: boolean;
  message: string | null;
  matches: NicLookupMatch[];
}

/** Look up a single NIC across Global Master (MF_G_Employee), matching old 10-char V/X <-> new 12-digit. */
export async function lookupNic(
  params: {
    nic: string;
    employeeType?: string;
    projectId?: string;
    excludeEmployeeId?: string;
    allowPassport?: boolean;
  },
  signal?: AbortSignal
): Promise<NicLookupResult> {
  const res = await apiFetch(`${API_URL}/employees/nic-lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to validate NIC against Global Master');
  }
  return data as NicLookupResult;
}

/** Batch NIC lookup across Global Master for Bulk Direct Registration grids. */
export async function lookupNicsBatch(
  params: {
    items: Array<{ nic: string; employeeType?: string; excludeEmployeeId?: string }>;
    projectId?: string;
  },
  signal?: AbortSignal
): Promise<{ items: NicLookupResult[]; results: Record<string, NicLookupResult> }> {
  const res = await apiFetch(`${API_URL}/employees/nic-lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to validate NICs against Global Master');
  }
  return data as { items: NicLookupResult[]; results: Record<string, NicLookupResult> };
}

/** Check cross-tenant status across entire database for a batch of employees */
export async function getCrossTenantEmployeeStatus(
  items: Array<{ code: string; nicNo?: string }>
): Promise<Record<string, CrossTenantStatus>> {
  try {
    const res = await apiFetch(`${API_URL}/employees/cross-tenant-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    if (!res.ok) {
      return {};
    }
    return await res.json();
  } catch (error) {
    console.error('Error fetching cross-tenant status:', error);
    return {};
  }
}

/** Transfer an employee from another site/tenant to the current active site */
export async function transferEmployee(params: EmployeeTransferParams): Promise<Employee> {
  const res = await apiFetch(`${API_URL}/employees/transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to transfer employee');
  }
  const data = await res.json();
  cacheManager.invalidate('employees');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('assignments:context');
  return mapEmployee(data.employee);
}

export interface RequestCorporateTransferParams {
  corporateEmployeeId?: string;
  employeeCode?: string;
  toProjectId?: string;
  startDate?: string;
  remarks?: string;
}

export interface RequestCorporateTransferResult {
  success: boolean;
  message: string;
  transfer: any;
}

/**
 * Submit a 2-way handshake inter-site transfer request for an active INTERNAL employee.
 * Used inline inside NIC validation/history cards (Direct Site Register & NIC Lookup)
 * so Site Admins never have to close their current workflow to request a transfer.
 */
export async function requestCorporateTransfer(
  params: RequestCorporateTransferParams
): Promise<RequestCorporateTransferResult> {
  const res = await apiFetch(`${API_URL}/corporate/transfers/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || 'Failed to submit transfer request') as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  cacheManager.invalidate('employees');
  return data as RequestCorporateTransferResult;
}


