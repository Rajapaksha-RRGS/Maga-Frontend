import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';

function isChunkOrNetworkError(error: Error | null): boolean {
  if (!error) return false;
  const msg = error.message || '';
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('Loading chunk') ||
    msg.includes('ChunkLoadError') ||
    msg === 'Failed to fetch' ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  );
}

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error caught by ErrorBoundary:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleReset = () => {
    try {
      localStorage.removeItem('maga_supervisor_sync_queue');
    } catch {
      // ignore
    }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      const isOfflineOrChunk = isChunkOrNetworkError(this.state.error);

      return (
        <div className="min-h-screen bg-slate-50 dark:bg-obsidian-950 flex flex-col items-center justify-center p-6 text-slate-800 dark:text-zinc-100 font-sans">
          <div className="w-full max-w-sm bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl p-6 shadow-xl text-center space-y-4">
            <div
              className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center border ${
                isOfflineOrChunk
                  ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400'
                  : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400'
              }`}
            >
              {isOfflineOrChunk ? <WifiOff size={28} /> : <AlertTriangle size={28} />}
            </div>

            <h2 className="text-base font-bold text-slate-900 dark:text-zinc-50">
              {isOfflineOrChunk
                ? 'Connection Lost'
                : this.props.fallbackTitle || 'Something Went Wrong'}
            </h2>

            <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
              {isOfflineOrChunk
                ? 'Unable to load this page because your device appears to be offline. Please reconnect to the internet and try again.'
                : 'An unexpected error occurred while rendering this view. Your saved drafts remain safe in local storage.'}
            </p>

            {!isOfflineOrChunk && this.state.error && (
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-obsidian-850 text-[11px] font-mono text-left text-rose-600 dark:text-rose-400 max-h-24 overflow-y-auto break-words">
                {this.state.error.message}
              </div>
            )}

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors active:scale-98 cursor-pointer"
              >
                <RefreshCw size={14} />
                {isOfflineOrChunk ? 'Retry Connection' : 'Reload Page'}
              </button>

              {!isOfflineOrChunk && (
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="w-full py-2 px-4 rounded-xl border border-slate-200 dark:border-obsidian-700 hover:bg-slate-100 dark:hover:bg-obsidian-800 text-slate-600 dark:text-zinc-300 font-medium text-xs transition-colors cursor-pointer"
                >
                  Reset & Reload
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
