/**
 * Select.tsx
 *
 * Shared accessible dropdown primitive enforcing uniform border, radius, typography,
 * 44px+ touch targets (md), focus rings, and a consistent ChevronDown icon across browsers.
 */
import { useId, type SelectHTMLAttributes } from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';

export type SelectSize = 'md' | 'sm';

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: SelectSize;
  label?: string;
  hint?: string;
  error?: string;
  wrapperClassName?: string;
}

const SIZE_CLASSES: Record<SelectSize, string> = {
  md: 'min-h-[44px] pl-3.5 pr-9 py-2 text-sm',
  sm: 'min-h-[36px] pl-2.5 pr-8 py-1.5 text-xs',
};

export default function Select({
  size = 'md',
  label,
  hint,
  error,
  id,
  required,
  wrapperClassName = '',
  className = '',
  children,
  ...rest
}: SelectProps) {
  const generatedId = useId();
  const selectId = id || generatedId;
  const errorId = `${selectId}-error`;
  const hintId = `${selectId}-hint`;

  return (
    <div className={['flex flex-col gap-1', wrapperClassName].filter(Boolean).join(' ')}>
      {label && (
        <label htmlFor={selectId} className="text-xs font-medium text-slate-700 dark:text-zinc-300">
          {label}
          {required && <span className="text-red-600 dark:text-red-400 ml-0.5">*</span>}
        </label>
      )}
      <div className="relative">
        <select
          id={selectId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : hint ? hintId : undefined}
          className={[
            'appearance-none w-full rounded-lg border bg-white dark:bg-obsidian-850 font-medium text-slate-800 dark:text-zinc-50 transition-colors cursor-pointer',
            'focus:outline-hidden focus:ring-2 focus:border-transparent',
            'disabled:bg-slate-50 dark:disabled:bg-obsidian-900 disabled:text-slate-400 dark:disabled:text-zinc-500 disabled:cursor-not-allowed',
            error
              ? 'border-red-400 dark:border-red-500/60 focus:ring-red-600 bg-red-50/20 dark:bg-red-500/10'
              : 'border-slate-300 dark:border-obsidian-700 hover:border-slate-400 dark:hover:border-obsidian-600 focus:ring-blue-600',
            SIZE_CLASSES[size],
            className,
          ]
            .filter(Boolean)
            .join(' ')}
          {...rest}
        >
          {children}
        </select>
        <ChevronDown
          size={size === 'sm' ? 14 : 16}
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-zinc-400"
        />
      </div>
      {hint && !error && (
        <p id={hintId} className="text-[11px] text-slate-500 dark:text-zinc-400">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-red-700 dark:text-red-400 font-medium flex items-center gap-1">
          <AlertCircle size={12} className="flex-shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
