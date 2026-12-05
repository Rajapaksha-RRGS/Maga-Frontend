/**
 * SupervisorForm.tsx — Add supervisor form with employee linking.
 */
import { useState, type FormEvent } from 'react';
import type { Employee } from '../../employees/services/employeeService';
import Input from '../../../components/Input';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface Props {
  employees: Employee[];
  onSave: (data: { fullName: string; username: string; linkedEmployeeId: string | null }) => Promise<void>;
  onCancel: () => void;
}

export default function SupervisorForm({ employees, onSave, onCancel }: Props) {
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [linkEmployee, setLinkEmployee] = useState(false);
  const [linkedEmployeeId, setLinkedEmployeeId] = useState('');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredEmployees = employees.filter((e) =>
    !employeeSearch || e.callingName.toLowerCase().includes(employeeSearch.toLowerCase())
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !username.trim()) return;
    setIsSaving(true);
    setError(null);
    try {
      await onSave({
        fullName: fullName.trim(),
        username: username.trim(),
        linkedEmployeeId: linkEmployee && linkedEmployeeId ? linkedEmployeeId : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create supervisor');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={error} />

      <Input
        id="sup-name"
        label="Full name"
        required
        type="text"
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        placeholder="Full name"
      />

      <Input
        id="sup-username"
        label="Username"
        required
        type="text"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder="Username"
        hint="A temporary password will be auto-generated and shown once after saving."
      />

      {/* Link to employee checkbox */}
      <label className="flex items-center gap-3 cursor-pointer min-h-[44px]">
        <input
          type="checkbox"
          checked={linkEmployee}
          onChange={(e) => setLinkEmployee(e.target.checked)}
          className="w-5 h-5 rounded border-slate-300 dark:border-obsidian-700 text-blue-700 dark:text-blue-400 accent-blue-700"
        />
        <span className="text-sm font-medium text-slate-800 dark:text-zinc-100">Link to an employee record</span>
      </label>

      {/* Employee picker */}
      {linkEmployee && (
        <div className="flex flex-col gap-2 pl-8">
          <Input
            type="text"
            value={employeeSearch}
            onChange={(e) => setEmployeeSearch(e.target.value)}
            placeholder="Search employees…"
            aria-label="Search employees to link"
          />
          <div className="max-h-40 overflow-y-auto border border-slate-300 dark:border-obsidian-700 rounded-lg divide-y divide-slate-100 dark:divide-obsidian-700">
            {filteredEmployees.map((emp) => (
              <button
                key={emp.id}
                type="button"
                onClick={() => {
                  setLinkedEmployeeId(emp.id);
                  setEmployeeSearch(emp.callingName);
                }}
                className={[
                  'w-full text-left px-3 py-2 text-sm transition-colors hover:bg-slate-50 dark:hover:bg-obsidian-800/70 focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer',
                  linkedEmployeeId === emp.id ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 font-medium' : 'text-slate-800 dark:text-zinc-100',
                ].join(' ')}
              >
                {emp.callingName} <span className="text-slate-500 dark:text-zinc-400">— {emp.tradeGroup}</span>
              </button>
            ))}
            {filteredEmployees.length === 0 && (
              <p className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">No employees found.</p>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
        <Button variant="outline" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={!fullName.trim() || !username.trim()}
          isLoading={isSaving}
          loadingText="Saving…"
        >
          Add supervisor
        </Button>
      </div>
    </form>
  );
}
