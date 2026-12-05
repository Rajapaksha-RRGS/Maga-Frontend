/**
 * ActivityCodeImportView.tsx
 *
 * Dedicated ERP Master directory view for Activity & BOQ Codes,
 * matching EquipmentImportView & EmployeeImportView (Prisma Studio UI aesthetics).
 */
import { useState, useMemo, useEffect } from 'react';
import {
  RotateCw,
  X,
  Search,
  Check,
  ArrowLeft,
  SlidersHorizontal,
  Database,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import {
  fetchCorporateActivityCodes,
  type CorporateActivityCode,
} from '../../master-import/services/corporateMasterService';
import { cacheManager } from '../../../utils/cacheManager';
import Select from '../../../components/Select';

interface ActivityCodeImportViewProps {
  onBack: () => void;
  existingCodes: Set<string>;
  onImport: (items: CorporateActivityCode[]) => Promise<unknown> | void;
}

export default function ActivityCodeImportView({
  onBack,
  existingCodes,
  onImport,
}: ActivityCodeImportViewProps) {
  const cachedCatalog = cacheManager.get<CorporateActivityCode[]>('corporate:activity-codes:catalog');
  const [catalog, setCatalog] = useState<CorporateActivityCode[]>(() => cachedCatalog || []);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(() => !cachedCatalog);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadCatalog = async (forceRefresh = false) => {
    setIsRefreshing(true);
    if (forceRefresh || !cacheManager.get('corporate:activity-codes:catalog')) {
      setIsLoadingCatalog(true);
    }
    try {
      const data = await fetchCorporateActivityCodes(forceRefresh);
      if (Array.isArray(data)) {
        setCatalog(data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoadingCatalog(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  // Filters & search
  const [globalSearch, setGlobalSearch] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [filterProject, setFilterProject] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'AVAILABLE' | 'IN_SITE'>('ALL');
  const [showFilterDropdown, setShowFilterDropdown] = useState(false);

  // Sort
  const [sortField, setSortField] = useState<'code' | 'description' | 'projectCode' | 'activityType' | 'unit'>('code');
  const [sortAsc, setSortAsc] = useState(true);

  // Selection
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const activityTypes = useMemo(
    () => Array.from(new Set(catalog.map((c) => c.activityType || c.tradeGroup || 'Work Package').filter(Boolean))).sort(),
    [catalog]
  );

  const projectCodes = useMemo(
    () =>
      Array.from(
        new Set(catalog.map((c) => c.projectCode || c.currentWorkingProject || c.sourceProject || 'Global').filter(Boolean))
      ).sort(),
    [catalog]
  );

  const getItemStatus = (item: CorporateActivityCode) => {
    const itemCode = (item.code || '').toUpperCase();
    if (itemCode && existingCodes.has(itemCode)) {
      return {
        type: 'IN_SITE' as const,
        label: 'in site',
        badgeClass: 'text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-obsidian-800 border-slate-200 dark:border-obsidian-700',
      };
    }
    return {
      type: 'AVAILABLE' as const,
      label: 'available',
      badgeClass: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30',
    };
  };

  const filteredCatalog = useMemo(() => {
    return catalog
      .filter((item) => {
        const status = getItemStatus(item);
        const typeVal = item.activityType || item.tradeGroup || 'Work Package';
        const projVal = item.projectCode || item.currentWorkingProject || item.sourceProject || 'Global';

        if (filterStatus === 'AVAILABLE' && status.type !== 'AVAILABLE') return false;
        if (filterStatus === 'IN_SITE' && status.type !== 'IN_SITE') return false;
        if (filterType !== 'ALL' && typeVal !== filterType) return false;
        if (filterProject !== 'ALL' && projVal !== filterProject) return false;

        if (globalSearch.trim()) {
          const q = globalSearch.toLowerCase();
          const code = (item.code || '').toLowerCase();
          const desc = (item.description || '').toLowerCase();
          const searchKey = (item.searchKey || '').toLowerCase();
          const unit = (item.unit || '').toLowerCase();
          if (
            !code.includes(q) &&
            !desc.includes(q) &&
            !searchKey.includes(q) &&
            !typeVal.toLowerCase().includes(q) &&
            !projVal.toLowerCase().includes(q) &&
            !unit.includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        let comp = 0;
        if (sortField === 'code') comp = (a.code || '').localeCompare(b.code || '');
        else if (sortField === 'description') comp = (a.description || '').localeCompare(b.description || '');
        else if (sortField === 'projectCode') {
          comp = (a.projectCode || a.currentWorkingProject || '').localeCompare(
            b.projectCode || b.currentWorkingProject || ''
          );
        } else if (sortField === 'activityType') {
          comp = (a.activityType || '').localeCompare(b.activityType || '');
        } else if (sortField === 'unit') {
          comp = (a.unit || '').localeCompare(b.unit || '');
        }
        return sortAsc ? comp : -comp;
      });
  }, [catalog, existingCodes, filterStatus, filterType, filterProject, globalSearch, sortField, sortAsc]);

  useEffect(() => {
    setCurrentPage(1);
  }, [globalSearch, filterType, filterProject, filterStatus]);

  const totalPages = Math.max(1, Math.ceil(filteredCatalog.length / pageSize));
  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredCatalog.slice(start, start + pageSize);
  }, [filteredCatalog, currentPage, pageSize]);

  const availableFiltered = useMemo(
    () => filteredCatalog.filter((item) => !existingCodes.has((item.code || '').toUpperCase())),
    [filteredCatalog, existingCodes]
  );

  const toggleSelect = (code: string) => {
    if (existingCodes.has(code.toUpperCase())) return;
    const next = new Set(selectedCodes);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setSelectedCodes(next);
  };

  const toggleSelectAll = () => {
    if (selectedCodes.size === availableFiltered.length && availableFiltered.length > 0) {
      setSelectedCodes(new Set());
    } else {
      setSelectedCodes(new Set(availableFiltered.map((item) => item.code)));
    }
  };

  const handleBatchImport = async () => {
    if (selectedCodes.size === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const toImport = catalog.filter((c) => selectedCodes.has(c.code));
      await onImport(toImport);
      setSelectedCodes(new Set());
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSingleImport = async (item: CorporateActivityCode) => {
    if (existingCodes.has((item.code || '').toUpperCase()) || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onImport([item]);
      const next = new Set(selectedCodes);
      next.delete(item.code);
      setSelectedCodes(next);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) setSortAsc(!sortAsc);
    else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const hasActiveFilters = filterType !== 'ALL' || filterProject !== 'ALL' || filterStatus !== 'ALL';

  return (
    <div className="bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg shadow-sm overflow-hidden flex flex-col flex-1 min-h-0 font-sans transition-colors animate-in fade-in duration-150">
      {/* ── 1. Tab Bar (Clean Light) ────────────────────────────────────────── */}
      <div className="bg-slate-50/80 dark:bg-obsidian-850/80 border-b border-slate-300 dark:border-obsidian-700 px-2 pt-1.5 flex items-center justify-between select-none">
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={onBack}
            title="Back to Activity Codes"
            aria-label="Back to Activity Codes"
            className="w-7 h-7 flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-slate-200/60 dark:hover:bg-obsidian-800 rounded transition-colors mr-1 cursor-pointer"
          >
            <ArrowLeft size={14} />
          </button>

          <div className="bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 font-semibold text-xs px-3 py-1.5 border-t-2 border-t-blue-600 border-x border-slate-300 dark:border-obsidian-700 flex items-center gap-2 rounded-t-md shadow-xs">
            <Database size={13} className="text-blue-600 dark:text-blue-400" />
            <span>Activity &amp; BOQ Codes (ERP Master)</span>
            <button
              type="button"
              onClick={onBack}
              aria-label="Close ERP Master view"
              className="text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 rounded p-0.5 transition-colors cursor-pointer"
              title="Close tab"
            >
              <X size={12} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 text-slate-500 dark:text-zinc-400 pb-1">
          <button
            type="button"
            onClick={onBack}
            title="Close ERP view"
            className="text-xs text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 px-2.5 py-1 rounded hover:bg-slate-200/60 dark:hover:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 transition-colors mr-1 cursor-pointer font-medium"
          >
            Exit view
          </button>
        </div>
      </div>

      {/* ── 2. Control Toolbar ─────────────────────────────────────────────────── */}
      <div className="bg-white dark:bg-obsidian-900 border-b border-slate-300 dark:border-obsidian-700 px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => loadCatalog(true)}
            title="Refresh ERP Records"
            aria-label="Refresh ERP Records"
            className="w-7 h-7 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-obsidian-800 active:scale-95 shadow-xs transition-all cursor-pointer"
          >
            <RotateCw size={13} className={isRefreshing ? 'animate-spin text-blue-600 dark:text-blue-400' : ''} />
          </button>

          {/* Filters Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowFilterDropdown(!showFilterDropdown)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200 font-medium hover:bg-slate-50 dark:hover:bg-obsidian-800/70 transition-colors cursor-pointer shadow-xs"
            >
              <SlidersHorizontal size={12} className="text-slate-500 dark:text-zinc-400" />
              <span>Filters</span>
              <span className="bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-200 px-1.5 py-0.2 rounded text-[11px] font-normal capitalize border border-slate-200 dark:border-obsidian-700">
                {hasActiveFilters ? 'Active' : 'None'}
              </span>
            </button>

            {showFilterDropdown && (
              <div className="absolute left-0 mt-1 w-64 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg shadow-lg z-30 p-2.5 space-y-2">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-obsidian-700 pb-1.5">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300 uppercase tracking-wider">
                    Activity Filters
                  </span>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilterType('ALL');
                        setFilterProject('ALL');
                        setFilterStatus('ALL');
                      }}
                      className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-300 mb-1">Status</label>
                  <Select
                    size="sm"
                    aria-label="Filter by status"
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="AVAILABLE">Available to Import</option>
                    <option value="IN_SITE">Already in Site</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-300 mb-1">Activity Type</label>
                  <Select
                    size="sm"
                    aria-label="Filter by activity type"
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                  >
                    <option value="ALL">All Types</option>
                    {activityTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-zinc-300 mb-1">Project Code</label>
                  <Select
                    size="sm"
                    aria-label="Filter by project code"
                    value={filterProject}
                    onChange={(e) => setFilterProject(e.target.value)}
                  >
                    <option value="ALL">All Projects</option>
                    {projectCodes.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            )}
          </div>

          {/* Search */}
          <div className="relative min-w-[220px] sm:min-w-[280px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search code, description, search key…"
              className="w-full pl-8 pr-7 py-1 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-blue-600"
            />
            {globalSearch && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setGlobalSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] text-slate-600 dark:text-zinc-300 font-medium">
            Showing <strong className="text-slate-900 dark:text-zinc-50">{filteredCatalog.length}</strong> of{' '}
            <strong className="text-slate-900 dark:text-zinc-50">{catalog.length}</strong>
          </span>

          <button
            type="button"
            disabled={selectedCodes.size === 0 || isSubmitting}
            onClick={handleBatchImport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-700 hover:bg-blue-800 text-white font-semibold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Check size={13} />
            <span>
              {isSubmitting
                ? 'Importing…'
                : `Import Selected (${selectedCodes.size})`}
            </span>
          </button>
        </div>
      </div>

      {/* ── 3. Data Grid ───────────────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-auto">
        {isLoadingCatalog ? (
          <div className="py-16 text-center text-xs text-slate-600 dark:text-zinc-300">Loading Corporate Activity Codes…</div>
        ) : paginatedData.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-600 dark:text-zinc-300">
            No corporate activity codes match your search or filters.
          </div>
        ) : (
          <table className="w-full border-collapse text-xs text-left">
            <thead className="sticky top-0 bg-slate-50 dark:bg-obsidian-850 border-b border-slate-300 dark:border-obsidian-700 z-10 text-slate-700 dark:text-zinc-200 font-semibold">
              <tr>
                <th className="w-10 px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all available codes"
                    checked={availableFiltered.length > 0 && selectedCodes.size === availableFiltered.length}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-300 dark:border-obsidian-700 cursor-pointer"
                  />
                </th>
                <th
                  onClick={() => handleSort('code')}
                  className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-obsidian-800 whitespace-nowrap"
                >
                  <span className="inline-flex items-center gap-1">
                    Code <ArrowUpDown size={11} className="text-slate-400 dark:text-zinc-400" />
                  </span>
                </th>
                <th
                  onClick={() => handleSort('description')}
                  className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-obsidian-800 min-w-[220px]"
                >
                  <span className="inline-flex items-center gap-1">
                    Description <ArrowUpDown size={11} className="text-slate-400 dark:text-zinc-400" />
                  </span>
                </th>
                <th
                  onClick={() => handleSort('projectCode')}
                  className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-obsidian-800 whitespace-nowrap"
                >
                  <span className="inline-flex items-center gap-1">
                    Project Code <ArrowUpDown size={11} className="text-slate-400 dark:text-zinc-400" />
                  </span>
                </th>
                <th
                  onClick={() => handleSort('activityType')}
                  className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-obsidian-800 whitespace-nowrap"
                >
                  <span className="inline-flex items-center gap-1">
                    Activity Type <ArrowUpDown size={11} className="text-slate-400 dark:text-zinc-400" />
                  </span>
                </th>
                <th
                  onClick={() => handleSort('unit')}
                  className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-obsidian-800 whitespace-nowrap"
                >
                  <span className="inline-flex items-center gap-1">
                    Unit / Time <ArrowUpDown size={11} className="text-slate-400 dark:text-zinc-400" />
                  </span>
                </th>
                <th className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 whitespace-nowrap">Status</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-obsidian-700 bg-white dark:bg-obsidian-900">
              {paginatedData.map((item) => {
                const status = getItemStatus(item);
                const isSelected = selectedCodes.has(item.code);
                const inSite = status.type === 'IN_SITE';
                return (
                  <tr
                    key={`${item.code}-${item.id || ''}`}
                    className={
                      inSite
                        ? 'bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-500 dark:text-zinc-400'
                        : isSelected
                        ? 'bg-blue-50/60 dark:bg-blue-500/10'
                        : 'hover:bg-slate-50 dark:hover:bg-obsidian-800/70'
                    }
                  >
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 text-center">
                      <input
                        type="checkbox"
                        disabled={inSite}
                        checked={isSelected}
                        onChange={() => toggleSelect(item.code)}
                        aria-label={`Select ${item.code}`}
                        className="rounded border-slate-300 dark:border-obsidian-700 cursor-pointer disabled:opacity-40"
                      />
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 font-mono font-semibold text-slate-800 dark:text-zinc-100 whitespace-nowrap">
                      {item.code}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 text-slate-800 dark:text-zinc-100">
                      <div className="font-medium">{item.description}</div>
                      {item.searchKey && (
                        <span className="inline-block mt-0.5 font-mono text-[10px] px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                          {item.searchKey}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 whitespace-nowrap">
                      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-purple-50 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-200 dark:border-purple-500/30">
                        {item.projectCode || item.currentWorkingProject || item.sourceProject || 'Global'}
                      </span>
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 whitespace-nowrap">
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-100 dark:border-blue-500/25">
                        {item.activityType || item.tradeGroup || 'Work Package'}
                      </span>
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 whitespace-nowrap font-mono text-[11px] text-slate-700 dark:text-zinc-200">
                      {item.unit || '—'} {item.timeUnit ? `(${item.timeUnit})` : ''}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-obsidian-700 whitespace-nowrap">
                      <span className={`inline-block text-[11px] font-medium px-2 py-0.5 rounded border ${status.badgeClass}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {inSite ? (
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium">Enrolled</span>
                      ) : (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleSingleImport(item)}
                          className="px-2.5 py-1 rounded border border-blue-600 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40"
                        >
                          + Add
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

      {/* ── 4. Footer Pagination Bar ───────────────────────────────────────────── */}
      <div className="bg-slate-50 dark:bg-obsidian-850 border-t border-slate-300 dark:border-obsidian-700 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-zinc-300">
        <div className="flex items-center gap-2">
          <span>Rows per page:</span>
          <Select
            size="sm"
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setCurrentPage(1);
            }}
          >
            {[25, 50, 100].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex items-center gap-1">
          <span className="mr-2">
            Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong>
          </span>
          <button
            type="button"
            disabled={currentPage === 1}
            onClick={() => setCurrentPage(1)}
            aria-label="First page"
            className="p-1 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-100 dark:hover:bg-obsidian-800 disabled:opacity-40 cursor-pointer"
          >
            <ChevronsLeft size={14} />
          </button>
          <button
            type="button"
            disabled={currentPage === 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
            className="p-1 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-100 dark:hover:bg-obsidian-800 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            disabled={currentPage === totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
            className="p-1 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-100 dark:hover:bg-obsidian-800 disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            disabled={currentPage === totalPages}
            onClick={() => setCurrentPage(totalPages)}
            aria-label="Last page"
            className="p-1 rounded border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-100 dark:hover:bg-obsidian-800 disabled:opacity-40 cursor-pointer"
          >
            <ChevronsRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
