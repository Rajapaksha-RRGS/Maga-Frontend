import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Clock,
  DollarSign,
  Plus,
  Minus,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Info,
  SlidersHorizontal,
} from 'lucide-react';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import {
  applyTimeCardAdjustments,
  previewTimeCardAdjustments,
  type TimeCardAdjustmentApplyResponse,
  type TimeCardAdjustmentCategory,
  type TimeCardAdjustmentDirection,
  type TimeCardAdjustmentPreviewResponse,
  type TimeCardAdjustmentType,
  type TimeCardItem,
} from '../services/reportService';

export const ADJUSTMENT_CATEGORY_LABELS: Record<TimeCardAdjustmentCategory, string> = {
  OT_ADJUSTMENT: 'OT Adjustment',
  ALLOWANCE: 'Allowances',
  OTHER_EARNING: 'Other Earnings',
  DEDUCTION_ADVANCE: 'Advances',
  DEDUCTION_EPF: 'E.P.F.',
  DEDUCTION_LOAN: 'Loans',
  DEDUCTION_MESS: 'Mess Advances',
  DEDUCTION_ADVANCE_OTHER_SITE: 'Advances Other Site',
  DEDUCTION_FESTIVAL: 'Festival Advances',
  DEDUCTION_OTHER: 'Others',
};

export const ADD_AMOUNT_CATEGORIES: TimeCardAdjustmentCategory[] = [
  'ALLOWANCE',
  'OTHER_EARNING',
];

export const DEDUCT_AMOUNT_CATEGORIES: TimeCardAdjustmentCategory[] = [
  'DEDUCTION_ADVANCE',
  'DEDUCTION_MESS',
  'DEDUCTION_LOAN',
  'DEDUCTION_EPF',
  'DEDUCTION_ADVANCE_OTHER_SITE',
  'DEDUCTION_FESTIVAL',
  'DEDUCTION_OTHER',
];

function formatLKR(amount: number): string {
  return amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tc-adj-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface TimeCardAdjustmentModalProps {
  open: boolean;
  month: string;
  monthLabel: string;
  targets: TimeCardItem[];
  onClose: () => void;
  onApplied: (result: TimeCardAdjustmentApplyResponse) => void;
}

export const TimeCardAdjustmentModal: React.FC<TimeCardAdjustmentModalProps> = ({
  open,
  month,
  monthLabel,
  targets,
  onClose,
  onApplied,
}) => {
  const isSingle = targets.length === 1;
  const singleCard = isSingle ? targets[0] : null;

  const [adjustmentType, setAdjustmentType] = useState<TimeCardAdjustmentType>('OT_HOURS');
  const [direction, setDirection] = useState<TimeCardAdjustmentDirection>('ADD');
  const [category, setCategory] = useState<TimeCardAdjustmentCategory>('OT_ADJUSTMENT');
  const [valueInput, setValueInput] = useState('');
  const [useCustomOtRate, setUseCustomOtRate] = useState(false);
  const [customOtRateInput, setCustomOtRateInput] = useState('');
  const [selectedSlabDailyRate, setSelectedSlabDailyRate] = useState<number | null>(null);
  const [reason, setReason] = useState('');

  const [preview, setPreview] = useState<TimeCardAdjustmentPreviewResponse | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(makeIdempotencyKey);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAdjustmentType('OT_HOURS');
    setDirection('ADD');
    setCategory('OT_ADJUSTMENT');
    setValueInput('');
    setUseCustomOtRate(false);
    setCustomOtRateInput('');
    setSelectedSlabDailyRate(
      targets.length === 1 && targets[0].dailyRate > 0 ? targets[0].dailyRate : null
    );
    setReason('');
    setPreview(null);
    setError(null);
    setIdempotencyKey(makeIdempotencyKey());
  }, [open, month, targets]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isApplying && !isPreviewing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isApplying, isPreviewing, onClose]);

  const invalidatePreview = () => {
    if (preview) setPreview(null);
    setError(null);
    setIdempotencyKey(makeIdempotencyKey());
  };

  const handleTypeChange = (nextType: TimeCardAdjustmentType) => {
    setAdjustmentType(nextType);
    if (nextType === 'OT_HOURS') {
      setCategory('OT_ADJUSTMENT');
    } else {
      setCategory(direction === 'ADD' ? 'ALLOWANCE' : 'DEDUCTION_ADVANCE');
    }
    invalidatePreview();
  };

  const handleDirectionChange = (nextDir: TimeCardAdjustmentDirection) => {
    setDirection(nextDir);
    if (adjustmentType === 'AMOUNT') {
      setCategory(nextDir === 'ADD' ? 'ALLOWANCE' : 'DEDUCTION_ADVANCE');
    }
    invalidatePreview();
  };

  const amountCategories = useMemo(
    () => (direction === 'ADD' ? ADD_AMOUNT_CATEGORIES : DEDUCT_AMOUNT_CATEGORIES),
    [direction]
  );

  const singleRateSlabs = useMemo(() => {
    if (!singleCard || !singleCard.rateBreakdown) return [];
    return singleCard.rateBreakdown;
  }, [singleCard]);

  const buildPayload = () => {
    const trimmedVal = valueInput.trim();
    const numVal = Number(trimmedVal);
    if (!trimmedVal || !Number.isFinite(numVal) || numVal <= 0) {
      return { error: 'Enter a positive number greater than 0.' };
    }
    if (Math.abs(numVal - Math.round(numVal * 100) / 100) > 1e-9) {
      return { error: 'Use at most 2 decimal places.' };
    }

    let overrideOtRate: number | null = null;
    if (adjustmentType === 'OT_HOURS' && useCustomOtRate) {
      const rateTrim = customOtRateInput.trim();
      const rateNum = Number(rateTrim);
      if (!rateTrim || !Number.isFinite(rateNum) || rateNum <= 0) {
        return { error: 'Enter a valid custom OT rate (LKR/hr) greater than 0.' };
      }
      if (Math.abs(rateNum - Math.round(rateNum * 100) / 100) > 1e-9) {
        return { error: 'Custom OT rate can have at most 2 decimal places.' };
      }
      overrideOtRate = Math.round(rateNum * 100) / 100;
    }

    return {
      payload: {
        month,
        employeeIds: targets.map((t) => t.employeeId),
        adjustmentType,
        direction,
        category: adjustmentType === 'OT_HOURS' ? ('OT_ADJUSTMENT' as const) : category,
        value: Math.round(numVal * 100) / 100,
        overrideOtRate,
        selectedSlabDailyRate:
          adjustmentType === 'OT_HOURS' && !useCustomOtRate && isSingle
            ? selectedSlabDailyRate
            : null,
        reason: reason.trim(),
        idempotencyKey,
      },
    };
  };

  const handlePreview = async () => {
    const built = buildPayload();
    if (built.error || !built.payload) {
      setError(built.error || 'Please check your input.');
      return;
    }
    setIsPreviewing(true);
    setError(null);
    try {
      const res = await previewTimeCardAdjustments(built.payload);
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to preview adjustment impact.');
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleApply = async () => {
    if (!preview) {
      setError('Click "Preview Impact" before applying changes.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Please enter a reason / PM reference (minimum 3 characters).');
      return;
    }
    const built = buildPayload();
    if (built.error || !built.payload) {
      setError(built.error || 'Please check your input.');
      return;
    }
    setIsApplying(true);
    setError(null);
    try {
      const res = await applyTimeCardAdjustments(built.payload);
      onApplied(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply time card adjustment.');
    } finally {
      setIsApplying(false);
    }
  };

  if (!open || targets.length === 0) return null;

  const canApply =
    Boolean(preview) &&
    (preview?.summary.appliedCount || 0) > 0 &&
    !preview?.migrationPending &&
    reason.trim().length >= 3 &&
    !isApplying &&
    !isPreviewing;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tc-adjust-modal-title"
    >
      <div className="bg-[var(--color-card)] rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-[var(--color-border)] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center justify-between bg-slate-50/70 dark:bg-[#18181B]">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400">
              <SlidersHorizontal size={18} />
            </span>
            <div>
              <h3
                id="tc-adjust-modal-title"
                className="text-sm sm:text-base font-bold text-[var(--color-neutral)]"
              >
                {isSingle
                  ? `Adjust Time Card — ${singleCard?.fullName} (${singleCard?.employeeCode})`
                  : `Bulk Adjust Time Cards — ${targets.length} Workers`}
              </h3>
              <p className="text-xs text-[var(--color-neutral-muted)]">
                Month: <span className="font-mono font-semibold">{monthLabel}</span> · Raw daily attendance remains untouched
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close adjustment dialog"
            disabled={isApplying}
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--color-neutral-muted)] hover:bg-slate-200/70 dark:hover:bg-[#27272A] transition-colors cursor-pointer disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <FormErrorBanner message={error} />

          {/* Multi-rate info banner for single worker */}
          {singleCard?.hasMultipleRates && singleRateSlabs.length > 1 && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200">
              <Info size={15} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Mid-month daily rate change detected for this worker:</p>
                <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                  {singleRateSlabs.map((s) => (
                    <span
                      key={s.dailyRate}
                      className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-[#18181B] border border-amber-300/70 dark:border-amber-500/30"
                    >
                      Days {s.dateRangeLabel}: LKR {formatLKR(s.dailyRate)}/day (1.5× OT: LKR{' '}
                      {formatLKR(s.otRate15x)}/hr)
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Controls Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Adjustment Type */}
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--color-neutral-muted)]">
                Adjustment Mode
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleTypeChange('OT_HOURS')}
                  className={[
                    'flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer',
                    adjustmentType === 'OT_HOURS'
                      ? 'bg-blue-50 border-blue-600 text-blue-800 dark:bg-blue-500/15 dark:border-blue-500 dark:text-zinc-50'
                      : 'bg-[var(--color-input)] border-[var(--color-border)] text-[var(--color-neutral-muted)] hover:border-slate-400 dark:hover:border-zinc-500',
                  ].join(' ')}
                >
                  <Clock size={14} />
                  <span>OT Hours (1.5×)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTypeChange('AMOUNT')}
                  className={[
                    'flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer',
                    adjustmentType === 'AMOUNT'
                      ? 'bg-blue-50 border-blue-600 text-blue-800 dark:bg-blue-500/15 dark:border-blue-500 dark:text-zinc-50'
                      : 'bg-[var(--color-input)] border-[var(--color-border)] text-[var(--color-neutral-muted)] hover:border-slate-400 dark:hover:border-zinc-500',
                  ].join(' ')}
                >
                  <DollarSign size={14} />
                  <span>Amount (LKR)</span>
                </button>
              </div>
            </div>

            {/* Direction */}
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--color-neutral-muted)]">
                Action
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleDirectionChange('ADD')}
                  className={[
                    'flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer',
                    direction === 'ADD'
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500 dark:text-emerald-300'
                      : 'bg-[var(--color-input)] border-[var(--color-border)] text-[var(--color-neutral-muted)] hover:border-slate-400 dark:hover:border-zinc-500',
                  ].join(' ')}
                >
                  <Plus size={14} />
                  <span>Add (+)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDirectionChange('DEDUCT')}
                  className={[
                    'flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer',
                    direction === 'DEDUCT'
                      ? 'bg-rose-50 border-rose-600 text-rose-800 dark:bg-rose-500/15 dark:border-rose-500 dark:text-rose-300'
                      : 'bg-[var(--color-input)] border-[var(--color-border)] text-[var(--color-neutral-muted)] hover:border-slate-400 dark:hover:border-zinc-500',
                  ].join(' ')}
                >
                  <Minus size={14} />
                  <span>Deduct (-)</span>
                </button>
              </div>
            </div>

            {/* Value Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="tc-adj-value"
                className="block text-xs font-semibold text-[var(--color-neutral-muted)]"
              >
                {adjustmentType === 'OT_HOURS' ? 'OT Hours to Adjust' : 'Amount (LKR)'}
              </label>
              <input
                id="tc-adj-value"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                placeholder={adjustmentType === 'OT_HOURS' ? 'e.g. 4.50' : 'e.g. 2500.00'}
                value={valueInput}
                onChange={(e) => {
                  setValueInput(e.target.value);
                  invalidatePreview();
                }}
                className="w-full px-3 py-2.5 rounded-xl text-sm font-mono font-semibold bg-[var(--color-input)] border border-[var(--color-border)] text-[var(--color-neutral)] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
              />
              {adjustmentType === 'OT_HOURS' && direction === 'DEDUCT' && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Note: Deductions cap strictly at 0.00h OT (never negative).
                </p>
              )}
            </div>

            {/* Category or OT Rate Source */}
            {adjustmentType === 'AMOUNT' ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="tc-adj-category"
                  className="block text-xs font-semibold text-[var(--color-neutral-muted)]"
                >
                  {direction === 'ADD' ? 'Earnings Bucket' : 'Deduction Bucket (LESS:)'}
                </label>
                <select
                  id="tc-adj-category"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value as TimeCardAdjustmentCategory);
                    invalidatePreview();
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-sm bg-[var(--color-input)] border border-[var(--color-border)] text-[var(--color-neutral)] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
                >
                  {amountCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {ADJUSTMENT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--color-neutral-muted)]">
                    OT Hourly Rate
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-neutral-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCustomOtRate}
                      onChange={(e) => {
                        setUseCustomOtRate(e.target.checked);
                        invalidatePreview();
                      }}
                      className="rounded border-slate-400 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Flat override rate</span>
                  </label>
                </div>

                {useCustomOtRate ? (
                  <input
                    id="tc-adj-custom-rate"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    placeholder="e.g. 750.00 (LKR / hr)"
                    value={customOtRateInput}
                    onChange={(e) => {
                      setCustomOtRateInput(e.target.value);
                      invalidatePreview();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-sm font-mono font-semibold bg-[var(--color-input)] border border-blue-500/60 text-[var(--color-neutral)] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
                  />
                ) : isSingle && singleRateSlabs.length > 1 ? (
                  <select
                    aria-label="Select daily rate slab for 1.5x OT"
                    value={selectedSlabDailyRate ?? singleCard?.dailyRate ?? ''}
                    onChange={(e) => {
                      setSelectedSlabDailyRate(Number(e.target.value));
                      invalidatePreview();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-mono bg-[var(--color-input)] border border-[var(--color-border)] text-[var(--color-neutral)] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
                  >
                    {singleRateSlabs.map((s) => (
                      <option key={s.dailyRate} value={s.dailyRate}>
                        Days {s.dateRangeLabel}: {formatLKR(s.dailyRate)}/day → {formatLKR(s.otRate15x)}/hr (1.5×)
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="px-3 py-2.5 rounded-xl text-xs bg-[var(--color-input)] border border-[var(--color-border)] text-[var(--color-neutral)] flex items-center justify-between">
                    <span>Auto: Latest Daily Rate ÷ 8 × 1.5</span>
                    {singleCard && (
                      <span className="font-mono font-bold text-blue-700 dark:text-blue-400">
                        LKR {formatLKR(singleCard.hourlyOtRate)}/hr
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Reason / PM Reference */}
          <div className="space-y-1.5">
            <label
              htmlFor="tc-adj-reason"
              className="block text-xs font-semibold text-[var(--color-neutral-muted)]"
            >
              Reason / PM Reference <span className="text-rose-600 dark:text-rose-400">*</span>
            </label>
            <textarea
              id="tc-adj-reason"
              rows={2}
              maxLength={500}
              placeholder="e.g. PM approval memo #14 — extra night pour OT hours"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm bg-[var(--color-input)] border border-[var(--color-border)] text-[var(--color-neutral)] focus:outline-hidden focus:ring-2 focus:ring-blue-600 resize-none"
            />
          </div>

          {/* Preview Button Bar */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-xs text-[var(--color-neutral-muted)]">
              Preview exact before/after impact before saving.
            </span>
            <Button
              size="sm"
              variant="outline"
              icon={<Eye size={14} />}
              isLoading={isPreviewing}
              loadingText="Calculating…"
              onClick={handlePreview}
            >
              Preview Impact
            </Button>
          </div>

          {/* Dry-Run Preview Results */}
          {preview && (
            <div className="rounded-xl border border-[var(--color-border)] overflow-hidden">
              {preview.migrationPending && (
                <div className="p-3 bg-rose-50 dark:bg-rose-500/15 border-b border-rose-200 dark:border-rose-500/30 text-xs text-rose-800 dark:text-rose-300 font-medium flex items-center gap-2">
                  <AlertTriangle size={14} />
                  <span>Database migration pending. Apply MF_L_TIME_CARD_ADJUSTMENT before saving.</span>
                </div>
              )}

              {/* Summary Strip */}
              <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-[#18181B] border-b border-[var(--color-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                    Will apply: {preview.summary.appliedCount}
                  </span>
                  {preview.summary.cappedCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                      Capped at 0h: {preview.summary.cappedCount}
                    </span>
                  )}
                  {preview.summary.skippedCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full font-semibold bg-slate-200 text-slate-700 dark:bg-zinc-700 dark:text-zinc-200">
                      Skipped (0h OT): {preview.summary.skippedCount}
                    </span>
                  )}
                  {preview.summary.negativeNetWarningCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full font-semibold bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">
                      Net capped at 0: {preview.summary.negativeNetWarningCount}
                    </span>
                  )}
                </div>
                <div className="font-mono font-bold text-[var(--color-neutral)]">
                  Total Net Impact:{' '}
                  <span
                    className={
                      preview.summary.totalAmountImpact >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }
                  >
                    {preview.summary.totalAmountImpact >= 0 ? '+' : ''}LKR{' '}
                    {formatLKR(preview.summary.totalAmountImpact)}
                  </span>
                </div>
              </div>

              {/* Preview Table */}
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-[11px] text-left border-collapse min-w-[700px]">
                  <thead className="bg-slate-50/90 dark:bg-[#18181B] sticky top-0 border-b border-[var(--color-border)] text-[var(--color-neutral-muted)] uppercase">
                    <tr>
                      <th className="px-3 py-2">Worker</th>
                      <th className="px-2.5 py-2 text-right">Rate</th>
                      <th className="px-2.5 py-2 text-right">OT (h)</th>
                      <th className="px-2.5 py-2 text-right">Gross (LKR)</th>
                      <th className="px-2.5 py-2 text-right">Net Pay (LKR)</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {preview.rows.map((r) => (
                      <tr
                        key={r.employeeId}
                        className={
                          r.willSkip
                            ? 'opacity-60 bg-slate-50/50 dark:bg-[#18181B]/50'
                            : 'hover:bg-slate-50/70 dark:hover:bg-[#1F1F24]'
                        }
                      >
                        <td className="px-3 py-2">
                          <div className="font-semibold text-[var(--color-neutral)]">{r.fullName}</div>
                          <div className="font-mono text-[10px] text-[var(--color-neutral-muted)]">
                            {r.employeeCode} · {r.trade}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono">
                          {r.appliedOtRate !== null ? (
                            <span className="text-[var(--color-neutral)]">
                              {formatLKR(r.appliedOtRate)}/h
                              {r.isFlatRateOverride && (
                                <span className="ml-1 text-[9px] text-blue-600 dark:text-blue-400">
                                  (Flat)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-[var(--color-neutral-muted)]">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          <span>{r.beforeOtHours.toFixed(2)}</span>
                          <span className="mx-1 text-[var(--color-neutral-muted)]">→</span>
                          <span className="font-bold text-amber-800 dark:text-amber-300">
                            {r.afterOtHours.toFixed(2)}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          <span>{formatLKR(r.beforeGrossPay)}</span>
                          <span className="mx-1 text-[var(--color-neutral-muted)]">→</span>
                          <span className="font-semibold">{formatLKR(r.afterGrossPay)}</span>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          <span>{formatLKR(r.beforeNetPay)}</span>
                          <span className="mx-1 text-[var(--color-neutral-muted)]">→</span>
                          <span className="font-bold text-emerald-800 dark:text-emerald-300">
                            {formatLKR(r.afterNetPay)}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {r.willSkip ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200 text-slate-700 dark:bg-zinc-700 dark:text-zinc-200">
                              Skipped (0h OT)
                            </span>
                          ) : r.excessDeduction > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">
                              <AlertTriangle size={10} />
                              Excess {formatLKR(r.excessDeduction)}
                            </span>
                          ) : r.wasCapped ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                              Capped: -{r.appliedValue.toFixed(2)}h ({r.skippedValue.toFixed(2)}h skipped)
                            </span>
                          ) : r.rateWarning ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                              Rate = 0
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <CheckCircle2 size={10} />
                              Ready
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--color-border)] bg-slate-50/70 dark:bg-[#18181B] flex items-center justify-end gap-2.5">
          <Button size="sm" variant="outline" disabled={isApplying} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!canApply}
            isLoading={isApplying}
            loadingText="Applying…"
            onClick={handleApply}
          >
            {isSingle
              ? 'Confirm & Apply Adjustment'
              : `Apply to ${preview?.summary.appliedCount || targets.length} Workers`}
          </Button>
        </div>
      </div>
    </div>
  );
};
