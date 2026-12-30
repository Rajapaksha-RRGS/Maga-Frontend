/**
 * approvalService.ts
 *
 * Dedicated API service for Admin Labour Approval portal.
 * Handles:
 *   - Fetching daily approval overview (Submitted, Not Submitted, Approved)
 *   - Approving individual supervisor daily entries
 *   - Batch approving all submitted entries for a date
 *   - Rejecting / returning entries to draft for supervisor corrections
 */

import { API_URL, apiFetch } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';

function invalidateApprovalRelatedCaches(): void {
  cacheManager.invalidate('dashboard');
  cacheManager.invalidate('reports');
  cacheManager.invalidate('assignments');
}

export interface ApprovalDayTypeInfo {
  name: string;
  standardHoursCap: number;
  isAllOvertime: boolean;
}

export interface ApprovalWorkerActivity {
  activityCodeId?: string;
  id?: string;
  code: string;
  description: string;
  hours: number;
  chargedBusinessPartnerId?: string | null;
  chargedBusinessPartnerName?: string | null;
}

export interface ApprovalWorkerItem {
  employeeId: string;
  employeeCode: string;
  callingName: string;
  fullName: string;
  tradeGroup: string;
  businessPartner: string;
  isExternal?: boolean;
  daysWorked?: number;
  inTime: string;
  outTime: string;
  totalHours?: number;
  hours: number;
  otHours: number;
  breakHours?: number;
  isLunchDeducted?: boolean;
  isDinnerDeducted?: boolean;
  additionalHours?: number;
  shiftHours?: number;
  effectiveHours?: number;
  idleHours?: number;
  activities: ApprovalWorkerActivity[];
  status: string;
  appliedDailyRate?: number | null;
  hasMissingRate?: boolean;
}

export interface ApprovalOperatorItem {
  operatorId: string;
  operatorCode: string;
  callingName: string;
  fullName: string;
  tradeGroup: string;
  isExternal?: boolean;
  daysWorked?: number;
  inTime: string;
  outTime: string;
  totalHours?: number;
  hours: number;
  otHours: number;
  breakHours?: number;
  isLunchDeducted?: boolean;
  isDinnerDeducted?: boolean;
  additionalHours?: number;
  shiftHours?: number;
  effectiveHours?: number;
  idleHours?: number;
  assignedEquipmentId: string | null;
  assignedEquipmentDisplay: string;
  status: string;
  notes?: string;
  appliedDailyRate?: number | null;
  hasMissingRate?: boolean;
}

export interface ApprovalEquipmentItem {
  equipmentId: string;
  equipmentCode: string;
  equipmentName: string;
  vehicleNo: string;
  magaNo: string;
  condition: string;
  primaryUnit: string;
  loggedQuantity: number;
  initialMeter: number;
  finalMeter: number;
  netHours: number;
  workingHours: number;
  idleHours: number;
  fuelLiters: number;
  totalMileage: number;
  remarks?: string;
  status: string;
  splits: Array<{
    activityCode: string;
    activityDesc: string;
    unit: string;
    utilization: number;
  }>;
}

export interface SupervisorApprovalGroup {
  supervisorId: string;
  supervisorName: string;
  username: string;
  assignedCount: number;
  workedCount: number;
  totalHours: number;
  totalOvertime: number;
  submittedAt: string | null;
  approvedAt?: string | null;
  status: 'submitted' | 'approved' | 'draft' | 'not_started';
  missingRatesCount?: number;
  counts?: {
    laborAssigned: number;
    laborWorked: number;
    operatorsAssigned: number;
    operatorsWorked: number;
    equipmentAssigned: number;
    equipmentRunning: number;
    missingRates?: number;
  };
  totals?: {
    laborHours: number;
    laborOvertime: number;
    equipmentFuel: number;
    equipmentDays: number;
  };
  workers: ApprovalWorkerItem[];
  operators?: ApprovalOperatorItem[];
  equipment?: ApprovalEquipmentItem[];
}

export interface ApprovalStats {
  totalSupervisors: number;
  submittedCount: number;
  notSubmittedCount: number;
  approvedCount: number;
  totalWorkers: number;
  labor?: {
    totalAssigned: number;
    attendedCount: number;
    totalNormalHours: number;
    totalOtHours: number;
  };
  operators?: {
    totalAssigned: number;
    deployedCount: number;
    mappedCount: number;
  };
  equipment?: {
    totalAssigned: number;
    runningCount: number;
    totalDays: number;
    totalHours: number;
    totalFuelLiters: number;
  };
}

export interface ApprovalOverviewResponse {
  date: string;
  dayType: ApprovalDayTypeInfo;
  submitted: SupervisorApprovalGroup[];
  notSubmitted: SupervisorApprovalGroup[];
  approved: SupervisorApprovalGroup[];
  stats: ApprovalStats;
}

/**
 * Fetch complete approval overview for a selected date
 */
export async function getApprovalOverview(date: string): Promise<ApprovalOverviewResponse> {
  const res = await apiFetch(`${API_URL}/time-entries/approval-overview?date=${encodeURIComponent(date)}`);
  
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to fetch approval overview');
  }

  // මෙන්න මෙතැනදී JSON data ටික Variable එකකට ගන්න
  const data = await res.json();
  
  // දැන් මේක Print කළොත් Backend එකෙන් එන දත්ත (Approval overview object එක) බලාගන්න පුළුවන්
  console.log('Approval overview data:', data); 
  
  return data;
}

/**
 * Approve time entries for a specific supervisor and date
 */
export async function approveSupervisor(
  supervisorId: string,
  date: string,
  scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all'
): Promise<{ success: boolean; approvedCount: number; heldPendingTransferCount?: number; message?: string }> {
  const res = await apiFetch(`${API_URL}/time-entries/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ supervisorId, date, scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to approve supervisor entries');
  }
  invalidateApprovalRelatedCaches();
  return res.json();
}

/**
 * Batch approve all submitted supervisors for a specific date
 */
export async function approveAllSubmitted(
  date: string
): Promise<{ success: boolean; approvedCount: number; heldPendingTransferCount?: number; message?: string }> {
  const res = await apiFetch(`${API_URL}/time-entries/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to batch approve entries');
  }
  invalidateApprovalRelatedCaches();
  return res.json();
}

/**
 * Reject supervisor submission and return back to draft for supervisor to edit
 */
export async function rejectSupervisor(
  supervisorId: string,
  date: string,
  reason?: string,
  scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all'
): Promise<{ success: boolean }> {
  const res = await apiFetch(`${API_URL}/time-entries/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ supervisorId, date, reason, scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to return entries to draft');
  }
  invalidateApprovalRelatedCaches();
  return res.json();
}

export interface AdminAdjustSplitPayload {
  activityCodeId?: string;
  activityCode?: string;
  hours: number;
  chargedBusinessPartnerId?: string | null;
}

/**
 * Admin adjust a worker's In/Out time and hours directly during approval
 */
export async function adminAdjustWorker(payload: {
  supervisorId: string;
  employeeId: string;
  date: string;
  inTime: string;
  outTime: string;
  hours?: number;
  overtimeHours?: number;
  additionalHours?: number;
  activityCodeId?: string;
  activityCode?: string;
  activitySplits?: AdminAdjustSplitPayload[];
}): Promise<{
  success: boolean;
  employeeId: string;
  inTime: string;
  outTime: string;
  totalHours?: number;
  hours: number;
  overtimeHours: number;
  additionalHours?: number;
  shiftHours?: number;
  effectiveHours?: number;
  activities?: ApprovalWorkerActivity[];
}> {
  const res = await apiFetch(`${API_URL}/time-entries/admin-adjust`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to adjust worker time entry');
  }
  invalidateApprovalRelatedCaches();
  return res.json();
}

export interface AdminAdjustEquipmentPayload {
  supervisorId?: string;
  equipmentId: string;
  date: string;
  unitCode?: string;
  totalUtilization?: number;
  loggedQuantity?: number;
  initialMeter?: number;
  finalMeter?: number;
  netHours?: number;
  workingHours?: number;
  idleHours?: number;
  breakdownHours?: number;
  fuelLiters?: number;
  condition?: string;
  remarks?: string;
  splits?: Array<{
    activityCode?: string;
    activityCodeId?: string;
    utilization?: number;
    hours?: number;
  }>;
}

/**
 * Admin adjust an equipment's daily log (meter, hours, fuel, condition, remarks, activities) directly during approval
 */
export async function adminAdjustEquipment(payload: AdminAdjustEquipmentPayload): Promise<{
  success: boolean;
  equipmentId: string;
  primaryUnit?: string;
  unitCode?: string;
  loggedQuantity?: number;
  totalUtilization?: number;
  initialMeter: number;
  finalMeter: number;
  netHours: number;
  workingHours: number;
  idleHours: number;
  breakdownHours: number;
  fuelLiters: number;
  condition?: string;
  remarks?: string;
  splits: Array<{
    activityCodeId: string;
    activityCode: string;
    activityDesc: string;
    unit: string;
    utilization: number;
  }>;
  message?: string;
}> {
  const res = await apiFetch(`${API_URL}/time-entries/admin-adjust-equipment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to adjust equipment daily log');
  }
  invalidateApprovalRelatedCaches();
  return res.json();
}


