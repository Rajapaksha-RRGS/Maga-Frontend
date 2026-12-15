import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Check, X } from 'lucide-react';

export type TradeGroupFilterOption = string | { value: string; label: string };

interface SearchableTradeGroupFilterProps {
  value: string;
  onChange: (value: string) => void;
  options: TradeGroupFilterOption[];
  allValue?: string;
  allLabel?: string;
  searchPlaceholder?: string;
  compact?: boolean;
  className?: string;
  'aria-label'?: string;
}

export default function SearchableTradeGroupFilter({
  value,
  onChange,
  options = [],
  allValue = '',
  allLabel = 'All trade groups',
  searchPlaceholder = 'Search trade group...',
  compact = false,
  className = '',
  'aria-label': ariaLabel = 'Filter by trade group',
}: SearchableTradeGroupFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const normalizedOptions = useMemo(() => {
    return options.map((opt) =>
      typeof opt === 'string' ? { value: opt, label: opt } : opt
    );
  }, [options]);

  const isFiltered = value !== allValue;

  const selectedLabel = useMemo(() => {
    if (!isFiltered) return allLabel;
    return normalizedOptions.find((o) => o.value === value)?.label || value;
  }, [isFiltered, allLabel, normalizedOptions, value]);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter((opt) =>
      opt.label.toLowerCase().includes(q)
    );
  }, [normalizedOptions, searchQuery]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    } else {
      setSearchQuery('');
    }
  }, [isOpen]);

  const handleSelect = (val: string) => {
    onChange(val);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(allValue);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative ${compact ? 'w-full min-w-[140px]' : 'min-w-[180px]'} ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={[
          'w-full flex items-center justify-between gap-1.5 rounded-lg border text-left transition-colors cursor-pointer',
          compact ? 'h-8 px-2 text-xs' : 'min-h-[44px] px-3 py-2 text-sm',
          isOpen
            ? 'ring-2 ring-violet-500/30 border-violet-500 bg-white dark:bg-obsidian-850 text-slate-900 dark:text-zinc-100'
            : isFiltered
            ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
            : compact
            ? 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-700 dark:text-zinc-200 hover:border-slate-300 dark:hover:border-obsidian-600'
            : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 text-slate-700 dark:text-zinc-200 hover:border-slate-300 dark:hover:border-obsidian-600',
        ].join(' ')}
      >
        <span className="truncate flex-1">{selectedLabel}</span>
        <span className="flex items-center gap-1 shrink-0">
          {isFiltered && (
            <span
              role="button"
              tabIndex={-1}
              onClick={handleClear}
              title="Clear trade group filter"
              className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-obsidian-700 text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 dark:text-zinc-400 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {isOpen && (
        <div className="absolute left-0 z-50 mt-1.5 w-full min-w-[220px] rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 dark:border-obsidian-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setIsOpen(false);
                }}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto py-1">
            {!searchQuery.trim() && (
              <button
                type="button"
                onClick={() => handleSelect(allValue)}
                className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  !isFiltered
                    ? 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 font-semibold'
                    : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-obsidian-800'
                }`}
              >
                <span className="truncate">{allLabel}</span>
                {!isFiltered && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            )}

            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400 dark:text-zinc-500">
                No matching trade groups
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const active = value === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelect(opt.value)}
                    className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 font-semibold'
                        : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
