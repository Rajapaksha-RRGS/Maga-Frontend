/**
 * SummaryTable.tsx — Tabular view for Summary report.
 * Matches GET /api/reports/summary.
 */
import type { SummaryReportResponse } from '../services/reportService';
import { Users, Clock, Timer, CalendarCheck } from 'lucide-react';

interface Props {
  data: SummaryReportResponse;
}

export default function SummaryTable({ data }: Props) {
  const { items, totals } = data;

  return (
    <div className="flex flex-col gap-4">
      {/* Metric Cards Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1.5">
            <Users size={14} className="text-slate-400 dark:text-zinc-400" /> Employees
          </span>
          <span className="text-xl font-medium text-slate-800 dark:text-zinc-100 tabular-nums">
            {totals.employeeCount}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1.5">
            <CalendarCheck size={14} className="text-slate-400 dark:text-zinc-400" /> Total Days
          </span>
          <span className="text-xl font-medium text-slate-800 dark:text-zinc-100 tabular-nums">
            {totals.totalDays}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1.5">
            <Clock size={14} className="text-blue-500" /> Normal Hours
          </span>
          <span className="text-xl font-medium text-slate-800 dark:text-zinc-100 tabular-nums">
            {totals.totalNormalHours.toFixed(1)}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-amber-200/70 dark:border-amber-500/30 bg-amber-50/40 p-3.5 flex flex-col gap-1">
          <span className="text-xs font-medium text-amber-700 dark:text-amber-400 uppercase tracking-wide flex items-center gap-1.5">
            <Timer size={14} className="text-amber-500" /> Total OT Hours
          </span>
          <span className="text-xl font-medium text-amber-800 dark:text-amber-300 tabular-nums">
            {totals.totalOtHours.toFixed(1)}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-emerald-200/70 dark:border-emerald-500/30 bg-emerald-50/40 p-3.5 flex flex-col gap-1">
          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 uppercase tracking-wide flex items-center gap-1.5">
            <Clock size={14} className="text-emerald-600 dark:text-emerald-400" /> Total Effective
          </span>
          <span className="text-xl font-semibold text-emerald-950 dark:text-emerald-200 tabular-nums">
            {totals.totalHours.toFixed(1)}
          </span>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                <th className="px-4 py-3 min-w-[170px]">Employee code</th>
                <th className="px-4 py-3 min-w-[140px]">Trade group</th>
                <th className="px-4 py-3 min-w-[170px]">Business partner</th>
                <th className="px-4 py-3 text-right min-w-[120px]">Number of work days</th>
                <th className="px-4 py-3 text-right min-w-[120px]">Normal hours</th>
                <th className="px-4 py-3 text-right min-w-[110px]">Total OT</th>
                <th className="px-4 py-3 text-right min-w-[140px] font-semibold text-slate-800 dark:text-zinc-100">Total effective hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
              {items.map((row) => {
                const displayCode = row.employeeCode || row.callingName || row.employeeName || row.employeeId;
                const secondaryName = row.employeeCode ? (row.callingName || row.employeeName) : null;

                return (
                  <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-obsidian-800/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium text-slate-900 dark:text-zinc-50 font-mono text-xs">{displayCode}</span>
                        {row.isPendingTransfer && (
                          <span
                            className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] text-amber-800 dark:text-[#FBBF24] border border-amber-300 dark:border-amber-500/40 whitespace-nowrap"
                            title={row.lockReason || 'Pending inter-site transfer approval'}
                          >
                            Pending Transfer
                          </span>
                        )}
                      </div>
                      {secondaryName && (
                        <div className="text-[11px] text-slate-400 dark:text-zinc-400 font-sans">{secondaryName}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-zinc-300">{row.tradeGroup || '—'}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-zinc-300">{row.businessPartner || 'Direct'}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-800 dark:text-zinc-100 font-medium">
                      {row.totalDays}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-zinc-200 font-medium">
                      {row.totalNormalHours.toFixed(1)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {row.totalOtHours > 0 ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-500/30">
                          +{row.totalOtHours.toFixed(1)}
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-zinc-400">0.0</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 dark:text-zinc-50">
                      {row.totalHours.toFixed(1)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50/90 dark:bg-obsidian-850/90 border-t-2 border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-800 dark:text-zinc-100">
                <td colSpan={3} className="px-4 py-3 uppercase tracking-wider font-semibold">
                  Total ({totals.employeeCount} employees)
                </td>
                <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 dark:text-zinc-50">
                  {totals.totalDays}
                </td>
                <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-700 dark:text-zinc-200">
                  {totals.totalNormalHours.toFixed(1)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                  {totals.totalOtHours.toFixed(1)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 dark:text-zinc-50 text-sm">
                  {totals.totalHours.toFixed(1)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
