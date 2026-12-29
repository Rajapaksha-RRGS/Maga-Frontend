/**
 * DirectSitePartnerRegisterModal.tsx — Next-Level Direct Site BP Registration
 *
 * Used both standalone on BusinessPartnersPage AND inline inside External Labor
 * registration (Single & Bulk) with zero context switching.
 *
 * Features:
 * - Saves immediately as 'active' (provisional BP-TMP-xxxx) — zero payroll lock
 * - Live debounced BR Number / Company Name duplicate detection with 1-click "Use Existing BP"
 * - Touch-friendly partner type chips
 * - Progressive disclosure for optional Email / City / Address fields
 * - Optional combined BR + Owner NIC PDF dossier upload
 */
import React, { useEffect, useState } from 'react';
import {
  Building2,
  X,
  Upload,
  FileCheck2,
  FileText,
  ExternalLink,
  CheckCircle2,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Users,
  Truck,
  Wrench,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import api, { getFileUrl } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import { cacheManager } from '../../../utils/cacheManager';
import {
  checkDuplicate,
  type BusinessPartner,
  type DuplicateBpMatch,
} from '../services/businessPartnerService';
import SlidePanel from '../../../components/SlidePanel';
import Input from '../../../components/Input';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface DirectSitePartnerRegisterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newPartner: BusinessPartner) => void;
  onSelectExisting?: (partner: BusinessPartner) => void;
  defaultType?: string;
  zIndexClass?: string;
}

const PARTNER_TYPES = [
  { key: 'subcontractor', label: 'Subcontractor', icon: Briefcase },
  { key: 'labour_supplier', label: 'Labour Supplier', icon: Users },
  { key: 'specialist', label: 'Specialist', icon: Wrench },
  { key: 'equipment_supplier', label: 'Equipment Hire', icon: Truck },
] as const;

export default function DirectSitePartnerRegisterModal({
  isOpen,
  onClose,
  onSuccess,
  onSelectExisting,
  defaultType = 'subcontractor',
}: DirectSitePartnerRegisterModalProps) {
  // Core Form State
  const [name, setName] = useState('');
  const [type, setType] = useState(defaultType);
  const [brNumber, setBrNumber] = useState('');
  const [nicNo, setNicNo] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');

  // Optional Details (Progressive Disclosure)
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');

  // Duplicate Detection State
  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateBpMatch[]>([]);
  const [isCheckingDup, setIsCheckingDup] = useState(false);

  // Dossier PDF Upload State
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentUrl, setDocumentUrl] = useState<string | null>(null);
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Debounced live duplicate check on BR Number / Legal Name
  useEffect(() => {
    if (!isOpen) return;
    const cleanBr = brNumber.trim();
    const cleanName = name.trim();
    if (!cleanBr && cleanName.length < 3) {
      setDuplicateMatches([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsCheckingDup(true);
      try {
        const matches = await checkDuplicate({ brNumber: cleanBr, name: cleanName });
        if (!cancelled) setDuplicateMatches(matches);
      } finally {
        if (!cancelled) setIsCheckingDup(false);
      }
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, brNumber, name]);

  if (!isOpen) return null;

  const resetForm = () => {
    setName('');
    setType(defaultType);
    setBrNumber('');
    setNicNo('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCity('');
    setShowMoreDetails(false);
    setDuplicateMatches([]);
    setDocumentFile(null);
    setDocumentUrl(null);
    setErrorMessage(null);
  };

  const handleClose = () => {
    if (isSubmitting) return;
    resetForm();
    onClose();
  };

  const handleUseExisting = (match: DuplicateBpMatch) => {
    const partner: BusinessPartner = {
      id: match.id,
      code: match.code,
      name: match.name,
      type: match.type || undefined,
      brNumber: match.brNumber || undefined,
      nicNo: match.nicNo || undefined,
      contactPerson: match.contactPerson || undefined,
      phone: match.phone || undefined,
      status: match.status || 'active',
    };
    toast.success(`Selected existing Business Partner: ${match.code} — ${match.name}`, {
      title: 'Existing Partner Used',
    });
    if (onSelectExisting) {
      onSelectExisting(partner);
    } else {
      onSuccess(partner);
    }
    resetForm();
    onClose();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf' && !file.type.startsWith('image/')) {
      setErrorMessage('Please upload a PDF or image scan containing the BR Certificate and Owner NIC.');
      return;
    }

    setDocumentFile(file);
    setIsUploadingDoc(true);
    setErrorMessage(null);

    try {
      const formData = new FormData();
      formData.append('document', file);
      const res = await api.post('/uploads/document', formData);
      setDocumentUrl(res.data.fileUrl || res.data.url);
    } catch (err: any) {
      setErrorMessage(err?.response?.data?.error || err?.message || 'Failed to upload document dossier');
      setDocumentFile(null);
    } finally {
      setIsUploadingDoc(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!name.trim()) {
      setErrorMessage('Company / Subcontractor Legal Name is required.');
      return;
    }
    if (!brNumber.trim()) {
      setErrorMessage('Business Registration (BR) Number is strictly required.');
      return;
    }
    if (!nicNo.trim()) {
      setErrorMessage('Owner / Principal NIC Number is strictly required.');
      return;
    }
    if (!contactPerson.trim() || !phone.trim()) {
      setErrorMessage('Contact Person and Phone Number are required.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await api.post('/business-partners', {
        name: name.trim(),
        type,
        brNumber: brNumber.trim().toUpperCase(),
        nicNo: nicNo.trim().toUpperCase(),
        contactPerson: contactPerson.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        address: address.trim() || undefined,
        city: city.trim() || undefined,
        documentUrl: documentUrl || undefined,
        status: 'active',
        isSiteWalkIn: true,
      });

      const created = res.data as BusinessPartner;
      cacheManager.invalidate('business-partners');
      toast.success(
        `${created.name} (${created.code}) is active immediately. Send to Head Office via Excel when ready.`,
        { title: 'Business Partner Registered' }
      );
      resetForm();
      onSuccess(created);
      onClose();
    } catch (err: any) {
      const existingPartner = err?.response?.data?.existingPartner;
      if (existingPartner && onSelectExisting) {
        setDuplicateMatches([{ ...existingPartner, matchReason: 'brNumber' }]);
      }
      const msg =
        err?.response?.data?.error ||
        err?.message ||
        'Failed to register subcontractor at site gate.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const exactBrMatch = duplicateMatches.find((m) => m.matchReason === 'brNumber');

  return (
    <SlidePanel
      open={isOpen}
      onClose={handleClose}
      title="Quick Register Business Partner"
      subtitle="Immediately active with a temporary BP-TMP code — ready for external labors & time cards."
      icon={<Building2 size={18} />}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-slate-900 dark:text-zinc-50">
        <FormErrorBanner message={errorMessage} />

        {/* Subtle Flow Pill */}
        <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200/80 dark:border-blue-500/25 flex items-center gap-2.5 text-[11px] text-blue-900 dark:text-blue-200">
          <Sparkles size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
          <span>
            No Super Admin wait — saved as <strong>Active</strong> with a temporary <code className="font-mono font-semibold">BP-TMP</code> code. Email details to Head Office anytime via <strong>Send to Head Office</strong>.
          </span>
        </div>

        {/* Partner Type Chips (Touch-friendly) */}
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
            Partner Category <span className="text-red-500">*</span>
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {PARTNER_TYPES.map(({ key, label, icon: Icon }) => {
              const active = type === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setType(key)}
                  className={[
                    'min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer',
                    active
                      ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-500 dark:border-blue-400 text-blue-900 dark:text-blue-200 font-semibold shadow-2xs'
                      : 'bg-slate-50 dark:bg-obsidian-850 border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-obsidian-600',
                  ].join(' ')}
                >
                  <Icon size={13} className={active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'} />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Legal Name */}
        <Input
          label="Company / Subcontractor Legal Name"
          required
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Kandy Earthmovers (Pvt) Ltd"
        />

        {/* BR & Owner NIC */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="relative">
            <Input
              label="Business Registration (BR) Number"
              required
              type="text"
              value={brNumber}
              onChange={(e) => setBrNumber(e.target.value.toUpperCase())}
              placeholder="e.g. PV-12345 or BR-88214"
              className="font-mono uppercase font-semibold"
            />
            {isCheckingDup && (
              <Loader2
                size={13}
                className="animate-spin text-blue-500 absolute right-3 top-[34px] pointer-events-none"
              />
            )}
          </div>

          <Input
            label="Owner / Principal NIC Number"
            required
            type="text"
            value={nicNo}
            onChange={(e) => setNicNo(e.target.value.toUpperCase())}
            placeholder="e.g. 198512345678 or 741230456V"
            className="font-mono uppercase font-semibold"
          />
        </div>

        {/* Live Corporate Master Duplicate Guard */}
        {duplicateMatches.length > 0 && (
          <div className="p-3.5 rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 space-y-2 animate-in fade-in duration-150">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-amber-900 dark:text-amber-200">
                {exactBrMatch
                  ? 'Exact BR Match Found in Corporate Master'
                  : 'Similar Partner(s) Found in Corporate Master'}
              </span>
              <span className="text-[10px] font-medium text-amber-800 dark:text-amber-300">
                Avoid duplicates
              </span>
            </div>
            <div className="space-y-1.5">
              {duplicateMatches.map((m) => (
                <div
                  key={m.id}
                  className="bg-white dark:bg-obsidian-900 border border-amber-200/80 dark:border-amber-500/25 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-slate-900 dark:text-zinc-50 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded text-[11px]">
                        {m.code}
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                        {m.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                      {m.brNumber ? `BR: ${m.brNumber}` : 'No BR'}
                      {m.contactPerson ? ` · ${m.contactPerson}` : ''}
                      {m.phone ? ` · ${m.phone}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUseExisting(m)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <span>Use Existing</span>
                    <ArrowRight size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Essential Contact Info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Contact Person / Site Rep"
            required
            type="text"
            value={contactPerson}
            onChange={(e) => setContactPerson(e.target.value)}
            placeholder="e.g. Sunil Weerasinghe"
          />

          <Input
            label="Phone Number"
            required
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. 077-1234567"
            className="font-mono"
          />
        </div>

        {/* Verification Dossier PDF (Optional — can also attach before HO dispatch) */}
        <div className="p-3.5 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-2xl space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
              <FileCheck2 size={15} className="text-blue-700 dark:text-blue-400" />
              <span>BR + Owner NIC Dossier (Optional PDF)</span>
            </span>
            <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              Can attach later before HO email
            </span>
          </div>

          <label className="flex items-center justify-center gap-2 p-3 border-2 border-dashed border-slate-300 dark:border-obsidian-700 hover:border-blue-400 rounded-xl hover:bg-blue-50/50 dark:hover:bg-blue-500/10 cursor-pointer transition-colors text-xs font-medium text-blue-800 dark:text-blue-300 bg-white dark:bg-obsidian-900">
            <Upload size={14} />
            <span>
              {isUploadingDoc
                ? 'Uploading dossier scan…'
                : documentFile
                  ? documentFile.name
                  : 'Select Scanned PDF or Image'}
            </span>
            <input
              type="file"
              accept=".pdf,application/pdf,image/*"
              onChange={handleFileChange}
              disabled={isUploadingDoc}
              className="hidden"
            />
          </label>

          {documentUrl && (
            <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 rounded-xl">
              <div className="flex items-center gap-1.5 truncate">
                <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate font-semibold">{documentFile?.name || 'Legal Dossier Attached'}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={getFileUrl(documentUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline font-semibold text-[11px] bg-blue-100/60 dark:bg-blue-500/20 px-2.5 py-1 rounded-md"
                >
                  <FileText size={12} />
                  <span>View</span>
                  <ExternalLink size={10} />
                </a>
                <button
                  type="button"
                  aria-label="Remove dossier"
                  onClick={() => {
                    setDocumentFile(null);
                    setDocumentUrl(null);
                  }}
                  className="text-slate-500 dark:text-zinc-400 hover:text-red-600 p-1 rounded-md hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Progressive Disclosure: Optional Address / Email / City */}
        <div className="border border-slate-200 dark:border-obsidian-700 rounded-2xl overflow-hidden bg-white dark:bg-obsidian-900">
          <button
            type="button"
            onClick={() => setShowMoreDetails((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-850 transition-colors cursor-pointer"
          >
            <span>More Details (Email, City, Address — Optional)</span>
            {showMoreDetails ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
          {showMoreDetails && (
            <div className="p-4 pt-2 border-t border-slate-200 dark:border-obsidian-700 space-y-3 bg-slate-50/40 dark:bg-obsidian-850/40">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Email Address"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="e.g. info@kandybuilders.lk"
                />
                <Input
                  label="City / Town"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g. Kandy, Colombo"
                />
              </div>
              <Input
                label="Office / Site Address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. No 23, Station Road, Kandy"
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
          <Button variant="outline" onClick={handleClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            icon={<Building2 size={15} />}
            disabled={isUploadingDoc || Boolean(exactBrMatch)}
            isLoading={isSubmitting}
            loadingText="Registering Partner…"
          >
            Register &amp; Activate BP
          </Button>
        </div>
      </form>
    </SlidePanel>
  );
}
