/**
 * EmployeeTable.tsx — Desktop table rendering for employee list.
 * Visible md+ only (hidden below md via DataTable).
 */
import { useMemo } from 'react';
import { Lock, Clock, FileText, Search, X, Mail, Trash2, UserMinus } from 'lucide-react';
import DataTable, { type Column } from '../../../components/DataTable';
import SearchableTradeGroupFilter from '../../../components/SearchableTradeGroupFilter';
import StatusBadge from '../../../components/StatusBadge';
import { getFileUrl } from '../../../config/api';
import type { Employee } from '../services/employeeService';
import { isExternalEmployeeTypeClient } from '../../../utils/employeeTypes';

interface EmployeeTableProps {
  data: Employee[];
  onRowClick: (emp: Employee) => void;
  onToggleStatus?: (id: string, currentStatus: 'active' | 'inactive') => void;
  onResign?: (emp: Employee) => void;
  onDelete?: (emp: Employee) => void;
  search?: string;
  onSearchChange?: (val: string) => void;
  businessPartners?: string[];
  businessPartnerFilter?: string;
  onBusinessPartnerChange?: (val: string) => void;
  tradeGroups?: string[];
  tradeGroupFilter?: string;
  onTradeGroupChange?: (val: string) => void;
  statusFilter?: string;
  onStatusChange?: (val: string) => void;
  onClearFilters?: () => void;
}

export default function EmployeeTable({
  data,
  onRowClick,
  onToggleStatus,
  onResign,
  onDelete,
  search = '',
  onSearchChange,
  businessPartners = [],
  businessPartnerFilter = '',
  onBusinessPartnerChange,
  tradeGroups = [],
  tradeGroupFilter = '',
  onTradeGroupChange,
  statusFilter = '',
  onStatusChange,
  onClearFilters,
}: EmployeeTableProps) {
  const activeFilterCount = [
    search.trim() !== '',
    businessPartnerFilter !== '',
    tradeGroupFilter !== '',
    statusFilter !== '',
  ].filter(Boolean).length;

  const columns = useMemo<Column<Employee>[]>(
    () => [
       {
        header: 'Employee Code',
        accessor: 'employeeCode',
        filterRender: onSearchChange
          ? () => (
              <div className="relative min-w-[140px]">
                <Search
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none"
                />
                <input
                  type="text"
                  aria-label="Search employees by code, name, or NIC"
                  placeholder="Code, name, NIC…"
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                  className={`w-full h-8 pl-7 pr-2 text-xs rounded-lg border transition-colors focus:outline-hidden focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 ${
                    search.trim()
                      ? 'border-blue-400 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 text-blue-950 dark:text-blue-300 font-medium'
                      : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 placeholder:text-slate-400'
                  }`}
                />
              </div>
            )
          : undefined,
        render: (e) => (
          <span className="font-semibold font-mono text-xs text-blue-700 dark:text-blue-400 whitespace-nowrap">
            {e.employeeCode || e.id}
          </span>
        ),
      },
      {
        header: 'Calling Name',
        accessor: 'callingName',
        render: (e) => (
          <span className="font-semibold text-xs text-slate-900 dark:text-zinc-50 whitespace-nowrap">
            {e.callingName || '—'}
          </span>
        ),
      },
      {
        header: 'Full Name',
        accessor: 'fullName',
        render: (e) => (
          <span className="text-xs text-slate-700 dark:text-zinc-200 truncate max-w-[220px] block" title={e.fullName}>
            {e.fullName || '—'}
          </span>
        ),
      },
      {
        header: 'NIC No.',
        accessor: 'nicNo',
        render: (e) => (
          <span className="font-mono text-xs text-slate-600 dark:text-zinc-300 whitespace-nowrap">
            {e.nicNo || '—'}
          </span>
        ),
      },
      {
        header: 'Trade Group',
        accessor: 'tradeGroup',
        filterRender: onTradeGroupChange
          ? () => (
              <SearchableTradeGroupFilter
                compact
                aria-label="Filter by trade group"
                value={tradeGroupFilter}
                onChange={onTradeGroupChange}
                options={tradeGroups}
                allValue=""
                allLabel="All Trades"
              />
            )
          : undefined,
        render: (e) => (
          <span className="text-xs font-medium text-slate-800 dark:text-zinc-100 whitespace-nowrap">
            {e.tradeGroup || '—'}
          </span>
        ),
      },
      {
        header: 'Daily Rate',
        accessor: 'dailyRate',
        render: (e) => (
          <span
            className="font-medium text-slate-800 dark:text-zinc-100 tabular-nums font-mono text-xs whitespace-nowrap"
            title={e.hasSpecialRate ? 'Custom special daily rate' : undefined}
          >
            {e.dailyRate != null
              ? Number(e.dailyRate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              : '—'}
          </span>
        ),
      },
      {
        header: 'Business Partner',
        accessor: 'businessPartner',
        filterRender: onBusinessPartnerChange
          ? () => (
              <SearchableTradeGroupFilter
                compact
                aria-label="Filter by business partner"
                value={businessPartnerFilter}
                onChange={onBusinessPartnerChange}
                options={businessPartners}
                allValue=""
                allLabel="All Partners"
                searchPlaceholder="Search BP code..."
              />
            )
          : undefined,
        render: (e) => {
          const isExt = isExternalEmployeeTypeClient(e.employeeType);
          if (!isExt || !e.businessPartnerId || !e.businessPartner || e.businessPartner.toLowerCase().includes('direct')) {
            return <span className="text-xs text-slate-400 dark:text-zinc-500">—</span>;
          }
          return (
            <span
              className={`text-xs font-medium text-slate-800 dark:text-zinc-100 truncate max-w-[180px] block ${
                e.businessPartnerCode ? 'font-mono' : ''
              }`}
              title={e.businessPartnerCode ? `${e.businessPartnerCode} — ${e.businessPartner}` : e.businessPartner}
            >
              {e.businessPartnerCode || e.businessPartner}
            </span>
          );
        },
      },
      {
        header: 'Status',
        accessor: 'status',
        filterRender: onStatusChange
          ? () => (
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => onStatusChange(e.target.value)}
                className={`w-full min-w-[95px] h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 ${
                  statusFilter
                    ? 'border-blue-400 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 text-blue-950 dark:text-blue-300 font-medium'
                    : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200'
                }`}
              >
                <option value="">All Status</option>
                <option value="active">Active</option>
                <option value="pending_transfer">Pending Transfer</option>
                <option value="inactive">Inactive</option>
                <option value="resigned">Resigned</option>
              </select>
            )
          : undefined,
        render: (e) => (
          <div className="flex items-center gap-1.5 flex-wrap" onClick={(evt) => evt.stopPropagation()}>
            {e.status === 'pending_transfer' ? (
              <span
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full whitespace-nowrap"
                title={e.lockReason || 'Pending inter-site transfer approval from releasing station'}
              >
                <Clock size={11} className="text-amber-600 dark:text-[#FBBF24]" />
                <span>Pending Transfer</span>
              </span>
            ) : e.status === 'pending_approval' ? (
              <span
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full whitespace-nowrap"
                title={e.lockReason || 'Legacy pending record'}
              >
                <Lock size={11} className="text-amber-600 dark:text-amber-400" />
                <span>Pending</span>
              </span>
            ) : (
              <span title={e.status === 'resigned' && e.lastWorkingDate ? `Last working date: ${e.lastWorkingDate}${e.resignationReason ? ` — ${e.resignationReason}` : ''}` : undefined}>
                <StatusBadge status={e.status === 'active' ? 'active' : e.status === 'resigned' ? 'resigned' : 'inactive'} />
              </span>
            )}
            {/-TMP-/i.test(e.employeeCode || '') && (
              <span
                className="inline-flex items-center text-[10px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-1.5 py-0.5 rounded-full whitespace-nowrap"
                title="Click row to replace this temporary code with the official code from Head Office."
              >
                TMP
              </span>
            )}
            {e.isDirectRegistered && !e.hoEmailSentAt && (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 rounded-full whitespace-nowrap"
                title="Active on site for time cards. Details not yet emailed to Head Office."
              >
                <Mail size={9} />
                <span>HO</span>
              </span>
            )}
          </div>
        ),
      },
      {
        header: 'Actions',
        accessor: 'actions',
        filterRender:
          onClearFilters && activeFilterCount > 0
            ? () => (
                <button
                  type="button"
                  onClick={onClearFilters}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <X size={12} />
                  Clear ({activeFilterCount})
                </button>
              )
            : undefined,
        render: (e) => (
          <div className="flex items-center gap-2" onClick={(evt) => evt.stopPropagation()}>
            {e.documentUrl && (
              <a
                href={getFileUrl(e.documentUrl)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(evt) => evt.stopPropagation()}
                title="View Combined PDF Dossier"
                className="inline-flex items-center gap-1 text-xs text-blue-700 dark:text-blue-400 hover:text-blue-900 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 px-2 py-0.5 rounded transition-colors font-medium"
              >
                <FileText size={12} />
                <span>Dossier</span>
              </a>
            )}
            {e.status === 'pending_transfer' ? (
              <span
                className="text-[11px] font-medium text-amber-800 dark:text-[#FBBF24]"
                title="Managed by inter-site transfer approval"
              >
                Awaiting Release
              </span>
            ) : e.status !== 'resigned' ? (
              <>
                <button
                  type="button"
                  onClick={(evt) => {
                    evt.stopPropagation();
                    onToggleStatus?.(e.id, e.status as any);
                  }}
                  title={e.status === 'active' ? 'Deactivate employee' : 'Activate employee'}
                  className={`text-xs px-2 py-0.5 rounded font-medium transition-colors ${
                    e.status === 'active'
                      ? 'text-slate-500 dark:text-zinc-400 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-500/15 border border-slate-200 dark:border-obsidian-700'
                      : 'text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30'
                  }`}
                >
                  {e.status === 'active' ? 'Deactivate' : 'Activate'}
                </button>
                {onResign && (
                  <button
                    type="button"
                    onClick={(evt) => {
                      evt.stopPropagation();
                      onResign(e);
                    }}
                    title="Mark employee as resigned"
                    aria-label={`Resign employee ${e.employeeCode || e.fullName}`}
                    className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded font-medium text-red-700 dark:text-[#F87171] hover:text-red-800 bg-red-50/70 dark:bg-[rgba(239,68,68,0.12)] hover:bg-red-100 dark:hover:bg-red-500/20 border border-red-200 dark:border-red-500/30 transition-colors cursor-pointer"
                  >
                    <UserMinus size={12} />
                    <span>Resign</span>
                  </button>
                )}
              </>
            ) : (
              <span className="text-[11px] font-mono text-slate-500 dark:text-[#71717A]">
                {e.lastWorkingDate ? `Left ${e.lastWorkingDate}` : 'Resigned'}
              </span>
            )}
            {onDelete && /-TMP-/i.test(e.employeeCode || '') && (
              <button
                type="button"
                onClick={(evt) => {
                  evt.stopPropagation();
                  onDelete(e);
                }}
                title="Delete temporary employee"
                aria-label={`Delete temporary employee ${e.employeeCode || e.fullName}`}
                className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded font-medium text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 border border-rose-200 dark:border-rose-500/30 transition-colors cursor-pointer"
              >
                <Trash2 size={12} />
                <span>Delete</span>
              </button>
            )}
          </div>
        ),
      },
      
    ],
    [
      onToggleStatus,
      onResign,
      onDelete,
      search,
      onSearchChange,
      businessPartners,
      businessPartnerFilter,
      onBusinessPartnerChange,
      tradeGroups,
      tradeGroupFilter,
      onTradeGroupChange,
      statusFilter,
      onStatusChange,
      onClearFilters,
      activeFilterCount,
    ]
  );

  return (
    <DataTable
      columns={columns}
      data={data}
      keyField="id"
      onRowClick={onRowClick}
      emptyState={
        <div className="py-4 text-sm text-slate-500 dark:text-zinc-400">
          <p>No employees match your current search or filters.</p>
          {onClearFilters && activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onClearFilters}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 transition-colors cursor-pointer"
            >
              <X size={12} />
              Clear all filters
            </button>
          )}
        </div>
      }
    />
  );
}
