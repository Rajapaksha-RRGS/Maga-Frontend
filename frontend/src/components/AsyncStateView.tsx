/**
 * AsyncStateView.tsx
 *
 * Shared state & error wrapper for all features.
 * Handles loading, error (with optional Retry action), and empty states
 * consistently before rendering feature content.
 */
import type { ReactNode } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import Button from './Button';
import EmptyState from './EmptyState';
import FormErrorBanner from './FormErrorBanner';
import { ConstructionLottieLoader } from './ConstructionLottieLoader';

export interface AsyncStateViewProps {
  /** Whether data is currently loading */
  isLoading?: boolean;
  /** Error message or Error instance; truthy value triggers the error UI */
  error?: string | Error | null;
  /** Whether the resolved dataset is empty */
  isEmpty?: boolean;
  /** Optional retry callback shown in error state */
  onRetry?: () => void;
  /** Whether a retry request is currently in progress */
  isRetrying?: boolean;
  /** Primary loading message */
  loadingText?: string;
  /** Optional secondary loading message */
  loadingSubtext?: string;
  /** Compact spinner (default) for cards/tables or Lottie animation for full-page workspaces */
  loadingVariant?: 'spinner' | 'lottie';
  /** Heading for card error state */
  errorTitle?: string;
  /** Full card error view (default) or compact inline banner above children */
  errorVariant?: 'card' | 'banner';
  /** Message displayed when isEmpty is true */
  emptyMessage?: string;
  /** Optional custom icon for empty state */
  emptyIcon?: ReactNode;
  /** Optional CTA rendered under the empty state message */
  emptyAction?: ReactNode;
  /** Extra container classes for loading/error/empty wrappers */
  className?: string;
  /** Content rendered when not loading, errored, or empty */
  children: ReactNode;
}

function resolveErrorMessage(error: string | Error | null | undefined): string | null {
  if (!error) return null;
  if (typeof error === 'string') return error.trim() || null;
  return error.message?.trim() || 'An unexpected error occurred.';
}

export function AsyncStateView({
  isLoading = false,
  error = null,
  isEmpty = false,
  onRetry,
  isRetrying = false,
  loadingText = 'Loading…',
  loadingSubtext,
  loadingVariant = 'spinner',
  errorTitle = 'Something went wrong',
  errorVariant = 'card',
  emptyMessage = 'No data to display.',
  emptyIcon,
  emptyAction,
  className = '',
  children,
}: AsyncStateViewProps) {
  const errorMessage = resolveErrorMessage(error);

  if (isLoading) {
    if (loadingVariant === 'lottie') {
      return (
        <ConstructionLottieLoader
          text={loadingText}
          subtext={loadingSubtext}
          className={className}
        />
      );
    }

    return (
      <div
        role="status"
        aria-live="polite"
        className={`bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-10 text-center space-y-2 shadow-xs ${className}`}
      >
        <Loader2 size={24} className="animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
        <p className="text-xs font-semibold text-slate-700 dark:text-zinc-200">{loadingText}</p>
        {loadingSubtext && <p className="text-xs text-slate-500 dark:text-zinc-400">{loadingSubtext}</p>}
      </div>
    );
  }

  if (errorMessage && errorVariant === 'card') {
    return (
      <div
        role="alert"
        className={`bg-white dark:bg-obsidian-900 rounded-2xl border border-red-200 dark:border-red-500/30 p-8 text-center space-y-3 shadow-xs ${className}`}
      >
        <div className="w-11 h-11 rounded-2xl bg-red-50 dark:bg-red-500/10 border border-red-100 dark:border-red-500/30 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
          <AlertTriangle size={20} />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-50">{errorTitle}</h3>
          <p className="text-xs text-red-700 dark:text-red-400 break-words">{errorMessage}</p>
        </div>
        {onRetry && (
          <div className="pt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={onRetry}
              isLoading={isRetrying}
              loadingText="Retrying…"
              icon={<RefreshCw size={14} />}
            >
              Try Again
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (isEmpty && !errorMessage) {
    return (
      <div
        className={`bg-white dark:bg-obsidian-900 rounded-2xl border border-dashed border-slate-200 dark:border-obsidian-700 px-6 py-4 text-center ${className}`}
      >
        <EmptyState message={emptyMessage} icon={emptyIcon} />
        {emptyAction && <div className="pb-4 flex justify-center">{emptyAction}</div>}
      </div>
    );
  }

  if (errorMessage && errorVariant === 'banner') {
    return (
      <div className={`space-y-3 ${className}`}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
          <div className="flex-1 min-w-0">
            <FormErrorBanner message={errorMessage} />
          </div>
          {onRetry && (
            <Button
              variant="outline"
              size="sm"
              onClick={onRetry}
              isLoading={isRetrying}
              loadingText="Retrying…"
              icon={<RefreshCw size={14} />}
              className="shrink-0"
            >
              Retry
            </Button>
          )}
        </div>
        {children}
      </div>
    );
  }

  return <>{children}</>;
}

export default AsyncStateView;
