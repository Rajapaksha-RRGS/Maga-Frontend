import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Check, X, Tag, Loader2 } from 'lucide-react';

export interface ActivityCodeFilterOption {
  code: string;
  description: string;
}

interface SearchableActivityCodeSelectProps {
  value: string;
  onChange: (code: string) => void;
  options: ActivityCodeFilterOption[];
  placeholder?: string;
  allLabel?: string;
  isLoading?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
}

export default function SearchableActivityCodeSelect({
  value,
  onChange,
  options = [],
  placeholder = 'All activity codes',
  allLabel = 'All activity codes',
  isLoading = false,
  disabled = false,
  className = '',
  id,
}: SearchableActivityCodeSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedItem = useMemo(() => {
    if (!value) return null;
    return options.find((o) => o.code === value) || { code: value, description: '' };
  }, [options, value]);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.code.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q))
    );
  }, [options, searchQuery]);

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

  const handleSelect = (code: string) => {
    onChange(code);
    setIsOpen(false);
  };

  const isDisabled = disabled || isLoading;
  const triggerText = isLoading
    ? 'Loading activities…'
    : options.length === 0
    ? 'No activities in selected dates'
    : placeholder;

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        id={id}
        type="button"
        disabled={isDisabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => {
          if (!isDisabled) setIsOpen((prev) => !prev);
        }}
        className={[
          'w-full px-3 py-2 min-h-[44px] rounded-lg border text-left flex items-center justify-between gap-2 transition-colors text-sm font-medium',
          'bg-white dark:bg-obsidian-900',
          isDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer',
          isOpen
            ? 'ring-2 ring-blue-600 border-transparent'
            : value
            ? 'border-blue-500/70 dark:border-blue-500/60 bg-blue-50/40 dark:bg-blue-500/10 text-slate-900 dark:text-zinc-100'
            : 'border-slate-300 dark:border-obsidian-700 hover:border-slate-400 dark:hover:border-obsidian-600 text-slate-800 dark:text-zinc-100',
        ].join(' ')}
      >
        <span className="truncate flex-1">
          {selectedItem ? (
            <span className="flex items-center gap-1.5 truncate">
              <span className="font-mono font-semibold text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-800 dark:text-zinc-100 border border-slate-200 dark:border-obsidian-700 shrink-0">
                {selectedItem.code}
              </span>
              {selectedItem.description && (
                <span className="text-slate-700 dark:text-zinc-300 font-normal text-xs truncate">
                  {selectedItem.description}
                </span>
              )}
            </span>
          ) : (
            <span className="text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
              {isLoading && <Loader2 size={14} className="animate-spin shrink-0" />}
              <span className="truncate">{triggerText}</span>
            </span>
          )}
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {value && !isDisabled && (
            <span
              role="button"
              tabIndex={-1}
              title="Clear activity code filter"
              onClick={(e) => {
                e.stopPropagation();
                handleSelect('');
              }}
              className="p-0.5 text-slate-400 dark:text-zinc-400 hover:text-red-500 rounded cursor-pointer"
            >
              <X size={14} />
            </span>
          )}
          <ChevronDown
            size={15}
            className={`text-slate-400 dark:text-zinc-400 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="absolute left-0 z-50 mt-1.5 w-full min-w-[260px] rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 shadow-xl overflow-hidden"
        >
          {/* Search input */}
          <div className="p-2 border-b border-slate-100 dark:border-obsidian-800">
            <div className="relative">
              <Search
                size={14}
                className="text-slate-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setIsOpen(false);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    if (filteredOptions.length === 1) {
                      handleSelect(filteredOptions[0].code);
                    }
                  }
                }}
                placeholder="Search code or description…"
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-hidden focus:ring-2 focus:ring-blue-600/30 focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Options list */}
          <div className="max-h-64 overflow-y-auto py-1">
            {!searchQuery.trim() && (
              <button
                type="button"
                role="option"
                aria-selected={!value}
                onClick={() => handleSelect('')}
                className={[
                  'w-full px-3 py-2 text-xs text-left flex items-center justify-between gap-2 transition-colors cursor-pointer',
                  !value
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                    : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-obsidian-800',
                ].join(' ')}
              >
                <span className="truncate">{allLabel}</span>
                {!value && <Check size={14} className="shrink-0" />}
              </button>
            )}

            {filteredOptions.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-slate-400 dark:text-zinc-500 flex flex-col items-center gap-1.5">
                <Tag size={16} className="opacity-60" />
                <span>
                  {options.length === 0
                    ? 'No activity codes in selected date range'
                    : `No match for "${searchQuery}"`}
                </span>
              </div>
            ) : (
              filteredOptions.map((act) => {
                const active = value === act.code;
                return (
                  <button
                    key={act.code}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => handleSelect(act.code)}
                    className={[
                      'w-full px-3 py-2 text-left flex items-start justify-between gap-2 transition-colors cursor-pointer',
                      active
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300'
                        : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800',
                    ].join(' ')}
                  >
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="font-mono font-semibold text-xs text-slate-900 dark:text-zinc-100">
                        {act.code}
                      </span>
                      {act.description && (
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                          {act.description}
                        </span>
                      )}
                    </div>
                    {active && <Check size={14} className="shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />}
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
