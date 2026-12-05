/**
 * ConfirmDialog.tsx
 *
 * Accessible confirmation / reason-input modal replacing browser-native confirm() and prompt().
 * Supports Escape-to-close, loading states, and optional required reason textarea.
 */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import Button, { type ButtonVariant } from './Button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: ButtonVariant;
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  isProcessing?: boolean;
  onConfirm: (reason?: string) => void | Promise<void>;
  onClose: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  subtitle,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  confirmVariant = 'danger',
  requireReason = false,
  reasonLabel = 'Reason *',
  reasonPlaceholder = 'Enter reason…',
  isProcessing = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setReason('');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isProcessing, onClose]);

  if (!open) return null;

  const canSubmit = !isProcessing && (!requireReason || reason.trim().length > 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-black/75 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-obsidian-900 rounded-xl shadow-xl dark:shadow-black/50 border border-slate-200 dark:border-obsidian-700 w-full max-w-md p-5 space-y-4">
        <div className="flex items-start justify-between border-b border-slate-200 dark:border-obsidian-700 pb-3 gap-3">
          <div>
            <h3 id="confirm-dialog-title" className="text-sm font-bold text-slate-900 dark:text-zinc-50">
              {title}
            </h3>
            {subtitle && <p className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="Close modal"
            disabled={isProcessing}
            onClick={onClose}
            className="text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg p-2 transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>

        {description && <p className="text-xs text-slate-700 dark:text-zinc-300 leading-relaxed">{description}</p>}

        {requireReason && (
          <div>
            <label htmlFor="confirm-dialog-reason" className="block text-xs font-semibold text-slate-800 dark:text-zinc-200 mb-1.5">
              {reasonLabel}
            </label>
            <textarea
              id="confirm-dialog-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-obsidian-700 focus:outline-hidden focus:ring-2 focus:ring-blue-600 bg-white dark:bg-obsidian-850 text-slate-900 dark:text-zinc-50 resize-none"
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-obsidian-700">
          <Button variant="outline" onClick={onClose} disabled={isProcessing}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmVariant}
            disabled={!canSubmit}
            isLoading={isProcessing}
            loadingText="Updating…"
            onClick={() => onConfirm(requireReason ? reason.trim() : undefined)}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
