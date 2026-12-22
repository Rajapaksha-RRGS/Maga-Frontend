/**
 * StatusBadge.tsx
 *
 * Pill badge for active/inactive entity status.
 *
 * Styled per design-system.json chip_style.status_badge:
 *   rounded-full px-2 py-0.5 text-xs font-medium
 *   active:  text-green-700 bg-green-50 border border-green-200
 *   inactive: text-slate-500 bg-slate-100 border border-slate-200
 */

interface StatusBadgeProps {
  status: 'active' | 'inactive' | 'resigned';
}

export default function StatusBadge({ status }: StatusBadgeProps) {
  const isActive = status === 'active';
  const isResigned = status === 'resigned';
  return (
    <span
      className={[
        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium border whitespace-nowrap',
        isActive
          ? 'text-green-700 bg-green-50 border-green-200 dark:text-[#4ADE80] dark:bg-[rgba(34,197,94,0.12)] dark:border-emerald-500/30'
          : isResigned
          ? 'text-red-700 bg-red-50 border-red-200 dark:text-[#F87171] dark:bg-[rgba(239,68,68,0.12)] dark:border-red-500/30'
          : 'text-slate-500 bg-slate-100 border-slate-200 dark:text-[#A1A1AA] dark:bg-[#1F1F24] dark:border-[#27272A]',
      ].join(' ')}
    >
      {isActive ? 'active' : isResigned ? 'resigned' : 'inactive'}
    </span>
  );
}
