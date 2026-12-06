import { MonitorDown } from 'lucide-react';
import { usePwaInstall } from '../hooks/usePwaInstall';

interface InstallAppButtonProps {
  variant?: 'header' | 'login';
}

export default function InstallAppButton({ variant = 'header' }: InstallAppButtonProps) {
  const { canInstall, isInstalled, isNative, promptInstall } = usePwaInstall();

  if (isInstalled || isNative) {
    return null;
  }

  if (variant === 'header') {
    if (!canInstall) return null;
    return (
      <button
        type="button"
        onClick={() => {
          void promptInstall();
        }}
        className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-500/20 border border-blue-200/80 dark:border-blue-500/30 transition-colors cursor-pointer"
        title="Install MäGA ERP as a standalone Desktop App (no browser tabs)"
        aria-label="Install Desktop App"
      >
        <MonitorDown size={14} className="text-blue-600 dark:text-blue-400" />
        <span className="hidden md:inline">Install App</span>
      </button>
    );
  }

  if (!canInstall) {
    return (
      <p className="mt-4 text-[11px] text-center text-slate-400 dark:text-zinc-500 flex items-center justify-center gap-1.5">
        <MonitorDown size={13} className="flex-shrink-0" />
        <span>Desktop App: click the Install icon in Chrome / Edge address bar</span>
      </p>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        void promptInstall();
      }}
      className="mt-3 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 hover:bg-blue-50 dark:hover:bg-blue-500/10 hover:border-blue-300 dark:hover:border-blue-500/40 text-slate-700 dark:text-zinc-200 hover:text-blue-700 dark:hover:text-blue-400 text-xs font-semibold transition-colors cursor-pointer"
    >
      <MonitorDown size={15} />
      <span>Install Desktop App</span>
    </button>
  );
}
