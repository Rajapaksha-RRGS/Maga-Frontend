/**
 * BusinessPartnerForm.tsx
 *
 * Clean Light SlidePanel form for creating and editing Business Partners.
 */
import { useState, useEffect, type FormEvent } from 'react';
import type {
  BusinessPartner,
  BusinessPartnerFormData,
} from '../services/businessPartnerService';
import { Trash2, CheckCircle2 } from 'lucide-react';
import Input from '../../../components/Input';
import Textarea from '../../../components/Textarea';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface Props {
  partner: BusinessPartner | null;
  onSave: (data: BusinessPartnerFormData) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onCancel: () => void;
  checkUniqueCode: (code: string, excludeId?: string) => boolean;
  suggestNextCode?: () => string;
}

export default function BusinessPartnerForm({
  partner,
  onSave,
  onDelete,
  onCancel,
  checkUniqueCode,
  suggestNextCode,
}: Props) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'pending_approval' | 'rejected'>('active');

  const [codeError, setCodeError] = useState('');
  const [nameError, setNameError] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (partner) {
      setCode(partner.code);
      setName(partner.name);
      setContactPerson(partner.contactPerson || '');
      setPhone(partner.phone || '');
      setEmail(partner.email || '');
      setAddress(partner.address || '');
      setStatus((partner.status as any) || 'active');
    } else {
      const nextCode = suggestNextCode ? suggestNextCode() : 'BP1004094';
      setCode(nextCode);
      setName('');
      setContactPerson('');
      setPhone('');
      setEmail('');
      setAddress('');
      setStatus('active');
    }
    setCodeError('');
    setNameError('');
    setSubmitError(null);
    setConfirmDelete(false);
  }, [partner, suggestNextCode]);

  const handleAutoGenerateCode = () => {
    if (suggestNextCode) {
      const generated = suggestNextCode();
      setCode(generated);
      setCodeError('');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    let valid = true;
    if (!name.trim()) {
      setNameError('Company name is required');
      valid = false;
    } else {
      setNameError('');
    }

    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) {
      setCodeError('Partner code is required (e.g. BP1004093)');
      valid = false;
    } else if (!/^BP1\d{6}$/.test(cleanCode)) {
      setCodeError('Code must follow BP1 format: 3 digits prefix (BP1) + 6 running numbers (e.g. BP1004093)');
      valid = false;
    } else if (!checkUniqueCode(cleanCode, partner?.id)) {
      setCodeError('This partner code is already in use');
      valid = false;
    } else {
      setCodeError('');
    }

    if (!valid) return;

    setIsSaving(true);
    try {
      await onSave({
        code: cleanCode,
        name: name.trim(),
        contactPerson: contactPerson.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        address: address.trim() || undefined,
        status,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save partner');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!partner || !onDelete) return;
    setIsSaving(true);
    setSubmitError(null);
    try {
      await onDelete(partner.id);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to delete partner');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={submitError} />

      <Input
        label="Partner Code"
        required
        type="text"
        value={code}
        onChange={(e) => {
          setCode(e.target.value.toUpperCase());
          setCodeError('');
        }}
        placeholder="e.g. BP1004093"
        className="font-mono uppercase font-semibold tracking-wide"
        maxLength={9}
        hint="Format: BP1 + 6 digits (e.g. BP1004093)"
        error={codeError}
        rightAdornment={
          !partner && suggestNextCode ? (
            <Button
              variant="outline"
              size="md"
              onClick={handleAutoGenerateCode}
              title="Auto-generate next code"
              className="whitespace-nowrap text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25"
            >
              Auto Next
            </Button>
          ) : undefined
        }
      />

      <Input
        label="Company Name"
        required
        type="text"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setNameError('');
        }}
        placeholder="e.g. Mäga Engineering (Pvt) Ltd"
        error={nameError}
      />

      <Input
        label="Contact Person / Representative"
        type="text"
        value={contactPerson}
        onChange={(e) => setContactPerson(e.target.value)}
        placeholder="e.g. Mr. Kamal Perera"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          label="Phone Number"
          type="text"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="font-mono"
          placeholder="+94 11 2808835"
        />
        <Input
          label="Email Address"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="info@company.lk"
        />
      </div>

      <Textarea
        label="Office / Site Address"
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        placeholder="e.g. 200, Nawala Road, Narahenpita, Colombo 05"
        rows={2}
      />

      {/* Status Toggle */}
      <div>
        <span className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1.5">Status</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStatus('active')}
            className={[
              'flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg text-xs font-medium border transition-colors cursor-pointer',
              status === 'active'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40 shadow-2xs font-semibold'
                : 'bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 border-slate-300 dark:border-obsidian-700 hover:bg-slate-50 dark:hover:bg-obsidian-800/70',
            ].join(' ')}
          >
            <CheckCircle2 size={14} className={status === 'active' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-zinc-400'} />
            Active
          </button>

          <button
            type="button"
            onClick={() => setStatus('inactive')}
            className={[
              'flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg text-xs font-medium border transition-colors cursor-pointer',
              status === 'inactive'
                ? 'bg-slate-100 dark:bg-obsidian-800 text-slate-900 dark:text-zinc-50 border-slate-400 shadow-2xs font-semibold'
                : 'bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 border-slate-300 dark:border-obsidian-700 hover:bg-slate-50 dark:hover:bg-obsidian-800/70',
            ].join(' ')}
          >
            Inactive
          </button>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700 mt-1">
        <div>
          {partner && onDelete && (
            !confirmDelete ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<Trash2 size={14} />}
                onClick={() => setConfirmDelete(true)}
                disabled={isSaving}
                className="text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15"
              >
                Delete
              </Button>
            ) : (
              <div className="flex items-center gap-1.5">
                <Button variant="danger" size="sm" onClick={handleDelete} isLoading={isSaving}>
                  Confirm Delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={isSaving}>
                  Cancel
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
            isLoading={isSaving}
            loadingText="Saving…"
          >
            {partner ? 'Save Changes' : 'Create Partner'}
          </Button>
        </div>
      </div>
    </form>
  );
}
