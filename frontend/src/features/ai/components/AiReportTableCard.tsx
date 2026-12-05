import { useMemo, useState } from 'react';
import { Search, Table as TableIcon, X } from 'lucide-react';
import type { AiDashboardTable } from '../services/aiService';

interface Props {
  table: AiDashboardTable;
}

export default function AiReportTableCard({ table }: Props) {
  const [filter, setFilter] = useState('');

  const filteredRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return table.rows;
    return table.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)));
  }, [table.rows, filter]);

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
              {filteredRows.length} of {table.rows.length} rows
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
              {table.columns.map((col, idx) => (
                <th
                  key={idx}
                  scope="col"
                  className="px-4 py-2.5 font-semibold text-slate-700 dark:text-zinc-300 whitespace-nowrap"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700/70">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, table.columns.length)}
                  className="px-4 py-8 text-center text-xs text-slate-500 dark:text-zinc-400"
                >
                  {filter ? 'No matching rows for your filter.' : 'No rows returned.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-slate-50/80 dark:hover:bg-obsidian-850/70 transition-colors">
                  {table.columns.map((_, ci) => {
                    const cell = row[ci] ?? '';
                    const isNumeric = /^-?[\d,]+(\.\d+)?(\s?(hrs?|LKR|%|L|km))?$/i.test(cell.trim());
                    return (
                      <td
                        key={ci}
                        className={[
                          'px-4 py-2.5 text-slate-800 dark:text-zinc-200 whitespace-nowrap',
                          isNumeric ? 'tabular-nums font-medium' : '',
                          ci === 0 ? 'font-medium text-slate-900 dark:text-zinc-50' : '',
                        ].join(' ')}
                      >
                        {cell}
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
