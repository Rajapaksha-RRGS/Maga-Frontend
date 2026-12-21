import { useState } from 'react';
import { ChevronDown, ChevronRight, Users, Clock, AlertCircle, Printer } from 'lucide-react';
import type { SubcontractorDeductionResponse } from '../services/reportService';
import { useAuth } from '../../../context/AuthContext';
import { printSubcontractorDeductionBill } from '../utils/printBpBill';

interface Props {
  data: SubcontractorDeductionResponse;
}

const fmtLkr = (n: number) =>
  n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function SubcontractorDeductionTable({ data }: Props) {
  const { user, tenantName } = useAuth();
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    data.groups.forEach((g) => {
      init[g.subcontractorId] = true;
    });
    return init;
  });

  const toggleGroup = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-4">
      {/* Grand Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl p-3.5 shadow-2xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-zinc-400">
            <Users size={14} className="text-red-600 dark:text-red-400" />
            <span>Subcontractors</span>
          </div>
          <div className="text-xl font-bold text-slate-900 dark:text-zinc-50 mt-1">{data.groups.length}</div>
        </div>
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl p-3.5 shadow-2xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-zinc-400">
            <Users size={14} className="text-blue-600 dark:text-blue-400" />
            <span>Total Entries</span>
          </div>
          <div className="text-xl font-bold text-slate-900 dark:text-zinc-50 mt-1 font-mono">
            {data.groups.reduce((sum, g) => sum + g.items.length, 0)}
          </div>
        </div>
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl p-3.5 shadow-2xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-zinc-400">
            <Clock size={14} className="text-amber-600 dark:text-amber-400" />
            <span>Total Hours Worked</span>
          </div>
          <div className="text-xl font-bold text-slate-900 dark:text-zinc-50 mt-1 font-mono">
            {data.grandTotalHours.toFixed(2)}h
          </div>
        </div>
      </div>

      {/* Grouped by Subcontractor */}
      {data.groups.length === 0 ? (
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-zinc-400">
          <AlertCircle size={20} className="mx-auto mb-2 text-slate-400 dark:text-zinc-400" />
          No subcontractor manpower back-charge records found for the selected filters.
        </div>
      ) : (
        data.groups.map((grp) => {
          const isOpen = expandedIds[grp.subcontractorId] ?? true;
          return (
            <div
              key={grp.subcontractorId}
              className="bg-white dark:bg-obsidian-900 border border-red-200 dark:border-red-500/30 rounded-xl shadow-2xs overflow-hidden"
            >
              {/* Group Header */}
              <button
                type="button"
                onClick={() => toggleGroup(grp.subcontractorId)}
                className="w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-red-50/70 dark:bg-red-500/10 hover:bg-red-50 dark:hover:bg-red-500/15 border-b border-red-200 dark:border-red-500/30 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  {isOpen ? (
                    <ChevronDown size={16} className="text-red-700 dark:text-red-400" />
                  ) : (
                    <ChevronRight size={16} className="text-red-700 dark:text-red-400" />
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-zinc-50">{grp.subcontractorName}</span>
                      <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-500/20 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-500/30">
                        {grp.subcontractorCode}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-zinc-300 mt-0.5">
                      {grp.workerCount} worker(s) · {grp.items.length} entry split(s)
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs">
                  <div className="text-right">
                    <div className="text-slate-500 dark:text-zinc-400">Total Hours Worked</div>
                    <div className="font-bold text-slate-900 dark:text-zinc-50 font-mono">
                      {grp.totalSplitHours.toFixed(2)}h
                    </div>
                  </div>
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      printSubcontractorDeductionBill({
                        group: grp,
                        dateFrom: data.dateFrom,
                        dateTo: data.dateTo,
                        projectName: tenantName || undefined,
                        preparedBy: user?.fullName,
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        printSubcontractorDeductionBill({
                          group: grp,
                          dateFrom: data.dateFrom,
                          dateTo: data.dateTo,
                          projectName: tenantName || undefined,
                          preparedBy: user?.fullName,
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white dark:bg-obsidian-900 border border-red-200 dark:border-red-500/30 hover:bg-red-100/70 dark:hover:bg-red-500/25 text-red-700 dark:text-red-400 font-semibold shadow-2xs transition-colors cursor-pointer"
                  >
                    <Printer size={13} />
                    <span>Print / PDF</span>
                  </span>
                </div>
              </button>

              {/* Group Detail Table */}
              {isOpen && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 border-b border-slate-200 dark:border-obsidian-700 uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Employee</th>
                        <th className="py-2.5 px-3">Source</th>
                        <th className="py-2.5 px-3">Activity</th>
                        <th className="py-2.5 px-3 text-right">Hours Worked</th>
                        <th className="py-2.5 px-3 text-right">Daily Rate (LKR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
                      {grp.items.map((item) => (
                        <tr key={item.id} className="hover:bg-red-50/30 dark:hover:bg-red-500/15">
                          <td className="py-2 px-3 font-mono text-slate-700 dark:text-zinc-200 whitespace-nowrap">{item.date}</td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-slate-900 dark:text-zinc-50">{item.employeeName}</div>
                            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono">
                              {item.employeeCode} · {item.tradeGroup}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            {item.sourcePartnerCode ? (
                              <>
                                <div className="font-mono font-semibold text-slate-900 dark:text-zinc-50">{item.sourcePartnerCode}</div>
                                <div className="text-[10px] text-slate-500 dark:text-zinc-400">{item.sourcePartner}</div>
                              </>
                            ) : (
                              <span className="text-slate-600 dark:text-zinc-300">{item.sourcePartner}</span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <span className="font-mono font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-1.5 py-0.5 rounded">
                              {item.activityCode}
                            </span>
                            {item.activityDescription && (
                              <div className="text-[10px] text-slate-500 dark:text-zinc-400 mt-0.5 truncate max-w-[200px]">
                                {item.activityDescription}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 dark:text-zinc-50">
                            {item.splitHours.toFixed(2)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-slate-700 dark:text-zinc-200">
                            {fmtLkr(item.dailyRate)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
