/**
 * ReportsPage.tsx — Operations & Payroll Reports Studio.
 *
 * Provides:
 *   1. 3D Stacked Cards Overview Hub (matching user visual reference)
 *      - Card 1: Labor & Workforce Reports (Emerald/Teal 3D stacked deck)
 *      - Card 2: Operator & Machinery Drivers (Deep Purple/Indigo 3D stacked deck)
 *      - Card 3: Equipment & Plant Fleet (Sunset Orange/Amber 3D stacked deck)
 *   2. Inside Category Workspace:
 *      - Clean, modern, unified layout (neutral palette, crisp tables, no color clutter)
 *      - Back to Hub button + Category quick-switcher
 *      - Dedicated sub-reports per category (Time Cards, Running Charts, Attendance Matrices, ERP exports)
 */
import { useState, useCallback, useEffect } from 'react';
import { 
  Download, 
  Users, 
  HardHat, 
  Truck,
  ClipboardList,
  AlertCircle,
  X,
} from 'lucide-react';
import { useReports } from '../features/reports/hooks/useReports';
import type { ReportCategory } from '../features/reports/services/reportService';
import ReportTypeSelector from '../features/reports/components/ReportTypeSelector';
import ReportFiltersBar from '../features/reports/components/ReportFilters';
import SummaryTable from '../features/reports/components/SummaryTable';
import DayOtSummaryTable from '../features/reports/components/DayOtSummaryTable';
import BpBillTable from '../features/reports/components/BpBillTable';
import SubcontractorDeductionTable from '../features/reports/components/SubcontractorDeductionTable';
import ErpUploadTable from '../features/reports/components/ErpUploadTable';
import RunningChartTable from '../features/reports/components/RunningChartTable';
import { EquipmentRunningChartTable } from '../features/reports/components/EquipmentRunningChartTable';
import { EquipmentEntrySheetView } from '../features/reports/components/EquipmentEntrySheetView';
import { EquipmentErpUploadTable } from '../features/reports/components/EquipmentErpUploadTable';
import { OperatorErpUploadTable } from '../features/reports/components/OperatorErpUploadTable';
import { TimeCardReportView } from '../features/reports/components/TimeCardReportView';
import { ManpowerSheetView } from '../features/reports/components/ManpowerSheetView';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import ConstructionLottieLoader from '../components/ConstructionLottieLoader';

export default function ReportsPage() {
  const {
    activeTab,
    setActiveTab,
    filters,
    updateFilter,
    resetFilters,
    runQuery,
    exportExcel,
    isLoading,
    isLoadingActivityCodes,
    isExporting,
    error,
    clearError,
    hasQueried,
    hasResults,
    businessPartners,
    businessPartnerDetails,
    activityCodes,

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
  } = useReports();

  // Active Category State: 'labor' | 'operator' | 'equipment' | 'manpower'
  const [selectedCategory, setSelectedCategory] = useState<ReportCategory>(() => {
    if (activeTab === 'manpower-sheet') return 'manpower';
    if (
      activeTab === 'equipment-summary' ||
      activeTab === 'equipment-erp-upload' ||
      activeTab === 'equipment-running-chart'
    ) {
      return 'equipment';
    }
    if (activeTab === 'running-chart' || activeTab === 'operator-erp-upload') {
      return 'operator';
    }
    return 'labor';
  });

  // Ensure filters.workerType is strictly synchronized with selectedCategory on mount & changes
  useEffect(() => {
    const targetWorkerType = selectedCategory === 'operator' ? 'operator' : selectedCategory === 'labor' ? 'labor' : '';
    if (targetWorkerType && filters.workerType !== targetWorkerType) {
      updateFilter('workerType', targetWorkerType);
    }
  }, [selectedCategory, filters.workerType, updateFilter]);

  // Handle category selection
  const handleSelectCategory = useCallback((category: ReportCategory) => {
    setSelectedCategory(category);
    const workerType = category === 'operator' ? 'operator' : category === 'labor' ? 'labor' : '';
    updateFilter('workerType', workerType);
    if (category === 'labor') {
      setActiveTab('time-card');
    } else if (category === 'operator') {
      setActiveTab('summary');
    } else if (category === 'equipment') {
      setActiveTab('equipment-summary');
    } else if (category === 'manpower') {
      setActiveTab('manpower-sheet');
    }
  }, [setActiveTab, updateFilter]);

  const categoryTitle =
    selectedCategory === 'labor'
      ? 'Labor & Workforce Reports'
      : selectedCategory === 'operator'
      ? 'Operator & Machinery Reports'
      : selectedCategory === 'manpower'
      ? 'Daily Manpower Distribution Sheet'
      : 'Equipment & Fleet Reports';

  const hasDedicatedExportControl =
    activeTab === 'time-card' || activeTab === 'equipment-summary' || selectedCategory === 'manpower';

  return (
    <div className="w-full min-w-0 px-4 md:px-6 py-5 flex flex-col gap-5 print:p-0 print:gap-0 print:max-w-none">
      {/* ── Top Bar: PageHeader, Category Switcher & Export ── */}
      <div className="print:hidden">
        <PageHeader
          title={categoryTitle}
          breadcrumbs={[{ label: 'Operations' }, { label: 'Reports Studio' }]}
          actions={
            <>
              {/* Segmented Category Quick Switcher */}
              <div
                role="group"
                aria-label="Report category"
                className="flex flex-wrap items-center p-1 bg-slate-100 dark:bg-obsidian-800 rounded-lg border border-slate-200 dark:border-obsidian-700 text-xs max-w-full"
              >
                <button
                  type="button"
                  aria-pressed={selectedCategory === 'labor'}
                  onClick={() => handleSelectCategory('labor')}
                  className={[
                    'px-3 min-h-[36px] rounded-md font-semibold transition-all flex items-center gap-1.5 cursor-pointer',
                    selectedCategory === 'labor'
                      ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 border border-transparent',
                  ].join(' ')}
                >
                  <Users size={14} className={selectedCategory === 'labor' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-zinc-400'} />
                  <span>Labor</span>
                </button>

                <button
                  type="button"
                  aria-pressed={selectedCategory === 'operator'}
                  onClick={() => handleSelectCategory('operator')}
                  className={[
                    'px-3 min-h-[36px] rounded-md font-semibold transition-all flex items-center gap-1.5 cursor-pointer',
                    selectedCategory === 'operator'
                      ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 border border-transparent',
                  ].join(' ')}
                >
                  <HardHat size={14} className={selectedCategory === 'operator' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-zinc-400'} />
                  <span>Operator</span>
                </button>

                <button
                  type="button"
                  aria-pressed={selectedCategory === 'equipment'}
                  onClick={() => handleSelectCategory('equipment')}
                  className={[
                    'px-3 min-h-[36px] rounded-md font-semibold transition-all flex items-center gap-1.5 cursor-pointer',
                    selectedCategory === 'equipment'
                      ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 border border-transparent',
                  ].join(' ')}
                >
                  <Truck size={14} className={selectedCategory === 'equipment' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-zinc-400'} />
                  <span>Equipment</span>
                </button>

                <button
                  type="button"
                  aria-pressed={selectedCategory === 'manpower'}
                  onClick={() => handleSelectCategory('manpower')}
                  className={[
                    'px-3 min-h-[36px] rounded-md font-semibold transition-all flex items-center gap-1.5 cursor-pointer',
                    selectedCategory === 'manpower'
                      ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 border border-transparent',
                  ].join(' ')}
                >
                  <ClipboardList size={14} className={selectedCategory === 'manpower' ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-zinc-400'} />
                  <span>Manpower</span>
                </button>
              </div>

              {/* Export to Excel (hidden on views that render their own dedicated Export + Print toolbar) */}
              {!hasDedicatedExportControl && (
                <Button
                  variant="outline"
                  icon={<Download size={15} className="text-emerald-700 dark:text-emerald-400" />}
                  disabled={!hasResults || isLoading}
                  isLoading={isExporting}
                  loadingText="Exporting…"
                  onClick={exportExcel}
                  title={!hasResults ? 'Run a report with results before exporting' : 'Export current report to Excel'}
                >
                  Export Excel
                </Button>
              )}

            </>
          }
        />
      </div>

      {/* Visible Error Banner */}
      {error && (
        <div
          role="alert"
          className="bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/40 text-red-900 dark:text-red-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs print:hidden"
        >
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0" />
            <span className="font-semibold">{error}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={clearError}
            className="text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/25 p-1.5 rounded-lg cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Category Sub-Reports Tabs (hidden for standalone Manpower category) ── */}
      {selectedCategory !== 'manpower' && (
        <div className="print:hidden">
          <ReportTypeSelector
            activeTab={activeTab}
            onTabChange={setActiveTab}
            category={selectedCategory}
          />
        </div>
      )}

      {/* ── Report Views ── */}
      {selectedCategory === 'manpower' ? (
        <ManpowerSheetView />
      ) : activeTab === 'time-card' ? (
        <TimeCardReportView 
          businessPartners={businessPartnerDetails.length > 0 ? businessPartnerDetails : businessPartners} 
          defaultWorkerType={selectedCategory === 'operator' ? 'operator' : 'labor'} 
        />
      ) : (
        <>
          {/* Dynamic Filter Bar */}
          <ReportFiltersBar
            activeTab={activeTab}
            filters={filters}
            onFilterChange={updateFilter}
            onResetFilters={resetFilters}
            onQuery={runQuery}
            isLoading={isLoading}
            isLoadingActivityCodes={isLoadingActivityCodes}
            businessPartners={businessPartnerDetails.length > 0 ? businessPartnerDetails : businessPartners}
            activityCodes={activityCodes}
          />

          {/* Results State Area */}
          {!hasQueried && !isLoading && (
            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs">
              <EmptyState message="Set your filters and click 'Run / Filter' to generate verified records." />
            </div>
          )}

          {isLoading && (
            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm py-6">
              <ConstructionLottieLoader
                text="Compiling report data"
                subtext="Aggregating records and telemetry calculations..."
                minHeight="260px"
                maxWidth="320px"
              />
            </div>
          )}

          {hasQueried && !isLoading && !hasResults && (
            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs">
              <EmptyState message="No records found matching your specified filter criteria." />
            </div>
          )}

          {/* Render Table Corresponding to Active Tab */}
          {hasQueried && !isLoading && hasResults && (
            <div className="transition-opacity duration-200">
              {activeTab === 'summary' && summaryData && (
                <SummaryTable data={summaryData} />
              )}

              {activeTab === 'day-ot-summary' && dayOtData && (
                <DayOtSummaryTable data={dayOtData} />
              )}

              {activeTab === 'bp-bill' && bpBillData && (
                <BpBillTable data={bpBillData} />
              )}

              {activeTab === 'subcontractor-deduction' && subcontractorDeductionData && (
                <SubcontractorDeductionTable data={subcontractorDeductionData} />
              )}

              {activeTab === 'erp-upload' && erpData && (
                <ErpUploadTable data={erpData} />
              )}

              {activeTab === 'running-chart' && runningChartData && (
                <RunningChartTable data={runningChartData} />
              )}

              {activeTab === 'equipment-running-chart' && equipmentRunningChartData && (
                <EquipmentRunningChartTable data={equipmentRunningChartData} />
              )}

              {activeTab === 'equipment-summary' && equipmentSummaryData && (
                <EquipmentEntrySheetView 
                  data={equipmentSummaryData} 
                  onExportExcel={exportExcel} 
                  isExporting={isExporting} 
                />
              )}

              {activeTab === 'equipment-erp-upload' && equipmentErpData && (
                <EquipmentErpUploadTable data={equipmentErpData} />
              )}

              {activeTab === 'operator-erp-upload' && operatorErpData && (
                <OperatorErpUploadTable data={operatorErpData} />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
