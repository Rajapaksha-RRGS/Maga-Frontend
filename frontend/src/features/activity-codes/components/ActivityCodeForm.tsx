/**
 * ActivityCodeForm.tsx — Edit/manage form for project activity codes with unit & status toggle.
 */
import { useState, useEffect, type FormEvent } from 'react';
import type { ActivityCode, ActivityCodeFormData } from '../services/activityCodeService';
import Input from '../../../components/Input';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface Props {
  activityCode?: ActivityCode | null;
  onSave: (data: ActivityCodeFormData) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onToggleStatus?: (id: string, status: 'active' | 'inactive') => Promise<void>;
  onCancel: () => void;
  checkUnique: (code: string, excludeId?: string) => boolean;
  allowCodeEdit?: boolean;
}

export default function ActivityCodeForm({
  activityCode,
  onSave,
  onDelete,
  onToggleStatus,
  onCancel,
  checkUnique,
  allowCodeEdit = false,
}: Props) {
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isSiteCustom = activityCode?.source === 'SITE_CUSTOM' || activityCode?.exportMode === 'ROLLUP_PARENT';
  const canEditCode = !activityCode || allowCodeEdit || isSiteCustom;

  useEffect(() => {
    if (activityCode) {
      setCode(activityCode.code);
      setDescription(activityCode.description);
      setUnit(activityCode.unit || '');
    } else {
      setCode('');
      setDescription('');
      setUnit('');
    }
    setError(null);
    setConfirmDelete(false);
  }, [activityCode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;

    if (!checkUnique(code.trim(), activityCode?.id)) {
      setError(`Code "${code.trim()}" is already in use.`);
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      await onSave({
        code: code.trim().toUpperCase(),
        description: description.trim(),
        unit: unit.trim() || null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!activityCode || !onDelete) return;
    setIsSaving(true);
    setError(null);
    try {
      await onDelete(activityCode.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async () => {
    if (!activityCode || !onToggleStatus) return;
    const next = activityCode.status === 'inactive' ? 'active' : 'inactive';
    setIsSaving(true);
    setError(null);
    try {
      await onToggleStatus(activityCode.id, next);
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={error} />

      {activityCode && (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] text-xs flex items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-slate-700 dark:text-zinc-200">Origin: </span>
            <span className="font-mono text-blue-700 dark:text-blue-400">
              {isSiteCustom
                ? `Site Sub (→ ERP ${activityCode.parentActivity?.code || 'Parent'})`
                : activityCode.source === 'MONITORING_EXCEL'
                ? 'Monitoring Excel (ERP: SELF)'
                : activityCode.source === 'SUPER_ADMIN'
                ? 'Super Admin Assigned (ERP: SELF)'
                : 'ERP Master (ERP: SELF)'}
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              activityCode.status === 'inactive'
                ? 'bg-slate-200 dark:bg-[#27272A] text-slate-600 dark:text-[#A1A1AA]'
                : 'bg-emerald-100 dark:bg-[rgba(34,197,94,0.12)] text-emerald-700 dark:text-[#4ADE80]'
            }`}
          >
            {activityCode.status === 'inactive' ? 'Inactive' : 'Active'}
          </span>
        </div>
      )}

      <Input
        id="ac-code"
        label="Code"
        required
        type="text"
        disabled={!canEditCode}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          if (error) setError(null);
        }}
        className="font-mono uppercase"
        placeholder="e.g. 00-00-20-10"
      />

      <Input
        id="ac-desc"
        label="Description"
        required
        type="text"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Describe the activity"
      />

      <Input
        id="ac-unit"
        label="Unit of Measure (Optional)"
        type="text"
        value={unit}
        onChange={(e) => setUnit(e.target.value)}
        className="font-mono"
        placeholder="e.g. m3, m2, hrs, Nos"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-[#27272A]">
        <div className="flex items-center gap-1.5">
          {activityCode && onToggleStatus && (
            <Button variant="outline" size="sm" onClick={handleToggle} disabled={isSaving}>
              {activityCode.status === 'inactive' ? 'Reactivate' : 'Deactivate'}
            </Button>
          )}
          {activityCode && onDelete &&
            (!confirmDelete ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDelete(true)}
                disabled={isSaving}
                className="text-red-700 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-red-500/15"
              >
                Delete
              </Button>
            ) : (
              <div className="flex items-center gap-1">
                <Button variant="danger" size="sm" onClick={handleDelete} isLoading={isSaving}>
                  Confirm
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={isSaving}>
                  Keep
                </Button>
              </div>
            ))}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" onClick={onCancel} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!code.trim()}
            isLoading={isSaving}
            loadingText="Saving…"
          >
            {activityCode ? 'Save changes' : 'Add activity code'}
          </Button>
        </div>
      </div>
    </form>
  );
}
