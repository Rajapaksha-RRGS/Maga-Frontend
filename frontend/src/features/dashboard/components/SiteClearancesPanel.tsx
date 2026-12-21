import { Link } from 'react-router-dom';
import {
  ShieldAlert,
  CheckCircle2,
  ArrowRightLeft,
  Mail,
  FileSpreadsheet,
  DollarSign,
  ClipboardCheck,
  ChevronRight,
} from 'lucide-react';
import type { SiteClearanceCounts } from '../hooks/useDashboardStats';

interface Props {
  clearances: SiteClearanceCounts;
}

interface ClearanceRow {
  key: string;
  label: string;
  description: string;
  count: number;
  to: string;
  severity: 'warning' | 'danger' | 'info';
  Icon: typeof ClipboardCheck;
}

export default function SiteClearancesPanel({ clearances }: Props) {
  const rows: ClearanceRow[] = [
    {
      key: 'approvals',
      label: 'Sheets Pending Approval',
      description: 'Submitted supervisor sheets waiting for sign-off today',
      count: clearances.pendingApprovalsToday,
      to: '/admin/approvals',
      severity: 'info',
      Icon: ClipboardCheck,
    },
    {
      key: 'transfers',
      label: 'Transfer Requests',
      description: `${clearances.inboundTransfers} release request(s) · ${clearances.outboundTransfers} awaiting release`,
      count: clearances.inboundTransfers + clearances.outboundTransfers,
      to: '/admin/employees',
      severity: 'warning',
      Icon: ArrowRightLeft,
    },
    {
      key: 'ho',
      label: 'Direct Registrations → HO Excel',
      description: 'Unsent direct-registered workers awaiting Head Office email',
      count: clearances.unsentHoRegistrations,
      to: '/admin/employees',
      severity: 'info',
      Icon: Mail,
    },
    {
      key: 'hr',
      label: 'Approved Transfers → HR Excel',
      description: 'Received internal transfers waiting to be sent to HR',
      count: clearances.unsentHrTransfers,
      to: '/admin/employees',
      severity: 'warning',
      Icon: FileSpreadsheet,
    },
    {
      key: 'rates',
      label: 'Missing Daily Rates',
      description: 'Active employees with zero rate (blocks sheet approval)',
      count: clearances.missingDailyRates,
      to: '/admin/price-model',
      severity: 'danger',
      Icon: DollarSign,
    },
  ];

  const totalPending = rows.reduce((sum, r) => sum + r.count, 0);

  return (
    <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200/80 dark:border-[#27272A] shadow-sm flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200/80 dark:border-[#27272A] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={[
              'w-9 h-9 rounded-xl border flex items-center justify-center',
              totalPending > 0
                ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-[rgba(245,158,11,0.12)] dark:border-amber-500/30 dark:text-[#FBBF24]'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-[rgba(34,197,94,0.12)] dark:border-emerald-500/30 dark:text-[#4ADE80]',
            ].join(' ')}
          >
            {totalPending > 0 ? <ShieldAlert size={17} /> : <CheckCircle2 size={17} />}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-[#FAFAFA] leading-tight">
              Pending Site Clearances
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-0.5">
              Approvals, transfers, HO/HR emails &amp; rate checks
            </p>
          </div>
        </div>
        <span
          className={[
            'text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0',
            totalPending > 0
              ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-[rgba(245,158,11,0.12)] dark:text-[#FBBF24] dark:border-amber-500/30'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-[rgba(34,197,94,0.12)] dark:text-[#4ADE80] dark:border-emerald-500/30',
          ].join(' ')}
        >
          {totalPending > 0 ? `${totalPending} open` : 'All clear'}
        </span>
      </div>

      {/* Rows */}
      <div className="divide-y divide-slate-100 dark:divide-[#27272A]">
        {rows.map((row) => {
          const Icon = row.Icon;
          const badgeClass =
            row.count === 0
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-[rgba(34,197,94,0.12)] dark:text-[#4ADE80] dark:border-emerald-500/30'
              : row.severity === 'danger'
              ? 'bg-red-50 text-red-700 border-red-200 dark:bg-[rgba(239,68,68,0.12)] dark:text-[#F87171] dark:border-red-500/30'
              : row.severity === 'warning'
              ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-[rgba(245,158,11,0.12)] dark:text-[#FBBF24] dark:border-amber-500/30'
              : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-[rgba(59,130,246,0.12)] dark:text-[#60A5FA] dark:border-[#3B82F6]/40';

          return (
            <Link
              key={row.key}
              to={row.to}
              className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-[#18181B] transition-colors group"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#18181B] border border-slate-200/80 dark:border-[#27272A] flex items-center justify-center text-slate-600 dark:text-[#A1A1AA] shrink-0">
                  <Icon size={14} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#FAFAFA] truncate">
                    {row.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#71717A] truncate">
                    {row.description}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`min-w-[2.25rem] text-center font-mono text-[11px] font-bold px-2 py-0.5 rounded-full border ${badgeClass}`}
                >
                  {row.count === 0 ? 'Clear' : row.count}
                </span>
                <ChevronRight
                  size={14}
                  className="text-slate-300 dark:text-[#71717A] group-hover:text-blue-600 dark:group-hover:text-[#60A5FA] transition-colors"
                />
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
