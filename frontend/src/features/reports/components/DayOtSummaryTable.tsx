/**
 * DayOtSummaryTable.tsx — Wide pivoted table for Day & OT Summary report
 * powered by @tanstack/react-table.
 * Matches GET /api/reports/day-ot-summary.
 *
 * Rules:
 *   - One row per employee, paginated (25/50/100/250) to prevent DOM freeze on wide date matrices.
 *   - A Hrs / O.T. column pair per date in the selected range.
 *   - Sticky employee identity column & horizontal scroll container.
 *   - Quick search + sortable summary columns (Employee, Trade, BP, Total Hrs, Total OT).
 *   - Summary row with date-by-date grand totals at bottom.
 */
import { formatEmployeeTypeLabel, isExternalEmployeeTypeClient } from '../../../utils/employeeTypes';
import { Fragment, useState, useMemo, useDeferredValue, useCallback } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  type ColumnDef,
  type SortingState,
  type PaginationState,
  type FilterFn,
} from '@tanstack/react-table';
import type { DayOtSummaryResponse, DayOtSummaryItem } from '../services/reportService';
import { CalendarRange } from 'lucide-react';
import {
  ReportTableToolbar,
  ReportTablePagination,
  SortableHeader,
} from './ReportTableControls';

interface Props {
  data: DayOtSummaryResponse;
}

/** Format '2026-08-01' into short header '01 Aug' */
function formatShortDate(dateStr: string): string {
  try {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const month = monthNames[parseInt(parts[1], 10) - 1] || parts[1];
      return `${parts[2]} ${month}`;
    }
  } catch {
    // fallback
  }
  return dateStr;
}

const dayOtGlobalFilterFn: FilterFn<DayOtSummaryItem> = (row, _columnId, filterValue) => {
  const q = String(filterValue || '').trim().toLowerCase();
  if (!q) return true;
  const r = row.original;
  return Boolean(
    r.employeeCode?.toLowerCase().includes(q) ||
      r.employeeName?.toLowerCase().includes(q) ||
      r.callingName?.toLowerCase().includes(q) ||
      r.tradeGroup?.toLowerCase().includes(q) ||
      r.businessPartner?.toLowerCase().includes(q) ||
      r.employeeType?.toLowerCase().includes(q)
  );
};

export default function DayOtSummaryTable({ data }: Props) {
  const { dates, items, totals } = data;

  const [searchInput, setSearchInput] = useState('');
  const deferredSearch = useDeferredValue(searchInput);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 50,
  });

  const handleSearchChange = useCallback((val: string) => {
    setSearchInput(val);
    setPagination((prev) => (prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 }));
  }, []);

  const columns = useMemo<ColumnDef<DayOtSummaryItem>[]>(
    () => [
      {
        id: 'employee',
        accessorFn: (row) => row.employeeCode || row.employeeName || '',
      },
      {
        accessorKey: 'tradeGroup',
      },
      {
        accessorKey: 'businessPartner',
      },
      {
        id: 'totalWorkHours',
        accessorFn: (row) => (row.totalWorkHours != null ? row.totalWorkHours : row.totalDays),
      },
      {
        accessorKey: 'totalOtHours',
      },
    ],
    []
  );

  const table = useReactTable({
    data: items,
    columns,
    state: {
      sorting,
      globalFilter: deferredSearch,
      pagination,
    },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    globalFilterFn: dayOtGlobalFilterFn,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId: (row, idx) => row.id || `dayot-${idx}`,
  });

  const filteredCount = table.getFilteredRowModel().rows.length;
  const pageRows = table.getRowModel().rows;
  const totalColSpan = 3 + dates.length * 2 + 2;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 flex-wrap gap-2">
        <span className="flex items-center gap-1.5 font-medium">
          <CalendarRange size={14} className="text-slate-400 dark:text-zinc-400" />
          Showing {dates.length} days ({dates[0]} to {dates[dates.length - 1]})
        </span>
        <span>Scroll horizontally to view all date columns →</span>
      </div>

      <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 shadow-2xs overflow-hidden">
        <ReportTableToolbar
          searchValue={searchInput}
          onSearchChange={handleSearchChange}
          searchPlaceholder="Search employee, trade, partner…"
          totalCount={items.length}
          filteredCount={filteredCount}
          pageRowCount={pageRows.length}
          pageIndex={pagination.pageIndex}
          pageSize={pagination.pageSize}
          itemLabel="workers"
        />

        <div className="overflow-x-auto max-w-full">
          <table className="w-full text-xs text-left border-collapse min-w-[900px]">
            <thead>
              {/* Primary Header Row */}
              <tr className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                <th
                  rowSpan={2}
                  className="sticky left-0 z-20 bg-slate-50 dark:bg-obsidian-850 px-4 py-3 min-w-[170px] border-r border-slate-200 dark:border-obsidian-700 shadow-[1px_0_0_0_#e2e8f0]"
                >
                  <SortableHeader column={table.getColumn('employee')} label="Employee" />
                </th>
                <th
                  rowSpan={2}
                  className="px-3 py-3 min-w-[110px] border-r border-slate-200 dark:border-obsidian-700"
                >
                  <SortableHeader column={table.getColumn('tradeGroup')} label="Trade group" />
                </th>
                <th
                  rowSpan={2}
                  className="px-3 py-3 min-w-[140px] border-r border-slate-200 dark:border-obsidian-700"
                >
                  <SortableHeader column={table.getColumn('businessPartner')} label="Business partner" />
                </th>

                {/* Date Group Headers */}
                {dates.map((date) => (
                  <th
                    key={date}
                    colSpan={2}
                    className="px-2 py-2 text-center border-r border-slate-200 dark:border-obsidian-700 font-mono text-[11px] text-slate-700 dark:text-zinc-200 bg-slate-100/70 dark:bg-obsidian-800/70"
                  >
                    {formatShortDate(date)}
                  </th>
                ))}

                {/* Total Summary Headers */}
                <th
                  colSpan={2}
                  className="px-3 py-2 text-center bg-blue-50/70 dark:bg-blue-500/10 text-blue-900 dark:text-blue-200 border-l border-slate-200 dark:border-obsidian-700 font-semibold"
                >
                  Totals
                </th>
              </tr>

              {/* Sub-Header Row: Hrs & O.T. */}
              <tr className="bg-slate-50/90 dark:bg-obsidian-850/90 border-b border-slate-200 dark:border-obsidian-700 text-[10px] font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                {dates.map((date) => (
                  <Fragment key={`${date}-sub`}>
                    <th className="px-2 py-1.5 text-center min-w-[48px] text-slate-600 dark:text-zinc-300 bg-slate-50 dark:bg-obsidian-850">
                      Hrs
                    </th>
                    <th className="px-2 py-1.5 text-center min-w-[48px] text-amber-700 dark:text-amber-400 bg-amber-50/30 dark:bg-amber-500/10 border-r border-slate-200 dark:border-obsidian-700">
                      O.T.
                    </th>
                  </Fragment>
                ))}
                <th className="px-3 py-1.5 text-right min-w-[60px] text-slate-800 dark:text-zinc-100 bg-blue-50/40 dark:bg-blue-500/10">
                  <SortableHeader column={table.getColumn('totalWorkHours')} label="Hrs" align="right" />
                </th>
                <th className="px-3 py-1.5 text-right min-w-[60px] text-amber-800 dark:text-amber-300 bg-blue-50/40 dark:bg-blue-500/10 font-semibold">
                  <SortableHeader column={table.getColumn('totalOtHours')} label="O.T." align="right" />
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={totalColSpan} className="px-4 py-10 text-center text-slate-400 dark:text-zinc-400">
                    {items.length === 0 ? (
                      'No records found.'
                    ) : (
                      <div className="flex flex-col items-center gap-2">
                        <span>No workers match &ldquo;{searchInput}&rdquo;.</span>
                        <button
                          type="button"
                          onClick={() => handleSearchChange('')}
                          className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                        >
                          Clear search
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                pageRows.map((tableRow) => {
                  const row = tableRow.original;
                  return (
                    <tr key={tableRow.id} className="hover:bg-slate-50/80 dark:hover:bg-obsidian-800/70 transition-colors">
                      {/* Sticky Employee Name */}
                      <td className="sticky left-0 z-10 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 px-4 py-2.5 border-r border-slate-200 dark:border-obsidian-700 shadow-[1px_0_0_0_#e2e8f0]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium font-mono text-slate-900 dark:text-zinc-50 truncate max-w-[130px]">
                            {row.employeeCode || row.employeeName}
                          </span>
                          {row.employeeType && (
                            <span
                              className={`inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-semibold uppercase tracking-wide border ${
                                !isExternalEmployeeTypeClient(row.employeeType)
                                  ? 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-500/30'
                                  : 'bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 border-violet-200 dark:border-violet-500/30'
                              }`}
                            >
                              {formatEmployeeTypeLabel(row.employeeType)}
                            </span>
                          )}
                          {row.isPendingTransfer && (
                            <span
                              className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[9px] font-semibold bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] text-amber-800 dark:text-[#FBBF24] border border-amber-300 dark:border-amber-500/40 whitespace-nowrap"
                              title={row.lockReason || 'Pending inter-site transfer approval'}
                            >
                              Pending Transfer
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 dark:text-zinc-400 truncate max-w-[160px]">
                          {row.employeeName}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-300 border-r border-slate-100 dark:border-obsidian-700 truncate max-w-[120px]">
                        {row.tradeGroup}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-300 border-r border-slate-100 dark:border-obsidian-700 truncate max-w-[140px]">
                        {row.businessPartner}
                      </td>

                      {/* Date Entries */}
                      {dates.map((date) => {
                        const entry = row.dailyEntries[date] || { days: 0, otHours: 0, workHours: 0 };
                        return (
                          <Fragment key={`${row.id}-${date}`}>
                            <td className="px-2 py-2 text-center tabular-nums text-slate-700 dark:text-zinc-200 font-mono">
                              {entry.workHours > 0 ? (
                                entry.workHours.toFixed(1)
                              ) : (
                                <span className="text-slate-300 dark:text-zinc-600">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-center tabular-nums font-mono border-r border-slate-100 dark:border-obsidian-700">
                              {entry.otHours > 0 ? (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {entry.otHours.toFixed(1)}
                                </span>
                              ) : (
                                <span className="text-slate-300 dark:text-zinc-600">—</span>
                              )}
                            </td>
                          </Fragment>
                        );
                      })}

                      {/* Row Totals */}
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900 dark:text-zinc-50 bg-slate-50/40 dark:bg-obsidian-850/40">
                        {row.totalWorkHours != null ? row.totalWorkHours.toFixed(2) : row.totalDays}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-amber-700 dark:text-amber-400 bg-amber-50/20 dark:bg-amber-500/10">
                        {row.totalOtHours > 0 ? row.totalOtHours.toFixed(2) : '0.00'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Table Footer with Grand Aggregates */}
            <tfoot>
              <tr className="bg-slate-100/90 dark:bg-obsidian-800/90 border-t-2 border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-800 dark:text-zinc-100">
                <td
                  colSpan={3}
                  className="sticky left-0 z-20 bg-slate-100 dark:bg-obsidian-800 px-4 py-3 uppercase tracking-wider font-semibold border-r border-slate-200 dark:border-obsidian-700 shadow-[1px_0_0_0_#cbd5e1]"
                >
                  Grand Total ({items.length.toLocaleString()} workers)
                </td>

                {dates.map((date) => {
                  const dTot = totals.dateTotals[date] || { days: 0, otHours: 0, workHours: 0 };
                  return (
                    <Fragment key={`tot-${date}`}>
                      <td className="px-2 py-2.5 text-center tabular-nums font-semibold text-slate-900 dark:text-zinc-50 font-mono">
                        {dTot.workHours > 0 ? dTot.workHours.toFixed(1) : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-center tabular-nums font-semibold text-amber-700 dark:text-amber-400 font-mono border-r border-slate-200 dark:border-obsidian-700">
                        {dTot.otHours > 0 ? dTot.otHours.toFixed(1) : '0'}
                      </td>
                    </Fragment>
                  );
                })}

                <td className="px-3 py-3 text-right tabular-nums font-semibold text-slate-900 dark:text-zinc-50 text-sm bg-blue-100/50 dark:bg-blue-500/20">
                  {totals.totalWorkHours != null ? totals.totalWorkHours.toFixed(1) : totals.totalDays}
                </td>
                <td className="px-3 py-3 text-right tabular-nums font-semibold text-amber-800 dark:text-amber-300 text-sm bg-amber-100/50 dark:bg-amber-500/20">
                  {totals.totalOtHours.toFixed(1)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <ReportTablePagination
          table={table}
          totalCount={items.length}
          filteredCount={filteredCount}
          itemLabel="workers"
        />
      </div>
    </div>
  );
}
