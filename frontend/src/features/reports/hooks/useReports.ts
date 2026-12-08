/**
 * useReports.ts — State management hook for multi-tab reports.
 *
 * Handles:
 *   - Active tab selection (Summary, Day & OT Summary, BP Bill, ERP Upload)
 *   - Dynamic filter inputs
 *   - Async report generation per tab
 *   - Excel export file download trigger
 */
import { useState, useCallback, useMemo, useEffect } from 'react';
import { toast } from '../../../context/ToastContext';
import type {
  ReportType,
  ReportFilters,
  SummaryReportResponse,
  DayOtSummaryResponse,
  BpBillResponse,
  SubcontractorDeductionResponse,
  ErpUploadResponse,
  RunningChartResponse,
  EquipmentRunningChartResponse,
  EquipmentSummaryResponse,
  EquipmentErpUploadResponse,
  OperatorErpUploadResponse,
} from '../services/reportService';
import * as svc from '../services/reportService';
import { cacheManager } from '../../../utils/cacheManager';

import { useAuth } from '../../../context/AuthContext';
import { getTenantById } from '../../auth/services/authService';

function getDefaultFilters(defaultWorkerType: 'labor' | 'operator' = 'labor'): ReportFilters {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return {
    dateFrom: `${year}-${month}-01`,
    dateTo: `${year}-${month}-${day}`,
    employeeQuery: '',
    businessPartner: '',
    activityCode: '',
    workerType: defaultWorkerType,
    employeeType: '',
  };
}

export function useReports() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<ReportType>(
    () => cacheManager.get<ReportType>('reports:active-tab') || 'summary'
  );
  const [filters, setFilters] = useState<ReportFilters>(() => {
    const cached = cacheManager.get<ReportFilters>('reports:active-filters');
    if (cached && (cached.dateFrom?.startsWith('2026-08') || !cached.dateFrom)) {
      return getDefaultFilters();
    }
    return cached || getDefaultFilters();
  });

  // Result states — always start empty on page mount (force fresh fetch on every visit)
  const [summaryData, setSummaryData] = useState<SummaryReportResponse | null>(null);
  const [dayOtData, setDayOtData] = useState<DayOtSummaryResponse | null>(null);
  const [bpBillData, setBpBillData] = useState<BpBillResponse | null>(null);
  const [subcontractorDeductionData, setSubcontractorDeductionData] = useState<SubcontractorDeductionResponse | null>(null);
  const [erpData, setErpData] = useState<ErpUploadResponse | null>(null);
  const [runningChartData, setRunningChartData] = useState<RunningChartResponse | null>(null);
  const [equipmentRunningChartData, setEquipmentRunningChartData] = useState<EquipmentRunningChartResponse | null>(null);
  const [equipmentSummaryData, setEquipmentSummaryData] = useState<EquipmentSummaryResponse | null>(null);
  const [equipmentErpData, setEquipmentErpData] = useState<EquipmentErpUploadResponse | null>(null);
  const [operatorErpData, setOperatorErpData] = useState<OperatorErpUploadResponse | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingActivityCodes, setIsLoadingActivityCodes] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  // Always false on mount — user must click "Run Report" each time they visit the page
  const [hasQueried, setHasQueried] = useState<boolean>(false);

  // Options for dropdown filters
  const [businessPartners, setBusinessPartners] = useState<string[]>(
    () => cacheManager.get<string[]>('reports:filter-opts:bp') || []
  );
  const [businessPartnerDetails, setBusinessPartnerDetails] = useState<{ code: string; name: string }[]>([]);
  const [activityCodes, setActivityCodes] = useState<{ code: string; description: string }[]>([]);

  useEffect(() => {
    // Clear stale result caches on every page mount — ensures fresh data on next query
    cacheManager.invalidate('reports:last-summary');
    cacheManager.invalidate('reports:last-day-ot');
    cacheManager.invalidate('reports:last-bp-bill');
    cacheManager.invalidate('reports:last-erp');
    cacheManager.invalidate('reports:last-running-chart');
    cacheManager.invalidate('reports:last-equipment-running-chart');
    cacheManager.invalidate('reports:last-equipment-summary');
    cacheManager.invalidate('reports:last-equipment-erp');
    cacheManager.invalidate('reports:last-operator-erp');
    // Load business partner options
    svc.getBusinessPartnerOptions().then(setBusinessPartners);
    svc.getBusinessPartnerDetailOptions().then(setBusinessPartnerDetails);
  }, []);

  // Dynamically load activity codes that actually occurred within the selected date range & employee scope
  useEffect(() => {
    if (activeTab !== 'erp-upload' && activeTab !== 'equipment-erp-upload') return;
    let cancelled = false;
    setIsLoadingActivityCodes(true);
    svc
      .getActivityCodeOptions({
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
        workerType: filters.workerType,
        employeeType: filters.employeeType,
        reportType: activeTab,
      })
      .then((codes) => {
        if (cancelled) return;
        setActivityCodes(codes);
        setFilters((prev) => {
          if (
            prev.activityCode &&
            !codes.some((c) => c.code.toUpperCase() === prev.activityCode!.toUpperCase())
          ) {
            const updated = { ...prev, activityCode: undefined };
            cacheManager.set('reports:active-filters', updated);
            return updated;
          }
          return prev;
        });
      })
      .finally(() => {
        if (!cancelled) setIsLoadingActivityCodes(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, filters.dateFrom, filters.dateTo, filters.workerType, filters.employeeType]);

  // Update a single filter field
  const updateFilter = useCallback((key: keyof ReportFilters, value: string) => {
    setFilters((prev) => {
      const updated = {
        ...prev,
        [key]: value || undefined,
      };
      cacheManager.set('reports:active-filters', updated);
      return updated;
    });
  }, []);

  // Reset all filters to default
  const resetFilters = useCallback(() => {
    const currentWorkerType = (filters.workerType as 'labor' | 'operator') || 'labor';
    const defaults = getDefaultFilters(currentWorkerType);
    setFilters(defaults);
    cacheManager.set('reports:active-filters', defaults);
    setHasQueried(false);
  }, [filters.workerType]);

  // Switch tab — keep hasQueried based on whether current tab has data in state
  const handleTabChange = useCallback((tab: ReportType) => {
    setActiveTab(tab);
    cacheManager.set('reports:active-tab', tab);
    // hasQueried reflects whether the newly selected tab has results in current session
    const hasResult = (
      (tab === 'summary' && !!summaryData && summaryData.items.length > 0) ||
      (tab === 'day-ot-summary' && !!dayOtData && dayOtData.items.length > 0) ||
      (tab === 'bp-bill' && !!bpBillData && bpBillData.groups.length > 0) ||
      (tab === 'subcontractor-deduction' && !!subcontractorDeductionData && subcontractorDeductionData.groups.length > 0) ||
      (tab === 'erp-upload' && !!erpData && erpData.rows.length > 0) ||
      (tab === 'running-chart' && !!runningChartData && runningChartData.items.length > 0) ||
      (tab === 'equipment-running-chart' && !!equipmentRunningChartData && equipmentRunningChartData.items.length > 0) ||
      (tab === 'equipment-summary' && !!equipmentSummaryData && equipmentSummaryData.rows.length > 0) ||
      (tab === 'equipment-erp-upload' && !!equipmentErpData && equipmentErpData.rows.length > 0) ||
      (tab === 'operator-erp-upload' && !!operatorErpData && operatorErpData.rows.length > 0)
    );
    setHasQueried(hasResult);
  }, [summaryData, dayOtData, bpBillData, subcontractorDeductionData, erpData, runningChartData, equipmentRunningChartData, equipmentSummaryData, equipmentErpData, operatorErpData]);

  // Execute report query for the active tab
  const runQuery = useCallback(async () => {
    setIsLoading(true);
    setHasQueried(true);
    setError(null);
    // Invalidate report query caches to ensure fresh data from backend
    cacheManager.invalidate('reports');

    try {
      if (activeTab === 'summary') {
        const res = await svc.getSummaryReport(filters);
        setSummaryData(res);
        cacheManager.set('reports:last-summary', res);
      } else if (activeTab === 'day-ot-summary') {
        const res = await svc.getDayOtSummaryReport(filters);
        setDayOtData(res);
        cacheManager.set('reports:last-day-ot', res);
      } else if (activeTab === 'bp-bill') {
        const res = await svc.getBpBillReport(filters);
        setBpBillData(res);
        cacheManager.set('reports:last-bp-bill', res);
      } else if (activeTab === 'subcontractor-deduction') {
        const res = await svc.getSubcontractorDeductionReport(filters);
        setSubcontractorDeductionData(res);
      } else if (activeTab === 'erp-upload') {
        const res = await svc.getErpUploadReport(filters);
        setErpData(res);
        cacheManager.set('reports:last-erp', res);
      } else if (activeTab === 'running-chart') {
        const res = await svc.getRunningChartReport(filters);
        setRunningChartData(res);
        cacheManager.set('reports:last-running-chart', res);
      } else if (activeTab === 'equipment-running-chart') {
        const res = await svc.getEquipmentRunningChartReport(filters);
        setEquipmentRunningChartData(res);
        cacheManager.set('reports:last-equipment-running-chart', res);
      } else if (activeTab === 'equipment-summary') {
        const res = await svc.getEquipmentSummaryReport(filters, { preparedBy: user?.fullName });
        setEquipmentSummaryData(res);
        cacheManager.set('reports:last-equipment-summary', res);
      } else if (activeTab === 'equipment-erp-upload') {
        const res = await svc.getEquipmentErpUploadReport(filters);
        setEquipmentErpData(res);
        cacheManager.set('reports:last-equipment-erp', res);
      } else if (activeTab === 'operator-erp-upload') {
        const res = await svc.getOperatorErpUploadReport(filters);
        setOperatorErpData(res);
        cacheManager.set('reports:last-operator-erp', res);
      }
    } catch (err) {
      console.error('Failed to run report query:', err);
      const msg = err instanceof Error ? err.message : 'Failed to load report data. Please try again.';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [activeTab, filters, user]);

  // Auto-fetch report data when tab, worker category, or employee type changes
  useEffect(() => {
    if (activeTab !== 'time-card' && activeTab !== 'manpower-sheet') {
      runQuery();
    }
  }, [activeTab, filters.workerType, filters.employeeType]);

  // Export current report as Excel (.xlsx) file download with tenant letterhead
  const exportExcel = useCallback(async () => {
    setIsExporting(true);
    setError(null);
    try {
      const tenantId = user?.tenantId || 'tenant-001';
      const tenant = (await getTenantById(tenantId)) || {
        id: 'tenant-001',
        company_name: 'Mäga Engineering (Pvt) Ltd',
        subdomain: 'maga',
        address_line1: '200, Nawala Road,',
        address_line2: 'Narahenpita, Colombo 05, Sri Lanka',
        phone: '+94 11 2808835',
        fax: '+94 11 2808840',
        email: 'info@maga.lk',
      };
      const preparedBy = user?.fullName || 'Admin';

      await svc.exportReport(activeTab, filters, tenant, preparedBy);
      toast.success('Excel report downloaded.', { title: 'Exported' });
    } catch (err) {
      console.error('Failed to export report:', err);
      const msg = err instanceof Error ? err.message : 'Failed to export Excel report. Please try again.';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsExporting(false);
    }
  }, [activeTab, filters, user]);

  // Check if current active tab has data
  const hasResults = useMemo(() => {
    if (activeTab === 'summary') return !!summaryData && summaryData.items.length > 0;
    if (activeTab === 'day-ot-summary') return !!dayOtData && dayOtData.items.length > 0;
    if (activeTab === 'bp-bill') return !!bpBillData && bpBillData.groups.length > 0;
    if (activeTab === 'subcontractor-deduction') return !!subcontractorDeductionData && subcontractorDeductionData.groups.length > 0;
    if (activeTab === 'erp-upload') return !!erpData && erpData.rows.length > 0;
    if (activeTab === 'running-chart') return !!runningChartData && runningChartData.items.length > 0;
    if (activeTab === 'equipment-running-chart') return !!equipmentRunningChartData && equipmentRunningChartData.items.length > 0;
    if (activeTab === 'equipment-summary') return !!equipmentSummaryData && equipmentSummaryData.rows.length > 0;
    if (activeTab === 'equipment-erp-upload') return !!equipmentErpData && equipmentErpData.rows.length > 0;
    if (activeTab === 'operator-erp-upload') return !!operatorErpData && operatorErpData.rows.length > 0;
    return false;
  }, [activeTab, summaryData, dayOtData, bpBillData, subcontractorDeductionData, erpData, runningChartData, equipmentRunningChartData, equipmentSummaryData, equipmentErpData, operatorErpData]);

  return {
    activeTab,
    setActiveTab: handleTabChange,
    filters,
    updateFilter,
    resetFilters,
    runQuery,
    exportExcel,
    isLoading,
    isLoadingActivityCodes,
    isExporting,
    error,
    clearError: () => setError(null),
    hasQueried,
    hasResults,
    businessPartners,
    businessPartnerDetails,
    activityCodes,

    // Report data objects
    summaryData,
    dayOtData,
    bpBillData,
    subcontractorDeductionData,
    erpData,
    runningChartData,
    equipmentRunningChartData,
    equipmentSummaryData,
    equipmentErpData,
    operatorErpData,
  };
}
