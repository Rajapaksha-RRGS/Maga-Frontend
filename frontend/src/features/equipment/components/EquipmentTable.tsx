/**
 * EquipmentTable.tsx — Desktop table for equipment list.
 * Shows dual identification (Equipment Code / Maga No + Vehicle Reg No),
 * ownership / Business Partner badge, condition, billing rate, and status.
 */
import { Building2, Truck } from 'lucide-react';
import DataTable, { type Column } from '../../../components/DataTable';
import StatusBadge from '../../../components/StatusBadge';
import type { Equipment } from '../services/equipmentService';

interface Props { data: Equipment[]; onRowClick?: (e: Equipment) => void; }

const columns: Column<Equipment>[] = [
  {
    header: 'Equipment',
    accessor: 'code',
    render: (e) => {
      const primaryCode = e.magaNo || e.code;
      const showVehicleNo =
        Boolean(e.vehicleNo) && e.vehicleNo!.trim().toUpperCase() !== primaryCode.trim().toUpperCase();
      return (
        <div className="flex flex-col gap-0.5">
          <span className="font-mono text-xs font-semibold text-slate-800 dark:text-zinc-100 bg-slate-100 dark:bg-obsidian-800 px-2 py-0.5 rounded w-fit border border-slate-200 dark:border-obsidian-700">
            {primaryCode}
          </span>
          {showVehicleNo && (
            <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
              {e.vehicleNo}
            </span>
          )}
        </div>
      );
    },
  },
  {
    header: 'Description',
    accessor: 'name',
    render: (e) => (
      <div>
        <span className="font-medium text-slate-800 dark:text-zinc-100 block">{e.name}</span>
        {e.type && <span className="text-[11px] text-slate-500 dark:text-zinc-400">{e.type}</span>}
      </div>
    ),
  },
  {
    header: 'Owner / BP',
    accessor: 'businessPartner',
    render: (e) => {
      if (!e.businessPartner) {
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-500/30">
            <Truck size={11} />
            <span>Internal</span>
          </span>
        );
      }

      const isTempCode = Boolean(
        e.businessPartnerCode &&
          (/-TMP-/i.test(e.businessPartnerCode) || /^BP-TMP/i.test(e.businessPartnerCode))
      );

      return (
        <div className="flex flex-col gap-0.5 max-w-[220px]">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-800 dark:text-zinc-100 truncate">
            <Building2 size={12} className="text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">{e.businessPartner}</span>
          </span>
          {e.businessPartnerCode && (
            <span
              className={[
                'font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded w-fit border',
                isTempCode
                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                  : 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/30',
              ].join(' ')}
            >
              {e.businessPartnerCode}
            </span>
          )}
        </div>
      );
    },
  },
  {
    header: 'Condition',
    accessor: 'condition',
    render: (e) => {
      const isWet = (e.condition || 'DRY').toUpperCase() === 'WET';
      return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold tracking-wider ${
          isWet ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30' : 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border border-sky-200 dark:border-sky-500/30'
        }`}>
          {isWet ? 'WET' : 'DRY'}
        </span>
      );
    },
  },
  {
    header: 'Billing Units & Rates',
    accessor: 'costRate',
    render: (e) => {
      if (Array.isArray(e.unitRates) && e.unitRates.length > 0) {
        return (
          <div className="flex flex-wrap gap-1.5 max-w-xs">
            {e.unitRates.map((ur, idx) => (
              <span key={idx} className="font-mono text-[11px] bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 px-1.5 py-0.5 rounded">
                <span className="font-semibold text-blue-700 dark:text-blue-400">{ur.unit}</span>: LKR {Number(ur.rate).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                {ur.erpBillingCode && <span className="text-[9px] text-slate-400 dark:text-zinc-400 ml-1">({ur.erpBillingCode})</span>}
              </span>
            ))}
          </div>
        );
      }
      return (
        <span className="font-mono text-xs text-slate-700 dark:text-zinc-200">
          {e.costRate !== undefined && e.costRate !== null && Number(e.costRate) > 0
            ? `LKR ${Number(e.costRate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${e.primaryUnit || 'Hrs'}`
            : '—'}
        </span>
      );
    },
  },
  { header: 'Status', accessor: 'status', render: (e) => <StatusBadge status={e.status} /> },
];

export default function EquipmentTable({ data, onRowClick }: Props) {
  return <DataTable columns={columns} data={data} keyField="id" onRowClick={onRowClick} />;
}
