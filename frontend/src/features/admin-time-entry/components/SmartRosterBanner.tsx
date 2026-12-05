/**
 * SmartRosterBanner.tsx
 *
 * Compact single-button header dropdown for Admin Time Entry Quick Roster Controls:
 *  - 1-click "Load Previous Day Roster (Roster Only)" when past roster exists
 *  - Direct "+ Add Labor", "+ Add Operator", and "+ Add Equipment" pool triggers
 */
import React from 'react';
import { History, Users, HardHat, Tractor, Plus, Sparkles } from 'lucide-react';
import { QuickActionsMenu, type QuickActionItem } from '../../../components/QuickActionsMenu';
import type { PastRosterInfo } from '../hooks/useAdminTimeEntryWorkspace';

export interface SmartRosterBannerProps {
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
  const totalLoaded = laborCount + operatorCount + equipmentCount;
  const isEmptyAll = totalLoaded === 0;
  const highlightEmpty = isEmptyAll && Boolean(pastRosterInfo);

  const items: QuickActionItem[] = [
    ...(pastRosterInfo
      ? [
          {
            id: 'load-past-roster',
            label: isCopyingRoster
              ? 'Loading Roster…'
              : `Load ${pastRosterInfo.dayName} Roster (${pastRosterInfo.date})`,
            description: `Roster only (times start blank) · ${pastRosterInfo.laborCount} Labor, ${pastRosterInfo.operatorCount} Ops/Equip`,
            icon: <History size={15} className="text-blue-600 dark:text-blue-400" />,
            onClick: onLoadPreviousRosterOnly,
            tone: 'blue' as const,
            variant: 'featured' as const,
            disabled: isCopyingRoster,
            isLoading: isCopyingRoster,
            dividerAfter: true,
          },
        ]
      : []),
    {
      id: 'add-labor',
      label: 'Add Labor from Pool',
      icon: <Users size={14} className="text-emerald-600 dark:text-emerald-400" />,
      trailingIcon: <Plus size={13} className="text-emerald-600 dark:text-emerald-400" />,
      onClick: onOpenLaborPool,
      tone: 'emerald',
    },
    {
      id: 'add-operator',
      label: 'Add Operator from Pool',
      icon: <HardHat size={14} className="text-indigo-600 dark:text-indigo-400" />,
      trailingIcon: <Plus size={13} className="text-indigo-600 dark:text-indigo-400" />,
      onClick: onOpenOperatorPool,
      tone: 'indigo',
    },
    {
      id: 'add-equipment',
      label: 'Add Equipment from Pool',
      icon: <Tractor size={14} className="text-amber-600 dark:text-amber-400" />,
      trailingIcon: <Plus size={13} className="text-amber-600 dark:text-amber-400" />,
      onClick: onOpenEquipmentPool,
      tone: 'amber',
    },
  ];

  return (
    <QuickActionsMenu
      label="Quick Roster"
      badgeText={isEmptyAll ? 'Empty' : totalLoaded}
      triggerIcon={
        highlightEmpty ? <Sparkles size={14} /> : <Users size={14} className="text-blue-600 dark:text-blue-400" />
      }
      highlight={highlightEmpty}
      isLoading={isCopyingRoster}
      disabled={isDayLocked}
      headerTitle={
        <>
          {supervisorName} · <span className="font-mono">{selectedDate}</span>
        </>
      }
      headerSubtitle={`Loaded: ${laborCount} Labor · ${operatorCount} Ops · ${equipmentCount} Equip`}
      items={items}
    />
  );
};
