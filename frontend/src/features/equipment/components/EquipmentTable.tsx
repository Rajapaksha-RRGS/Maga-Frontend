/**
 * EquipmentTable.tsx — Desktop table for equipment list.
 */
import DataTable, { type Column } from '../../../components/DataTable';
import StatusBadge from '../../../components/StatusBadge';
import type { Equipment } from '../services/equipmentService';

interface Props { data: Equipment[]; onRowClick?: (e: Equipment) => void; }

const columns: Column<Equipment>[] = [
  { 
    header: 'Equipment', 
    accessor: 'code', 
    render: (e) => (
      <div className="flex flex-col">
        <span className="font-mono text-xs font-semibold text-slate-800 dark:text-zinc-100 bg-slate-100 dark:bg-obsidian-800 px-2 py-0.5 rounded w-fit">
          {e.magaNo || e.code}
        </span>
        
      </div>
    ) 
  },
  { 
    header: 'Description', 
    accessor: 'name', 
    render: (e) => (
      <div>
        <span className="font-medium text-slate-800 dark:text-zinc-100 block">{e.name}</span>
        {e.type && <span className="text-[11px] text-slate-500 dark:text-zinc-400">{e.type}</span>}
      </div>
    ) 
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
    }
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
            ? `LKR ${Number(e.costRate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${e.primaryUnit || 'mth'}`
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
