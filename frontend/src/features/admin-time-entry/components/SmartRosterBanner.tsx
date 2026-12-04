/**
 * SmartRosterBanner.tsx
 *
 * Compact single-button header dropdown for Quick Roster Controls:
 *  - 1-click "Load Previous Day Roster (Roster Only)" when past roster exists
 *  - Direct "+ Add Labor", "+ Add Operator", and "+ Add Equipment" pool triggers
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  History,
  Users,
  HardHat,
  Tractor,
  Loader2,
  Plus,
  Sparkles,
  ChevronDown,
} from 'lucide-react';
import type { PastRosterInfo } from '../hooks/useAdminTimeEntryWorkspace';

interface SmartRosterBannerProps {
  supervisorName: string;
  selectedDate: string;
  isDayLocked: boolean;
  laborCount: number;
  operatorCount: number;
  equipmentCount: number;
  pastRosterInfo: PastRosterInfo | null;
  isCopyingRoster: boolean;
  onLoadPreviousRosterOnly: () => void;
  onOpenLaborPool: () => void;
  onOpenOperatorPool: () => void;
  onOpenEquipmentPool: () => void;
}

export const SmartRosterBanner: React.FC<SmartRosterBannerProps> = ({
  supervisorName,
  selectedDate,
  isDayLocked,
  laborCount,
  operatorCount,
  equipmentCount,
  pastRosterInfo,
  isCopyingRoster,
  onLoadPreviousRosterOnly,
  onOpenLaborPool,
  onOpenOperatorPool,
  onOpenEquipmentPool,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (isDayLocked) return null;

  const totalLoaded = laborCount + operatorCount + equipmentCount;
  const isEmptyAll = totalLoaded === 0;
  const highlightEmpty = isEmptyAll && Boolean(pastRosterInfo);

  const runAction = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={[
          'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98]',
          highlightEmpty
            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
            : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-2xs',
        ].join(' ')}
      >
        {isCopyingRoster ? (
          <Loader2 size={14} className="animate-spin" />
        ) : highlightEmpty ? (
          <Sparkles size={14} />
        ) : (
          <Users size={14} className="text-blue-600" />
        )}
        <span>Quick Roster</span>
        <span
          className={[
            'px-1.5 py-0.5 rounded-full text-[10px] font-semibold',
            highlightEmpty
              ? 'bg-white/20 text-white'
              : 'bg-slate-100 text-slate-600',
          ].join(' ')}
        >
          {isEmptyAll ? 'Empty' : totalLoaded}
        </span>
        <ChevronDown
          size={14}
          className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-76 rounded-2xl bg-white border border-slate-200 shadow-xl z-40 p-2 space-y-1.5"
        >
          <div className="px-2.5 py-1.5 border-b border-slate-100">
            <div className="text-[11px] font-bold text-slate-900 truncate">
              {supervisorName} · <span className="font-mono">{selectedDate}</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Loaded: {laborCount} Labor · {operatorCount} Ops · {equipmentCount} Equip
            </div>
          </div>

          {pastRosterInfo && (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={isCopyingRoster}
                onClick={() => runAction(onLoadPreviousRosterOnly)}
                className="w-full text-left px-2.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100/80 border border-blue-200/80 text-blue-900 transition-colors flex items-start gap-2.5 disabled:opacity-60 cursor-pointer"
              >
                {isCopyingRoster ? (
                  <Loader2 size={15} className="animate-spin text-blue-600 mt-0.5 shrink-0" />
                ) : (
                  <History size={15} className="text-blue-600 mt-0.5 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold leading-tight">
                    {isCopyingRoster
                      ? 'Loading Roster…'
                      : `Load ${pastRosterInfo.dayName} Roster (${pastRosterInfo.date})`}
                  </div>
                  <div className="text-[10px] text-blue-700/80 mt-0.5">
                    Roster only (times start blank) · {pastRosterInfo.laborCount} Labor,{' '}
                    {pastRosterInfo.operatorCount} Ops/Equip
                  </div>
                </div>
              </button>
              <div className="border-t border-slate-100 my-1" />
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(onOpenLaborPool)}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Users size={14} className="text-emerald-600" />
              <span>Add Labor from Pool</span>
            </span>
            <Plus size={13} className="text-emerald-600" />
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(onOpenOperatorPool)}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-800 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <HardHat size={14} className="text-indigo-600" />
              <span>Add Operator from Pool</span>
            </span>
            <Plus size={13} className="text-indigo-600" />
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(onOpenEquipmentPool)}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-amber-50 hover:text-amber-800 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Tractor size={14} className="text-amber-600" />
              <span>Add Equipment from Pool</span>
            </span>
            <Plus size={13} className="text-amber-600" />
          </button>
        </div>
      )}
    </div>
  );
};
