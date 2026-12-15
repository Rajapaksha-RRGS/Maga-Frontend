import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Check, X, Building2 } from 'lucide-react';

export interface PartnerSelectOption {
  id: string;
  code: string;
  name: string;
}

interface SearchablePartnerSelectProps {
  value: string; // selected partner id
  onChange: (partnerId: string, matched?: PartnerSelectOption) => void;
  options: PartnerSelectOption[];
  disabled?: boolean;
  required?: boolean;
  className?: string;
  placeholder?: string;
}

/**
 * Searchable dropdown for selecting a Business Partner / Subcontractor by ID in forms.
 */
export default function SearchablePartnerSelect({
  value,
  onChange,
  options = [],
  disabled = false,
  required = false,
  className = '',
  placeholder = '-- Choose Business Partner * --',
}: SearchablePartnerSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedItem = useMemo(() => {
    return options.find((opt) => opt.id === value);
  }, [options, value]);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.code.toLowerCase().includes(q) ||
        opt.name.toLowerCase().includes(q)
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

  const handleSelect = (bp: PartnerSelectOption) => {
    onChange(bp.id, bp);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('');
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {/* Trigger Button */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className={[
          'w-full px-3 py-2 min-h-[44px] text-sm rounded-lg border text-left flex items-center justify-between gap-2 transition-all cursor-pointer bg-white dark:bg-obsidian-850',
          disabled
            ? 'opacity-50 cursor-not-allowed bg-slate-100 dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-400 dark:text-zinc-500'
            : isOpen
            ? 'ring-2 ring-violet-500 border-violet-500 shadow-xs'
            : 'border-slate-300 dark:border-obsidian-700 hover:border-slate-400 dark:hover:border-obsidian-600 text-slate-900 dark:text-zinc-100',
        ].join(' ')}
      >
        <span className="truncate flex-1">
          {selectedItem ? (
            <span className="flex items-center gap-2 truncate">
              <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-500/15 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30 shrink-0">
                {selectedItem.code}
              </span>
              <span className="text-slate-800 dark:text-zinc-100 font-medium truncate text-xs">
                {selectedItem.name}
              </span>
            </span>
          ) : (
            <span className="text-slate-400 dark:text-zinc-500 text-xs">{placeholder}</span>
          )}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          {value && !disabled && (
            <span
              onClick={handleClear}
              className="p-1 text-slate-400 dark:text-zinc-400 hover:text-red-500 rounded-md hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer transition-colors"
              title="Clear selection"
            >
              <X size={13} />
            </span>
          )}
          <ChevronDown
            size={15}
            className={`text-slate-400 dark:text-zinc-400 transition-transform duration-150 ${isOpen ? 'rotate-180 text-violet-600 dark:text-violet-400' : ''}`}
          />
        </div>
      </button>

      {/* Hidden input for HTML form validation if required */}
      {required && (
        <input
          tabIndex={-1}
          type="text"
          value={value}
          required={required}
          onChange={() => {}}
          className="sr-only"
        />
      )}

      {/* Dropdown Popover */}
      {isOpen && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-2xl dark:shadow-black/50 overflow-hidden animate-in fade-in zoom-in-95 duration-100">
          {/* Search Header */}
          <div className="p-2.5 border-b border-slate-100 dark:border-obsidian-700 bg-slate-50/90 dark:bg-obsidian-850 flex items-center gap-2">
            <Search size={14} className="text-slate-400 dark:text-zinc-500 shrink-0 ml-1" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setIsOpen(false);
                }
              }}
              placeholder="Search BP code or name..."
              className="w-full bg-transparent text-xs text-slate-800 dark:text-zinc-100 placeholder-slate-400 dark:placeholder-zinc-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-1 text-slate-400 dark:text-zinc-400 hover:text-slate-600 dark:hover:text-zinc-200 rounded"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Options List */}
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-obsidian-700 scrollbar-thin">
            {filteredOptions.length === 0 ? (
              <div className="py-7 px-4 text-center">
                <Building2 size={20} className="mx-auto text-slate-300 dark:text-zinc-600 mb-1.5" />
                <p className="text-xs text-slate-500 dark:text-zinc-400 font-medium">No business partners found</p>
                <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">
                  Try searching with a different BP code or name
                </p>
              </div>
            ) : (
              filteredOptions.map((bp) => {
                const isSelected = bp.id === value;
                return (
                  <button
                    key={bp.id}
                    type="button"
                    onClick={() => handleSelect(bp)}
                    className={[
                      'w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer',
                      isSelected
                        ? 'bg-purple-50 dark:bg-purple-500/15 text-purple-900 dark:text-purple-300 font-semibold'
                        : 'hover:bg-slate-50 dark:hover:bg-obsidian-800 text-slate-700 dark:text-zinc-200',
                    ].join(' ')}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="font-mono font-bold text-xs text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-500/15 border border-purple-200/80 dark:border-purple-500/30 px-1.5 py-0.5 rounded shrink-0">
                        {bp.code}
                      </span>
                      <span className="text-slate-800 dark:text-zinc-100 font-medium truncate">
                        {bp.name}
                      </span>
                    </div>

                    {isSelected && (
                      <Check size={16} className="text-purple-600 dark:text-purple-400 shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Footer count */}
          <div className="px-3 py-1.5 bg-slate-50 dark:bg-obsidian-850 border-t border-slate-100 dark:border-obsidian-700 text-[10px] text-slate-400 dark:text-zinc-500 flex justify-between items-center">
            <span>{filteredOptions.length} of {options.length} business partners</span>
            <span className="text-purple-600 dark:text-purple-400 font-medium">Type to filter</span>
          </div>
        </div>
      )}
    </div>
  );
}
