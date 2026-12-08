import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Search, Table as TableIcon, X } from 'lucide-react';
import type { AiDashboardTable } from '../services/aiService';

interface Props {
  table: AiDashboardTable;
}

const STATUS_BADGES: Record<string, string> = {
  approved: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
  active: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
  working: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
  submitted: 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/30',
  pending: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
  draft: 'bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700',
  unlocked: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
  locked: 'bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700',
  idle: 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
  breakdown: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30',
  inactive: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30',
  released: 'bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700',
};

function parseNumericCell(val: string): number | null {
  const cleaned = val.trim().replace(/,/g, '').replace(/\s?(hrs?|LKR|%|L|km)$/i, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export default function AiReportTableCard({ table }: Props) {
  const [filter, setFilter] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const filteredAndSortedRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? table.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : table.rows;

    if (sortCol === null) return filtered;

    return [...filtered].sort((a, b) => {
      const av = (a[sortCol] ?? '').trim();
      const bv = (b[sortCol] ?? '').trim();
      const an = parseNumericCell(av);
      const bn = parseNumericCell(bv);
      const cmp =
        an !== null && bn !== null
          ? an - bn
          : av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [table.rows, filter, sortCol, sortDir]);

  const handleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      if (sortDir === 'desc') {
        setSortDir('asc');
      } else {
        setSortCol(null);
      }
    } else {
      setSortCol(colIdx);
      setSortDir('desc');
    }
  };

  const showFilter = table.rows.length > 5;

  return (
    <section
      className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col"
      aria-label={table.title}
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0 flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-300 flex items-center justify-center flex-shrink-0">
            <TableIcon size={15} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 leading-snug">{table.title}</h3>
            <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
              {table.subtitle ? `${table.subtitle} · ` : ''}
              {filteredAndSortedRows.length} of {table.rows.length} rows
            </p>
          </div>
        </div>

        {showFilter && (
          <div className="relative w-full sm:w-56 print:hidden">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500 pointer-events-none"
            />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter rows..."
              aria-label={`Filter rows in ${table.title}`}
              className="w-full min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-white dark:bg-obsidian-850 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200 p-1"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs text-left border-collapse">
          <thead className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700">
            <tr>
              {table.columns.map((col, idx) => {
                const isSorted = sortCol === idx;
                return (
                  <th
                    key={idx}
                    scope="col"
                    className="px-4 py-2.5 font-semibold text-slate-700 dark:text-zinc-300 whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(idx)}
                      className="inline-flex items-center gap-1 hover:text-slate-950 dark:hover:text-zinc-50 transition-colors focus:outline-none"
                    >
                      <span>{col}</span>
                      {isSorted ? (
                        sortDir === 'asc' ? (
                          <ArrowUp size={12} className="text-emerald-600 dark:text-blue-400" />
                        ) : (
                          <ArrowDown size={12} className="text-emerald-600 dark:text-blue-400" />
                        )
                      ) : (
                        <ArrowUpDown size={11} className="opacity-35 print:hidden" />
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700/70">
            {filteredAndSortedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, table.columns.length)}
                  className="px-4 py-8 text-center text-xs text-slate-500 dark:text-zinc-400"
                >
                  {filter ? 'No matching rows for your filter.' : 'No rows returned.'}
                </td>
              </tr>
            ) : (
              filteredAndSortedRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-slate-50/80 dark:hover:bg-obsidian-850/70 transition-colors">
                  {table.columns.map((_, ci) => {
                    const cell = row[ci] ?? '';
                    const trimmed = cell.trim();
                    const badgeClass = STATUS_BADGES[trimmed.toLowerCase()];
                    const isNumeric = /^-?[\d,]+(\.\d+)?(\s?(hrs?|LKR|%|L|km))?$/i.test(trimmed);
                    return (
                      <td
                        key={ci}
                        className={[
                          'px-4 py-2.5 text-slate-800 dark:text-zinc-200 whitespace-nowrap',
                          isNumeric ? 'tabular-nums font-medium' : '',
                          ci === 0 && !badgeClass ? 'font-medium text-slate-900 dark:text-zinc-50' : '',
                        ].join(' ')}
                      >
                        {badgeClass ? (
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${badgeClass}`}>
                            {trimmed}
                          </span>
                        ) : (
                          cell
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
