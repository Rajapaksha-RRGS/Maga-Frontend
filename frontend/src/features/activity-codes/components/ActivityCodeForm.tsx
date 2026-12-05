/**
 * ActivityCodeForm.tsx — Add/edit form for activity codes with uniqueness validation.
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
  onCancel: () => void;
  checkUnique: (code: string, excludeId?: string) => boolean;
}

export default function ActivityCodeForm({ activityCode, onSave, onDelete, onCancel, checkUnique }: Props) {
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (activityCode) {
      setCode(activityCode.code);
      setDescription(activityCode.description);
    } else {
      setCode('');
      setDescription('');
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
      await onSave({ code: code.trim().toUpperCase(), description: description.trim() });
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

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={error} />

      <Input
        id="ac-code"
        label="Code"
        required
        type="text"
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
        type="text"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Describe the activity"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
        <div>
          {activityCode && onDelete && (
            !confirmDelete ? (
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} disabled={isSaving} className="text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15">
                Delete
              </Button>
            ) : (
              <div className="flex items-center gap-1.5">
                <Button variant="danger" size="sm" onClick={handleDelete} isLoading={isSaving}>
                  Confirm Delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={isSaving}>
                  Keep
                </Button>
              </div>
            )
          )}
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
