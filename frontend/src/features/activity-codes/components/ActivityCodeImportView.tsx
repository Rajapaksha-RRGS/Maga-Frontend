/**
 * ActivityCodeImportView.tsx
 *
 * Server-side paginated ERP Master Catalog picker (MF_G_ACTIVITY_CODE ~10,000+ rows).
 * Used by BOTH Site Admin ("Add from ERP Master") and Super Admin ("Assign from Master").
 */
import { useState, useEffect, useCallback } from 'react';
import {
  RotateCw,
  X,
  Search,
  Check,
  ArrowLeft,
  Database,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
} from 'lucide-react';
import {
  fetchCorporateMasterPage,
  type PaginatedCorporateActivityResponse,
} from '../services/activityCodeService';
import Select from '../../../components/Select';
import { toast } from '../../../context/ToastContext';

export type MasterPickerItem = PaginatedCorporateActivityResponse['items'][number];

interface ActivityCodeImportViewProps {
  onBack: () => void;
  existingCodes: Set<string>;
  onImport: (items: MasterPickerItem[]) => Promise<unknown> | void;
  title?: string;
}

const COMMON_UNITS = ['m3', 'm2', 'm', 'hrs', 'days', 'Nos', 'Kg', 'Ton', 'L.S', 'km'];

export default function ActivityCodeImportView({
  onBack,
  existingCodes,
  onImport,
  title = 'ERP Master Activity Codes (~10k Catalog)',
}: ActivityCodeImportViewProps) {
  const [items, setItems] = useState<MasterPickerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [codeType, setCodeType] = useState<'all' | 'MASTER' | 'STANDALONE'>('all');
  const [unitFilter, setUnitFilter] = useState('all');

  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Store selected item objects keyed by uppercase code so selections persist across pages
  const [selectedMap, setSelectedMap] = useState<Map<string, MasterPickerItem>>(new Map());

  // Debounce search so typing doesn't hammer the backend for 10k queries
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadPage = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchCorporateMasterPage({
        page,
        limit: pageSize,
        search: debouncedSearch,
        unit: unitFilter,
        codeType,
      });
      setItems(res.items || []);
      setTotal(res.total || 0);
      setTotalPages(res.totalPages || 1);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load ERP Master catalog');
    } finally {
      setIsLoading(false);
    }
  }, [page, pageSize, debouncedSearch, unitFilter, codeType]);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

  const availableOnPage = items.filter((item) => !existingCodes.has(item.code.toUpperCase()));
  const allPageSelected =
    availableOnPage.length > 0 && availableOnPage.every((item) => selectedMap.has(item.code.toUpperCase()));

  const toggleItem = (item: MasterPickerItem) => {
    const key = item.code.toUpperCase();
    if (existingCodes.has(key)) return;
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, item);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (allPageSelected) {
        availableOnPage.forEach((item) => next.delete(item.code.toUpperCase()));
      } else {
        availableOnPage.forEach((item) => next.set(item.code.toUpperCase(), item));
      }
      return next;
    });
  };

  const handleBatchImport = async () => {
    if (selectedMap.size === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onImport(Array.from(selectedMap.values()));
      setSelectedMap(new Map());
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSingleImport = async (item: MasterPickerItem) => {
    if (existingCodes.has(item.code.toUpperCase()) || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onImport([item]);
      setSelectedMap((prev) => {
        const next = new Map(prev);
        next.delete(item.code.toUpperCase());
        return next;
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#121215] border border-slate-300 dark:border-[#27272A] rounded-2xl shadow-sm overflow-hidden flex flex-col flex-1 min-h-0">
      {/* Header Bar */}
      <div className="bg-slate-50/90 dark:bg-[#18181B] border-b border-slate-200 dark:border-[#27272A] px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#1F1F24] text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-[#27272A] cursor-pointer"
            title="Back"
          >
            <ArrowLeft size={14} />
          </button>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-[#FAFAFA]">
            <Database size={14} className="text-blue-600 dark:text-blue-400" />
            <span>{title}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#1F1F24] text-slate-700 dark:text-zinc-200 font-medium cursor-pointer hover:bg-slate-100 dark:hover:bg-[#27272A]"
        >
          Exit view
        </button>
      </div>

      {/* Toolbar */}
      <div className="px-3 py-2.5 border-b border-slate-200 dark:border-[#27272A] flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={loadPage}
            className="w-8 h-8 rounded-lg border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#18181B] flex items-center justify-center cursor-pointer"
            title="Refresh"
          >
            <RotateCw size={13} className={isLoading ? 'animate-spin text-blue-600' : ''} />
          </button>

          <div className="relative min-w-[240px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search master code or description…"
              className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#18181B] text-xs text-slate-900 dark:text-[#FAFAFA] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <Select
            size="sm"
            value={codeType}
            onChange={(e) => {
              setCodeType(e.target.value as any);
              setPage(1);
            }}
          >
            <option value="all">All Types</option>
            <option value="MASTER">Master (00-00-00-00)</option>
            <option value="STANDALONE">Standalone (ZIDLE, ZOTHE)</option>
          </Select>

          <Select
            size="sm"
            value={unitFilter}
            onChange={(e) => {
              setUnitFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All Units</option>
            {COMMON_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
            <option value="none">No Unit</option>
          </Select>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">
            Total: <strong className="text-slate-900 dark:text-[#FAFAFA] tabular-nums">{total.toLocaleString()}</strong>
          </span>
          <button
            type="button"
            disabled={selectedMap.size === 0 || isSubmitting}
            onClick={handleBatchImport}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isSubmitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
            Assign Selected ({selectedMap.size})
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 min-h-0 overflow-auto">
        {isLoading ? (
          <div className="py-16 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <Loader2 size={15} className="animate-spin" /> Loading ERP Master Catalog…
          </div>
        ) : items.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
            No master activity codes match your search.
          </div>
        ) : (
          <table className="w-full border-collapse text-xs text-left">
            <thead className="sticky top-0 bg-slate-50 dark:bg-[#18181B] border-b border-slate-200 dark:border-[#27272A] z-10 text-slate-600 dark:text-[#A1A1AA] font-semibold">
              <tr>
                <th className="w-10 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectPage}
                    className="rounded border-slate-300 cursor-pointer"
                  />
                </th>
                <th className="px-3 py-2.5 whitespace-nowrap">Code</th>
                <th className="px-3 py-2.5 min-w-[260px]">Description</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Type</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Unit</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Status</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#27272A]">
              {items.map((item) => {
                const key = item.code.toUpperCase();
                const inSite = existingCodes.has(key);
                const isSelected = selectedMap.has(key);
                return (
                  <tr
                    key={item.id}
                    className={
                      inSite
                        ? 'bg-slate-50/60 dark:bg-[#18181B]/60 text-slate-400 dark:text-[#71717A]'
                        : isSelected
                        ? 'bg-blue-50/60 dark:bg-[rgba(59,130,246,0.12)]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#18181B]'
                    }
                  >
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        disabled={inSite}
                        checked={isSelected}
                        onChange={() => toggleItem(item)}
                        className="rounded border-slate-300 cursor-pointer disabled:opacity-40"
                      />
                    </td>
                    <td className="px-3 py-2 font-mono font-bold text-slate-800 dark:text-[#FAFAFA] whitespace-nowrap">
                      {item.code}
                    </td>
                    <td className="px-3 py-2 text-slate-700 dark:text-zinc-200">{item.description}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          item.codeType === 'STANDALONE'
                            ? 'bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] text-amber-700 dark:text-[#FBBF24] border-amber-200 dark:border-amber-500/30'
                            : 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-500/30'
                        }`}
                      >
                        {item.codeType === 'STANDALONE' ? 'Standalone' : 'Master BOQ'}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono">{item.unit || '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          inSite
                            ? 'bg-slate-100 dark:bg-[#1F1F24] text-slate-600 dark:text-[#A1A1AA] border-slate-200 dark:border-[#3F3F46]'
                            : 'bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] text-emerald-700 dark:text-[#4ADE80] border-emerald-200 dark:border-emerald-500/30'
                        }`}
                      >
                        {inSite ? 'Assigned' : 'Available'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {inSite ? (
                        <span className="text-[11px]">Enrolled</span>
                      ) : (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleSingleImport(item)}
                          className="px-2.5 py-1 rounded-lg border border-blue-600 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                        >
                          + Assign
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="bg-slate-50 dark:bg-[#18181B] border-t border-slate-200 dark:border-[#27272A] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-[#A1A1AA]">
        <div className="flex items-center gap-2">
          <span>Rows per page:</span>
          <Select
            size="sm"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            {[25, 50, 100, 200].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <span className="mr-2 tabular-nums">
            Page <strong>{page}</strong> of <strong>{totalPages}</strong>
          </span>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(1)}
            className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#121215] disabled:opacity-40 cursor-pointer"
          >
            <ChevronsLeft size={14} />
          </button>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#121215] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#121215] disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage(totalPages)}
            className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#121215] disabled:opacity-40 cursor-pointer"
          >
            <ChevronsRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
