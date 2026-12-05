/**
 * Textarea.tsx
 *
 * Shared accessible textarea primitive matching Input.tsx light enterprise styling.
 */
import { useId, type TextareaHTMLAttributes } from 'react';
import { AlertCircle } from 'lucide-react';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
  wrapperClassName?: string;
}

export default function Textarea({
  label,
  hint,
  error,
  id,
  required,
  wrapperClassName = '',
  className = '',
  rows = 3,
  ...rest
}: TextareaProps) {
  const generatedId = useId();
  const textareaId = id || generatedId;
  const errorId = `${textareaId}-error`;
  const hintId = `${textareaId}-hint`;

  return (
    <div className={['flex flex-col gap-1', wrapperClassName].filter(Boolean).join(' ')}>
      {label && (
        <label htmlFor={textareaId} className="text-xs font-medium text-slate-700 dark:text-zinc-300">
          {label}
          {required && <span className="text-red-600 dark:text-red-400 ml-0.5">*</span>}
        </label>
      )}
      <textarea
        id={textareaId}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hint ? hintId : undefined}
        className={[
          'w-full px-3.5 py-2.5 rounded-lg border bg-white dark:bg-obsidian-850 text-sm text-slate-900 dark:text-zinc-50',
          'placeholder:text-slate-400 dark:placeholder:text-zinc-500 transition-colors resize-none',
          'focus:outline-hidden focus:ring-2 focus:border-transparent',
          'disabled:bg-slate-50 dark:disabled:bg-obsidian-900 disabled:text-slate-500 dark:disabled:text-zinc-500 disabled:cursor-not-allowed',
          error
            ? 'border-red-400 dark:border-red-500/60 focus:ring-red-600 bg-red-50/20 dark:bg-red-500/10'
            : 'border-slate-300 dark:border-obsidian-700 hover:border-slate-400 dark:hover:border-obsidian-600 focus:ring-blue-600',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      />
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
