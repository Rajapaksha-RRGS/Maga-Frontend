/**
 * InlineCombobox.tsx
 *
 * Keyboard-first desktop popover combobox anchored via portal so table
 * overflow containers never clip the dropdown. Designed for rapid keyboard
 * navigation (type to filter, ArrowUp/ArrowDown, Enter to pick & advance, Esc to close).
 */
import React, { useState, useRef, useEffect, useMemo, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Search, ChevronDown, Check, X, Clock } from 'lucide-react';

export interface ComboboxOption {
  value: string;
  code: string;
  label: string;
  sublabel?: string;
  badge?: string;
  tone?: 'default' | 'amber' | 'emerald' | 'blue' | 'red';
}

interface InlineComboboxProps {
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  recentStorageKey?: string;
  allowClear?: boolean;
  compact?: boolean;
  codeOnlyTrigger?: boolean;
  className?: string;
  accentTone?: 'blue' | 'red' | 'amber';
  onAfterSelect?: () => void;
  'aria-label'?: string;
  'data-grid-cell'?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
}

const MAX_RECENT = 5;

function readRecent(key?: string): string[] {
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeRecent(key: string | undefined, val: string) {
  if (!key || !val) return;
  try {
    const next = [val, ...readRecent(key).filter((x) => x !== val)].slice(0, MAX_RECENT);
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
}

export const InlineCombobox: React.FC<InlineComboboxProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  emptyText = 'No matches found',
  disabled = false,
  recentStorageKey,
  allowClear = true,
  compact = false,
  codeOnlyTrigger = false,
  className = '',
  accentTone = 'blue',
  onAfterSelect,
  'aria-label': ariaLabel,
  'data-grid-cell': dataGridCell,
  onKeyDown: externalOnKeyDown,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [recentValues, setRecentValues] = useState<string[]>([]);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; openUp: boolean }>({
    top: 0,
    left: 0,
    width: 300,
    openUp: false,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // Tracks whether the latest highlight change came from keyboard arrows so
  // programmatic scrolling under a stationary cursor cannot hijack focus.
  const isKeyboardNavRef = useRef(false);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value || o.code === value),
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.code.toLowerCase().includes(q) ||
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q))
    );
  }, [options, query]);

  const recentOptions = useMemo(() => {
    if (query.trim() || !recentStorageKey) return [];
    return recentValues
      .map((v) => options.find((o) => o.value === v || o.code === v))
      .filter((o): o is ComboboxOption => Boolean(o));
  }, [query, recentStorageKey, recentValues, options]);

  // Flat navigable list for keyboard Up/Down/Enter
  const flatOptions = useMemo(() => {
    if (recentOptions.length === 0) return filtered;
    const recentSet = new Set(recentOptions.map((r) => r.value));
    return [...recentOptions, ...filtered.filter((f) => !recentSet.has(f.value))];
  }, [recentOptions, filtered]);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const dropdownHeight = 296;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < dropdownHeight && rect.top > dropdownHeight;
    const width = Math.max(rect.width, 290);
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - width - 12));
    setCoords({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left,
      width,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [isOpen]);

  // Scroll only inside the options container so ArrowUp/ArrowDown keeps the
  // active item visible without shifting the outer page or table scroll.
  useEffect(() => {
    if (!isOpen || !isKeyboardNavRef.current) return;
    const list = listRef.current;
    const activeEl = optionRefs.current[highlightIdx];
    if (!list || !activeEl) return;

    const elTop = activeEl.offsetTop;
    const elBottom = elTop + activeEl.offsetHeight;
    if (elTop < list.scrollTop) {
      list.scrollTop = Math.max(0, elTop - 4);
    } else if (elBottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = elBottom - list.clientHeight + 4;
    }
  }, [isOpen, highlightIdx, flatOptions.length]);

  const openDropdown = () => {
    if (disabled) return;
    isKeyboardNavRef.current = false;
    setRecentValues(readRecent(recentStorageKey));
    setQuery('');
    setHighlightIdx(0);
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 15);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Outside click closes popover
  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  const commitSelect = (opt: ComboboxOption) => {
    writeRecent(recentStorageKey, opt.value);
    onChange(opt.value);
    setIsOpen(false);
    onAfterSelect?.();
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      isKeyboardNavRef.current = true;
      setHighlightIdx((prev) => (flatOptions.length > 0 ? (prev + 1) % flatOptions.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      isKeyboardNavRef.current = true;
      setHighlightIdx((prev) =>
        flatOptions.length > 0 ? (prev - 1 + flatOptions.length) % flatOptions.length : 0
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked = flatOptions[highlightIdx];
      if (picked) {
        commitSelect(picked);
      }
    } else if (e.key === 'Tab') {
      setIsOpen(false);
    }
  };

  const ringTone =
    accentTone === 'red'
      ? 'border-red-300 dark:border-red-500/40 bg-red-50/70 dark:bg-red-500/10 text-red-900 dark:text-red-200 focus-visible:ring-red-500'
      : accentTone === 'amber'
      ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/60 dark:bg-amber-500/10 text-amber-950 dark:text-amber-200 focus-visible:ring-amber-500'
      : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 hover:border-slate-300 focus-visible:ring-blue-600';

  return (
    <div className={`relative min-w-0 flex-1 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || placeholder}
        aria-expanded={isOpen}
        data-grid-cell={dataGridCell}
        title={
          selectedOption
            ? selectedOption.label && selectedOption.label !== selectedOption.code
              ? `${selectedOption.code} — ${selectedOption.label}`
              : selectedOption.code
            : undefined
        }
        onClick={() => (isOpen ? setIsOpen(false) : openDropdown())}
        onKeyDown={(e) => {
          if (disabled) return;
          externalOnKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            openDropdown();
          }
        }}
        className={[
          'w-full rounded-lg border text-left flex items-center justify-between gap-1.5 transition-all cursor-pointer select-none focus:outline-none focus-visible:ring-2',
          compact ? 'min-h-[32px] px-2 py-1 text-xs' : 'min-h-[36px] px-2.5 py-1.5 text-xs',
          disabled
            ? 'opacity-55 cursor-not-allowed bg-slate-100 dark:bg-obsidian-800 border-slate-200 dark:border-obsidian-700 text-slate-500 dark:text-zinc-400'
            : isOpen
            ? 'ring-2 ring-blue-600 border-blue-600 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50'
            : ringTone,
        ].join(' ')}
      >
        <span className="truncate flex-1 min-w-0">
          {selectedOption ? (
            codeOnlyTrigger ? (
              <strong className="font-mono font-bold text-slate-900 dark:text-zinc-50">
                {selectedOption.code}
              </strong>
            ) : (
              <span className="flex items-center gap-1.5 truncate">
                <strong className="font-mono font-bold text-slate-900 dark:text-zinc-50 shrink-0">
                  {selectedOption.code}
                </strong>
                {selectedOption.label && selectedOption.label !== selectedOption.code && (
                  <span className="text-slate-500 dark:text-zinc-400 truncate text-[11px]">
                    {selectedOption.label}
                  </span>
                )}
              </span>
            )
          ) : value ? (
            <span className="font-mono font-bold text-slate-800 dark:text-zinc-100">{value}</span>
          ) : (
            <span className="text-slate-400 dark:text-zinc-400 text-xs">{placeholder}</span>
          )}
        </span>

        <span className="flex items-center gap-0.5 shrink-0">
          {allowClear && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              title="Clear selection"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="p-0.5 rounded text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
            >
              <X size={12} />
            </span>
          )}
          <ChevronDown
            size={13}
            className={`text-slate-400 dark:text-zinc-400 transition-transform ${isOpen ? 'rotate-180 text-blue-600 dark:text-blue-400' : ''}`}
          />
        </span>
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: 'fixed',
              top: coords.openUp ? undefined : coords.top,
              bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xl overflow-hidden flex flex-col max-h-[296px] animate-in fade-in duration-100"
          >
            {/* Search input */}
            <div className="p-2 border-b border-slate-100 dark:border-obsidian-700 bg-slate-50/80 dark:bg-obsidian-850/80 flex items-center gap-1.5">
              <Search size={14} className="text-slate-400 dark:text-zinc-400 shrink-0 ml-1" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightIdx(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Type code or description…"
                className="w-full text-xs bg-transparent text-slate-900 dark:text-zinc-50 placeholder-slate-400 focus:outline-none py-1"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setHighlightIdx(0);
                  }}
                  className="text-slate-400 dark:text-zinc-400 hover:text-slate-600 dark:hover:text-zinc-300 p-0.5"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Options list */}
            <div
              ref={listRef}
              role="listbox"
              className="relative overflow-y-auto flex-1 p-1 space-y-0.5"
            >
              {recentOptions.length > 0 && (
                <div className="px-2 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-400 flex items-center gap-1">
                  <Clock size={10} />
                  <span>Recent</span>
                </div>
              )}

              {flatOptions.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 dark:text-zinc-400">
                  {emptyText}
                </div>
              ) : (
                flatOptions.map((opt, idx) => {
                  const isRecentBoundary =
                    recentOptions.length > 0 && idx === recentOptions.length;
                  const isSelected = opt.value === value || opt.code === value;
                  const isHighlighted = idx === highlightIdx;

                  return (
                    <React.Fragment key={`${idx < recentOptions.length ? 'rec-' : ''}${opt.value}`}>
                      {isRecentBoundary && (
                        <div className="my-1 border-t border-slate-100 dark:border-obsidian-700 px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-400">
                          All Options
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-highlighted={isHighlighted}
                        onMouseMove={() => {
                          isKeyboardNavRef.current = false;
                          if (highlightIdx !== idx) setHighlightIdx(idx);
                        }}
                        onClick={() => commitSelect(opt)}
                        // High-contrast highlight uses a visible border + stronger tint so active
                        // rows stand out clearly against Cool Soft Slate (#f4f6f9) and Obsidian (#121215).
                        className={[
                          'w-full text-left px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer',
                          isHighlighted
                            ? 'bg-blue-100 border-blue-500 text-blue-950 dark:bg-blue-500/25 dark:border-blue-400 dark:text-white'
                            : isSelected
                            ? 'bg-emerald-50 border-emerald-300/70 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-200'
                            : 'border-transparent text-slate-700 dark:text-zinc-200',
                        ].join(' ')}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 truncate">
                            <span
                              className={[
                                'font-mono font-bold shrink-0',
                                isHighlighted
                                  ? 'text-blue-900 dark:text-blue-100'
                                  : isSelected
                                  ? 'text-emerald-900 dark:text-emerald-200'
                                  : 'text-slate-900 dark:text-zinc-50',
                              ].join(' ')}
                            >
                              {opt.code}
                            </span>
                            {opt.label && opt.label !== opt.code && (
                              <span
                                className={[
                                  'truncate text-[11px]',
                                  isHighlighted
                                    ? 'text-blue-900 dark:text-blue-100'
                                    : isSelected
                                    ? 'text-emerald-800 dark:text-emerald-200'
                                    : 'text-slate-600 dark:text-zinc-300',
                                ].join(' ')}
                              >
                                {opt.label}
                              </span>
                            )}
                          </div>
                          {opt.sublabel && (
                            <div
                              className={[
                                'text-[10px] truncate',
                                isHighlighted
                                  ? 'text-blue-700 dark:text-blue-200'
                                  : 'text-slate-400 dark:text-zinc-400',
                              ].join(' ')}
                            >
                              {opt.sublabel}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {opt.badge && (
                            <span
                              className={[
                                'text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded',
                                isHighlighted
                                  ? 'bg-blue-200/80 text-blue-900 dark:bg-blue-500/35 dark:text-blue-100'
                                  : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300',
                              ].join(' ')}
                            >
                              {opt.badge}
                            </span>
                          )}
                          {isSelected && <Check size={13} className="text-emerald-600 dark:text-emerald-400" />}
                        </div>
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            <div className="px-2.5 py-1 border-t border-slate-100 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-[10px] text-slate-400 dark:text-zinc-400 flex items-center justify-between">
              <span>↑↓ Navigate · Enter Select</span>
              <span>Esc Close</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
