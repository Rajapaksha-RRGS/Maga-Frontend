/**
 * Button.tsx
 *
 * Shared accessible button primitive enforcing consistent sizing (44px+ touch targets),
 * visual hierarchy, focus rings, and loading states across Admin & Super Admin pages.
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'emerald-outline'
  | 'emerald'
  | 'royal'
  | 'royal-outline'
  | 'danger'
  | 'ghost';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  isLoading?: boolean;
  loadingText?: string;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-blue-700 text-white hover:bg-blue-800 active:bg-blue-900 focus-visible:ring-blue-600 shadow-xs',
  secondary:
    'bg-slate-100 text-slate-800 hover:bg-slate-200 active:bg-slate-300 focus-visible:ring-slate-500',
  outline:
    'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 active:bg-slate-100 focus-visible:ring-blue-600',
  'emerald-outline':
    'bg-white border border-emerald-600 text-emerald-800 hover:bg-emerald-50 active:bg-emerald-100 focus-visible:ring-emerald-600',
  emerald:
    'bg-emerald-700 text-white hover:bg-emerald-800 active:bg-emerald-900 focus-visible:ring-emerald-600 shadow-xs',
  royal:
    'bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] text-white hover:opacity-90 active:opacity-95 focus-visible:ring-violet-700 shadow-sm',
  'royal-outline':
    'bg-white border border-violet-300 text-violet-900 hover:bg-violet-50 active:bg-violet-100 focus-visible:ring-violet-600 shadow-2xs',
  danger:
    'bg-red-700 text-white hover:bg-red-800 active:bg-red-900 focus-visible:ring-red-600 shadow-xs',
  ghost:
    'bg-transparent text-slate-700 hover:bg-slate-100 active:bg-slate-200 focus-visible:ring-slate-500',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] px-4 text-sm',
  sm: 'min-h-[36px] px-3 text-xs',
};

export default function Button({
  variant = 'primary',
  size = 'md',
  icon,
  isLoading = false,
  loadingText,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      className={[
        'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {isLoading ? <Loader2 size={size === 'sm' ? 14 : 16} className="animate-spin flex-shrink-0" /> : icon}
      <span>{isLoading && loadingText ? loadingText : children}</span>
    </button>
  );
}
