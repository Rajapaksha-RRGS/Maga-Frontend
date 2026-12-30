/**
 * reportService.ts — Service layer for the multi-tab Reports module.
 *
 * Backend endpoints:
 *   GET /api/reports/filter-options  → business partners + activity codes
 *   GET /api/reports/summary         → getSummaryReport()
 *   GET /api/reports/day-ot-summary  → getDayOtSummaryReport()
 *   GET /api/reports/bp-bill         → getBpBillReport()
 *   GET /api/reports/erp-upload      → getErpUploadReport()
 *
 * All functions fall back to mock data when backend is unavailable.
 */

import { API_URL, apiFetch, getCurrentTenantId } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';
function buildParams(f: ReportFilters): string {
  const p = new URLSearchParams();
  const currentTenant = getCurrentTenantId();
  if (currentTenant) p.set('tenantId', currentTenant);
  if (f.dateFrom) p.set('dateFrom', f.dateFrom);
  if (f.dateTo) p.set('dateTo', f.dateTo);
  if (f.employeeQuery) p.set('employeeQuery', f.employeeQuery);
  if (f.businessPartner) p.set('businessPartner', f.businessPartner);
  if (f.activityCode) p.set('activityCode', f.activityCode);
  if (f.workerType) p.set('workerType', f.workerType);
  if (f.employeeType) p.set('employeeType', f.employeeType);
  if (f.status) p.set('status', f.status);
  return p.toString();
}

export interface FilterOptionsParams {
  dateFrom?: string;
  dateTo?: string;
  workerType?: 'all' | 'labor' | 'operator';
  employeeType?: string;
  employeeQuery?: string;
  businessPartner?: string;
  reportType?: ReportType;
}

async function fetchFilterOptions(params?: FilterOptionsParams): Promise<{
  businessPartners: string[];
  businessPartnerDetails?: { code: string; name: string }[];
  activityCodes: { code: string; description: string }[];
} | null> {
  try {
    const p = new URLSearchParams();
    const currentTenant = getCurrentTenantId();
    if (currentTenant) p.set('tenantId', currentTenant);
    if (params?.dateFrom) p.set('dateFrom', params.dateFrom);
    if (params?.dateTo) p.set('dateTo', params.dateTo);
    if (params?.workerType) p.set('workerType', params.workerType);
    if (params?.employeeType) p.set('employeeType', params.employeeType);
    if (params?.employeeQuery) p.set('employeeQuery', params.employeeQuery);
    if (params?.businessPartner) p.set('businessPartner', params.businessPartner);
    if (params?.reportType) p.set('reportType', params.reportType);
    const qs = p.toString();
    const r = await apiFetch(`${API_URL}/reports/filter-options${qs ? `?${qs}` : ''}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (_) {}
  return null;
}

export type ReportType = 
  | 'summary' 
  | 'day-ot-summary' 
  | 'bp-bill' 
  | 'subcontractor-deduction'
  | 'erp-upload' 
  | 'running-chart' 
  | 'time-card' 
  | 'equipment-running-chart' 
  | 'equipment-summary' 
  | 'equipment-erp-upload'
  | 'operator-erp-upload'
  | 'manpower-sheet';

export type ReportCategory = 'labor' | 'operator' | 'equipment' | 'manpower';

export interface ReportFilters {
  dateFrom?: string;
  dateTo?: string;
  employeeQuery?: string;
  businessPartner?: string;
  activityCode?: string;
  month?: string;
  workerType?: 'all' | 'labor' | 'operator';
  employeeType?: string;
  equipmentQuery?: string;
  condition?: string;
  status?: string;
}

// ── 1. Summary Report Types ──────────────────────────────────────────────────

export interface SummaryReportItem {
  id: string;
  employeeId: string;
  employeeCode?: string;
  callingName?: string;
  employeeIdentifier?: string;
  employeeName: string;
  tradeGroup: string;
  businessPartner: string;
  totalDays: number;
  totalNormalHours: number;
  totalOtHours: number;
  totalEffectiveHours?: number;
  totalHours: number;
  isPendingTransfer?: boolean;
  isPayable?: boolean;
  payrollStatus?: string;
  lockReason?: string | null;
}

export interface SummaryReportResponse {
  items: SummaryReportItem[];
  totals: {
    employeeCount: number;
    totalDays: number;
    totalNormalHours: number;
    totalOtHours: number;
    totalHours: number;
  };
}

// ── 2. Day & OT Summary Report Types ─────────────────────────────────────────

export interface DayOtDailyEntry {
  days: number;
  otHours: number;
  workHours: number; // actual effective hours worked that day
}

export interface DayOtSummaryItem {
  id: string;
  employeeId: string;
  employeeCode?: string;
  callingName?: string;
  employeeName: string;
  tradeGroup: string;
  businessPartner: string;
  employeeType?: string;
  dailyEntries: Record<string, DayOtDailyEntry>; // keyed by date 'YYYY-MM-DD'
  totalDays: number;
  totalOtHours: number;
  totalWorkHours: number; // total effective hours worked across all days
  isPendingTransfer?: boolean;
  isPayable?: boolean;
  payrollStatus?: string;
  lockReason?: string | null;
}

export interface DayOtSummaryResponse {
  dates: string[]; // List of all dates in the range
  items: DayOtSummaryItem[];
  totals: {
    totalDays: number;
    totalOtHours: number;
    totalWorkHours: number;
    dateTotals: Record<string, { days: number; otHours: number; workHours: number }>;
  };
}

// ── 3. BP Bill Report Types ──────────────────────────────────────────────────

export interface BpBillEmployeeItem {
  id: string;
  employeeId: string;
  employeeCode?: string;
  employeeName: string;
  tradeGroup: string;
  dailyHours: Record<string, number>; // keyed by date 'YYYY-MM-DD'
  totalHours: number;
  dailyRate?: number; // LKR
  hourlyRate: number; // LKR
  totalHourlyPayment: number; // totalHours * hourlyRate
  overhead: number; // 10% of totalHourlyPayment
  totalCost: number; // totalHourlyPayment + overhead
  isPayable?: boolean;
  isPendingTransfer?: boolean;
  payrollStatus?: string;
  lockReason?: string;
  isEmployeeApproved?: boolean;
  isPartnerApproved?: boolean;
}

export interface BpBillGroup {
  businessPartner: string;
  items: BpBillEmployeeItem[];
  subtotalHours: number;
  subtotalPayment: number;
  subtotalOverhead: number;
  subtotalCost: number;
}

export interface BpBillResponse {
  dates: string[];
  dateFrom?: string;
  dateTo?: string;
  groups: BpBillGroup[];
  grandTotalHours: number;
  grandTotalPayment: number;
  grandTotalOverhead: number;
  grandTotalCost: number;
}

// ── 4. ERP Upload Export Types ───────────────────────────────────────────────

export interface ErpUploadRow {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeType?: 'internal' | 'external' | string;
  date: string;
  activityCode: string;
  activityDescription: string;
  hours: number;
  overtimeHours: number;
  remarks: string;
  isPendingTransfer?: boolean;
  payrollStatus?: string;
  lockReason?: string | null;
}

export interface ErpUploadResponse {
  rows: ErpUploadRow[];
  totalHours: number;
  totalOtHours: number;
  rowCount: number;
}

/** Backward compatibility alias for legacy imports */
export type ReportRow = ErpUploadRow;

// ── 5. Running Chart Report Types ───────────────────────────────────────────

export interface RunningChartActivity {
  code: string;
  description?: string;
  hours: number;
}

export interface RunningChartItem {
  id: string;
  date: string;
  supervisorName: string;
  employeeCode: string;
  callingName: string;
  businessPartner: string;
  tradeGroup?: string;
  inTime: string;
  outTime: string;
  breakHours?: number;
  totalGrossHours?: number;
  workHours: number;
  otHours: number;
  totalHours: number;
  activities: RunningChartActivity[];
  activitiesDisplay: string;
  isPendingTransfer?: boolean;
  payrollStatus?: string;
  lockReason?: string | null;
}

export interface RunningChartResponse {
  items: RunningChartItem[];
  totals: {
    totalRecords: number;
    totalWorkHours: number;
    totalOtHours: number;
    totalHours: number;
  };
}

export async function getBusinessPartnerOptions(): Promise<string[]> {
  const tId = getCurrentTenantId() || 'default';
  return cacheManager.fetchWithCache(`reports:${tId}:filter-opts:bp`, async () => {
    const o = await fetchFilterOptions();
    if (o?.businessPartners?.length) return o.businessPartners;
    return [];
  });
}

export async function getBusinessPartnerDetailOptions(): Promise<{ code: string; name: string }[]> {
  const tId = getCurrentTenantId() || 'default';
  return cacheManager.fetchWithCache(`reports:${tId}:filter-opts:bp-details`, async () => {
    const o = await fetchFilterOptions();
    if (o?.businessPartnerDetails?.length) return o.businessPartnerDetails;
    if (o?.businessPartners?.length) return o.businessPartners.map((name) => ({ code: '', name }));
    return [];
  });
}

export async function getActivityCodeOptions(
  params?: FilterOptionsParams
): Promise<{ code: string; description: string }[]> {
  const tId = getCurrentTenantId() || 'default';
  const cacheKey = `reports:${tId}:filter-opts:act:${JSON.stringify(params || {})}`;
  return cacheManager.fetchWithCache(cacheKey, async () => {
    const o = await fetchFilterOptions(params);
    if (o?.activityCodes?.length) return o.activityCodes;
    return [];
  });
}

// ── 1. GET Summary Report ────────────────────────────────────────────────────

/**
 * Fetch employee summary totals.
 * TODO: Replace with real API call:
 *   const { data } = await axios.get<SummaryReportResponse>('/api/reports/summary', { params: filters });
 *   return data;
 */
export async function getSummaryReport(filters: ReportFilters): Promise<SummaryReportResponse> {
  const tId = getCurrentTenantId() || 'default';
  const cacheKey = `reports:${tId}:summary:${JSON.stringify(filters)}`;
  return cacheManager.fetchWithCache(cacheKey, async () => {
    try {
      const _r = await apiFetch(API_URL + '/reports/summary?' + buildParams(filters));
      if (_r.ok) {
        const _d = await _r.json();
        if (_d?.items) {
          const sanitizedItems: SummaryReportItem[] = _d.items.map((item: any) => {
            let effective = item.totalEffectiveHours ?? item.totalHours;
            let normal = item.totalNormalHours;
            const ot = Number(item.totalOtHours) || 0;
            // Guard against legacy backend where normalHours was shift total and ot was added on top
            if (item.totalHours === normal + ot && normal > 0 && ot > 0 && !item.totalEffectiveHours) {
              effective = normal;
              normal = Math.max(0, effective - ot);
            }
            return {
              ...item,
              totalNormalHours: normal,
              totalOtHours: ot,
              totalEffectiveHours: effective,
              totalHours: effective,
            };
          });
          const totals = {
            ..._d.totals,
            totalHours: sanitizedItems.reduce((s, i) => s + i.totalHours, 0),
            totalNormalHours: sanitizedItems.reduce((s, i) => s + i.totalNormalHours, 0),
            totalOtHours: sanitizedItems.reduce((s, i) => s + i.totalOtHours, 0),
          };
          return { items: sanitizedItems, totals };
        }
      }
    } catch (_e) {
      console.warn('Backend unavailable or failed:', _e);
    }
    return {
      items: [],
      totals: {
        employeeCount: 0,
        totalDays: 0,
        totalNormalHours: 0,
        totalOtHours: 0,
        totalHours: 0,
      },
    };
  });
}

// ── 2. GET Day & OT Summary Report ───────────────────────────────────────────

export async function getDayOtSummaryReport(filters: ReportFilters): Promise<DayOtSummaryResponse> {
  const tId = getCurrentTenantId() || 'default';
  const cacheKey = `reports:${tId}:day-ot:${JSON.stringify(filters)}`;
  return cacheManager.fetchWithCache(cacheKey, async () => {
    try {
      const _r = await apiFetch(API_URL + '/reports/day-ot-summary?' + buildParams(filters));
      if (_r.ok) {
        const _d = await _r.json();
        console.log(_r);
        if (_d?.items) return _d as DayOtSummaryResponse;
      }
    } catch (_e) {
      console.warn('Backend unavailable or failed:', _e);
    }
    return {
      dates: [],
      items: [],
      totals: {
        totalDays: 0,
        totalOtHours: 0,
        totalWorkHours: 0,
        dateTotals: {},
      },
    };
  });
}

// ── 3. GET BP Bill Report ────────────────────────────────────────────────────

export async function getBpBillReport(filters: ReportFilters): Promise<BpBillResponse> {
  const tId = getCurrentTenantId() || 'default';
  const cacheKey = `reports:${tId}:bp-bill:${JSON.stringify(filters)}`;
  return cacheManager.fetchWithCache(cacheKey, async () => {
    try {
      const _r = await apiFetch(API_URL + '/reports/bp-bill?' + buildParams(filters));
      if (_r.ok) {
        const _d = await _r.json();
        if (_d?.groups) return _d as BpBillResponse;
      }
    } catch (_e) {
      console.warn('Backend unavailable or failed:', _e);
    }
    return {
      dates: [],
      groups: [],
      grandTotalHours: 0,
      grandTotalPayment: 0,
      grandTotalOverhead: 0,
      grandTotalCost: 0,
    };
  });
}

// ── 4. GET ERP Upload Export Preview ─────────────────────────────────────────

export async function getErpUploadReport(filters: ReportFilters): Promise<ErpUploadResponse> {
  const tId = getCurrentTenantId() || 'default';
  const cacheKey = `reports:${tId}:erp-upload:${JSON.stringify(filters)}`;
  return cacheManager.fetchWithCache(cacheKey, async () => {
    try {
      const _r = await apiFetch(API_URL + '/reports/erp-upload?' + buildParams(filters));
      if (_r.ok) {
        const _d = await _r.json();
        if (_d?.rows) return _d as ErpUploadResponse;
      }
    } catch (_e) {
      console.warn('Backend unavailable or failed:', _e);
    }
    return {
      rows: [],
      totalHours: 0,
      totalOtHours: 0,
      rowCount: 0,
    };
  });
}

// ── 5. GET Running Chart Report ──────────────────────────────────────────────

export async function getRunningChartReport(filters: ReportFilters): Promise<RunningChartResponse> {
  const tId = getCurrentTenantId() || 'default';
  const cacheKey = `reports:${tId}:running-chart:${JSON.stringify(filters)}`;
  return cacheManager.fetchWithCache(cacheKey, async () => {
    try {
      const _r = await apiFetch(API_URL + '/reports/running-chart?' + buildParams(filters));
      if (_r.ok) {
        const _d = await _r.json();
        if (_d?.items) return _d as RunningChartResponse;
      }
    } catch (_e) {
      console.warn('Backend unavailable or failed:', _e);
    }
    return {
      items: [],
      totals: {
        totalRecords: 0,
        totalWorkHours: 0,
        totalOtHours: 0,
        totalHours: 0,
      },
    };
  });
}

// ── 5.1 GET Time Card Report (Maga Official Format) ─────────────────────────

export interface TimeCardRateSlab {
  dailyRate: number;
  otRate15x: number;
  days: number;
  basicPay: number;
  otHours: number;
  otPay: number;
  firstDate: string;
  lastDate: string;
  dateRangeLabel: string;
  hasVariableMultiplier: boolean;
}

export type TimeCardAdjustmentType = 'OT_HOURS' | 'AMOUNT';
export type TimeCardAdjustmentDirection = 'ADD' | 'DEDUCT';
export type TimeCardAdjustmentCategory =
  | 'OT_ADJUSTMENT'
  | 'ALLOWANCE'
  | 'OTHER_EARNING'
  | 'DEDUCTION_ADVANCE'
  | 'DEDUCTION_EPF'
  | 'DEDUCTION_LOAN'
  | 'DEDUCTION_MESS'
  | 'DEDUCTION_ADVANCE_OTHER_SITE'
  | 'DEDUCTION_FESTIVAL'
  | 'DEDUCTION_OTHER';

export interface TimeCardAdjustmentItem {
  id: string;
  projectId: string;
  month: string;
  employeeId: string;
  scope: 'SINGLE' | 'BULK';
  batchId: string;
  adjustmentType: TimeCardAdjustmentType;
  direction: TimeCardAdjustmentDirection;
  category: TimeCardAdjustmentCategory;
  requestedValue: number;
  appliedValue: number;
  skippedValue: number;
  wasCapped: boolean;
  appliedRate: number | null;
  computedAmount: number;
  baseRateSource: number | null;
  isFlatRateOverride: boolean;
  reason: string;
  status: 'APPROVED' | 'REVERSED';
  reversalReason: string | null;
  createdByName: string | null;
  reversedByName: string | null;
  reversedAt: string | null;
  createdAt: string;
  employeeCode?: string;
  employeeName?: string;
}

export interface TimeCardAdjustmentsSummary {
  activeCount: number;
  reversedCount: number;
  otAddHours: number;
  otDeductHours: number;
  netOtHours: number;
  otAddPay: number;
  otDeductPay: number;
  netOtPay: number;
  allowances: number;
  otherEarnings: number;
  totalDeductions: number;
  netAmountImpact: number;
}

export interface TimeCardDayItem {
  day: number;
  date: string;
  key: string; // '\' | 'X' | '*' | '@' | ''
  inTime: string;
  outTime: string;
  daysWorked: number | null;
  otHours: number | null;
  dailyRate?: number | null;
  rateChanged?: boolean;
  advance: number | null;
  equipmentCode?: string | null;
  isOffMonth: boolean;
}

export interface TimeCardTotals {
  totalDays: number;
  totalOtHours: number;
  baseDays?: number;
  baseOtHours?: number;
  baseBasicPay?: number;
  baseOtPay?: number;
  baseGrossPay?: number;
  basicPay: number;
  otPay: number;
  otAdjustmentHours?: number;
  otAdjustmentPay?: number;
  allowances: number;
  otherEarnings: number;
  grossPay: number;
  deductions: {
    advances: number;
    epf: number;
    loans: number;
    messAdvances: number;
    advancesOtherSite: number;
    festivalAdvances: number;
    others: number;
    total: number;
  };
  rawNetPay?: number;
  netPay: number;
  excessDeduction?: number;
  isNetPayCapped?: boolean;
}

export interface TimeCardItem {
  employeeId: string;
  employeeCode: string;
  callingName: string;
  fullName: string;
  trade: string;
  nicNo: string;
  epfNo: string;
  dailyRate: number;
  hourlyOtRate: number;
  hasMultipleRates?: boolean;
  rateBreakdown?: TimeCardRateSlab[];
  isOperator: boolean;
  isPendingTransfer?: boolean;
  businessPartner: string;
  siteName: string;
  companyName: string;
  month: string;
  days: TimeCardDayItem[];
  adjustments?: TimeCardAdjustmentItem[];
  adjustmentSummary?: TimeCardAdjustmentsSummary;
  totals: TimeCardTotals;
}

export interface TimeCardResponse {
  month: string;
  monthLabel: string;
  totalCards: number;
  migrationPending?: boolean;
  cards: TimeCardItem[];
}

export interface TimeCardAdjustmentRequest {
  month: string;
  employeeIds: string[];
  adjustmentType: TimeCardAdjustmentType;
  direction: TimeCardAdjustmentDirection;
  category: TimeCardAdjustmentCategory;
  value: number;
  overrideOtRate?: number | null;
  selectedSlabDailyRate?: number | null;
  reason: string;
  idempotencyKey?: string;
}

export interface TimeCardAdjustmentPreviewRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  callingName: string;
  trade: string;
  businessPartner: string;
  hasMultipleRates: boolean;
  rateBreakdown: TimeCardRateSlab[];
  primaryDailyRate: number;
  baseRateSource: number | null;
  appliedOtRate: number | null;
  isFlatRateOverride: boolean;
  requestedValue: number;
  appliedValue: number;
  skippedValue: number;
  wasCapped: boolean;
  computedAmount: number;
  beforeOtHours: number;
  afterOtHours: number;
  beforeGrossPay: number;
  afterGrossPay: number;
  beforeDeductions: number;
  afterDeductions: number;
  beforeNetPay: number;
  afterNetPay: number;
  amountImpact: number;
  otHoursDelta: number;
  excessDeduction: number;
  willSkip: boolean;
  skipReason: string | null;
  rateWarning: string | null;
}

export interface TimeCardAdjustmentPreviewResponse {
  month: string;
  migrationPending: boolean;
  scope: 'SINGLE' | 'BULK';
  adjustmentType: TimeCardAdjustmentType;
  direction: TimeCardAdjustmentDirection;
  category: TimeCardAdjustmentCategory;
  rows: TimeCardAdjustmentPreviewRow[];
  summary: {
    targetedCount: number;
    appliedCount: number;
    cappedCount: number;
    skippedCount: number;
    negativeNetWarningCount: number;
    zeroRateWarningCount: number;
    totalAmountImpact: number;
    totalOtHoursDelta: number;
  };
}

export interface TimeCardAdjustmentApplyResponse {
  duplicate: boolean;
  batchId: string;
  scope?: 'SINGLE' | 'BULK';
  createdCount: number;
  cappedCount: number;
  skippedCount: number;
  skipped?: Array<{ employeeId: string; employeeCode: string; fullName: string; reason: string }>;
  adjustments: TimeCardAdjustmentItem[];
}

export async function getTimeCardReport(filters: ReportFilters): Promise<TimeCardResponse> {
  const tId = getCurrentTenantId() || 'default';
  const p = new URLSearchParams();
  if (tId) p.set('tenantId', tId);
  if (filters.month) p.set('month', filters.month);
  else if (filters.dateFrom) p.set('month', filters.dateFrom.slice(0, 7));
  if (filters.employeeQuery) p.set('employeeId', filters.employeeQuery);
  if (filters.workerType) p.set('workerType', filters.workerType);
  if (filters.employeeType) p.set('employeeType', filters.employeeType);
  if (filters.businessPartner) p.set('businessPartnerId', filters.businessPartner);

  try {
    const r = await apiFetch(API_URL + '/reports/time-card?' + p.toString());
    if (r.ok) {
      const data = await r.json();
      if (data?.cards) return data as TimeCardResponse;
    }
  } catch (e) {
    console.warn('Failed to fetch time card report:', e);
  }
  return {
    month: filters.month || new Date().toISOString().slice(0, 7),
    monthLabel: 'Current Month',
    totalCards: 0,
    cards: [],
  };
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.error === 'string' && body.error.trim()) return body.error;
  } catch {
    // ignore JSON parse failure
  }
  return fallback;
}

export async function previewTimeCardAdjustments(
  payload: TimeCardAdjustmentRequest
): Promise<TimeCardAdjustmentPreviewResponse> {
  const tId = getCurrentTenantId();
  const qs = tId ? `?tenantId=${encodeURIComponent(tId)}` : '';
  const r = await apiFetch(`${API_URL}/time-cards/adjustments/preview${qs}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!r.ok) {
    throw new Error(await parseErrorResponse(r, 'Failed to preview time card adjustments.'));
  }
  return r.json();
}

export async function applyTimeCardAdjustments(
  payload: TimeCardAdjustmentRequest
): Promise<TimeCardAdjustmentApplyResponse> {
  const tId = getCurrentTenantId();
  const qs = tId ? `?tenantId=${encodeURIComponent(tId)}` : '';
  const r = await apiFetch(`${API_URL}/time-cards/adjustments${qs}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!r.ok) {
    throw new Error(await parseErrorResponse(r, 'Failed to apply time card adjustments.'));
  }
  return r.json();
}

export async function getTimeCardAdjustments(params: {
  month?: string;
  employeeId?: string;
  batchId?: string;
}): Promise<TimeCardAdjustmentItem[]> {
  const p = new URLSearchParams();
  const tId = getCurrentTenantId();
  if (tId) p.set('tenantId', tId);
  if (params.month) p.set('month', params.month);
  if (params.employeeId) p.set('employeeId', params.employeeId);
  if (params.batchId) p.set('batchId', params.batchId);
  const r = await apiFetch(`${API_URL}/time-cards/adjustments?${p.toString()}`);
  if (!r.ok) {
    throw new Error(await parseErrorResponse(r, 'Failed to load adjustment history.'));
  }
  const data = await r.json();
  return Array.isArray(data?.items) ? data.items : [];
}

export async function reverseTimeCardAdjustment(
  id: string,
  reason: string
): Promise<{ adjustment: TimeCardAdjustmentItem | null; reversedCount: number }> {
  const tId = getCurrentTenantId();
  const qs = tId ? `?tenantId=${encodeURIComponent(tId)}` : '';
  const r = await apiFetch(`${API_URL}/time-cards/adjustments/${encodeURIComponent(id)}/reverse${qs}`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  if (!r.ok) {
    throw new Error(await parseErrorResponse(r, 'Failed to reverse adjustment.'));
  }
  return r.json();
}

export async function reverseTimeCardAdjustmentBatch(
  batchId: string,
  reason: string
): Promise<{ batchId: string; reversedCount: number }> {
  const tId = getCurrentTenantId();
  const qs = tId ? `?tenantId=${encodeURIComponent(tId)}` : '';
  const r = await apiFetch(
    `${API_URL}/time-cards/adjustments/batch/${encodeURIComponent(batchId)}/reverse${qs}`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }
  );
  if (!r.ok) {
    throw new Error(await parseErrorResponse(r, 'Failed to reverse adjustment batch.'));
  }
  return r.json();
}

// ── 6. Excel Export Service ──────────────────────────────────────────────────

import type { Tenant } from '../../auth/services/authService';
import {
  exportSummaryToExcel,
  exportDayOtSummaryToExcel,
  exportBpBillToExcel,
  exportErpUploadToExcel,
  exportRunningChartToExcel,
  exportOperatorErpToExcel,
  exportOperatorErpToCsv,
  exportSubcontractorDeductionToExcel,
  exportEquipmentErpToExcel,
  exportEquipmentSummaryToExcel,
  exportTimeCardToExcel,
  exportManpowerSheetToExcel,
} from './excelExport';

export { exportTimeCardToExcel, exportManpowerSheetToExcel };

/**
 * Trigger Excel file download.
 */
export async function exportReport(
  type: ReportType,
  filters: ReportFilters,
  tenant: Tenant,
  preparedBy: string
): Promise<void> {
  if (type === 'summary') {
    const data = await getSummaryReport(filters);
    await exportSummaryToExcel(data, tenant, preparedBy, filters);
  } else if (type === 'day-ot-summary') {
    const data = await getDayOtSummaryReport(filters);
    await exportDayOtSummaryToExcel(data, tenant, preparedBy, filters);
  } else if (type === 'bp-bill') {
    const data = await getBpBillReport(filters);
    await exportBpBillToExcel(data, tenant, preparedBy, filters);
  } else if (type === 'subcontractor-deduction') {
    const data = await getSubcontractorDeductionReport(filters);
    await exportSubcontractorDeductionToExcel(data);
  } else if (type === 'erp-upload') {
    const data = await getErpUploadReport(filters);
    await exportErpUploadToExcel(data, tenant, preparedBy, filters);
  } else if (type === 'running-chart') {
    const data = await getRunningChartReport(filters);
    await exportRunningChartToExcel(data, tenant, preparedBy, filters);
  } else if (type === 'equipment-erp-upload') {
    const data = await getEquipmentErpUploadReport(filters);
    await exportEquipmentErpToExcel(data);
  } else if (type === 'equipment-summary') {
    const data = await getEquipmentSummaryReport(filters, { preparedBy });
    await exportEquipmentSummaryToExcel(data, tenant, preparedBy, filters);
  } else if (type === 'time-card') {
    const data = await getTimeCardReport(filters);
    await exportTimeCardToExcel(data, tenant, preparedBy);
  } else if (type === 'operator-erp-upload') {
    const data = await getOperatorErpUploadReport(filters);
    await exportOperatorErpToExcel(data);
  }
}

export interface ReportsHubStats {
  labor: {
    totalWorkers: number;
    monthlyHours: number;
    subcontractorsCount: number;
    reportsCount: number;
  };
  operator: {
    totalOperators: number;
    monthlyHours: number;
    reportsCount: number;
  };
  equipment: {
    totalEquipment: number;
    monthlyAssignments: number;
    reportsCount: number;
  };
}

export async function getReportsHubStats(): Promise<ReportsHubStats> {
  try {
    const currentTenant = getCurrentTenantId();
    const query = currentTenant ? `?tenantId=${currentTenant}` : '';
    const r = await apiFetch(`${API_URL}/reports/hub-stats${query}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (err) {
    console.warn('Failed to fetch hub stats, using fallbacks:', err);
  }
  return {
    labor: { totalWorkers: 120, monthlyHours: 2450, subcontractorsCount: 8, reportsCount: 5 },
    operator: { totalOperators: 24, monthlyHours: 680, reportsCount: 4 },
    equipment: { totalEquipment: 45, monthlyAssignments: 180, reportsCount: 3 },
  };
}

export interface EquipmentRunningChartItem {
  id: string;
  date: string;
  equipmentId: string;
  equipmentCode: string;
  equipmentName: string;
  vehicleNo: string;
  magaNo: string;
  condition: string;
  primaryUnit: string;
  supervisorName: string;
  initialMeter: number;
  finalMeter: number;
  netRunningHours: number;
  workingHours: number;
  idleHours: number;
  breakdownHours: number;
  fuelLiters: number;
  remarks: string;
  status: string;
}

export interface EquipmentRunningChartResponse {
  items: EquipmentRunningChartItem[];
  totals: {
    totalRecords: number;
    totalNetHours: number;
    totalWorkingHours: number;
    totalIdleHours: number;
    totalFuelLiters: number;
  };
}

export async function getEquipmentRunningChartReport(
  filters: ReportFilters
): Promise<EquipmentRunningChartResponse> {
  const p = new URLSearchParams();
  const currentTenant = getCurrentTenantId();
  if (currentTenant) p.set('tenantId', currentTenant);
  if (filters.dateFrom) p.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) p.set('dateTo', filters.dateTo);
  if (filters.equipmentQuery) p.set('equipmentQuery', filters.equipmentQuery);
  if (filters.condition) p.set('condition', filters.condition);

  try {
    const r = await apiFetch(`${API_URL}/reports/equipment-running-chart?${p.toString()}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (err) {
    console.warn('Failed to fetch equipment running chart, falling back:', err);
  }

  return {
    items: [],
    totals: {
      totalRecords: 0,
      totalNetHours: 0,
      totalWorkingHours: 0,
      totalIdleHours: 0,
      totalFuelLiters: 0,
    },
  };
}

export interface EquipmentSummaryRow {
  id: string;
  vehicleOrMagaNo: string;
  equipmentName: string;
  businessPartner: string;
  condition: string;
  unit: string;
  minUtilization: string;
  totalUtilization: string;
  totalMileage: string;
}

export interface EquipmentSummaryResponse {
  sheetTitle: string;
  companyName: string;
  address: string;
  phone: string;
  fax: string;
  email: string;
  date: string;
  dateFrom?: string;
  dateTo?: string;
  periodText?: string;
  sheetNo?: string;
  preparedBy?: string;
  projectCentre: string;
  totalRecords: number;
  rows: EquipmentSummaryRow[];
  totals?: {
    totalUtilization: number;
    totalMileage: number;
  };
}

export async function getEquipmentSummaryReport(
  filters: ReportFilters,
  extra?: { preparedBy?: string; projectCentre?: string }
): Promise<EquipmentSummaryResponse> {
  const p = new URLSearchParams();
  const currentTenant = getCurrentTenantId();
  if (currentTenant) p.set('tenantId', currentTenant);
  if (filters.dateFrom) p.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) p.set('dateTo', filters.dateTo);
  if (filters.month) p.set('month', filters.month);
  if (filters.equipmentQuery) p.set('equipmentQuery', filters.equipmentQuery);
  if (filters.condition) p.set('condition', filters.condition);
  if (extra?.preparedBy) p.set('preparedBy', extra.preparedBy);
  if (extra?.projectCentre) p.set('projectCentre', extra.projectCentre);

  try {
    const r = await apiFetch(`${API_URL}/reports/equipment-summary?${p.toString()}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (err) {
    console.warn('Failed to fetch equipment summary, falling back:', err);
  }

  const periodText = filters.dateFrom && filters.dateTo && filters.dateFrom !== filters.dateTo
    ? `${filters.dateFrom} to ${filters.dateTo}`
    : (filters.dateTo || filters.dateFrom || new Date().toISOString().split('T')[0]);

  return {
    sheetTitle: 'EQUIPMENT ENTRY SHEET',
    companyName: 'Mäga Engineering (Pvt) Ltd',
    address: '200, Nawala Road, Narahenpita, Colombo 05, Sri Lanka',
    phone: '2808835-44',
    fax: '2808846-48',
    email: 'maga@maga.lk',
    date: filters.dateTo || filters.dateFrom || new Date().toISOString().split('T')[0],
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    periodText,
    sheetNo: `EES-${(filters.dateFrom || filters.dateTo || new Date().toISOString()).slice(0, 7).replace('-', '')}`,
    preparedBy: extra?.preparedBy || 'Site Supervisor / Plant Eng.',
    projectCentre: extra?.projectCentre || 'Maga Central Project Operations',
    totalRecords: 0,
    rows: [],
    totals: {
      totalUtilization: 0,
      totalMileage: 0,
    },
  };
}

export interface EquipmentErpUploadRow {
  equipment: string;
  condition: string;
  unit: string;
  date: string;
  activity: string;
  utilization: string;
}

export interface EquipmentErpUploadResponse {
  date: string;
  activityCode: string;
  totalRows: number;
  rows: EquipmentErpUploadRow[];
}

export async function getEquipmentErpUploadReport(
  filters: ReportFilters
): Promise<EquipmentErpUploadResponse> {
  const p = new URLSearchParams();
  const currentTenant = getCurrentTenantId();
  if (currentTenant) p.set('tenantId', currentTenant);
  if (filters.dateFrom) p.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) p.set('dateTo', filters.dateTo);
  if (filters.month) p.set('month', filters.month);
  if (filters.condition) p.set('condition', filters.condition);
  if (filters.activityCode) p.set('activityCode', filters.activityCode);

  try {
    const r = await apiFetch(`${API_URL}/reports/equipment-erp-upload?${p.toString()}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (err) {
    console.warn('Failed to fetch equipment ERP upload, falling back:', err);
  }

  return {
    date: '31-10-2026',
    activityCode: filters.activityCode || '00-00-10-00',
    totalRows: 0,
    rows: [],
  };
}


export interface OperatorErpUploadRow {
  id: string;
  employee: string;
  employeeName: string;
  date: string;
  equipment: string;
  condition: string;
  unit: string;
  hours: string;
  overtimeHours: string;
  remarks: string;
  isOtRow?: boolean;
  isPendingTransfer?: boolean;
  payrollStatus?: string;
  lockReason?: string | null;
}

export interface OperatorErpUploadResponse {
  dateFrom?: string;
  dateTo?: string;
  month?: string;
  totalRows: number;
  totalHours: number;
  totalOtHours: number;
  rows: OperatorErpUploadRow[];
}

export async function getOperatorErpUploadReport(
  filters: ReportFilters
): Promise<OperatorErpUploadResponse> {
  const p = new URLSearchParams();
  const currentTenant = getCurrentTenantId();
  if (currentTenant) p.set('tenantId', currentTenant);
  if (filters.dateFrom) p.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) p.set('dateTo', filters.dateTo);
  if (filters.month) p.set('month', filters.month);
  if (filters.employeeQuery) p.set('employeeQuery', filters.employeeQuery);
  if (filters.businessPartner) p.set('businessPartner', filters.businessPartner);
  if (filters.employeeType) p.set('employeeType', filters.employeeType);
  if (filters.equipmentQuery) p.set('equipmentQuery', filters.equipmentQuery);
  if (filters.condition) p.set('condition', filters.condition);

  try {
    const r = await apiFetch(`${API_URL}/reports/operator-erp-upload?${p.toString()}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (err) {
    console.warn('Failed to fetch operator ERP upload, falling back:', err);
  }

  return {
    totalRows: 0,
    totalHours: 0,
    totalOtHours: 0,
    rows: [],
  };
}

export interface SubcontractorDeductionItem {
  id: string;
  date: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeType: string;
  sourcePartnerCode?: string;
  sourcePartner: string;
  tradeGroup: string;
  inTime: string;
  outTime: string;
  activityCode: string;
  activityDescription: string;
  splitHours: number;
  normalHours: number;
  otHours: number;
  dailyRate: number;
  hourlyRate: number;
  hourlyOtRate: number;
  normalAmount: number;
  otAmount: number;
  deductionAmount: number;
}

export interface SubcontractorDeductionGroup {
  subcontractorId: string;
  subcontractorCode: string;
  subcontractorName: string;
  workerCount: number;
  totalSplitHours: number;
  totalNormalHours: number;
  totalOtHours: number;
  totalDeductionAmount: number;
  items: SubcontractorDeductionItem[];
}

export interface SubcontractorDeductionResponse {
  dateFrom: string | null;
  dateTo: string | null;
  grandTotalHours: number;
  grandTotalNormalHours: number;
  grandTotalOtHours: number;
  grandTotalDeduction: number;
  groups: SubcontractorDeductionGroup[];
}

export async function getSubcontractorDeductionReport(
  filters: ReportFilters
): Promise<SubcontractorDeductionResponse> {
  try {
    const qs = buildParams(filters);
    const r = await apiFetch(`${API_URL}/reports/subcontractor-deduction?${qs}`);
    if (r.ok) {
      return await r.json();
    }
  } catch (err) {
    console.warn('Failed to fetch subcontractor deduction report:', err);
  }
  return {
    dateFrom: filters.dateFrom || null,
    dateTo: filters.dateTo || null,
    grandTotalHours: 0,
    grandTotalNormalHours: 0,
    grandTotalOtHours: 0,
    grandTotalDeduction: 0,
    groups: [],
  };
}

export interface ManpowerSupervisorOption {
  id: string;
  fullName: string;
  username: string;
}

export interface ManpowerColumn {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  isOperator: boolean;
  inTime: string;
  outTime: string;
  normalHours: number;
  otHours: number;
  totalDistributedHours: number;
}

export interface ManpowerRow {
  key: string;
  rowType: 'activity' | 'equipment';
  code: string;
  description: string;
  unit: string;
  hoursByEmployee: Record<string, number>;
  rowTotalHours: number;
}

export interface ManpowerSupervisorSheet {
  supervisorId: string;
  supervisorName: string;
  columns: ManpowerColumn[];
  rows: ManpowerRow[];
  totals: {
    workerCount: number;
    laborCount: number;
    operatorCount: number;
    totalNormalHours: number;
    totalOtHours: number;
    grandTotalHours: number;
  };
}

export interface ManpowerSheetResponse {
  meta: {
    companyName: string;
    address: string;
    tel: string;
    fax: string;
    email: string;
    projectName: string;
    projectCode: string;
    date: string;
    displayDate: string;
    monthName: string;
    supervisorId: string | null;
    supervisorName: string;
    workerType?: 'all' | 'labor' | 'operator';
  };
  supervisors: ManpowerSupervisorOption[];
  sheets: ManpowerSupervisorSheet[];
}

export async function getManpowerSheetReport(params: {
  date: string;
  supervisorId?: string;
  employeeQuery?: string;
  status?: string;
  workerType?: 'all' | 'labor' | 'operator';
}): Promise<ManpowerSheetResponse> {
  const p = new URLSearchParams();
  const currentTenant = getCurrentTenantId();
  if (currentTenant) p.set('tenantId', currentTenant);
  if (params.date) p.set('date', params.date);
  if (params.supervisorId) p.set('supervisorId', params.supervisorId);
  if (params.employeeQuery) p.set('employeeQuery', params.employeeQuery);
  if (params.status) p.set('status', params.status);
  if (params.workerType) p.set('workerType', params.workerType);

  const r = await apiFetch(`${API_URL}/reports/manpower-sheet?${p.toString()}`);
  if (!r.ok) {
    const errBody = await r.json().catch(() => ({}));
    throw new Error(errBody?.error || 'Failed to load manpower distribution sheet');
  }
  return await r.json();
}

export {
  exportSummaryToExcel,
  exportDayOtSummaryToExcel,
  exportBpBillToExcel,
  exportErpUploadToExcel,
  exportRunningChartToExcel,
  exportOperatorErpToExcel,
  exportOperatorErpToCsv,
  exportSubcontractorDeductionToExcel,
};

