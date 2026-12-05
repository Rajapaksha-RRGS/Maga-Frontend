/**
 * EquipmentCardList.tsx — Mobile card rendering for equipment.
 */
import CardList from '../../../components/CardList';
import StatusBadge from '../../../components/StatusBadge';
import type { Equipment } from '../services/equipmentService';

interface Props { data: Equipment[]; onCardClick?: (e: Equipment) => void; }

export default function EquipmentCardList({ data, onCardClick }: Props) {
  return (
    <CardList data={data} keyField="id" renderCard={(item) => (
      <div
        onClick={() => onCardClick?.(item)}
        className={`w-full text-left rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 px-4 py-3 flex items-center justify-between transition-colors ${
          onCardClick ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-obsidian-800/70 focus-visible:ring-2 focus-visible:ring-blue-600' : ''
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="font-mono text-xs font-semibold text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded">{item.code}</span>
            <p className="text-sm font-medium text-slate-800 dark:text-zinc-100 truncate">{item.name}</p>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">{item.type}</p>
        </div>
        <StatusBadge status={item.status} />
      </div>
    )} />
  );
}
