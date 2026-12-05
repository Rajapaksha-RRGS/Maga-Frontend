import { useState, useEffect } from 'react';
import type { User } from './user';
import Input from '../../../components/Input';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface UserFormData {
  name: string;
  role: string;
}

interface Props {
  user?: User | null;
  onSave: (data: UserFormData) => Promise<void>;
  onCancel: () => void;
  onDeactivate?: (id: number) => Promise<void>;
}

export default function UserForm({ user, onSave, onCancel, onDeactivate }: Props) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setRole(user.role);
    } else {
      setName('');
      setRole('');
    }
    setErrors({});
    setSubmitError(null);
  }, [user]);

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = 'Name is required';
    if (!role.trim()) newErrors.role = 'Role is required';
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setIsSaving(true);
    setErrors({});
    setSubmitError(null);
    try {
      await onSave({ name: name.trim(), role: role.trim() });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save user');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={submitError} />

      <Input
        id="user-name"
        label="Name"
        required
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. John"
        error={errors.name}
      />

      <Input
        id="user-role"
        label="Role"
        required
        type="text"
        value={role}
        onChange={(e) => setRole(e.target.value)}
        placeholder="e.g. Operator"
        error={errors.role}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
        <div>
          {user && onDeactivate && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onDeactivate(user.id)}
              disabled={isSaving}
            >
              Deactivate user
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" onClick={onCancel} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!name.trim() || !role.trim()}
            isLoading={isSaving}
            loadingText="Saving…"
          >
            {user ? 'Update user' : 'Create user'}
          </Button>
        </div>
      </div>
    </form>
  );
}
