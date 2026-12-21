/**
 * BusinessPartnerCardList.tsx
 *
 * Mobile card list view for Business Partners (visible below md breakpoint).
 */
import type { BusinessPartner } from '../services/businessPartnerService';
import { Building2, Phone, ChevronRight, HardHat, Truck } from 'lucide-react';

interface Props {
  data: BusinessPartner[];
  onCardClick: (partner: BusinessPartner) => void;
}

export default function BusinessPartnerCardList({ data, onCardClick }: Props) {
  return (
    <div className="md:hidden flex flex-col gap-2.5">
      {data.map((bp) => (
        <div
          key={bp.id}
          onClick={() => onCardClick(bp)}
          className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3.5 flex items-center justify-between active:bg-slate-50 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
              <Building2 size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-200">
                  {bp.code}
                </span>
                <span className="font-medium text-slate-800 dark:text-zinc-100 text-sm truncate">
                  {bp.name}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-zinc-400 mt-1">
                {bp.contactPerson && (
                  <span className="truncate">{bp.contactPerson}</span>
                )}
                {bp.phone && (
                  <span className="flex items-center gap-1 font-mono text-[11px]">
                    <Phone size={10} />
                    {bp.phone}
                  </span>
                )}
              </div>
              {((bp.siteWorkerCount && bp.siteWorkerCount > 0) || (bp.siteEquipmentCount && bp.siteEquipmentCount > 0)) && (
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  {bp.siteWorkerCount && bp.siteWorkerCount > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-500/30">
                      <HardHat size={10} />
                      {bp.siteWorkerCount} workers
                    </span>
                  ) : null}
                  {bp.siteEquipmentCount && bp.siteEquipmentCount > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-500/30">
                      <Truck size={10} />
                      {bp.siteEquipmentCount} eq.
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-1 flex-shrink-0">
            <div className="flex items-center gap-1.5">
              <span
                className={[
                  'w-2 h-2 rounded-full',
                  bp.status === 'inactive' ? 'bg-slate-400' : 'bg-emerald-500',
                ].join(' ')}
              />
              <ChevronRight size={16} className="text-slate-400 dark:text-zinc-400" />
            </div>
            {(/-TMP-/i.test(bp.code || '') || /^BP-TMP/i.test(bp.code || '')) && (
              <span className="text-[10px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-1.5 py-0.5 rounded-full">
                Temp Code
              </span>
            )}
            {bp.isDirectRegistered && !bp.hoEmailSentAt && (
              <span className="text-[10px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 rounded-full">
                Unsent HO
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
