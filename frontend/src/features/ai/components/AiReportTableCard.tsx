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
      className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden flex flex-col"
      aria-label={table.title}
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0 flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center flex-shrink-0">
            <TableIcon size={15} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 leading-snug">{table.title}</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {table.subtitle ? `${table.subtitle} · ` : ''}
              {filteredRows.length} of {table.rows.length} rows
            </p>
          </div>
        </div>

        {showFilter && (
          <div className="relative w-full sm:w-56 print:hidden">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter rows..."
              aria-label={`Filter rows in ${table.title}`}
              className="w-full min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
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
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {table.columns.map((col, idx) => (
                <th
                  key={idx}
                  scope="col"
                  className="px-4 py-2.5 font-semibold text-slate-700 whitespace-nowrap"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, table.columns.length)}
                  className="px-4 py-8 text-center text-xs text-slate-500"
                >
                  {filter ? 'No matching rows for your filter.' : 'No rows returned.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-slate-50/80 transition-colors">
                  {table.columns.map((_, ci) => {
                    const cell = row[ci] ?? '';
                    const isNumeric = /^-?[\d,]+(\.\d+)?(\s?(hrs?|LKR|%|L|km))?$/i.test(cell.trim());
                    return (
                      <td
                        key={ci}
                        className={[
                          'px-4 py-2.5 text-slate-800 whitespace-nowrap',
                          isNumeric ? 'tabular-nums font-medium' : '',
                          ci === 0 ? 'font-medium text-slate-900' : '',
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
