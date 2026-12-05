/**
 * EmployeeTable.tsx — Desktop table rendering for employee list.
 * Visible md+ only (hidden below md via DataTable).
 */
import { useMemo } from 'react';
import { Lock, FileText, Search, X } from 'lucide-react';
import DataTable, { type Column } from '../../../components/DataTable';
import StatusBadge from '../../../components/StatusBadge';
import { getFileUrl } from '../../../config/api';
import type { Employee } from '../services/employeeService';
import {
  formatEmployeeTypeLabel,
  isExternalEmployeeTypeClient,
  normalizeSkillLevelClient,
} from '../../../utils/employeeTypes';

interface EmployeeTableProps {
  data: Employee[];
  onRowClick: (emp: Employee) => void;
  onToggleStatus?: (id: string, currentStatus: 'active' | 'inactive') => void;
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
          <span className="font-semibold font-mono text-xs text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 rounded">
            {e.employeeCode || e.id}
          </span>
        ),
      },
       {
        header: 'Calling Name',
        accessor: 'callingName',
        render: (e) => (
          <span className="font-bold text-xs text-slate-900 dark:text-zinc-50 bg-slate-100/90 dark:bg-obsidian-800/90 px-2 py-0.5 rounded border border-slate-200 dark:border-obsidian-700">
            {e.callingName || '—'}
          </span>
        ),
      },
      {
        header: 'Full Name',
        accessor: 'fullName',
        render: (e) => (
          <span className="font-medium text-xs text-slate-800 dark:text-zinc-100" title={e.fullName}>
            {e.fullName || '—'}
          </span>
        ),
      },
       {
        header: 'NIC No.',
        accessor: 'nicNo',
        render: (e) => <span className="font-mono text-xs text-slate-700 dark:text-zinc-200">{e.nicNo || '—'}</span>,
      },
      {
        header: 'Trade Group',
        accessor: 'tradeGroup',
        filterRender: onTradeGroupChange
          ? () => (
              <select
                aria-label="Filter by trade group"
                value={tradeGroupFilter}
                onChange={(e) => onTradeGroupChange(e.target.value)}
                className={`w-full min-w-[125px] h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 ${
                  tradeGroupFilter
                    ? 'border-blue-400 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 text-blue-950 dark:text-blue-300 font-medium'
                    : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200'
                }`}
              >
                <option value="">All Trades</option>
                {tradeGroups.map((tg) => (
                  <option key={tg} value={tg}>
                    {tg}
                  </option>
                ))}
              </select>
            )
          : undefined,
        render: (e) => {
          const isUnskilled = normalizeSkillLevelClient(e.skillLevel) === 'UNSKILLED';
          return (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-medium text-slate-900 dark:text-zinc-50">{e.tradeGroup}</span>
              <span
                className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${
                  isUnskilled
                    ? 'text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-obsidian-800 border-slate-200 dark:border-obsidian-700'
                    : 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'
                }`}
              >
                {isUnskilled ? 'Unskilled' : 'Skilled'}
              </span>
            </div>
          );
        },
      },
     
       {
        header: 'Daily Rate',
        accessor: 'dailyRate',
        render: (e) => (
          <div className="inline-flex items-center gap-1.5">
            <span className="font-semibold text-slate-800 dark:text-zinc-100 tabular-nums font-mono text-xs">
              {e.dailyRate != null
                ? Number(e.dailyRate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : '—'}
            </span>
            {e.hasSpecialRate && (
              <span
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30"
                title="Custom special daily rate"
              >
                Special
              </span>
            )}
          </div>
        ),
      },
      {
        header: 'Business Partner / Type',
        accessor: 'businessPartner',
        filterRender: onBusinessPartnerChange
          ? () => (
              <select
                aria-label="Filter by business partner"
                value={businessPartnerFilter}
                onChange={(e) => onBusinessPartnerChange(e.target.value)}
                className={`w-full min-w-[130px] h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 ${
                  businessPartnerFilter
                    ? 'border-blue-400 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10 text-blue-950 dark:text-blue-300 font-medium'
                    : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200'
                }`}
              >
                <option value="">All Partners</option>
                {businessPartners.map((bp) => (
                  <option key={bp} value={bp}>
                    {bp}
                  </option>
                ))}
              </select>
            )
          : undefined,
        render: (e) => {
          const isExt = isExternalEmployeeTypeClient(e.employeeType);
          const typeLabel = formatEmployeeTypeLabel(e.employeeType);
          if (!isExt || !e.businessPartnerId || !e.businessPartner || e.businessPartner.toLowerCase().includes('direct')) {
            return (
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                  typeLabel === 'Foreign'
                    ? 'text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30'
                    : 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30'
                }`}
              >
                {typeLabel}
              </span>
            );
          }
          return (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-slate-800 dark:text-zinc-100 font-medium text-xs leading-tight">
                {e.businessPartnerCode || e.businessPartner}
              </span>
              <span className="inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-full border text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30">
                {typeLabel}
              </span>
            </div>
          );
        },
      },
     
      
      {
        header: 'Status & Payroll',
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
                <option value="inactive">Inactive</option>
              </select>
            )
          : undefined,
        render: (e) => (
          <div className="flex flex-col gap-1 items-start" onClick={(evt) => evt.stopPropagation()}>
            {e.status === 'pending_approval' ? (
              <span
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full"
                title={e.lockReason || 'Pending Head Office Super Admin Approval — Payout Locked'}
              >
                <Lock size={11} className="text-amber-600 dark:text-amber-400" />
                <span>Pending </span>
              </span>
            ) : (
              <StatusBadge status={e.status === 'active' ? 'active' : 'inactive'} />
            )}
            {e.status === 'active' && !e.isPayable && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-1.5 py-0.2 rounded" title={e.lockReason || 'Subcontractor pending approval'}>
                <Lock size={10} className="text-red-500" />
                <span>Subcontractor Pending</span>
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
          </div>
        ),
      },
      
    ],
    [
      onToggleStatus,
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
