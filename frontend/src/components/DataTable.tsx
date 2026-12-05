/**
 * DataTable.tsx
 *
 * Generic typed table component — visible on md+ only (hidden below md).
 * Mobile counterpart is CardList.tsx.
 *
 * Styled per design-system.json:
 *   bg-white rounded-lg border border-slate-200, no shadow
 *   Header: bg-slate-50 text-xs uppercase tracking-wide text-slate-500
 *   Rows: text-sm text-slate-800, hover:bg-slate-50
 */
import type { ReactNode } from 'react';

export interface Column<T> {
  header: string;
  accessor: keyof T | string;
  render?: (row: T) => ReactNode;
  filterRender?: () => ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyField: keyof T;
  onRowClick?: (row: T) => void;
  emptyState?: ReactNode;
}

export default function DataTable<T>({
  columns,
  data,
  keyField,
  onRowClick,
  emptyState,
}: DataTableProps<T>) {
  const hasColumnFilters = columns.some((col) => Boolean(col.filterRender));

  return (
    <div className="hidden md:block bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)]">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-50/95 dark:bg-obsidian-850/95 backdrop-blur-xs z-10">
          <tr className="bg-slate-50/90 dark:bg-obsidian-850/90 border-b border-slate-200 dark:border-obsidian-700">
            {columns.map((col) => (
              <th
                key={String(col.accessor)}
                className={[
                  'px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide',
                  col.className ?? '',
                ].join(' ')}
              >
                {col.header}
              </th>
            ))}
          </tr>
          {hasColumnFilters && (
            <tr className="bg-slate-50/95 dark:bg-obsidian-850/95 border-b border-slate-200 dark:border-obsidian-700">
              {columns.map((col) => (
                <th
                  key={`filter-${String(col.accessor)}`}
                  className={['px-3 py-2 text-left font-normal align-middle', col.className ?? ''].join(' ')}
                >
                  {col.filterRender ? col.filterRender() : null}
                </th>
              ))}
            </tr>
          )}
        </thead>
        <tbody>
          {data.length === 0 && emptyState ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center">
                {emptyState}
              </td>
            </tr>
          ) : (
            data.map((row) => (
            <tr
              key={String(row[keyField])}
              onClick={() => onRowClick?.(row)}
              className={[
                'border-b border-slate-100 dark:border-obsidian-700/70 last:border-b-0 transition-colors',
                onRowClick ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-obsidian-800/70' : '',
              ].join(' ')}
            >
              {columns.map((col) => (
                <td
                  key={String(col.accessor)}
                  className={['px-4 py-3 text-slate-800 dark:text-zinc-200', col.className ?? ''].join(' ')}
                >
                  {col.render
                    ? col.render(row)
                    : String((row as Record<string, unknown>)[String(col.accessor)] ?? '')}
                </td>
              ))}
            </tr>
          ))
          )}
        </tbody>
      </table>
    </div>
  );
}
