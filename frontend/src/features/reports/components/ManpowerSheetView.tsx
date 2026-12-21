import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  UserCheck,
  Search,
  Play,
  Printer,
  Download,
  Users,
  Clock,
  Sparkles,
  Table2,
  FileSpreadsheet,
  AlertCircle,
  X,
  HardHat,
  Truck,
} from 'lucide-react';
import Button from '../../../components/Button';
import Select from '../../../components/Select';
import EmptyState from '../../../components/EmptyState';
import ConstructionLottieLoader from '../../../components/ConstructionLottieLoader';
import { toast } from '../../../context/ToastContext';
import {
  getManpowerSheetReport,
  exportManpowerSheetToExcel,
  type ManpowerSheetResponse,
  type ManpowerSupervisorSheet,
} from '../services/reportService';
import { printManpowerSheets } from '../utils/printManpowerSheet';

const COLS_PER_PAPER_SHEET = 10;
const MIN_PAPER_ROWS = 12;

const INPUT_CLASS =
  'w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-sm text-slate-800 dark:text-zinc-100 min-h-[44px] focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-colors placeholder:text-slate-400';

const LABEL_CLASS = 'text-xs font-medium text-slate-700 dark:text-zinc-200';

function fmtHours(val: number): string {
  if (!val || val <= 0) return '-';
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded).padStart(2, '0') : rounded.toFixed(2);
}

function fmtCellHours(val: number): string {
  if (!val || val <= 0) return '';
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded).padStart(2, '0') : rounded.toFixed(2);
}

export const ManpowerSheetView: React.FC = () => {
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);
  const [date, setDate] = useState<string>(todayStr);
  const [workerType, setWorkerType] = useState<'labor' | 'operator'>('labor');
  const [supervisorId, setSupervisorId] = useState<string>('all');
  const [employeeQuery, setEmployeeQuery] = useState<string>('');
  const [status, setStatus] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'interactive' | 'paper'>('paper');

  const isOperatorSheet = workerType === 'operator';

  const [data, setData] = useState<ManpowerSheetResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadSheet = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await getManpowerSheetReport({
        date,
        supervisorId,
        employeeQuery: employeeQuery.trim() || undefined,
        status,
        workerType,
      });
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load manpower sheet.';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  }, [date, supervisorId, employeeQuery, status, workerType]);

  useEffect(() => {
    loadSheet();
  }, [date, supervisorId, status, workerType]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadSheet();
  };

  const handleExportExcel = async () => {
    if (!data || data.sheets.length === 0) return;
    setIsExporting(true);
    try {
      await exportManpowerSheetToExcel(data);
      toast.success('Manpower distribution sheet downloaded.', { title: 'Exported' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export Excel sheet.';
      toast.error(msg);
    } finally {
      setIsExporting(false);
    }
  };

  const summaryStats = useMemo(() => {
    if (!data || data.sheets.length === 0) {
      return { supervisors: 0, workers: 0, labor: 0, operators: 0, normalHrs: 0, otHrs: 0, distHrs: 0 };
    }
    return data.sheets.reduce(
      (acc, s) => ({
        supervisors: acc.supervisors + 1,
        workers: acc.workers + s.totals.workerCount,
        labor: acc.labor + s.totals.laborCount,
        operators: acc.operators + s.totals.operatorCount,
        normalHrs: Math.round((acc.normalHrs + s.totals.totalNormalHours) * 100) / 100,
        otHrs: Math.round((acc.otHrs + s.totals.totalOtHours) * 100) / 100,
        distHrs: Math.round((acc.distHrs + s.totals.grandTotalHours) * 100) / 100,
      }),
      { supervisors: 0, workers: 0, labor: 0, operators: 0, normalHrs: 0, otHrs: 0, distHrs: 0 }
    );
  }, [data]);

  const hasSheets = Boolean(data && data.sheets.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {/* ── Separate Sheet Switcher: Employee (Labor) vs Operator ── */}
      <div
        role="tablist"
        aria-label="Manpower sheet category"
        className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 self-start gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={workerType === 'labor'}
          onClick={() => setWorkerType('labor')}
          className={[
            'inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg text-xs font-semibold transition-all cursor-pointer',
            workerType === 'labor'
              ? 'bg-white dark:bg-obsidian-900 text-blue-700 dark:text-blue-400 shadow-2xs border border-slate-200 dark:border-obsidian-700'
              : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
          ].join(' ')}
        >
          <Users size={15} />
          <span>Employee Manpower Sheet</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={workerType === 'operator'}
          onClick={() => setWorkerType('operator')}
          className={[
            'inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg text-xs font-semibold transition-all cursor-pointer',
            workerType === 'operator'
              ? 'bg-white dark:bg-obsidian-900 text-blue-700 dark:text-blue-400 shadow-2xs border border-slate-200 dark:border-obsidian-700'
              : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
          ].join(' ')}
        >
          <Truck size={15} />
          <span>Operator Manpower Sheet</span>
        </button>
      </div>

      {/* ── Filter Bar ── */}
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-300 dark:border-obsidian-700 p-4 shadow-2xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 items-end">
          {/* Date (Single Day) */}
          <div className="flex flex-col gap-1">
            <label htmlFor="manpower-date" className={LABEL_CLASS}>
              <span className="inline-flex items-center gap-1.5">
                <Calendar size={13} className="text-slate-400" />
                Date (Daily)
              </span>
            </label>
            <input
              id="manpower-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={`${INPUT_CLASS} font-mono`}
            />
          </div>

          {/* Supervisor Selector */}
          <div className="flex flex-col gap-1">
            <label htmlFor="manpower-supervisor" className={LABEL_CLASS}>
              <span className="inline-flex items-center gap-1.5">
                <UserCheck size={13} className="text-slate-400" />
                Supervisor
              </span>
            </label>
            <Select
              id="manpower-supervisor"
              value={supervisorId}
              onChange={(e) => setSupervisorId(e.target.value)}
            >
              <option value="all">All Supervisors (Grouped)</option>
              {(data?.supervisors || []).map((sup) => (
                <option key={sup.id} value={sup.id}>
                  {sup.fullName}
                </option>
              ))}
            </Select>
          </div>

          {/* Employee Search */}
          <div className="flex flex-col gap-1">
            <label htmlFor="manpower-emp-search" className={LABEL_CLASS}>
              Emp. No / Name
            </label>
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                id="manpower-emp-search"
                type="text"
                placeholder="Search Emp No or name…"
                value={employeeQuery}
                onChange={(e) => setEmployeeQuery(e.target.value)}
                className={`${INPUT_CLASS} pl-9`}
              />
            </div>
          </div>

          {/* Status Filter */}
          <div className="flex flex-col gap-1">
            <label htmlFor="manpower-status" className={LABEL_CLASS}>
              Entry Status
            </label>
            <Select
              id="manpower-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="all">Submitted & Approved</option>
              <option value="approved">Approved Only</option>
              <option value="all_including_draft">All (incl. Drafts)</option>
            </Select>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              className="flex-1"
              icon={<Play size={14} className="fill-current" />}
              isLoading={isLoading}
              loadingText="Loading…"
            >
              Load Sheet
            </Button>
          </div>
        </div>
      </form>

      {/* ── Error Banner ── */}
      {error && (
        <div
          role="alert"
          className="bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/40 text-red-900 dark:text-red-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0" />
            <span className="font-semibold">{error}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/25 p-1.5 rounded-lg cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Toolbar + KPI Cards when data exists ── */}
      {!isLoading && hasSheets && data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                {isOperatorSheet ? (
                  <Truck size={13} className="text-blue-500" />
                ) : (
                  <Users size={13} className="text-blue-500" />
                )}
                {isOperatorSheet ? 'Operators Loaded' : 'Employees Loaded'}
              </span>
              <span className="text-xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                {summaryStats.workers}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                {isOperatorSheet ? 'Operators Sheet' : 'Employees / Labors Sheet'}
              </span>
            </div>

            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Clock size={13} className="text-emerald-500" /> Normal Hours
              </span>
              <span className="text-xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                {summaryStats.normalHrs.toFixed(2)} <span className="text-xs font-normal text-slate-400">hrs</span>
              </span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                Date: {data.meta.displayDate}
              </span>
            </div>

            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Sparkles size={13} className="text-amber-500" /> OT Hours
              </span>
              <span className="text-xl font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                {summaryStats.otHrs.toFixed(2)} <span className="text-xs font-normal text-slate-400">hrs</span>
              </span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                {summaryStats.supervisors} {summaryStats.supervisors === 1 ? 'Supervisor Sheet' : 'Supervisor Sheets'}
              </span>
            </div>

            <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1 shadow-2xs">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <FileSpreadsheet size={13} className="text-indigo-500" /> Total Distributed
              </span>
              <span className="text-xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                {summaryStats.distHrs.toFixed(2)} <span className="text-xs font-normal text-slate-400">hrs</span>
              </span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                {isOperatorSheet ? 'Equipment & Machine Hours' : 'Activity Hour Splits'}
              </span>
            </div>
          </div>

          {/* ── View Switcher + Print / Excel Actions ── */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl px-4 py-2.5 shadow-2xs">
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-obsidian-800 rounded-lg border border-slate-200 dark:border-obsidian-700 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('paper')}
                className={[
                  'px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition-all cursor-pointer',
                  viewMode === 'paper'
                    ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
                ].join(' ')}
              >
                <FileSpreadsheet size={14} className={viewMode === 'paper' ? 'text-blue-600 dark:text-blue-400' : ''} />
                Paper Sheet Preview
              </button>
              <button
                type="button"
                onClick={() => setViewMode('interactive')}
                className={[
                  'px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition-all cursor-pointer',
                  viewMode === 'interactive'
                    ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-300 dark:border-obsidian-700'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
                ].join(' ')}
              >
                <Table2 size={14} className={viewMode === 'interactive' ? 'text-blue-600 dark:text-blue-400' : ''} />
                Interactive Matrix
              </button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                icon={<Printer size={15} className="text-blue-700 dark:text-blue-400" />}
                onClick={() => printManpowerSheets(data)}
              >
                Print Sheet (A4)
              </Button>
              <Button
                type="button"
                variant="primary"
                icon={<Download size={15} />}
                isLoading={isExporting}
                loadingText="Exporting…"
                onClick={handleExportExcel}
              >
                Export Excel
              </Button>
            </div>
          </div>
        </>
      )}

      {/* ── Loading State ── */}
      {isLoading && (
        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm py-6">
          <ConstructionLottieLoader
            text="Building Daily Manpower Sheet"
            subtext="Loading supervisor time entries, OT hours, activities, and operator equipment..."
            minHeight="240px"
            maxWidth="300px"
          />
        </div>
      )}

      {/* ── Empty State ── */}
      {!isLoading && !hasSheets && (
        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs">
          <EmptyState
            message={`No ${isOperatorSheet ? 'operator' : 'employee (labor)'} manpower entries found for ${date}${
              supervisorId !== 'all' ? ' under the selected supervisor' : ''
            }. Try another date, supervisor, or switch status to "All (incl. Drafts)".`}
          />
        </div>
      )}

      {/* ── Paper Sheet Preview Mode (Exact Māga Layout, 10 Cols per Sheet) ── */}
      {!isLoading && hasSheets && data && viewMode === 'paper' && (
        <div className="flex flex-col gap-6">
          {data.sheets.map((supSheet) => {
            const totalChunks = Math.max(1, Math.ceil(supSheet.columns.length / COLS_PER_PAPER_SHEET));
            return Array.from({ length: totalChunks }).map((_, chunkIdx) => {
              const chunkCols = supSheet.columns.slice(
                chunkIdx * COLS_PER_PAPER_SHEET,
                (chunkIdx + 1) * COLS_PER_PAPER_SHEET
              );
              const paddedCols: Array<ManpowerSupervisorSheet['columns'][number] | null> = [];
              for (let i = 0; i < COLS_PER_PAPER_SHEET; i++) {
                paddedCols.push(chunkCols[i] || null);
              }
              const totalBodyRows = Math.max(MIN_PAPER_ROWS, supSheet.rows.length);

              return (
                <div
                  key={`${supSheet.supervisorId}-chunk-${chunkIdx}`}
                  className="bg-white text-slate-900 rounded-xl border border-slate-300 shadow-sm p-4 overflow-x-auto"
                >
                  <div className="min-w-[980px]">
                    {/* Top Header Table */}
                    <table className="w-full border-collapse table-fixed text-[11px]">
                      <tbody>
                        <tr>
                          <td rowSpan={4} className="w-[35%] border border-slate-900 p-2 align-top">
                            <div className="text-sm font-extrabold tracking-tight text-slate-950">
                              {data.meta.companyName}
                            </div>
                            <div className="text-[10px] text-slate-700 leading-tight mt-0.5">
                              {data.meta.address}
                            </div>
                            <div className="text-[10px] text-slate-700 leading-tight">
                              Tel : {data.meta.tel} &nbsp; Fax : {data.meta.fax} &nbsp; Email : {data.meta.email}
                            </div>
                            <div className="text-[11px] mt-1.5">
                              <span className="font-bold">Project / Activity Centre:</span>{' '}
                              <span className="font-semibold">
                                {data.meta.projectName}
                                {data.meta.projectCode ? ` (${data.meta.projectCode})` : ''}
                              </span>
                            </div>
                          </td>
                          <td
                            colSpan={6}
                            className="border border-slate-900 bg-slate-200 text-center font-extrabold text-[13px] tracking-wide py-1 px-2"
                          >
                            {isOperatorSheet
                              ? 'DAILY RECORD OF MANPOWER DISTRIBUTION — OPERATORS'
                              : 'DAILY RECORD OF MANPOWER DISTRIBUTION — EMPLOYEES / LABORS'}
                          </td>
                        </tr>
                        <tr>
                          <td className="w-[10%] border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Prepared by
                          </td>
                          <td className="w-[13%] border border-slate-900 px-1.5 py-1 font-semibold truncate">
                            {supSheet.supervisorName}
                          </td>
                          <td className="w-[10%] border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Checked by
                          </td>
                          <td className="w-[12%] border border-slate-900 px-1.5 py-1" />
                          <td className="w-[9%] border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Date
                          </td>
                          <td className="w-[11%] border border-slate-900 px-1.5 py-1 text-center font-mono font-semibold">
                            {data.meta.displayDate}
                          </td>
                        </tr>
                        <tr>
                          <td className="border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Designation
                          </td>
                          <td className="border border-slate-900 px-1.5 py-1" />
                          <td className="border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Designation
                          </td>
                          <td className="border border-slate-900 px-1.5 py-1" />
                          <td className="border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Sheet No
                          </td>
                          <td className="border border-slate-900 px-1.5 py-1" />
                        </tr>
                        <tr>
                          <td className="border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Signature
                          </td>
                          <td className="border border-slate-900 px-1.5 py-1" />
                          <td className="border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Signature
                          </td>
                          <td className="border border-slate-900 px-1.5 py-1" />
                          <td className="border border-slate-900 bg-slate-50 px-1.5 py-1 font-bold italic">
                            Month
                          </td>
                          <td className="border border-slate-900 px-1.5 py-1 text-center font-semibold">
                            {data.meta.monthName}
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    {/* Matrix Table */}
                    <table className="w-full border-collapse table-fixed text-[11px] -mt-[1px]">
                      <thead>
                        <tr>
                          <th rowSpan={5} className="w-[11%] border border-slate-900 p-1 font-bold text-center">
                            {isOperatorSheet ? 'Equipment / Code' : 'Activity Code'}
                          </th>
                          <th rowSpan={5} className="w-[24%] border border-slate-900 p-1 font-bold text-center">
                            {isOperatorSheet ? 'Equipment Name / Description' : 'Description'}
                          </th>
                          <th className="w-[9%] border border-slate-900 bg-slate-50 p-1 font-bold italic text-center">
                            Emp. No
                          </th>
                          {paddedCols.map((col, idx) => (
                            <th
                              key={`emp-no-${idx}`}
                              title={col ? `${col.employeeName}${col.isOperator ? ' (Operator)' : ''}` : undefined}
                              className="w-[4.1%] border border-slate-900 bg-slate-50 p-1 font-bold text-center tabular-nums"
                            >
                              {col ? col.employeeCode : ''}
                            </th>
                          ))}
                          <th rowSpan={5} className="w-[4%] border border-slate-900 p-1 font-bold text-center">
                            <span className="inline-block [writing-mode:vertical-rl] rotate-180 text-[10px]">
                              Unit of Measure
                            </span>
                          </th>
                          <th rowSpan={5} className="w-[11%] border border-slate-900 p-1 font-bold text-center">
                            Work Done
                          </th>
                        </tr>
                        <tr>
                          <th className="border border-slate-900 bg-slate-50 p-1 font-bold italic text-center">In:</th>
                          {paddedCols.map((col, idx) => (
                            <td key={`in-${idx}`} className="border border-slate-900 p-1 text-center font-mono text-[10px]">
                              {col ? col.inTime : ''}
                            </td>
                          ))}
                        </tr>
                        <tr>
                          <th className="border border-slate-900 bg-slate-50 p-1 font-bold italic text-center">Out:</th>
                          {paddedCols.map((col, idx) => (
                            <td key={`out-${idx}`} className="border border-slate-900 p-1 text-center font-mono text-[10px]">
                              {col ? col.outTime : ''}
                            </td>
                          ))}
                        </tr>
                        <tr>
                          <th className="border border-slate-900 bg-slate-50 p-1 font-bold italic text-center">
                            Normal Hrs
                          </th>
                          {paddedCols.map((col, idx) => (
                            <td key={`norm-${idx}`} className="border border-slate-900 p-1 text-center tabular-nums font-semibold">
                              {col ? fmtHours(col.normalHours) : ''}
                            </td>
                          ))}
                        </tr>
                        <tr>
                          <th className="border border-slate-900 bg-slate-50 p-1 font-bold italic text-center">OT</th>
                          {paddedCols.map((col, idx) => (
                            <td key={`ot-${idx}`} className="border border-slate-900 p-1 text-center tabular-nums font-semibold">
                              {col ? fmtHours(col.otHours) : ''}
                            </td>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from({ length: totalBodyRows }).map((_, rIdx) => {
                          const row = supSheet.rows[rIdx];
                          const isLastBody = rIdx === totalBodyRows - 1;
                          return (
                            <tr
                              key={`body-${rIdx}`}
                              className={isLastBody ? 'border-b border-slate-900' : 'border-b border-dotted border-slate-400'}
                            >
                              <td className="border-x border-slate-900 px-1.5 py-1 font-mono text-[10px] h-[24px] truncate">
                                {row ? row.code : ''}
                              </td>
                              <td
                                title={row?.description}
                                className="border-x border-slate-900 px-1.5 py-1 h-[24px] truncate"
                              >
                                {row ? (
                                  <span className="inline-flex items-center gap-1">
                                    {row.rowType === 'equipment' && (
                                      <span className="text-[9px] font-bold uppercase px-1 py-0.2 rounded bg-purple-100 text-purple-800">
                                        EQ
                                      </span>
                                    )}
                                    <span>{row.description}</span>
                                  </span>
                                ) : (
                                  ''
                                )}
                              </td>
                              <td className="border-x border-slate-900 px-1 py-1 h-[24px]" />
                              {paddedCols.map((col, cIdx) => {
                                const hrs = row && col ? row.hoursByEmployee[col.employeeId] || 0 : 0;
                                return (
                                  <td
                                    key={`cell-${rIdx}-${cIdx}`}
                                    className="border-x border-slate-900 px-1 py-1 text-center tabular-nums font-semibold h-[24px]"
                                  >
                                    {fmtCellHours(hrs)}
                                  </td>
                                );
                              })}
                              <td className="border-x border-slate-900 px-1 py-1 text-center text-[10px] h-[24px]">
                                {row?.unit || ''}
                              </td>
                              <td className="border-x border-slate-900 px-1.5 py-1 h-[24px]" />
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-50 font-extrabold border-t border-b border-slate-900">
                          <td colSpan={3} className="border border-slate-900 px-2 py-1.5 text-center">
                            Total Hrs
                          </td>
                          {paddedCols.map((col, idx) => {
                            const sum = col
                              ? supSheet.rows.reduce((acc, r) => acc + (r.hoursByEmployee[col.employeeId] || 0), 0)
                              : 0;
                            return (
                              <td
                                key={`tot-${idx}`}
                                className="border border-slate-900 px-1 py-1.5 text-center tabular-nums"
                              >
                                {col ? fmtHours(sum) : ''}
                              </td>
                            );
                          })}
                          <td className="border border-slate-900" />
                          <td className="border border-slate-900" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              );
            });
          })}
        </div>
      )}

      {/* ── Interactive Matrix Mode (Wide Scrollable Table with Name Tooltips & Badges) ── */}
      {!isLoading && hasSheets && data && viewMode === 'interactive' && (
        <div className="flex flex-col gap-5">
          {data.sheets.map((supSheet) => (
            <div
              key={supSheet.supervisorId}
              className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xs overflow-hidden"
            >
              {/* Sheet Header Bar */}
              <div className="px-4 py-3 bg-slate-50 dark:bg-obsidian-800 border-b border-slate-200 dark:border-obsidian-700 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <UserCheck size={16} className="text-blue-600 dark:text-blue-400" />
                  <span className="font-bold text-sm text-slate-900 dark:text-zinc-50">
                    Supervisor: {supSheet.supervisorName}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 font-medium">
                    {isOperatorSheet
                      ? `${supSheet.totals.operatorCount} Operator${supSheet.totals.operatorCount === 1 ? '' : 's'}`
                      : `${supSheet.totals.laborCount} Employee${supSheet.totals.laborCount === 1 ? '' : 's'}`}
                  </span>
                </div>
                <div className="text-xs text-slate-600 dark:text-zinc-300 font-mono">
                  {data.meta.displayDate} · Normal: <strong>{supSheet.totals.totalNormalHours.toFixed(2)}h</strong> · OT:{' '}
                  <strong>{supSheet.totals.totalOtHours.toFixed(2)}h</strong>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100/80 dark:bg-obsidian-800/80 border-b border-slate-200 dark:border-obsidian-700">
                      <th
                        rowSpan={5}
                        className="sticky left-0 z-20 bg-slate-100 dark:bg-obsidian-800 px-3 py-2 text-left font-bold text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-obsidian-700 min-w-[130px]"
                      >
                        Code / Equip No
                      </th>
                      <th
                        rowSpan={5}
                        className="sticky left-[130px] z-20 bg-slate-100 dark:bg-obsidian-800 px-3 py-2 text-left font-bold text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-obsidian-700 min-w-[220px]"
                      >
                        Description / Equipment
                      </th>
                      <th className="px-3 py-1.5 text-center font-semibold text-slate-600 dark:text-zinc-300 border-r border-slate-200 dark:border-obsidian-700 min-w-[92px]">
                        Emp. No
                      </th>
                      {supSheet.columns.map((col) => (
                        <th
                          key={col.employeeId}
                          title={`${col.employeeName}${col.isOperator ? ' (Operator)' : ' (Labor)'}`}
                          className="px-2.5 py-1.5 text-center font-bold text-slate-900 dark:text-zinc-50 border-r border-slate-200 dark:border-obsidian-700 min-w-[78px]"
                        >
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="font-mono">{col.employeeCode}</span>
                            <span className="text-[10px] font-normal text-slate-500 dark:text-zinc-400 truncate max-w-[72px]">
                              {col.employeeName}
                            </span>
                            {col.isOperator && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.2 rounded-full bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 font-semibold">
                                <HardHat size={9} /> OP
                              </span>
                            )}
                          </div>
                        </th>
                      ))}
                      <th
                        rowSpan={5}
                        className="px-3 py-2 text-center font-bold text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-obsidian-700 min-w-[70px]"
                      >
                        Unit
                      </th>
                      <th
                        rowSpan={5}
                        className="px-3 py-2 text-right font-bold text-slate-700 dark:text-zinc-200 min-w-[85px]"
                      >
                        Row Total
                      </th>
                    </tr>
                    <tr className="border-b border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900">
                      <th className="px-3 py-1 text-center font-semibold text-slate-500 dark:text-zinc-400 border-r border-slate-200 dark:border-obsidian-700">
                        In:
                      </th>
                      {supSheet.columns.map((col) => (
                        <td
                          key={`i-in-${col.employeeId}`}
                          className="px-2 py-1 text-center font-mono text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-obsidian-700"
                        >
                          {col.inTime}
                        </td>
                      ))}
                    </tr>
                    <tr className="border-b border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900">
                      <th className="px-3 py-1 text-center font-semibold text-slate-500 dark:text-zinc-400 border-r border-slate-200 dark:border-obsidian-700">
                        Out:
                      </th>
                      {supSheet.columns.map((col) => (
                        <td
                          key={`i-out-${col.employeeId}`}
                          className="px-2 py-1 text-center font-mono text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-obsidian-700"
                        >
                          {col.outTime}
                        </td>
                      ))}
                    </tr>
                    <tr className="border-b border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900">
                      <th className="px-3 py-1 text-center font-semibold text-slate-500 dark:text-zinc-400 border-r border-slate-200 dark:border-obsidian-700">
                        Normal Hrs
                      </th>
                      {supSheet.columns.map((col) => (
                        <td
                          key={`i-norm-${col.employeeId}`}
                          className="px-2 py-1 text-center font-mono font-semibold text-emerald-700 dark:text-emerald-400 border-r border-slate-200 dark:border-obsidian-700 tabular-nums"
                        >
                          {fmtHours(col.normalHours)}
                        </td>
                      ))}
                    </tr>
                    <tr className="border-b-2 border-slate-300 dark:border-obsidian-600 bg-white dark:bg-obsidian-900">
                      <th className="px-3 py-1 text-center font-semibold text-slate-500 dark:text-zinc-400 border-r border-slate-200 dark:border-obsidian-700">
                        OT
                      </th>
                      {supSheet.columns.map((col) => (
                        <td
                          key={`i-ot-${col.employeeId}`}
                          className="px-2 py-1 text-center font-mono font-semibold text-amber-700 dark:text-amber-400 border-r border-slate-200 dark:border-obsidian-700 tabular-nums"
                        >
                          {fmtHours(col.otHours)}
                        </td>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {supSheet.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={supSheet.columns.length + 5}
                          className="px-4 py-6 text-center text-slate-500 dark:text-zinc-400"
                        >
                          No activity or equipment hour splits allocated for this supervisor on {data.meta.displayDate}.
                        </td>
                      </tr>
                    ) : (
                      supSheet.rows.map((row) => (
                        <tr
                          key={row.key}
                          className="border-b border-slate-200/80 dark:border-obsidian-800 hover:bg-slate-50/80 dark:hover:bg-obsidian-800/40"
                        >
                          <td className="sticky left-0 z-10 bg-white dark:bg-obsidian-900 px-3 py-2 font-mono font-semibold text-slate-800 dark:text-zinc-100 border-r border-slate-200 dark:border-obsidian-700">
                            <span className="inline-flex items-center gap-1.5">
                              {row.rowType === 'equipment' && (
                                <Truck size={12} className="text-purple-600 dark:text-purple-400 flex-shrink-0" />
                              )}
                              <span>{row.code}</span>
                            </span>
                          </td>
                          <td className="sticky left-[130px] z-10 bg-white dark:bg-obsidian-900 px-3 py-2 text-slate-700 dark:text-zinc-200 border-r border-slate-200 dark:border-obsidian-700">
                            {row.description}
                          </td>
                          <td className="px-3 py-2 text-center text-[10px] uppercase tracking-wide text-slate-400 dark:text-zinc-500 border-r border-slate-200 dark:border-obsidian-700">
                            {row.rowType === 'equipment' ? 'Equip.' : 'Activity'}
                          </td>
                          {supSheet.columns.map((col) => {
                            const hrs = row.hoursByEmployee[col.employeeId] || 0;
                            return (
                              <td
                                key={`${row.key}-${col.employeeId}`}
                                className="px-2 py-2 text-center font-mono font-semibold text-slate-900 dark:text-zinc-100 border-r border-slate-200 dark:border-obsidian-700 tabular-nums"
                              >
                                {hrs > 0 ? fmtCellHours(hrs) : <span className="text-slate-300 dark:text-zinc-600">—</span>}
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-center text-slate-600 dark:text-zinc-300 border-r border-slate-200 dark:border-obsidian-700">
                            {row.unit || '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                            {row.rowTotalHours.toFixed(2)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 dark:bg-obsidian-800 border-t-2 border-slate-300 dark:border-obsidian-600 font-bold">
                      <td
                        colSpan={3}
                        className="sticky left-0 z-10 bg-slate-100 dark:bg-obsidian-800 px-3 py-2.5 text-center text-slate-900 dark:text-zinc-50 border-r border-slate-200 dark:border-obsidian-700"
                      >
                        Total Hrs
                      </td>
                      {supSheet.columns.map((col) => (
                        <td
                          key={`i-tot-${col.employeeId}`}
                          className="px-2 py-2.5 text-center font-mono text-slate-900 dark:text-zinc-50 border-r border-slate-200 dark:border-obsidian-700 tabular-nums"
                        >
                          {fmtHours(col.totalDistributedHours)}
                        </td>
                      ))}
                      <td className="border-r border-slate-200 dark:border-obsidian-700" />
                      <td className="px-3 py-2.5 text-right font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                        {supSheet.totals.grandTotalHours.toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
