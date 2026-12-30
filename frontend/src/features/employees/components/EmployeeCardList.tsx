
import { Lock, Clock, FileText, Mail, Trash2, UserMinus } from 'lucide-react';
import CardList from '../../../components/CardList';
import StatusBadge from '../../../components/StatusBadge';
import type { Employee } from '../services/employeeService';
import { isExternalEmployeeTypeClient } from '../../../utils/employeeTypes';

interface EmployeeCardListProps {
  data: Employee[];
  onCardClick: (emp: Employee) => void;
  onToggleStatus?: (id: string, currentStatus: 'active' | 'inactive') => void;
  onResign?: (emp: Employee) => void;
  onDelete?: (emp: Employee) => void;
}

export default function EmployeeCardList({ data, onCardClick, onToggleStatus, onResign, onDelete }: EmployeeCardListProps) {
  return (
    <CardList
      data={data}
      keyField="id"
      renderCard={(emp) => (
        <button
          onClick={() => onCardClick(emp)}
          className="w-full text-left rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 px-4 py-3 flex items-center gap-3 transition-colors hover:bg-slate-50 dark:hover:bg-obsidian-800/70 focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          {/* Avatar / Code badge */}
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 font-mono text-xs font-semibold flex items-center justify-center flex-shrink-0 border border-blue-100 dark:border-blue-500/25">
            {emp.employeeCode || emp.id}
          </div>

          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold text-slate-900 dark:text-zinc-50 truncate">
                {emp.callingName || emp.fullName || emp.tradeGroup}
              </p>
              <span className="text-xs text-slate-400 dark:text-zinc-400">·</span>
              <span className="text-xs font-medium text-slate-600 dark:text-zinc-300">{emp.tradeGroup}</span>
            </div>
            {emp.fullName && emp.fullName !== emp.callingName && (
              <p className="text-xs text-slate-600 dark:text-zinc-300 truncate">{emp.fullName}</p>
            )}
            <p className="text-xs text-slate-500 dark:text-zinc-400 truncate mt-0.5">
              NIC: {emp.nicNo || '—'} {emp.dailyRate != null ? `· Rs. ${Number(emp.dailyRate).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : ''}
            </p>
            <div className="flex items-center gap-2 flex-wrap mt-0.5">
              {(() => {
                const isExt = isExternalEmployeeTypeClient(emp.employeeType);
                const label = !isExt
                  ? emp.employeeType?.toUpperCase() === 'FOREIGN'
                    ? 'Foreign Worker'
                    : 'Direct Mäga'
                  : emp.businessPartnerCode || emp.businessPartner || '—';
                const tooltip =
                  isExt && emp.businessPartnerCode
                    ? `${emp.businessPartnerCode}${emp.businessPartner ? ` — ${emp.businessPartner}` : ''}`
                    : undefined;
                return (
                  <span
                    className={`text-xs text-slate-400 dark:text-zinc-400 truncate ${
                      isExt && emp.businessPartnerCode ? 'font-mono' : ''
                    }`}
                    title={tooltip}
                  >
                    {label}
                  </span>
                );
              })()}
              {/-TMP-/i.test(emp.employeeCode || '') && (
                <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-1.5 py-0.5 rounded font-medium">
                  Temp Code
                </span>
              )}
              {emp.isDirectRegistered && !emp.hoEmailSentAt && (
                <span className="inline-flex items-center gap-0.5 text-[10px] text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 rounded font-medium">
                  <Mail size={10} /> Unsent to HO
                </span>
              )}
              {emp.documentUrl && (
                <span className="inline-flex items-center gap-0.5 text-[10px] text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 px-1.5 py-0.2 rounded font-medium">
                  <FileText size={10} /> PDF Attached
                </span>
              )}
            </div>
          </div>

          <div
            className="flex flex-col items-end gap-1 flex-shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {emp.status === 'pending_transfer' ? (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full whitespace-nowrap"
                title={emp.lockReason || 'Pending inter-site transfer approval'}
              >
                <Clock size={10} className="text-amber-600 dark:text-[#FBBF24]" />
                <span>Pending Transfer</span>
              </span>
            ) : emp.status === 'pending_approval' ? (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full"
                title={emp.lockReason || 'Pending Head Office Super Admin Approval'}
              >
                <Lock size={10} className="text-amber-600 dark:text-amber-400" />
                <span>Pending HO</span>
              </span>
            ) : (
              <StatusBadge status={emp.status === 'active' ? 'active' : emp.status === 'resigned' ? 'resigned' : 'inactive'} />
            )}

            {onToggleStatus && emp.status !== 'pending_approval' && emp.status !== 'pending_transfer' && emp.status !== 'resigned' && (
              <button
                type="button"
                onClick={() => onToggleStatus(emp.id, emp.status as any)}
                className={`text-[11px] px-2 py-0.5 rounded font-medium transition-colors ${
                  emp.status === 'active'
                    ? 'text-slate-500 dark:text-zinc-400 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-500/15 border border-slate-200 dark:border-obsidian-700'
                    : 'text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30'
                }`}
              >
                {emp.status === 'active' ? 'Deactivate' : 'Activate'}
              </button>
            )}
            {onResign && emp.status !== 'resigned' && emp.status !== 'pending_transfer' && (
              <button
                type="button"
                onClick={() => onResign(emp)}
                aria-label={`Resign employee ${emp.employeeCode || emp.fullName}`}
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded font-medium text-red-700 dark:text-[#F87171] bg-red-50/70 dark:bg-[rgba(239,68,68,0.12)] border border-red-200 dark:border-red-500/30 transition-colors cursor-pointer"
              >
                <UserMinus size={11} />
                <span>Resign</span>
              </button>
            )}
            {emp.status === 'resigned' && emp.lastWorkingDate && (
              <span className="text-[10px] font-mono text-slate-500 dark:text-[#71717A]">
                Left {emp.lastWorkingDate}
              </span>
            )}
            {onDelete && /-TMP-/i.test(emp.employeeCode || '') && (
              <button
                type="button"
                onClick={() => onDelete(emp)}
                aria-label={`Delete temporary employee ${emp.employeeCode || emp.fullName}`}
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded font-medium text-rose-600 dark:text-rose-400 bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 transition-colors cursor-pointer"
              >
                <Trash2 size={11} />
                <span>Delete</span>
              </button>
            )}
          </div>
        </button>
      )}
    />
  );
}
