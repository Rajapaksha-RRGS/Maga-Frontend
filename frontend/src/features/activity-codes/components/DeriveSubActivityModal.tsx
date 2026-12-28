/**
 * DeriveSubActivityModal.tsx
 *
 * Allows Site Admins to create local SITE_CUSTOM sub-activities under ANY imported/assigned
 * official project code — including BOTH Master codes (01-10-10-00) AND imported
 * Monitoring/Super Admin derived codes (01-10-10-00-01).
 *
 * Rollup rule: In ERP Upload Sheets, hours logged to this site sub-activity roll up
 * 1 level to its direct imported parent (parentActivity.code).
 */
import React, { useState, useEffect } from 'react';
import { X, Split, FolderGit2, AlertCircle, Sparkles } from 'lucide-react';
import type { ActivityCode } from '../services/activityCodeService';

interface DeriveSubActivityModalProps {
  isOpen: boolean;
  onClose: () => void;
  parentActivity: ActivityCode | null;
  existingActivities: ActivityCode[];
  onSubmit: (data: {
    code: string;
    description: string;
    unit?: string;
    parentActivityId: string;
    isDerived: boolean;
  }) => Promise<void>;
}

export default function DeriveSubActivityModal({
  isOpen,
  onClose,
  parentActivity,
  existingActivities,
  onSubmit,
}: DeriveSubActivityModalProps) {
  const [separator, setSeparator] = useState<'-' | '/'>('-');
  const [suffix, setSuffix] = useState('');
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (parentActivity) {
      const parentCode = parentActivity.code.trim().toUpperCase();
      const childCount = existingActivities.filter(
        (a) =>
          a.parentActivityId === parentActivity.id ||
          a.code.toUpperCase().startsWith(`${parentCode}-`) ||
          a.code.toUpperCase().startsWith(`${parentCode}/`)
      ).length;

      // Default to the official "-01" derived format
      setSeparator('-');
      setSuffix(String(childCount + 1).padStart(2, '0'));
      setDescription('');
      setUnit(parentActivity.unit || '');
      setError(null);
    }
  }, [parentActivity, existingActivities, isOpen]);

  if (!isOpen || !parentActivity) return null;

  const lockedPrefix = `${parentActivity.code.trim().toUpperCase()}${separator}`;
  const fullSubCode = `${lockedPrefix}${suffix.trim().toUpperCase()}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanSuffix = suffix.trim().toUpperCase();
    const cleanCode = `${parentActivity.code.trim().toUpperCase()}${separator}${cleanSuffix}`;
    const cleanDesc = description.trim();

    if (!cleanSuffix) {
      setError('Please enter the suffix for the sub-activity code.');
      return;
    }
    if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(cleanSuffix)) {
      setError('Suffix can only contain letters, numbers, "-" or "_".');
      return;
    }
    if (!cleanDesc) {
      setError('Task description is required.');
      return;
    }

    const duplicate = existingActivities.find((a) => a.code.toLowerCase() === cleanCode.toLowerCase());
    if (duplicate) {
      setError(`Activity code "${cleanCode}" already exists in this project.`);
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        code: cleanCode,
        description: cleanDesc,
        unit: unit.trim() || undefined,
        parentActivityId: parentActivity.id,
        isDerived: true,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to create site sub-activity.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#27272A] w-full max-w-lg my-auto overflow-hidden text-slate-900 dark:text-[#FAFAFA]">
        <div className="bg-slate-900 dark:bg-[#18181B] p-5 text-white flex items-start justify-between border-b border-slate-700/60 dark:border-[#27272A]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-500/20 rounded-xl border border-blue-400/30 text-blue-300">
              <Split size={19} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold">Add Site Sub-Activity</h2>
                <span className="text-[10px] font-semibold bg-blue-500/25 text-blue-200 border border-blue-400/30 px-2 py-0.5 rounded-full uppercase">
                  Site-Only
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Break down an imported project code for daily site tracking.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 dark:bg-[rgba(239,68,68,0.12)] border border-red-200 dark:border-red-500/30 rounded-xl text-red-700 dark:text-[#F87171] text-xs flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Direct Imported Parent Banner */}
          <div className="p-3.5 bg-white dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] rounded-xl space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
              <span className="flex items-center gap-1.5">
                <FolderGit2 size={13} className="text-blue-600 dark:text-blue-400" />
                Parent Imported Activity Code
              </span>
              <span className="text-[10px] bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] text-emerald-700 dark:text-[#4ADE80] border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full">
                ERP Target
              </span>
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="font-mono text-sm font-bold bg-slate-100 dark:bg-[#1F1F24] border border-slate-300 dark:border-[#3F3F46] px-2 py-0.5 rounded">
                {parentActivity.code}
              </span>
              <span className="text-xs font-medium">{parentActivity.description}</span>
            </div>
          </div>

          <div className="p-3 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 rounded-xl text-xs flex items-start gap-2">
            <Sparkles size={15} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <p className="text-[11px] leading-relaxed text-blue-900 dark:text-blue-100">
              In the <strong>ERP Upload Sheet</strong>, all hours logged to this sub-activity will automatically roll up to{' '}
              <strong className="font-mono">{parentActivity.code}</strong>.
            </p>
          </div>

          {/* Code Input */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold">
                Sub-Activity Suffix <span className="text-red-500">*</span>
              </label>
              <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                <span>Separator:</span>
                {(['-', '/'] as const).map((sep) => (
                  <button
                    key={sep}
                    type="button"
                    onClick={() => setSeparator(sep)}
                    className={`px-2 py-0.5 rounded font-mono font-bold border cursor-pointer ${
                      separator === sep
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-[#18181B] border-slate-300 dark:border-[#3F3F46]'
                    }`}
                  >
                    {sep}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-stretch rounded-xl border border-slate-300 dark:border-[#3F3F46] overflow-hidden focus-within:ring-2 focus-within:ring-blue-500">
              <span className="px-3 py-2 bg-slate-100 dark:bg-[#18181B] border-r border-slate-300 dark:border-[#3F3F46] font-mono text-xs font-bold text-slate-600 dark:text-[#A1A1AA] select-none flex items-center whitespace-nowrap">
                {lockedPrefix}
              </span>
              <input
                type="text"
                required
                autoFocus
                value={suffix}
                onChange={(e) => setSuffix(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                placeholder="01"
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#121215] outline-none font-mono uppercase font-bold"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-1">
              Preview: <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{fullSubCode}</span>
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">
              Task Description <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. North Zone Foundation Excavation"
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#18181B] border border-slate-300 dark:border-[#3F3F46] rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Unit of Measurement (Optional)</label>
            <input
              type="text"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="e.g. m3, m2, hrs"
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#18181B] border border-slate-300 dark:border-[#3F3F46] rounded-xl focus:ring-2 focus:ring-blue-500 outline-none font-mono"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#27272A]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-[#3F3F46] hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl cursor-pointer disabled:opacity-50"
            >
              <Split size={14} />
              {isSubmitting ? 'Saving…' : 'Save Site Sub-Activity'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
