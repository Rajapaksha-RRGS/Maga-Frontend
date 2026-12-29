/**
 * TimeCardReportView.tsx — Interactive Table & Official Time Card Studio.
 *
 * Implements:
 *   - Screen Real Estate & Readability: Clean, high-density Interactive Table View by default
 *   - Consistency Across All Reports: Matches BpBillTable & SummaryTable design language
 *   - Comprehensive Payroll Columns: Emp Code, Name, Trade, Contractor, Rate, Days, OT, Gross, Deductions
 *   - Quick-Access "View Card" Modal: Inspect 31-day daily In/Out grid & physical print sheet on demand
 *   - Excel Export: Downloads official Maga formatted Time Card & Wage workbook
 */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Printer, 
  Download,
  Calendar,
  Search,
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Separates Stage 1 base earnings/OT from Stage 2 adjustments so the table
 * displays Base, Adj (+/-), and Final side by side. Uses nullish fallbacks
 * for legacy payloads missing explicit base fields.
 */
function getCardWageBreakdown(c: TimeCardItem) {
  const t = c.totals;
  const baseOt = t.baseOtHours ?? t.totalOtHours ?? 0;
  const adjOt = t.otAdjustmentHours ?? c.adjustmentSummary?.netOtHours ?? 0;
  const finalOt = t.totalOtHours ?? 0;

  const baseGross = t.baseGrossPay ?? t.grossPay ?? 0;
  const otAdjPay = t.otAdjustmentPay ?? c.adjustmentSummary?.netOtPay ?? 0;
  const allowances = t.allowances ?? 0;
  const otherEarnings = t.otherEarnings ?? 0;
  const grossAdj = round2(otAdjPay + allowances + otherEarnings);
  const finalGross = t.grossPay ?? 0;

  const ded = t.deductions;
  const dedTotal = ded?.total ?? 0;
  const netPay = t.netPay ?? Math.max(0, round2(finalGross - dedTotal));

  return {
    baseDays: t.baseDays ?? t.totalDays ?? 0,
    totalDays: t.totalDays ?? 0,
    baseOt,
    adjOt,
    finalOt,
    baseBasicPay: t.baseBasicPay ?? t.basicPay ?? 0,
    baseOtPay: t.baseOtPay ?? t.otPay ?? 0,
    baseGross,
    otAdjPay,
    allowances,
    otherEarnings,
    grossAdj,
    finalGross,
    ded,
    dedTotal,
    netPay,
    isNetPayCapped: Boolean(t.isNetPayCapped),
    excessDeduction: t.excessDeduction ?? 0,
  };
}

function formatSignedNumber(val: number, decimals = 2): string {
  if (Math.abs(val) < 0.005) return '—';
  const sign = val > 0 ? '+' : '-';
  return `${sign}${Math.abs(val).toFixed(decimals)}`;
}

function formatSignedLKR(val: number): string {
  if (Math.abs(val) < 0.005) return '—';
  const sign = val > 0 ? '+' : '-';
  return `${sign}${formatLKR(Math.abs(val))}`;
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

  // Aggregate KPI Totals (separating Base vs Adjustments)
  const totals = useMemo(() => {
    let totalDays = 0;
    let baseOtHours = 0;
    let adjOtHours = 0;
    let totalOtHours = 0;
    let baseGrossPay = 0;
    let grossAdjPay = 0;
    let grossPay = 0;
    let deductions = 0;
    let netPay = 0;

    for (const c of filteredCards) {
      const b = getCardWageBreakdown(c);
      totalDays += b.totalDays;
      baseOtHours += b.baseOt;
      adjOtHours += b.adjOt;
      totalOtHours += b.finalOt;
      baseGrossPay += b.baseGross;
      grossAdjPay += b.grossAdj;
      grossPay += b.finalGross;
      deductions += b.dedTotal;
      netPay += b.netPay;
    }

    return {
      workerCount: filteredCards.length,
      totalDays: round2(totalDays),
      baseOtHours: round2(baseOtHours),
      adjOtHours: round2(adjOtHours),
      totalOtHours: round2(totalOtHours),
      baseGrossPay: round2(baseGrossPay),
      grossAdjPay: round2(grossAdjPay),
      grossPay: round2(grossPay),
      deductions: round2(deductions),
      netPay: round2(netPay),
    };
  }, [filteredCards]);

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
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 print:hidden">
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
          {Math.abs(totals.adjOtHours) >= 0.005 && (
            <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 tabular-nums">
              Base {totals.baseOtHours.toFixed(2)} ·{' '}
              <span
                className={
                  totals.adjOtHours > 0
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-rose-700 dark:text-rose-400 font-semibold'
                }
              >
                {formatSignedNumber(totals.adjOtHours)}h
              </span>
            </span>
          )}
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
          <span className="text-xs font-medium text-slate-600 dark:text-zinc-300 uppercase tracking-wide flex items-center gap-1.5">
            <DollarSign size={14} className="text-slate-500 dark:text-zinc-400" /> Gross Earnings
          </span>
          <span className="text-lg font-semibold text-slate-900 dark:text-zinc-50 tabular-nums">
            LKR {formatLKR(totals.grossPay)}
          </span>
          {Math.abs(totals.grossAdjPay) >= 0.005 && (
            <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 tabular-nums">
              Base {formatLKR(totals.baseGrossPay)} ·{' '}
              <span
                className={
                  totals.grossAdjPay > 0
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-rose-700 dark:text-rose-400 font-semibold'
                }
              >
                {formatSignedLKR(totals.grossAdjPay)}
              </span>
            </span>
          )}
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
                onChange={(e) => setSearchQuery(e.target.value)}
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

          {/* Right Controls: History & Exports */}
          <div className="flex flex-wrap items-center gap-2">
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
      </div>

      {/* ── Bulk Selection Action Bar ── */}
      {canManageAdjustments && selectedCards.length > 0 && (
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
      ) : (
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
            <table className="w-full text-xs text-left border-collapse min-w-[1320px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 font-semibold text-[10.5px] uppercase tracking-wider">
                  {canManageAdjustments && (
                    <th rowSpan={2} className="px-3 py-2.5 w-10 text-center align-middle">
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
                  <th rowSpan={2} className="px-3 py-2.5 whitespace-nowrap align-middle">Emp Code</th>
                  <th rowSpan={2} className="px-3 py-2.5 whitespace-nowrap align-middle">Worker Name</th>
                  <th rowSpan={2} className="px-3 py-2.5 whitespace-nowrap align-middle">Trade / Designation</th>
                  <th rowSpan={2} className="px-3 py-2.5 whitespace-nowrap align-middle">Contractor / BP</th>
                  <th rowSpan={2} className="px-3 py-2.5 text-right whitespace-nowrap align-middle">Daily Rate</th>
                  <th rowSpan={2} className="px-2.5 py-2.5 text-right whitespace-nowrap align-middle">Days</th>
                  <th
                    colSpan={3}
                    className="px-2.5 py-1.5 text-center whitespace-nowrap border-l border-slate-200 dark:border-obsidian-700 bg-amber-50/70 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200"
                  >
                    OT Hours
                  </th>
                  <th
                    colSpan={3}
                    className="px-2.5 py-1.5 text-center whitespace-nowrap border-l border-slate-200 dark:border-obsidian-700 bg-blue-50/70 dark:bg-blue-500/10 text-blue-900 dark:text-blue-200"
                  >
                    Gross Pay (LKR)
                  </th>
                  <th
                    colSpan={2}
                    className="px-2.5 py-1.5 text-center whitespace-nowrap border-l border-slate-200 dark:border-obsidian-700 bg-slate-100/80 dark:bg-obsidian-800/80 text-slate-700 dark:text-zinc-200"
                  >
                    Settlement (LKR)
                  </th>
                  <th rowSpan={2} className="px-3 py-2.5 text-center whitespace-nowrap align-middle border-l border-slate-200 dark:border-obsidian-700">
                    Action
                  </th>
                </tr>
                <tr className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 font-semibold text-[10px] uppercase tracking-wider">
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap border-l border-slate-200 dark:border-obsidian-700 bg-amber-50/40 dark:bg-amber-500/5">
                    Base
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap bg-amber-50/40 dark:bg-amber-500/5">
                    Adj
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap bg-amber-50/40 dark:bg-amber-500/5 text-amber-900 dark:text-amber-200">
                    Final
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap border-l border-slate-200 dark:border-obsidian-700 bg-blue-50/40 dark:bg-blue-500/5">
                    Base
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap bg-blue-50/40 dark:bg-blue-500/5">
                    Adj
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap bg-blue-50/40 dark:bg-blue-500/5 text-blue-900 dark:text-blue-200">
                    Final
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap border-l border-slate-200 dark:border-obsidian-700 bg-slate-100/50 dark:bg-obsidian-800/50">
                    Deductions
                  </th>
                  <th className="px-2.5 py-1.5 text-right whitespace-nowrap bg-slate-100/50 dark:bg-obsidian-800/50 text-emerald-900 dark:text-emerald-200">
                    Net Pay
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700 text-slate-700 dark:text-zinc-200">
                {filteredCards.map((c) => {
                  const isSelected = selectedEmployeeIds.has(c.employeeId);
                  const activeAdjCount = c.adjustmentSummary?.activeCount || 0;
                  const b = getCardWageBreakdown(c);
                  const rateTooltip = c.rateBreakdown
                    ?.map((s) => `Days ${s.dateRangeLabel}: LKR ${formatLKR(s.dailyRate)} (${s.days.toFixed(1)}d, ${s.otHours.toFixed(1)}h OT)`)
                    .join('\n');
                  const baseGrossTooltip = `Basic: LKR ${formatLKR(b.baseBasicPay)}\nBase OT: LKR ${formatLKR(b.baseOtPay)}`;
                  const grossAdjParts: string[] = [];
                  if (Math.abs(b.otAdjPay) >= 0.005) grossAdjParts.push(`OT Adj: ${formatSignedLKR(b.otAdjPay)}`);
                  if (Math.abs(b.allowances) >= 0.005) grossAdjParts.push(`Allowances: +${formatLKR(b.allowances)}`);
                  if (Math.abs(b.otherEarnings) >= 0.005) grossAdjParts.push(`Other Earnings: +${formatLKR(b.otherEarnings)}`);
                  const grossAdjTooltip = grossAdjParts.length > 0 ? grossAdjParts.join('\n') : undefined;
                  const dedParts: string[] = [];
                  if (b.ded?.advances > 0) dedParts.push(`Advances: ${formatLKR(b.ded.advances)}`);
                  if (b.ded?.epf > 0) dedParts.push(`EPF: ${formatLKR(b.ded.epf)}`);
                  if (b.ded?.loans > 0) dedParts.push(`Loans: ${formatLKR(b.ded.loans)}`);
                  if (b.ded?.messAdvances > 0) dedParts.push(`Mess: ${formatLKR(b.ded.messAdvances)}`);
                  if (b.ded?.advancesOtherSite > 0) dedParts.push(`Other Site Adv: ${formatLKR(b.ded.advancesOtherSite)}`);
                  if (b.ded?.festivalAdvances > 0) dedParts.push(`Festival Adv: ${formatLKR(b.ded.festivalAdvances)}`);
                  if (b.ded?.others > 0) dedParts.push(`Others: ${formatLKR(b.ded.others)}`);
                  const dedTooltip = dedParts.length > 0 ? dedParts.join('\n') : undefined;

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
                    <td className="px-3 py-2.5 font-bold font-mono text-slate-900 dark:text-zinc-50 whitespace-nowrap">
                      {c.employeeCode}
                    </td>

                    {/* Name */}
                    <td className="px-3 py-2.5 whitespace-nowrap">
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
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-200 text-[11px] font-medium">
                        {c.trade || 'General'}
                      </span>
                    </td>

                    {/* Business Partner */}
                    <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-300 whitespace-nowrap">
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
                    <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-zinc-50 tabular-nums whitespace-nowrap">
                      {b.totalDays.toFixed(1)}
                    </td>

                    {/* OT Base */}
                    <td className="px-2.5 py-2.5 text-right font-mono text-slate-600 dark:text-zinc-300 tabular-nums whitespace-nowrap border-l border-slate-100 dark:border-obsidian-700/80">
                      {b.baseOt > 0 ? b.baseOt.toFixed(2) : '—'}
                    </td>

                    {/* OT Adj */}
                    <td
                      className={[
                        'px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap',
                        b.adjOt > 0.005
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : b.adjOt < -0.005
                          ? 'text-rose-700 dark:text-rose-400 font-semibold'
                          : 'text-slate-400 dark:text-zinc-500',
                      ].join(' ')}
                    >
                      {formatSignedNumber(b.adjOt)}
                    </td>

                    {/* OT Final */}
                    <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums whitespace-nowrap">
                      {b.finalOt > 0 ? b.finalOt.toFixed(2) : '—'}
                    </td>

                    {/* Gross Base */}
                    <td
                      className="px-2.5 py-2.5 text-right font-mono text-slate-600 dark:text-zinc-300 tabular-nums whitespace-nowrap border-l border-slate-100 dark:border-obsidian-700/80"
                      title={baseGrossTooltip}
                    >
                      {b.baseGross > 0 ? formatLKR(b.baseGross) : '—'}
                    </td>

                    {/* Gross Adj */}
                    <td
                      className={[
                        'px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap',
                        b.grossAdj > 0.005
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : b.grossAdj < -0.005
                          ? 'text-rose-700 dark:text-rose-400 font-semibold'
                          : 'text-slate-400 dark:text-zinc-500',
                      ].join(' ')}
                      title={grossAdjTooltip}
                    >
                      {formatSignedLKR(b.grossAdj)}
                    </td>

                    {/* Gross Final */}
                    <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-zinc-50 tabular-nums whitespace-nowrap">
                      {b.finalGross > 0 ? formatLKR(b.finalGross) : '—'}
                    </td>

                    {/* Deductions */}
                    <td
                      className="px-2.5 py-2.5 text-right font-mono text-rose-700 dark:text-rose-400 tabular-nums whitespace-nowrap border-l border-slate-100 dark:border-obsidian-700/80"
                      title={dedTooltip}
                    >
                      {b.dedTotal > 0 ? `-${formatLKR(b.dedTotal)}` : '—'}
                    </td>

                    {/* Net Pay */}
                    <td
                      className="px-2.5 py-2.5 text-right font-mono font-semibold text-emerald-800 dark:text-emerald-300 tabular-nums whitespace-nowrap"
                      title={
                        b.isNetPayCapped && b.excessDeduction > 0
                          ? `Net Pay capped at 0.00 (Excess deduction: LKR ${formatLKR(b.excessDeduction)})`
                          : undefined
                      }
                    >
                      <div>{formatLKR(b.netPay)}</div>
                      {b.isNetPayCapped && b.excessDeduction > 0 && (
                        <div className="text-[9px] font-sans font-semibold text-rose-700 dark:text-rose-400">
                          Excess {formatLKR(b.excessDeduction)}
                        </div>
                      )}
                    </td>

                    {/* Action: Adjust & View Card */}
                    <td className="px-3 py-2.5 text-center whitespace-nowrap border-l border-slate-100 dark:border-obsidian-700/80">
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
                  <td colSpan={canManageAdjustments ? 6 : 5} className="px-3.5 py-3 text-right uppercase tracking-wide text-slate-900 dark:text-zinc-50">
                    Grand Total ({filteredCards.length} Workers):
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                    {totals.totalDays.toFixed(1)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-slate-700 dark:text-zinc-200 tabular-nums border-l border-slate-200 dark:border-obsidian-700">
                    {totals.baseOtHours.toFixed(2)}
                  </td>
                  <td
                    className={[
                      'px-2.5 py-3 text-right font-mono font-bold tabular-nums',
                      totals.adjOtHours > 0.005
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : totals.adjOtHours < -0.005
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-400 dark:text-zinc-500',
                    ].join(' ')}
                  >
                    {formatSignedNumber(totals.adjOtHours)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-amber-900 dark:text-amber-200 tabular-nums">
                    {totals.totalOtHours.toFixed(2)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-slate-700 dark:text-zinc-200 tabular-nums border-l border-slate-200 dark:border-obsidian-700">
                    {formatLKR(totals.baseGrossPay)}
                  </td>
                  <td
                    className={[
                      'px-2.5 py-3 text-right font-mono font-bold tabular-nums',
                      totals.grossAdjPay > 0.005
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : totals.grossAdjPay < -0.005
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-400 dark:text-zinc-500',
                    ].join(' ')}
                  >
                    {formatSignedLKR(totals.grossAdjPay)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                    {formatLKR(totals.grossPay)}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-rose-800 dark:text-rose-300 tabular-nums border-l border-slate-200 dark:border-obsidian-700">
                    {totals.deductions > 0 ? `-${formatLKR(totals.deductions)}` : '0.00'}
                  </td>
                  <td className="px-2.5 py-3 text-right font-mono font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                    {formatLKR(totals.netPay)}
                  </td>
                  <td className="px-3 py-3 text-center text-slate-400 dark:text-zinc-400 border-l border-slate-200 dark:border-obsidian-700">
                    —
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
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
