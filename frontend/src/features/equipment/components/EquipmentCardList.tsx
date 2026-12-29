/**
 * EquipmentCardList.tsx — Mobile card rendering for equipment.
 */
import { Building2, Truck } from 'lucide-react';
import CardList from '../../../components/CardList';
import StatusBadge from '../../../components/StatusBadge';
import type { Equipment } from '../services/equipmentService';

interface Props { data: Equipment[]; onCardClick?: (e: Equipment) => void; }

export default function EquipmentCardList({ data, onCardClick }: Props) {
  return (
    <CardList
      data={data}
      keyField="id"
      renderCard={(item) => {
        const primaryCode = item.magaNo || item.code;
        const showVehicleNo =
          Boolean(item.vehicleNo) && item.vehicleNo!.trim().toUpperCase() !== primaryCode.trim().toUpperCase();
        const isWet = (item.condition || 'DRY').toUpperCase() === 'WET';
        const isTempBp = Boolean(
          item.businessPartnerCode &&
            (/-TMP-/i.test(item.businessPartnerCode) || /^BP-TMP/i.test(item.businessPartnerCode))
        );

        return (
          <button
            type="button"
            disabled={!onCardClick}
            onClick={() => onCardClick?.(item)}
            className={`w-full text-left rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 px-4 py-3 flex flex-col gap-2 transition-colors ${
              onCardClick ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-obsidian-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600' : ''
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap mb-0.5">
                  <span className="font-mono text-xs font-semibold text-slate-800 dark:text-zinc-100 bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 px-1.5 py-0.5 rounded">
                    {primaryCode}
                  </span>
                  {showVehicleNo && (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                      {item.vehicleNo}
                    </span>
                  )}
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wider border ${
                      isWet
                        ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                        : 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-500/30'
                    }`}
                  >
                    {isWet ? 'WET' : 'DRY'}
                  </span>
                </div>
                <p className="text-sm font-medium text-slate-800 dark:text-zinc-100 truncate">
                  {item.name}
                </p>
              </div>
              <StatusBadge status={item.status} />
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
              {item.businessPartner ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border truncate max-w-[65%] ${
                    isTempBp
                      ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                      : 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/30'
                  }`}
                >
                  <Building2 size={11} className="shrink-0" />
                  <span className="truncate">
                    {item.businessPartnerCode ? `${item.businessPartnerCode} · ` : ''}
                    {item.businessPartner}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-500/30">
                  <Truck size={11} />
                  <span>Internal</span>
                </span>
              )}

              <span className="font-mono text-[11px] text-slate-600 dark:text-zinc-300">
                {item.costRate !== undefined && item.costRate !== null && Number(item.costRate) > 0
                  ? `LKR ${Number(item.costRate).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} / ${item.primaryUnit || 'Hrs'}`
                  : item.primaryUnit || 'Hrs'}
              </span>
            </div>
          </button>
        );
      }}
    />
  );
}
