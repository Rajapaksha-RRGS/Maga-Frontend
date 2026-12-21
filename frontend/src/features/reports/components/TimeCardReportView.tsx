/**
 * TimeCardReportView.tsx — Interactive Table & Official Time Card Studio.
 *
 * Implements:
 *   - Screen Real Estate & Readability: Clean, high-density Interactive Table View by default
 *   - Consistency Across All Reports: Matches BpBillTable & SummaryTable design language
 *   - Comprehensive Payroll Columns: Emp Code, Name, Trade, Contractor, Rate, Days, OT, Gross, Deductions, Net Pay
 *   - Quick-Access "View Card" Modal: Inspect 31-day daily In/Out grid & physical print sheet on demand
 *   - Excel Export: Downloads official Maga formatted Time Card & Wage workbook
 */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Printer, 
  ChevronLeft, 
  ChevronRight, 
  Download,
  Calendar,
  Search,
  Layers,
  FileText,
  Users,
  Clock,
  DollarSign,
  Eye,
  X,
  Building2,
  SlidersHorizontal,
  History,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import { TimeCardDocument } from './TimeCardDocument';
import { TimeCardAdjustmentModal } from './TimeCardAdjustmentModal';
import { TimeCardHistoryModal } from './TimeCardHistoryModal';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import { 
  getTimeCardReport, 
  exportTimeCardToExcel, 
  type TimeCardAdjustmentApplyResponse,
  type TimeCardResponse, 
  type TimeCardItem 
} from '../services/reportService';
import { useAuth } from '../../../context/AuthContext';
import { getTenantById } from '../../auth/services/authService';
import type { BusinessPartnerFilterOption } from '../../../components/SearchableBusinessPartnerSelect';

interface TimeCardReportViewProps {
  initialMonth?: string;
  businessPartners?: (BusinessPartnerFilterOption | string)[];
  defaultWorkerType?: 'all' | 'labor' | 'operator';
}

function formatLKR(amount: number): string {
  return amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const TimeCardReportView: React.FC<TimeCardReportViewProps> = ({
  initialMonth = new Date().toISOString().slice(0, 7),
  defaultWorkerType = 'all',
}) => {
  const { user } = useAuth();
  const canManageAdjustments = user?.role === 'admin' || user?.role === 'super_admin';
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [workerType, setWorkerType] = useState<'all' | 'labor' | 'operator'>(defaultWorkerType);

  useEffect(() => {
    if (defaultWorkerType && defaultWorkerType !== workerType) {
      setWorkerType(defaultWorkerType);
    }
  }, [defaultWorkerType]);
  const [searchQuery, setSearchQuery] = useState('');
  
  // View mode: 'table' (default modern table) vs 'card' (paper document view)
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [viewAllCards, setViewAllCards] = useState(false);
  
  // Modal for viewing individual official card from table view
  const [selectedModalCard, setSelectedModalCard] = useState<TimeCardItem | null>(null);

  // Selection & Adjustment / History modals
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<Set<string>>(new Set());
  const [adjustTargets, setAdjustTargets] = useState<TimeCardItem[]>([]);
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ employeeId?: string; label?: string } | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [data, setData] = useState<TimeCardResponse | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultWorkerType) {
      setWorkerType(defaultWorkerType);
    }
  }, [defaultWorkerType]);

  const fetchReport = useCallback(async (keepSelection = false) => {
    setLoading(true);
    setActionError(null);
    try {
      const res = await getTimeCardReport({
        month: selectedMonth,
        workerType: workerType,
        employeeType: 'INTERNAL',
      });
      setData(res);
      setCurrentIndex(0);
      if (!keepSelection) {
        setSelectedEmployeeIds(new Set());
      }
      setSelectedModalCard((prev) =>
        prev ? res.cards.find((c) => c.employeeId === prev.employeeId) || null : null
      );
    } catch (err) {
      console.error('Failed to load Time Card report:', err);
      setActionError(err instanceof Error ? err.message : 'Failed to load Time Card report.');
    } finally {
      setLoading(false);
    }
  }, [selectedMonth, workerType]);

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  const cards = data?.cards || [];

  // Filter cards by search query
  const filteredCards = useMemo(() => {
    if (!searchQuery.trim()) return cards;
    const q = searchQuery.toLowerCase();
    return cards.filter((c) => (
      c.employeeCode.toLowerCase().includes(q) ||
      c.callingName.toLowerCase().includes(q) ||
      c.fullName.toLowerCase().includes(q) ||
      c.trade.toLowerCase().includes(q) ||
      c.businessPartner.toLowerCase().includes(q)
    ));
  }, [cards, searchQuery]);

  // Aggregate KPI Totals
  const totals = useMemo(() => {
    let totalDays = 0;
    let totalOtHours = 0;
    let grossPay = 0;
    let deductions = 0;
    let netPay = 0;

    for (const c of filteredCards) {
      totalDays += c.totals?.totalDays || 0;
      totalOtHours += c.totals?.totalOtHours || 0;
      grossPay += c.totals?.grossPay || 0;
      deductions += c.totals?.deductions?.total || 0;
      netPay += c.totals?.netPay || 0;
    }

    return {
      workerCount: filteredCards.length,
      totalDays,
      totalOtHours,
      grossPay,
      deductions,
      netPay,
    };
  }, [filteredCards]);

  const activeCard: TimeCardItem | undefined = filteredCards[currentIndex];

  const allFilteredSelected =
    filteredCards.length > 0 && filteredCards.every((c) => selectedEmployeeIds.has(c.employeeId));
  const someFilteredSelected =
    filteredCards.some((c) => selectedEmployeeIds.has(c.employeeId)) && !allFilteredSelected;

  const selectedCards = useMemo(
    () => filteredCards.filter((c) => selectedEmployeeIds.has(c.employeeId)),
    [filteredCards, selectedEmployeeIds]
  );

  const toggleSelectAllFiltered = () => {
    setSelectedEmployeeIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredCards.forEach((c) => next.delete(c.employeeId));
      } else {
        filteredCards.forEach((c) => next.add(c.employeeId));
      }
      return next;
    });
  };

  const toggleSelectRow = (employeeId: string) => {
    setSelectedEmployeeIds((prev) => {
      const next = new Set(prev);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  };

  const openSingleAdjust = (card: TimeCardItem) => {
    setAdjustTargets([card]);
    setAdjustModalOpen(true);
    setSuccessBanner(null);
  };

  const openBulkAdjust = () => {
    if (selectedCards.length === 0) return;
    setAdjustTargets(selectedCards);
    setAdjustModalOpen(true);
    setSuccessBanner(null);
  };

  const handleAdjustmentApplied = async (res: TimeCardAdjustmentApplyResponse) => {
    const parts = [`Applied ${res.createdCount} adjustment${res.createdCount === 1 ? '' : 's'}`];
    if (res.cappedCount > 0) parts.push(`${res.cappedCount} capped at 0.00h OT`);
    if (res.skippedCount > 0) parts.push(`${res.skippedCount} skipped`);
    if (res.duplicate) parts.push('(duplicate request ignored)');
    setSuccessBanner(parts.join(' · '));
    setSelectedEmployeeIds(new Set());
    await fetchReport(false);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleExportExcel = async () => {
    if (!data) return;
    setIsExporting(true);
    setActionError(null);
    try {
      const tenantId = user?.tenantId || 'tenant-001';
      const tenant = await getTenantById(tenantId);
      const preparedBy = user?.fullName || 'Site Accountant / Time Keeper';
      await exportTimeCardToExcel(
        { ...data, cards: filteredCards },
        tenant || undefined,
        preparedBy,
        `Time_Card_Report_${selectedMonth}_${workerType}.xlsx`
      );
    } catch (err) {
      console.error('Failed to export Time Card report:', err);
      setActionError(err instanceof Error ? err.message : 'Failed to export Time Card Excel.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="print:hidden space-y-2">
        <FormErrorBanner message={actionError} />
        {data?.migrationPending && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle size={15} className="shrink-0" />
            <span>
              Time Card Adjustments database table is pending migration (
              <code className="font-mono">MF_L_TIME_CARD_ADJUSTMENT</code>). Base Time Cards and Rate Breakdown are active; apply migration to enable saving adjustments.
            </span>
          </div>
        )}
        {successBanner && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-xs text-emerald-900 dark:text-emerald-200">
            <span className="flex items-center gap-2 font-medium">
              <CheckCircle2 size={15} className="shrink-0" />
              {successBanner}
            </span>
            <button
              type="button"
              onClick={() => setSuccessBanner(null)}
              className="p-0.5 rounded hover:bg-emerald-200/60 dark:hover:bg-emerald-500/20 cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* ── KPI Metric Summary Cards (Consistent with BpBill & RunningChart) ── */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 print:hidden">
        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
          <span className="text-xs font-medium text-slate-600 dark:text-zinc-300 uppercase tracking-wide flex items-center gap-1.5">
            <Users size={14} className="text-slate-500 dark:text-zinc-400" /> Active Workers
          </span>
          <span className="text-xl font-semibold text-slate-900 dark:text-zinc-50 tabular-nums">
            {totals.workerCount} <span className="text-xs font-normal text-slate-600 dark:text-zinc-300">{workerType}s</span>
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
          <span className="text-xs font-medium text-slate-600 dark:text-zinc-300 uppercase tracking-wide flex items-center gap-1.5">
            <Calendar size={14} className="text-blue-600 dark:text-blue-400" /> Total Days
          </span>
          <span className="text-xl font-semibold text-slate-900 dark:text-zinc-50 tabular-nums">
            {totals.totalDays.toFixed(1)} <span className="text-xs font-normal text-slate-600 dark:text-zinc-300">days</span>
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
          <span className="text-xs font-medium text-slate-600 dark:text-zinc-300 uppercase tracking-wide flex items-center gap-1.5">
            <Clock size={14} className="text-amber-600 dark:text-amber-400" /> Total OT Hours
          </span>
          <span className="text-xl font-semibold text-amber-900 dark:text-amber-200 tabular-nums">
            {totals.totalOtHours.toFixed(1)} <span className="text-xs font-normal text-slate-600 dark:text-zinc-300">hrs</span>
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
          <span className="text-xs font-medium text-slate-600 dark:text-zinc-300 uppercase tracking-wide flex items-center gap-1.5">
            <DollarSign size={14} className="text-slate-500 dark:text-zinc-400" /> Gross Earnings
          </span>
          <span className="text-lg font-semibold text-slate-900 dark:text-zinc-50 tabular-nums">
            LKR {formatLKR(totals.grossPay)}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-emerald-200/90 dark:border-emerald-500/30 bg-emerald-50/30 p-3.5 flex flex-col gap-1 shadow-2xs col-span-2 sm:col-span-1">
          <span className="text-xs font-medium text-emerald-800 dark:text-emerald-300 uppercase tracking-wide flex items-center gap-1.5">
            <DollarSign size={14} className="text-emerald-700 dark:text-emerald-400" /> Net Payable
          </span>
          <span className="text-lg font-bold text-emerald-950 dark:text-emerald-200 tabular-nums">
            LKR {formatLKR(totals.netPay)}
          </span>
        </div>
      </div>

      {/* ── Filter Bar & Actions Toolbar (Print Hidden) ── */}
      <div className="bg-white dark:bg-obsidian-900 p-3.5 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          
          {/* Left Controls: Month & Search */}
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            {/* Month Picker */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="tc-month-picker" className="text-xs font-semibold text-slate-600 dark:text-zinc-300 flex items-center gap-1">
                <Calendar size={13} className="text-slate-500 dark:text-zinc-400" />
                <span>Month:</span>
              </label>
              <input
                id="tc-month-picker"
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="px-2.5 min-h-[36px] text-xs font-semibold rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-blue-600 font-mono"
              />
            </div>

            {/* Quick Search */}
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400" />
              <input
                type="text"
                aria-label="Search employee, name, or trade"
                placeholder="Search Emp, Name, Trade..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentIndex(0);
                }}
                className="w-full pl-8 pr-3 min-h-[36px] text-xs rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {/* Internal Only Indicator */}
            <div className="flex items-center">
              <span className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30 whitespace-nowrap">
                Internal Workers Only
              </span>
            </div>
          </div>

          {/* Right Controls: View Mode Toggle & Exports */}
          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Toggle: Table View vs Official Card Carousel */}
            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-obsidian-800 rounded-lg border border-slate-200 dark:border-obsidian-700 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={[
                  'px-2.5 py-1 rounded-md font-semibold transition-all flex items-center gap-1',
                  viewMode === 'table'
                    ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
                ].join(' ')}
              >
                <Layers size={13} />
                <span>Table View</span>
              </button>

              <button
                type="button"
                onClick={() => setViewMode('card')}
                className={[
                  'px-2.5 py-1 rounded-md font-semibold transition-all flex items-center gap-1',
                  viewMode === 'card'
                    ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
                ].join(' ')}
              >
                <FileText size={13} />
                <span>Card View</span>
              </button>
            </div>

            {/* History Button */}
            {canManageAdjustments && (
              <Button
                size="sm"
                variant="outline"
                icon={<History size={13} className="text-slate-600 dark:text-zinc-300" />}
                onClick={() => setHistoryTarget({})}
              >
                History
              </Button>
            )}

            {/* Export Excel Button */}
            <Button
              size="sm"
              variant="outline"
              icon={<Download size={13} className="text-emerald-700 dark:text-emerald-400" />}
              disabled={filteredCards.length === 0}
              isLoading={isExporting}
              loadingText="Exporting…"
              onClick={handleExportExcel}
            >
              Export Excel
            </Button>

            {/* Print Official Sheet Button */}
            <Button
              size="sm"
              variant="outline"
              icon={<Printer size={13} className="text-slate-600 dark:text-zinc-300" />}
              disabled={filteredCards.length === 0}
              onClick={handlePrint}
            >
              Print Official
            </Button>
          </div>
        </div>

        {/* Carousel pagination bar when in Card View */}
        {viewMode === 'card' && !viewAllCards && filteredCards.length > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-obsidian-700 text-xs">
            <span className="text-slate-600 dark:text-zinc-300 font-medium">
              Viewing Worker <strong>{currentIndex + 1}</strong> of <strong>{filteredCards.length}</strong>: <span className="text-slate-900 dark:text-zinc-50 font-semibold">{activeCard?.fullName}</span>
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewAllCards(true)}
                className="text-xs text-blue-700 dark:text-blue-400 hover:underline font-medium cursor-pointer"
              >
                View All Stacked
              </button>

              <div className="flex items-center gap-1 font-mono">
                <button
                  type="button"
                  aria-label="Previous worker card"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                  className="p-1.5 rounded-md border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 text-slate-700 dark:text-zinc-200 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="px-2 font-semibold text-slate-700 dark:text-zinc-200">
                  {currentIndex + 1} / {filteredCards.length}
                </span>
                <button
                  type="button"
                  aria-label="Next worker card"
                  disabled={currentIndex === filteredCards.length - 1}
                  onClick={() => setCurrentIndex((prev) => Math.min(filteredCards.length - 1, prev + 1))}
                  className="p-1.5 rounded-md border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 text-slate-700 dark:text-zinc-200 disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          </div>
        )}

        {viewMode === 'card' && viewAllCards && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-obsidian-700 text-xs">
            <span className="text-slate-500 dark:text-zinc-400 font-medium">
              Showing All <strong>{filteredCards.length}</strong> Time Cards (Stacked Print Mode)
            </span>
            <button
              type="button"
              onClick={() => setViewAllCards(false)}
              className="text-xs text-blue-700 dark:text-blue-400 hover:underline font-medium"
            >
              Back to Single Card Browse
            </button>
          </div>
        )}
      </div>

      {/* ── Bulk Selection Action Bar ── */}
      {canManageAdjustments && viewMode === 'table' && selectedCards.length > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-blue-500/60 bg-blue-50/95 dark:bg-[#121215]/95 backdrop-blur-md shadow-md print:hidden">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-900 dark:text-zinc-100">
            <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white font-mono">
              {selectedCards.length}
            </span>
            <span>
              worker{selectedCards.length === 1 ? '' : 's'} selected (from {filteredCards.length} visible)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedEmployeeIds(new Set())}
            >
              Clear
            </Button>
            <Button
              size="sm"
              icon={<SlidersHorizontal size={13} />}
              onClick={openBulkAdjust}
            >
              Bulk Adjust ({selectedCards.length})
            </Button>
          </div>
        </div>
      )}

      {/* ── Content View Area ── */}
      <div className={selectedModalCard ? 'print:hidden' : ''}>
      {loading ? (
        <div className="py-20 text-center bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs space-y-3">
          <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-600 dark:text-zinc-300 font-medium">Compiling Time Card records & wages...</p>
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="py-16 text-center bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs">
          <FileText className="w-10 h-10 text-slate-300 dark:text-zinc-600 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-slate-700 dark:text-zinc-200">No Time Cards Found</h3>
          <p className="text-xs text-slate-400 dark:text-zinc-400 mt-1">
            No work logs recorded for the selected month or filter.
          </p>
        </div>
      ) : viewMode === 'table' ? (
        /* ── INTERACTIVE TABLE VIEW (Matches BpBillTable & RunningChart) ── */
        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 shadow-2xs overflow-hidden">
          {/* Table Header Bar */}
          <div className="bg-slate-50/90 dark:bg-obsidian-850/90 border-b border-slate-200 dark:border-obsidian-700 px-4 py-2.5 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="p-1 bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 rounded-md">
                <FileText size={14} />
              </span>
              <h2 className="font-semibold text-slate-800 dark:text-zinc-100 text-xs sm:text-sm">
                {workerType === 'operator' ? 'Operator Time Cards & Wages' : 'Labor Time Cards & Wages'}
              </h2>
              <span className="text-xs text-slate-500 dark:text-zinc-400 bg-slate-200/70 dark:bg-obsidian-800/70 px-2 py-0.5 rounded-full font-medium">
                {filteredCards.length} records
              </span>
            </div>

            <span className="text-xs text-slate-500 dark:text-zinc-400 font-mono">
              Month: <strong className="text-slate-800 dark:text-zinc-100">{data?.monthLabel || selectedMonth}</strong>
            </span>
          </div>

          {/* Data Table */}
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-xs text-left border-collapse min-w-[950px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 font-semibold text-[11px] uppercase tracking-wider">
                  {canManageAdjustments && (
                    <th className="px-3 py-3 w-10 text-center">
                      <input
                        type="checkbox"
                        aria-label="Select all visible time cards"
                        checked={allFilteredSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredSelected;
                        }}
                        onChange={toggleSelectAllFiltered}
                        className="rounded border-slate-400 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="px-3.5 py-3 whitespace-nowrap">Emp Code</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Worker Name</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Trade / Designation</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Contractor / BP</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Daily Rate</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Days</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">OT Hours</th>
                  <th className="px-3.5 py-3 text-right whitespace-nowrap">Gross Pay</th>
                  <th className="px-3.5 py-3 text-right whitespace-nowrap">Deductions</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Net Payable</th>
                  <th className="px-3.5 py-3 text-center whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700 text-slate-700 dark:text-zinc-200">
                {filteredCards.map((c) => {
                  const isSelected = selectedEmployeeIds.has(c.employeeId);
                  const activeAdjCount = c.adjustmentSummary?.activeCount || 0;
                  const rateTooltip = c.rateBreakdown
                    ?.map((s) => `Days ${s.dateRangeLabel}: LKR ${formatLKR(s.dailyRate)} (${s.days.toFixed(1)}d, ${s.otHours.toFixed(1)}h OT)`)
                    .join('\n');

                  return (
                  <tr
                    key={c.employeeId}
                    className={[
                      'transition-colors',
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-500/10'
                        : 'hover:bg-slate-50/80 dark:hover:bg-obsidian-800/70',
                    ].join(' ')}
                  >
                    {/* Checkbox */}
                    {canManageAdjustments && (
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${c.fullName}`}
                          checked={isSelected}
                          onChange={() => toggleSelectRow(c.employeeId)}
                          className="rounded border-slate-400 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                      </td>
                    )}

                    {/* Emp Code */}
                    <td className="px-3.5 py-2.5 font-bold font-mono text-slate-900 dark:text-zinc-50 whitespace-nowrap">
                      {c.employeeCode}
                    </td>

                    {/* Name */}
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-800 dark:text-zinc-100">{c.fullName}</span>
                        {activeAdjCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setHistoryTarget({
                                employeeId: c.employeeId,
                                label: `${c.fullName} (${c.employeeCode})`,
                              })
                            }
                            title="View adjustment history"
                            className="px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300 hover:underline cursor-pointer"
                          >
                            Adj ({activeAdjCount})
                          </button>
                        )}
                      </div>
                      {c.callingName && (
                        <div className="text-[10px] text-slate-400 dark:text-zinc-400 font-medium">({c.callingName})</div>
                      )}
                    </td>

                    {/* Trade */}
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-200 text-[11px] font-medium">
                        {c.trade || 'General'}
                      </span>
                    </td>

                    {/* Business Partner */}
                    <td className="px-3.5 py-2.5 text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                      <span className="flex items-center gap-1">
                        <Building2 size={12} className="text-slate-400 dark:text-zinc-400" />
                        <span>{c.businessPartner || 'Direct'}</span>
                      </span>
                    </td>

                    {/* Daily Rate */}
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700 dark:text-zinc-200 tabular-nums whitespace-nowrap" title={rateTooltip}>
                      {c.hasMultipleRates && c.rateBreakdown && c.rateBreakdown.length > 1 ? (
                        <div className="flex flex-col items-end">
                          <span>
                            {formatLKR(c.rateBreakdown[0].dailyRate)} →{' '}
                            {formatLKR(c.rateBreakdown[c.rateBreakdown.length - 1].dailyRate)}
                          </span>
                          <span className="text-[9px] font-sans font-semibold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                            Rate Changed
                          </span>
                        </div>
                      ) : c.dailyRate > 0 ? (
                        formatLKR(c.dailyRate)
                      ) : (
                        '—'
                      )}
                    </td>

                    {/* Days */}
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-zinc-50 tabular-nums whitespace-nowrap">
                      {c.totals.totalDays.toFixed(1)}
                    </td>

                    {/* OT Hours */}
                    <td className="px-3 py-2.5 text-right font-mono text-amber-800 dark:text-amber-300 tabular-nums whitespace-nowrap">
                      <div>{c.totals.totalOtHours > 0 ? c.totals.totalOtHours.toFixed(2) : '—'}</div>
                      {(c.totals.otAdjustmentHours || 0) !== 0 && (
                        <div
                          className={`text-[9.5px] font-semibold ${
                            (c.totals.otAdjustmentHours || 0) > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {(c.totals.otAdjustmentHours || 0) > 0 ? '+' : ''}
                          {(c.totals.otAdjustmentHours || 0).toFixed(2)}h adj
                        </div>
                      )}
                    </td>

                    {/* Gross Pay */}
                    <td className="px-3.5 py-2.5 text-right font-mono text-slate-800 dark:text-zinc-100 tabular-nums whitespace-nowrap">
                      {c.totals.grossPay > 0 ? formatLKR(c.totals.grossPay) : '—'}
                    </td>

                    {/* Deductions */}
                    <td className="px-3.5 py-2.5 text-right font-mono text-rose-700 dark:text-rose-400 tabular-nums whitespace-nowrap">
                      {c.totals.deductions?.total > 0 ? `-${formatLKR(c.totals.deductions.total)}` : '—'}
                    </td>

                    {/* Net Payable */}
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-950 dark:text-emerald-200 tabular-nums whitespace-nowrap bg-emerald-50/30 dark:bg-emerald-500/10">
                      <div>{c.totals.netPay > 0 ? formatLKR(c.totals.netPay) : '0.00'}</div>
                      {(c.totals.excessDeduction || 0) > 0 && (
                        <div className="text-[9px] font-sans font-semibold text-rose-700 dark:text-rose-400">
                          Excess ded. {formatLKR(c.totals.excessDeduction || 0)}
                        </div>
                      )}
                    </td>

                    {/* Action: Adjust & View Card */}
                    <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {canManageAdjustments && (
                          <button
                            type="button"
                            onClick={() => openSingleAdjust(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 transition-colors cursor-pointer"
                          >
                            <SlidersHorizontal size={12} />
                            <span>Adjust</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedModalCard(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors cursor-pointer"
                        >
                          <Eye size={12} />
                          <span>View Card</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>

              {/* Grand Totals Footer Row */}
              <tfoot>
                <tr className="bg-slate-50 dark:bg-obsidian-850 border-t-2 border-slate-300 dark:border-obsidian-700 font-bold text-xs text-slate-800 dark:text-zinc-100">
                  <td colSpan={canManageAdjustments ? 6 : 5} className="px-4 py-3 text-right uppercase tracking-wide text-slate-900 dark:text-zinc-50">
                    Grand Total ({filteredCards.length} Workers):
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                    {totals.totalDays.toFixed(1)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-bold text-amber-900 dark:text-amber-200 tabular-nums">
                    {totals.totalOtHours.toFixed(2)}
                  </td>
                  <td className="px-3.5 py-3 text-right font-mono font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                    {formatLKR(totals.grossPay)}
                  </td>
                  <td className="px-3.5 py-3 text-right font-mono font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                    {totals.deductions > 0 ? `-${formatLKR(totals.deductions)}` : '0.00'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-emerald-950 dark:text-emerald-200 tabular-nums bg-emerald-50/50 dark:bg-emerald-500/10">
                    LKR {formatLKR(totals.netPay)}
                  </td>
                  <td className="px-3.5 py-3 text-center text-slate-400 dark:text-zinc-400">
                    —
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : (
        /* ── OFFICIAL PAPER CARD CAROUSEL VIEW ── */
        viewAllCards ? (
          <div className="space-y-8 overflow-x-auto max-w-full pb-2">
            {filteredCards.map((c) => (
              <div key={c.employeeId} className="print:break-after-page">
                <TimeCardDocument card={c} />
              </div>
            ))}
          </div>
        ) : (
          activeCard && (
            <div className="overflow-x-auto max-w-full pb-2">
              <TimeCardDocument card={activeCard} />
            </div>
          )
        )
      )}
      </div>

      {/* ── Individual Official Card Overlay Modal ── */}
      {selectedModalCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150 print:static print:inset-auto print:block print:p-0 print:bg-white">
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-obsidian-700 overflow-hidden print:max-w-none print:max-h-none print:overflow-visible print:shadow-none print:border-none print:rounded-none">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 flex items-center justify-between print:hidden">
              <div className="flex items-center gap-2">
                <FileText size={16} className="text-blue-700 dark:text-blue-400" />
                <h3 className="font-bold text-sm text-slate-800 dark:text-zinc-100">
                  Official Time Card — {selectedModalCard.fullName} ({selectedModalCard.employeeCode})
                </h3>
              </div>

              <div className="flex items-center gap-2">
                {canManageAdjustments && (
                  <button
                    type="button"
                    onClick={() => openSingleAdjust(selectedModalCard)}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal size={13} />
                    <span>Adjust</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handlePrint}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 transition-colors shadow-2xs cursor-pointer"
                >
                  <Printer size={13} />
                  <span>Print Card</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedModalCard(null)}
                  className="p-1 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-200 dark:hover:bg-obsidian-700 transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Modal Body with Time Card Document */}
            <div className="p-4 sm:p-6 overflow-auto max-h-[calc(90vh-65px)] bg-slate-100/50 dark:bg-obsidian-800/50 print:p-0 print:overflow-visible print:max-h-none print:bg-white">
              <TimeCardDocument card={selectedModalCard} />
            </div>
          </div>
        </div>
      )}
      {/* ── Single / Bulk Adjustment Modal ── */}
      <TimeCardAdjustmentModal
        open={adjustModalOpen}
        month={selectedMonth}
        monthLabel={data?.monthLabel || selectedMonth}
        targets={adjustTargets}
        onClose={() => setAdjustModalOpen(false)}
        onApplied={handleAdjustmentApplied}
      />

      {/* ── Audit History & Undo Modal ── */}
      <TimeCardHistoryModal
        open={Boolean(historyTarget)}
        month={selectedMonth}
        monthLabel={data?.monthLabel || selectedMonth}
        employeeId={historyTarget?.employeeId}
        employeeLabel={historyTarget?.label}
        canManage={canManageAdjustments}
        onClose={() => setHistoryTarget(null)}
        onChanged={() => {
          setSuccessBanner('Adjustment reversed and Time Card totals refreshed.');
          fetchReport(true);
        }}
      />
    </div>
  );
};
