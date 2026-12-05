/**
 * ThemeToggle.tsx
 *
 * Accessible Light / Dark theme toggle button using ThemeContext.
 */
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

interface ThemeToggleProps {
  showLabel?: boolean;
  className?: string;
}

export default function ThemeToggle({ showLabel = false, className = '' }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      className={[
        'inline-flex items-center justify-center gap-1.5 rounded-lg border transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
        showLabel ? 'h-8 px-2.5 text-xs font-medium' : 'w-8 h-8',
        'bg-slate-50 dark:bg-obsidian-850 border-slate-200/80 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-obsidian-800',
        'dark:bg-obsidian-850 dark:border-obsidian-700 dark:text-zinc-300 dark:hover:text-zinc-50 dark:hover:bg-obsidian-800',
        className,
      ].join(' ')}
    >
      {isDark ? (
        <Sun size={15} className="text-amber-400 flex-shrink-0" />
      ) : (
        <Moon size={15} className="text-slate-600 dark:text-zinc-300 flex-shrink-0" />
      )}
      {showLabel && <span>{isDark ? 'Light' : 'Dark'}</span>}
    </button>
  );
}
