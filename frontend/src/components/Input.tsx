/**
 * Input.tsx
 *
 * Shared accessible form input primitive enforcing clean light enterprise styling:
 * min-h-[44px], rounded-lg, border-slate-300, focus:ring-2 focus:ring-blue-600,
 * automatic label association (useId), optional hint, and inline validation error.
 */
import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  wrapperClassName?: string;
  rightAdornment?: ReactNode;
}

export default function Input({
  label,
  hint,
  error,
  id,
  required,
  wrapperClassName = '',
  className = '',
  rightAdornment,
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  return (
    <div className={['flex flex-col gap-1', wrapperClassName].filter(Boolean).join(' ')}>
      {label && (
        <label htmlFor={inputId} className="text-xs font-medium text-slate-700">
          {label}
          {required && <span className="text-red-600 ml-0.5">*</span>}
        </label>
      )}
      <div className="flex items-center gap-2">
        <input
          id={inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : hint ? hintId : undefined}
          className={[
            'w-full px-3.5 py-2 rounded-lg border bg-white text-sm text-slate-900 min-h-[44px]',
            'placeholder:text-slate-400 transition-colors',
            'focus:outline-hidden focus:ring-2 focus:border-transparent',
            'disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed',
            error
              ? 'border-red-400 focus:ring-red-600 bg-red-50/20'
              : 'border-slate-300 hover:border-slate-400 focus:ring-blue-600',
            className,
          ]
            .filter(Boolean)
            .join(' ')}
          {...rest}
        />
        {rightAdornment}
      </div>
      {hint && !error && (
        <p id={hintId} className="text-[11px] text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-red-700 font-medium flex items-center gap-1">
          <AlertCircle size={12} className="flex-shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
