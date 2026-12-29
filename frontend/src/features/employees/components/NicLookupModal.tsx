/**
 * NicLookupModal.tsx
 *
 * Standalone popup for Site Admins and Super Admins to verify an employee's
 * NIC (or Passport for Foreign workers) against Global Master (MF_G_Employee)
 * and inspect past/current sites, resignation status, and transfer history.
 */

import { useEffect, useState } from 'react';
import { ScanSearch, X, RotateCcw } from 'lucide-react';
import Button from '../../../components/Button';
import NicValidationField, { type TransferRequestedState } from './NicValidationField';
import type { NicLookupMatch } from '../services/employeeService';
import type { EmployeeTypeValue } from '../../../utils/employeeTypes';

interface NicLookupModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional project scope override for conflict indicators. */
  projectId?: string | null;
  /** Optional header badge/context label (e.g. "Global Master" or current site). */
  scopeLabel?: string;
  /** Enable inline inter-site transfer request button for active INTERNAL employees. */
  allowTransferRequest?: boolean;
  /** Callback invoked after a transfer request is sent from inside the lookup modal. */
  onTransferRequested?: (match: NicLookupMatch, transfer?: any, state?: TransferRequestedState) => void;
}

// Preserved with the commented-out category selector below so it can be re-enabled cleanly.
// const CHECK_TYPE_OPTIONS: Array<{ value: EmployeeTypeValue; label: string }> = [
//   { value: 'INTERNAL', label: 'Internal' },
//   { value: 'SUPPLY', label: 'Supply' },
//   { value: 'FOREIGN', label: 'Foreign / Passport' },
// ];

export default function NicLookupModal({
  open,
  onClose,
  projectId,
  scopeLabel = 'Global Master',
  allowTransferRequest = false,
  onTransferRequested,
}: NicLookupModalProps) {
  const [nic, setNic] = useState('');
  const [employeeType, setEmployeeType] = useState<EmployeeTypeValue>('INTERNAL');

  useEffect(() => {
    if (!open) {
      setNic('');
      setEmployeeType('INTERNAL');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nic-lookup-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[var(--maga-card,white)] dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] shadow-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden text-slate-900 dark:text-[#FAFAFA]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#27272A] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 flex items-center justify-center text-blue-700 dark:text-[#60A5FA] shrink-0">
              <ScanSearch size={19} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="nic-lookup-modal-title"
                  className="text-base font-semibold text-slate-900 dark:text-[#FAFAFA]"
                >
                  Check NIC &amp; Site History
                </h2>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-[#1F1F24] text-slate-600 dark:text-[#A1A1AA] border border-slate-200 dark:border-[#27272A]">
                  {scopeLabel}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                Verify an old (10-char V/X) or new (12-digit) NIC across all sites to check active or resigned records.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close NIC Check modal"
            className="p-1.5 rounded-lg text-slate-500 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Category Selector */}
          {/* <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-medium text-slate-600 dark:text-[#A1A1AA]">
              Check rules as:
            </span>
            <div
              role="radiogroup"
              aria-label="Employee category for NIC check"
              className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A]"
            >
              {CHECK_TYPE_OPTIONS.map((opt) => {
                const active = employeeType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setEmployeeType(opt.value)}
                    className={[
                      'px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-white dark:bg-[#27272A] text-slate-900 dark:text-[#FAFAFA] shadow-xs'
                        : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#FAFAFA]',
                    ].join(' ')}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div> */}

          <NicValidationField
            id="nic-lookup-modal-input"
            label={employeeType === 'FOREIGN' ? 'Passport / Foreign ID or NIC' : 'National ID Card (NIC)'}
            value={nic}
            onChange={setNic}
            employeeType={employeeType}
            projectId={projectId}
            placeholder={
              employeeType === 'FOREIGN'
                ? 'e.g. N1234567 or 199120405123'
                : 'e.g. 921530170V or 199215300170'
            }
            hint="Enter an old 10-character NIC (with V/X) or a 12-digit NIC. Matches are checked across all sites automatically."
            allowTransferRequest={allowTransferRequest}
            onTransferRequested={onTransferRequested}
          />
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#27272A] flex items-center justify-between gap-2 shrink-0 bg-slate-50/70 dark:bg-[#18181B]/60">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<RotateCcw size={14} />}
            disabled={!nic}
            onClick={() => setNic('')}
          >
            Clear
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
