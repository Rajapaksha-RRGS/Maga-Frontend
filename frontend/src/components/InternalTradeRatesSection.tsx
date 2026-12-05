import { useMemo, useState } from 'react';
import { HardHat, Search } from 'lucide-react';

export interface InternalTradeRateRow {
  tradeGroupId: string;
  code: string;
  name: string;
  skillLevel: string;
  dailyRate: number;
  workerCount: number;
  specialWorkerCount: number;
}

interface InternalTradeRatesSectionProps {
  items: InternalTradeRateRow[];
  currency: string;
  onChangeRate: (tradeGroupId: string, nextRate: number) => void;
}

export default function InternalTradeRatesSection({
  items,
  currency,
  onChangeRate,
}: InternalTradeRatesSectionProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q)
    );
  }, [items, search]);

  return (
    <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl overflow-hidden shadow-2xs">
      <div className="px-5 py-3.5 bg-slate-50/90 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <HardHat size={16} className="text-slate-700 dark:text-zinc-300" />
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-50">Internal Trade Group Rates</h2>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Set project daily rates ({currency}) per Internal Trade Group. Workers with a higher Special Rate keep their Special Rate.
            </p>
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code or trade..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-850 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </div>
      </div>

      <div className="overflow-x-auto max-h-96 overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 z-10">
            <tr>
              <th className="px-4 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                Code
              </th>
              <th className="px-4 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                Trade Designation
              </th>
              <th className="px-4 py-2.5 text-center text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                Active Workers
              </th>
              <th className="px-4 py-2.5 text-right text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide w-48">
                Daily Rate ({currency})
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-400 dark:text-zinc-500">
                  No internal trade groups found.
                </td>
              </tr>
            ) : (
              filtered.map((item) => (
                <tr key={item.tradeGroupId} className="hover:bg-slate-50/70 dark:hover:bg-obsidian-800/70 transition-colors">
                  <td className="px-4 py-2.5">
                    <span className="font-mono text-xs bg-slate-100 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-obsidian-700 px-2 py-0.5 rounded font-semibold">
                      {item.code}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-800 dark:text-zinc-100">{item.name}</td>
                  <td className="px-4 py-2.5 text-center">
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200">{item.workerCount}</span>
                      {item.specialWorkerCount > 0 && (
                        <span
                          className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30"
                          title="Workers with a custom Special Rate"
                        >
                          {item.specialWorkerCount} special
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.dailyRate}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const val = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
                        onChangeRate(item.tradeGroupId, val);
                      }}
                      className="w-36 px-3 py-1.5 text-xs font-mono font-semibold text-right border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-850 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
