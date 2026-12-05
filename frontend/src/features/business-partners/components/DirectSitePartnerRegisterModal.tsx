/**
 * DirectSitePartnerRegisterModal.tsx — Site-Level Subcontractor Walk-In Registration
 *
 * Allows Site Admin / Clerks to register a walk-in subcontractor or labour supplier
 * directly from the Business Partners page at the project site gate.
 *
 * Generates provisional code (BP-TMP-xxxx), sets status to 'pending_approval',
 * and requires mandatory Business Registration (BR) number and combined PDF verification dossier.
 */
import React, { useState } from 'react';
import {
  Building2,
  X,
  Upload,
  FileCheck2,
  FileText,
  ExternalLink,
  CheckCircle2,
  Briefcase,
} from 'lucide-react';
import api, { getFileUrl } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import { cacheManager } from '../../../utils/cacheManager';
import type { BusinessPartner } from '../services/businessPartnerService';
import SlidePanel from '../../../components/SlidePanel';
import Input from '../../../components/Input';
import Select from '../../../components/Select';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface DirectSitePartnerRegisterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newPartner: BusinessPartner) => void;
}

export default function DirectSitePartnerRegisterModal({
  isOpen,
  onClose,
  onSuccess,
}: DirectSitePartnerRegisterModalProps) {
  // Form State
  const [name, setName] = useState('');
  const [type, setType] = useState('subcontractor');
  const [brNumber, setBrNumber] = useState('');
  const [nicNo, setNicNo] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');

  // Dossier PDF Upload State
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentUrl, setDocumentUrl] = useState<string | null>(null);
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const resetForm = () => {
    setName('');
    setType('subcontractor');
    setBrNumber('');
    setNicNo('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCity('');
    setDocumentFile(null);
    setDocumentUrl(null);
    setErrorMessage(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf') {
      setErrorMessage('Please upload a PDF document containing the BR Certificate and Owner NIC.');
      return;
    }

    setDocumentFile(file);
    setIsUploadingDoc(true);
    setErrorMessage(null);

    try {
      const formData = new FormData();
      formData.append('document', file);
      const res = await api.post('/uploads/document', formData);
      setDocumentUrl(res.data.url || res.data.fileUrl);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to upload document dossier');
      setDocumentFile(null);
    } finally {
      setIsUploadingDoc(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Validations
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
        status: 'pending_approval',
      });

      const created = res.data as BusinessPartner;
      cacheManager.invalidate('business-partners');
      toast.success(`${created.name} registered at site gate (Pending Approval).`, { title: 'Registered' });
      resetForm();
      onSuccess(created);
      onClose();
    } catch (err: any) {
      console.error('Failed to register subcontractor:', err);
      const msg = err.message || 'Failed to register subcontractor at site gate.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SlidePanel
      open={isOpen}
      onClose={onClose}
      title="Direct Site Subcontractor Registration"
      subtitle="Enroll a walk-in labour supplier or subcontractor entity at the project site gate."
      icon={<Building2 size={18} />}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <FormErrorBanner message={errorMessage} />

        {/* Subcontractor Entity Details */}
        <div className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              wrapperClassName="sm:col-span-2"
              label="Company / Subcontractor Legal Name"
              required
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sierra Construction / Kandy Earthmovers"
            />

            <Select
              label="Partner Type"
              required
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="subcontractor">Subcontractor</option>
              <option value="labour_supplier">Labour Supplier</option>
              <option value="specialist">Specialist Contractor</option>
              <option value="equipment_supplier">Equipment Supplier</option>
            </Select>
          </div>

          {/* Legal Identification: BR & Owner NIC */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Business Registration (BR) Number"
              required
              type="text"
              value={brNumber}
              onChange={(e) => setBrNumber(e.target.value.toUpperCase())}
              placeholder="e.g. PV-12345 or BR-88214"
              className="font-mono uppercase font-semibold"
            />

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

          {/* Verification Dossier (Single Combined PDF) */}
          <div className="p-4 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-1">
              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                <FileCheck2 size={15} className="text-blue-700 dark:text-blue-400" />
                <span>Legal Verification Dossier (Single Combined PDF)</span>
              </span>
              <span className="text-[11px] text-blue-800 dark:text-blue-300 font-medium bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-2 py-0.5 rounded-full">
                BR Certificate + Owner NIC
              </span>
            </div>

            <label className="flex items-center justify-center gap-2 p-3.5 border-2 border-dashed border-slate-300 dark:border-obsidian-700 hover:border-blue-400 rounded-xl hover:bg-blue-50/50 dark:hover:bg-blue-500/15 cursor-pointer transition-colors text-xs font-medium text-blue-800 dark:text-blue-300 bg-white dark:bg-obsidian-900">
              <Upload size={14} />
              <span>
                {isUploadingDoc
                  ? 'Uploading PDF dossier…'
                  : documentFile
                    ? documentFile.name
                    : 'Select Scanned PDF Dossier'}
              </span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleFileChange}
                disabled={isUploadingDoc}
                className="hidden"
              />
            </label>

            {documentUrl && (
              <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 rounded-xl mt-1">
                <div className="flex items-center gap-1.5 truncate">
                  <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate font-semibold">{documentFile?.name || 'Subcontractor Legal Dossier Attached'}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={getFileUrl(documentUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:text-blue-900 hover:underline font-semibold text-[11px] bg-blue-100/60 dark:bg-blue-500/20 px-2.5 py-1 rounded-md transition-colors"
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
                    className="text-slate-500 dark:text-zinc-400 hover:text-red-600 p-1 rounded-md hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors cursor-pointer"
                    title="Remove dossier"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Key Contact Information */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <Input
              label="Contact Person / Site Representative"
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
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Email Address (Optional)"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. info@sierra.lk"
            />

            <Input
              label="City / Town (Optional)"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Colombo, Kandy"
            />
          </div>

          <Input
            label="Office / Site Address (Optional)"
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="e.g. No 23, Station Road, Colombo"
          />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            icon={<Briefcase size={15} />}
            disabled={isUploadingDoc}
            isLoading={isSubmitting}
            loadingText="Enrolling Subcontractor…"
          >
            Enroll Subcontractor (Pending HO)
          </Button>
        </div>
      </form>
    </SlidePanel>
  );
}
