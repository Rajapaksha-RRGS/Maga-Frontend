/**
 * SABusinessPartnersPage.tsx — Super Admin: Global Business Partner Master
 *
 * Central Corporate Business Partner Directory (MF_G_BUSINESS_PARTNER).
 * Super Admin manages corporate subcontractors, labour suppliers, and service providers.
 * Directly provides "Add BP" creation (no ERP import flow).
 */
import { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Pencil,
  Trash2,
  Phone,
  Mail,
  User,
  Star,
  Users,
  Briefcase,
  AlertCircle,
  X,
  UploadCloud,
  MapPin,
  Clock,
  ShieldCheck,
  FileText,
  ExternalLink,
  Check,
  Lock,
  Upload,
} from 'lucide-react';
import api from '../../config/api';
import { toast } from '../../context/ToastContext';
import SACsvImportModal from '../../components/SACsvImportModal';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import ConfirmDialog from '../../components/ConfirmDialog';
import FormErrorBanner from '../../components/FormErrorBanner';

const BP_SAMPLE_HEADERS = [
  'code',
  'name',
  'type',
  'nicNo',
  'address',
  'city',
  'country',
  'contactPerson',
  'phone',
  'email',
  'rating',
];
const BP_SAMPLE_DATA = [
  {
    code: 'BP1001201',
    name: 'Sierra Construction (Pvt) Ltd',
    type: 'subcontractor',
    nicNo: 'PV-10928',
    address: 'No 23, Station Road',
    city: 'Colombo',
    country: 'Sri Lanka',
    contactPerson: 'Sunil Weerasinghe',
    phone: '011-2808835',
    email: 'info@sierra.lk',
    rating: 'A',
  },
  {
    code: 'BP1020469',
    name: 'Vanitha S Manpower Supply',
    type: 'labour_supplier',
    nicNo: '198425601234',
    address: 'Kandy Road, Kiribathgoda',
    city: 'Gampaha',
    country: 'Sri Lanka',
    contactPerson: 'Vanitha S',
    phone: '077-5767921',
    email: 'vanitha@mail.com',
    rating: 'B',
  },
  {
    code: 'BP1016329',
    name: 'Komatsu Plant & Machinery Hire',
    type: 'equipment_supplier',
    nicNo: '',
    address: 'Industrial Zone',
    city: 'Kurunegala',
    country: 'Sri Lanka',
    contactPerson: 'Arumugam Pillai',
    phone: '077-4557850',
    email: '',
    rating: 'A',
  },
  {
    code: 'BP1009988',
    name: 'Lanka Piling Services',
    type: '', // Optional - can be left blank
    nicNo: 'PV-99011',
    address: 'High Level Road',
    city: 'Nugegoda',
    country: 'Sri Lanka',
    contactPerson: 'D. M. Perera',
    phone: '071-2345678',
    email: 'contact@lankapiling.lk',
    rating: 'A',
  },
];
const BP_REQUIRED_FIELDS = ['code', 'name'];

interface CorporateBusinessPartnerItem {
  id: string;
  code: string;
  name: string;
  type?: string | null;
  nicNo?: string | null;
  businessEntityIdentifier?: string | null;
  brNumber?: string | null;
  documentUrl?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  rating?: string | null;
  status: string;
  createdAt: string;
  _count?: {
    corporateEmployees: number;
  };
}

export default function SABusinessPartnersPage() {
  const [activeTab, setActiveTab] = useState<'partners' | 'pending'>('partners');
  const [partners, setPartners] = useState<CorporateBusinessPartnerItem[]>([]);
  const [pendingPartners, setPendingPartners] = useState<CorporateBusinessPartnerItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingPending, setIsLoadingPending] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [error, setError] = useState<string | null>(null);

  // Approval Modal State
  const [approvalPartnerTarget, setApprovalPartnerTarget] = useState<CorporateBusinessPartnerItem | null>(null);
  const [suggestedBpCode, setSuggestedBpCode] = useState('');
  const [isApprovingPartner, setIsApprovingPartner] = useState(false);
  const [approvalPartnerError, setApprovalPartnerError] = useState('');

  // Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<CorporateBusinessPartnerItem | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [rejectingPartner, setRejectingPartner] = useState<CorporateBusinessPartnerItem | null>(null);
  const [deletingPartner, setDeletingPartner] = useState<CorporateBusinessPartnerItem | null>(null);
  const [isActionLoading, setIsActionLoading] = useState(false);

  // Form Fields
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formType, setFormType] = useState(''); // Optional!
  const [formNicNo, setFormNicNo] = useState('');
  const [formBrNumber, setFormBrNumber] = useState('');
  const [formDocumentUrl, setFormDocumentUrl] = useState('');
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);
  const [formAddress, setFormAddress] = useState('');
  const [formCity, setFormCity] = useState('');
  const [formCountry, setFormCountry] = useState('Sri Lanka');
  const [formContactPerson, setFormContactPerson] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRating, setFormRating] = useState('');

  const fetchPartners = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [res, pendRes] = await Promise.all([
        api.get('/corporate/business-partners'),
        api.get('/corporate/business-partners/pending'),
      ]);
      setPartners(res.data?.items ?? []);
      setPendingPartners(pendRes.data?.items ?? []);
    } catch {
      setError('Failed to fetch corporate business partners.');
    } finally {
      setIsLoading(false);
    }
  };

  const fetchPendingPartners = async () => {
    setIsLoadingPending(true);
    try {
      const res = await api.get('/corporate/business-partners/pending');
      setPendingPartners(res.data?.items ?? []);
    } catch (e) {
      console.error('Failed to load pending business partners:', e);
    } finally {
      setIsLoadingPending(false);
    }
  };

  useEffect(() => {
    fetchPartners();
  }, []);

  // Filtered partners
  const filtered = useMemo(() => {
    return partners.filter((bp) => {
      const q = search.toLowerCase().trim();
      const matchSearch =
        !q ||
        bp.code.toLowerCase().includes(q) ||
        bp.name.toLowerCase().includes(q) ||
        (bp.nicNo && bp.nicNo.toLowerCase().includes(q)) ||
        (bp.businessEntityIdentifier && bp.businessEntityIdentifier.toLowerCase().includes(q)) ||
        (bp.city && bp.city.toLowerCase().includes(q)) ||
        (bp.contactPerson && bp.contactPerson.toLowerCase().includes(q)) ||
        (bp.phone && bp.phone.includes(q)) ||
        (bp.email && bp.email.toLowerCase().includes(q));

      const matchStatus = statusFilter === 'all' || bp.status === statusFilter;
      const matchType =
        typeFilter === 'all' ||
        (bp.type ? bp.type.toLowerCase() === typeFilter.toLowerCase() : typeFilter === 'unspecified');

      return matchSearch && matchStatus && matchType;
    });
  }, [partners, search, statusFilter, typeFilter]);

  // Aggregate stats
  const totalCount = partners.length;
  const activeCount = partners.filter((p) => p.status === 'active').length;
  const totalEmployeesAttached = partners.reduce(
    (acc, p) => acc + (p._count?.corporateEmployees || 0),
    0,
  );
  const subcontractorCount = partners.filter(
    (p) => !p.type || p.type.toLowerCase().includes('subcontractor'),
  ).length;

  const openAddModal = () => {
    setEditingPartner(null);
    setFormCode('');
    setFormName('');
    setFormType('');
    setFormNicNo('');
    setFormBrNumber('');
    setFormDocumentUrl('');
    setFormAddress('');
    setFormCity('');
    setFormCountry('Sri Lanka');
    setFormContactPerson('');
    setFormPhone('');
    setFormEmail('');
    setFormRating('');
    setFormError('');
    setIsAddModalOpen(true);
  };

  const openEditModal = (bp: CorporateBusinessPartnerItem) => {
    setEditingPartner(bp);
    setFormCode(bp.code);
    setFormName(bp.name);
    setFormType(bp.type || '');
    setFormNicNo(bp.nicNo || bp.businessEntityIdentifier || '');
    setFormBrNumber(bp.brNumber || '');
    setFormDocumentUrl(bp.documentUrl || '');
    setFormAddress(bp.address || '');
    setFormCity(bp.city || '');
    setFormCountry(bp.country || 'Sri Lanka');
    setFormContactPerson(bp.contactPerson || '');
    setFormPhone(bp.phone || '');
    setFormEmail(bp.email || '');
    setFormRating(bp.rating || '');
    setFormError('');
    setIsAddModalOpen(true);
  };

  const openApprovePartnerModal = (bp: CorporateBusinessPartnerItem) => {
    setApprovalPartnerTarget(bp);
    setApprovalPartnerError('');
    if (bp.code.startsWith('BP-TMP')) {
      const matching = partners
        .filter((p) => p.code.startsWith('BP1'))
        .map((p) => parseInt(p.code.replace(/[^0-9]/g, ''), 10))
        .filter((n) => !isNaN(n));
      const nextNum = matching.length > 0 ? Math.max(...matching) + 1 : 1001001;
      setSuggestedBpCode(`BP${nextNum}`);
    } else {
      setSuggestedBpCode(bp.code);
    }
  };

  const handleApprovePartner = async () => {
    if (!approvalPartnerTarget) return;
    setIsApprovingPartner(true);
    setApprovalPartnerError('');
    try {
      await api.post(`/corporate/business-partners/${approvalPartnerTarget.id}/approve`, {
        officialCode: suggestedBpCode.trim() || undefined,
      });
      toast.success(`Business partner ${approvalPartnerTarget.name} approved.`, { title: 'Approved' });
      setApprovalPartnerTarget(null);
      await fetchPartners();
    } catch (err: any) {
      const msg = err.response?.data?.error || 'Failed to approve business partner';
      setApprovalPartnerError(msg);
      toast.error(msg);
    } finally {
      setIsApprovingPartner(false);
    }
  };

  const handleRejectPartner = (bp: CorporateBusinessPartnerItem) => {
    setRejectingPartner(bp);
    setError(null);
  };

  const handleConfirmRejectPartner = async (reason?: string) => {
    if (!rejectingPartner || !reason) return;
    setIsActionLoading(true);
    setError(null);
    try {
      await api.post(`/corporate/business-partners/${rejectingPartner.id}/reject`, { reason });
      toast.info(`Business partner ${rejectingPartner.name} rejected.`, { title: 'Rejected' });
      setRejectingPartner(null);
      await fetchPartners();
    } catch (err: any) {
      const msg = err.response?.data?.error || 'Failed to reject business partner';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf') {
      setFormError('Only PDF document files are supported for registration dossier.');
      return;
    }
    setIsUploadingDoc(true);
    setFormError('');
    try {
      const formData = new FormData();
      formData.append('document', file);
      const res = await api.post('/uploads/document', formData);
      if (res.data?.url) {
        setFormDocumentUrl(res.data.url);
      }
    } catch (err: any) {
      setFormError(err.message || 'Failed to upload document file');
    } finally {
      setIsUploadingDoc(false);
    }
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCode.trim() || !formName.trim()) {
      setFormError('Partner Code and Company Name are required.');
      return;
    }

    setIsSubmitting(true);
    setFormError('');

    try {
      const payload = {
        name: formName.trim(),
        type: formType.trim() || undefined,
        nicNo: formNicNo.trim() || undefined,
        businessEntityIdentifier: formNicNo.trim() || undefined,
        brNumber: formBrNumber.trim() || undefined,
        documentUrl: formDocumentUrl.trim() || undefined,
        address: formAddress.trim() || undefined,
        city: formCity.trim() || undefined,
        country: formCountry.trim() || 'Sri Lanka',
        contactPerson: formContactPerson.trim() || undefined,
        phone: formPhone.trim() || undefined,
        email: formEmail.trim() || undefined,
        rating: formRating.trim() || undefined,
      };

      if (editingPartner) {
        // Update
        const res = await api.put(`/corporate/business-partners/${editingPartner.id}`, payload);
        if (res.data?.businessPartner) {
          setPartners((prev) =>
            prev.map((p) =>
              p.id === editingPartner.id
                ? { ...p, ...res.data.businessPartner }
                : p,
            ),
          );
        }
        toast.success(`Business partner ${formName.trim()} updated.`, { title: 'Updated' });
      } else {
        // Create
        const res = await api.post('/corporate/business-partners', {
          code: formCode.trim().toUpperCase(),
          ...payload,
        });
        if (res.data?.businessPartner) {
          setPartners((prev) => [
            { ...res.data.businessPartner, _count: { corporateEmployees: 0 } },
            ...prev,
          ]);
        }
        toast.success(`Business partner ${formName.trim()} created.`, { title: 'Saved' });
      }
      setIsAddModalOpen(false);
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Operation failed';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (bp: CorporateBusinessPartnerItem) => {
    const newStatus = bp.status === 'active' ? 'inactive' : 'active';
    setError(null);
    try {
      await api.put(`/corporate/business-partners/${bp.id}`, { status: newStatus });
      setPartners((prev) =>
        prev.map((p) => (p.id === bp.id ? { ...p, status: newStatus } : p)),
      );
      toast.info(`${bp.name} marked ${newStatus}.`, { title: 'Status Updated' });
    } catch (err: any) {
      const msg = err.response?.data?.error || 'Failed to update partner status';
      setError(msg);
      toast.error(msg);
    }
  };

  const handleDeletePartner = (bp: CorporateBusinessPartnerItem) => {
    setDeletingPartner(bp);
    setError(null);
  };

  const handleConfirmDeletePartner = async () => {
    if (!deletingPartner) return;
    setIsActionLoading(true);
    setError(null);
    try {
      await api.delete(`/corporate/business-partners/${deletingPartner.id}`);
      setPartners((prev) => prev.filter((p) => p.id !== deletingPartner.id));
      toast.success(`Business partner ${deletingPartner.name} deleted.`, { title: 'Deleted' });
      setDeletingPartner(null);
    } catch (err: any) {
      const msg = err.response?.data?.error || 'Failed to delete partner';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Corporate Business Partners"
        subtitle="Head Office Global Directory — Manage corporate subcontractors & suppliers"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Business Partners' }]}
        actions={
          <>
            <Button
              id="sa-bp-import-csv-btn"
              variant="royal-outline"
              icon={<UploadCloud size={15} className="text-[#C9A84C]" />}
              onClick={() => setIsCsvModalOpen(true)}
            >
              Import CSV
            </Button>
            <Button
              id="sa-add-bp-btn"
              variant="royal"
              icon={<Plus size={15} />}
              onClick={openAddModal}
            >
              Add BP
            </Button>
          </>
        }
      />

      {/* ── Error Banner ──────────────────────────────────────────────── */}
      <FormErrorBanner message={error} />

      {/* ── Metric KPI Cards ──────────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-violet-100 dark:border-obsidian-700 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-500/10 text-[#1A0A2E] flex items-center justify-center shrink-0">
            <Building2 size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-800 dark:text-zinc-100 tabular-nums">
              {isLoading ? '—' : totalCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Total Partners</div>
          </div>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-emerald-100 dark:border-emerald-500/25 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {isLoading ? '—' : activeCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Active Partners</div>
          </div>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-blue-100 dark:border-blue-500/25 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Briefcase size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
              {isLoading ? '—' : subcontractorCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Subcontractors</div>
          </div>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-amber-100 dark:border-amber-500/30 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Users size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {isLoading ? '—' : totalEmployeesAttached}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Attached Workforce</div>
          </div>
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="flex items-center gap-2 border-b border-violet-100 dark:border-obsidian-700 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('partners')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === 'partners'
              ? 'bg-[#1A0A2E] text-white shadow-xs'
              : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-violet-50 dark:hover:bg-violet-500/15'
          }`}
        >
          <Building2 size={14} />
          <span>Corporate Directory ({partners.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('pending');
            fetchPendingPartners();
          }}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer relative ${
            activeTab === 'pending'
              ? 'bg-amber-600 text-white shadow-xs'
              : 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-200 dark:border-amber-500/30'
          }`}
        >
          <Clock size={14} />
          <span>Pending Subcontractor</span>
         
        </button>
      </div>

      {activeTab === 'pending' ? (
        /* ── Pending Subcontractor Approvals Tab View ──────────────── */
        <div className="flex flex-col gap-4">
          {/* <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 flex items-start gap-3">
            <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={18} />
            <div className="text-xs text-amber-900">
              <span className="font-semibold">Subcontractor Business Partner Approval Required: </span>
              Subcontractors registered at project sites operate under provisional codes (<code>BP-TMP-xxxx</code>).
              Their associated workforce can record daily gate attendance, but <strong>subcontractor payroll billing & worker wage disbursement remain strictly locked</strong> until Head Office Super Admin reviews their Business Registration (BR) number, Owner NIC, and Scanned Document Dossier, and assigns an official permanent code (e.g. <code>BP102xxxx</code>).
            </div>
          </div> */}

          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col">
            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-320px)] min-h-[380px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-violet-50/95 dark:bg-violet-500/10 backdrop-blur-xs z-10">
                  <tr className="border-b border-violet-100 dark:border-obsidian-700 bg-violet-50/90 dark:bg-violet-500/10">
                    <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Provisional Code</th>
                    <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Company / Partner Name</th>
                    <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">BR Number</th>
                    <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Owner NIC / ID</th>
                    <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Contact Person & Phone</th>
                    <th className="px-4 py-3 text-center font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Dossier (BR + NIC)</th>
                    <th className="px-4 py-3 text-center font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Payroll Status</th>
                    <th className="px-4 py-3 text-right font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-50">
                  {isLoadingPending ? (
                    [...Array(4)].map((_, i) => (
                      <tr key={i} className="animate-pulse">
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-36" /></td>
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-24" /></td>
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-24" /></td>
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-32" /></td>
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                        <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                        <td className="px-4 py-3" />
                      </tr>
                    ))
                  ) : pendingPartners.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-sm text-slate-400 dark:text-zinc-400">
                        <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2 opacity-80" />
                        No pending subcontractor approvals. All registered business partners are verified.
                      </td>
                    </tr>
                  ) : (
                    pendingPartners.map((bp) => {
                      const docUrl = bp.documentUrl
                        ? (bp.documentUrl.startsWith('http') ? bp.documentUrl : `${import.meta.env.VITE_API_URL?.replace(/\/api\/?$/, '') || 'http://localhost:5000'}${bp.documentUrl.startsWith('/') ? '' : '/'}${bp.documentUrl}`)
                        : null;
                      return (
                        <tr key={bp.id} className="hover:bg-amber-50/40 dark:hover:bg-amber-500/15 transition-colors">
                          <td className="px-4 py-3">
                            <span className="font-mono font-bold text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded">
                              {bp.code}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-800 dark:text-zinc-100 text-xs">{bp.name}</div>
                            {bp.city && <div className="text-[10px] text-slate-400 dark:text-zinc-400 mt-0.5">{bp.city}, {bp.country || 'Sri Lanka'}</div>}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 dark:text-zinc-200">
                            {bp.brNumber ? (
                              <span className="bg-slate-100 dark:bg-obsidian-800 text-slate-800 dark:text-zinc-100 px-1.5 py-0.5 rounded font-semibold text-[11px] border border-slate-200 dark:border-obsidian-700">
                                {bp.brNumber}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-zinc-400 italic">Not specified</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 dark:text-zinc-200">
                            {bp.nicNo || bp.businessEntityIdentifier || '—'}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-zinc-300">
                            <div className="font-medium">{bp.contactPerson || '—'}</div>
                            {bp.phone && <div className="text-[10px] text-slate-400 dark:text-zinc-400">{bp.phone}</div>}
                          </td>
                          <td className="px-4 py-3 text-center">
                            {docUrl ? (
                              <a
                                href={docUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 px-2.5 py-1 rounded-lg transition-colors"
                              >
                                <FileText size={12} className="text-rose-600 dark:text-rose-400" />
                                <span>PDF Dossier</span>
                                <ExternalLink size={10} className="text-rose-400" />
                              </a>
                            ) : (
                              <span className="text-[11px] text-slate-400 dark:text-zinc-400 italic">No PDF file</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full">
                              <Lock size={10} className="text-amber-600 dark:text-amber-400" /> Billing Held
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openApprovePartnerModal(bp)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                              >
                                <ShieldCheck size={12} />
                                <span>Review & Approve</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRejectPartner(bp)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400 hover:text-red-800 bg-red-50 dark:bg-red-500/10 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/30 px-2 py-1 rounded-lg transition-colors cursor-pointer"
                              >
                                <XCircle size={12} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* ── Active Corporate Directory Tab ────────────────────────── */
        <>
          {/* ── Filter & Search Bar ───────────────────────────────────────── */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none"
              />
              <input
                type="text"
                aria-label="Search corporate business partners"
                placeholder="Search by code, company, contact person, phone…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent placeholder:text-slate-400"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Status Filter */}
              <div className="flex items-center bg-slate-100 dark:bg-obsidian-800 p-1 rounded-lg border border-slate-200 dark:border-obsidian-700 text-xs">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-3 min-h-[34px] rounded-md font-medium transition-colors cursor-pointer ${
                    statusFilter === 'all'
                      ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-xs'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('active')}
                  className={`px-3 min-h-[34px] rounded-md font-medium transition-colors cursor-pointer ${
                    statusFilter === 'active'
                      ? 'bg-white dark:bg-obsidian-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50'
                  }`}
                >
                  Active
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('inactive')}
                  className={`px-3 min-h-[34px] rounded-md font-medium transition-colors cursor-pointer ${
                    statusFilter === 'inactive'
                      ? 'bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 shadow-xs'
                      : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50'
                  }`}
                >
                  Inactive
                </button>
              </div>

              {/* Type Filter */}
              <Select
                aria-label="Filter by partner type"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
              >
                <option value="all">All Types</option>
                <option value="subcontractor">Subcontractor</option>
                <option value="labour_supplier">Labour Supplier</option>
                <option value="equipment_supplier">Equipment Supplier</option>
                <option value="specialist">Specialist Contractor</option>
                <option value="unspecified">Unspecified / Blank</option>
              </Select>
            </div>
          </div>

          {/* ── Business Partner Data Table ───────────────────────────────── */}
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col">
            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-340px)] min-h-[380px]">
              <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-violet-50/95 dark:bg-violet-500/10 backdrop-blur-xs z-10">
              <tr className="border-b border-violet-100 dark:border-obsidian-700 bg-violet-50/90 dark:bg-violet-500/10">
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  BP Code
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Partner / Company Name
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Type
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Contact Person & Phone
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Workforce
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Rating
                </th>
                <th className="px-4 py-3 text-center font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Status
                </th>
                <th className="px-4 py-3 text-right font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-50">
              {isLoading ? (
                [...Array(6)].map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-40" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-24" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-32" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16 mx-auto" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-12 ml-auto" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-400 dark:text-zinc-400">
                    <Building2 size={32} className="mx-auto text-slate-300 dark:text-zinc-600 mb-2" />
                    <p className="font-medium text-slate-600 dark:text-zinc-300">No Business Partners Found</p>
                    <p className="text-[11px] text-slate-400 dark:text-zinc-400 mt-0.5">
                      {search
                        ? 'Try clearing your search query'
                        : 'Click "Add BP" above to register your first corporate business partner.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map((bp) => (
                  <tr key={bp.id} className="hover:bg-violet-50/30 dark:hover:bg-violet-500/15 transition-colors">
                    {/* Code */}
                    <td className="px-4 py-3 font-mono font-bold text-violet-700 dark:text-violet-400">
                      <span className="bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded">
                        {bp.code}
                      </span>
                    </td>

                    {/* Name */}
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800 dark:text-zinc-100">{bp.name}</div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                        
                        {bp.documentUrl && (
                          <a
                            href={
                              bp.documentUrl.startsWith('http')
                                ? bp.documentUrl
                                : `${import.meta.env.VITE_API_URL?.replace(/\/api\/?$/, '') || 'http://localhost:5000'}${
                                    bp.documentUrl.startsWith('/') ? '' : '/'
                                  }${bp.documentUrl}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-1.5 py-0.2 rounded hover:bg-rose-100 dark:hover:bg-rose-500/25"
                            title="View Scanned Dossier (BR / Owner NIC)"
                          >
                            <FileText size={10} />
                            <span>PDF</span>
                            <ExternalLink size={8} />
                          </a>
                        )}
                      </div>
                      {bp.email && (
                        <div className="text-[11px] text-slate-400 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                          <Mail size={11} /> {bp.email}
                        </div>
                      )}
                    </td>

                    {/* Type (Optional) */}
                    <td className="px-4 py-3">
                      {bp.type ? (
                        <span className="inline-flex items-center text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-2 py-0.5 rounded-full capitalize">
                          {bp.type.replace(/_/g, ' ')}
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-zinc-400 italic text-[11px]">Optional</span>
                      )}
                    </td>

                    {/* Contact Person */}
                    <td className="px-4 py-3">
                      {bp.contactPerson ? (
                        <div className="font-medium text-slate-700 dark:text-zinc-200 flex items-center gap-1">
                          <User size={11} className="text-slate-400 dark:text-zinc-400" />
                          {bp.contactPerson}
                        </div>
                      ) : (
                        <div className="text-slate-400 dark:text-zinc-400">—</div>
                      )}
                      {bp.phone && (
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5 font-mono">
                          <Phone size={10} className="text-slate-400 dark:text-zinc-400" />
                          {bp.phone}
                        </div>
                      )}
                      {(bp.city || bp.address) && (
                        <div
                          className="text-[10px] text-slate-400 dark:text-zinc-400 flex items-center gap-1 mt-0.5 truncate max-w-[200px]"
                          title={[bp.address, bp.city, bp.country].filter(Boolean).join(', ')}
                        >
                          <MapPin size={10} className="text-[#C9A84C] shrink-0" />
                          <span>{[bp.city, bp.country].filter(Boolean).join(', ') || bp.address}</span>
                        </div>
                      )}
                    </td>

                    {/* Workforce Count */}
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-zinc-200 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 px-2 py-0.5 rounded">
                        <Users size={11} className="text-slate-400 dark:text-zinc-400" />
                        {bp._count?.corporateEmployees ?? 0}
                      </span>
                    </td>

                    {/* Rating */}
                    <td className="px-4 py-3">
                      {bp.rating ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded">
                          <Star size={11} className="fill-amber-400 text-amber-400" />
                          {bp.rating}
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-zinc-400 text-[11px]">Standard</span>
                      )}
                    </td>

                    {/* Status Toggle */}
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(bp)}
                        title="Click to toggle status"
                        className="cursor-pointer"
                      >
                        {bp.status === 'active' ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition-colors">
                            <CheckCircle2 size={10} /> Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 px-2 py-0.5 rounded-full hover:bg-slate-200 dark:hover:bg-obsidian-700 transition-colors">
                            <XCircle size={10} /> Inactive
                          </span>
                        )}
                      </button>
                    </td>

                    {/* Actions */}
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(bp)}
                          title="Edit Partner"
                          className="p-1 rounded text-slate-400 dark:text-zinc-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-violet-500/15 transition-colors cursor-pointer"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePartner(bp)}
                          title="Delete Partner"
                          className="p-1 rounded text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!isLoading && filtered.length > 0 && (
          <div className="px-4 py-2.5 border-t border-violet-50 dark:border-obsidian-700 bg-violet-50/30 dark:bg-violet-500/10 shrink-0">
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              {filtered.length} business partner{filtered.length !== 1 ? 's' : ''} in directory
            </p>
          </div>
        )}
      </div>
    </>
  )}

  {/* ── Super Admin Partner Approval Modal ──────────────────────── */}
  {approvalPartnerTarget && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200 sa-modal"
    >
      <div
        className="bg-white dark:bg-obsidian-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-violet-100 dark:border-obsidian-700 max-h-[90vh] overflow-y-auto text-slate-900 dark:text-zinc-50"
      >
        <div className="flex items-center gap-2 mb-1">
          <ShieldCheck className="text-emerald-600 dark:text-emerald-400" size={20} />
          <h2 className="text-base font-bold text-slate-900 dark:text-zinc-50">Approve Business Partner & Issue Official Code</h2>
        </div>
        <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4">
          Verify legal Business Registration (BR) and Owner NIC dossier, and assign an official permanent code (BP102xxxx series).
        </p>

        {approvalPartnerError && (
          <div className="mb-4 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 p-2.5 rounded-lg border border-red-200 dark:border-red-500/30">
            {approvalPartnerError}
          </div>
        )}

        {/* Subcontractor Summary Card */}
        <div className="bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl p-3 mb-4 space-y-2 text-xs">
          <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-obsidian-700">
            <div>
              <span className="text-slate-400 dark:text-zinc-400 text-[10px] uppercase font-semibold">Provisional Code</span>
              <div className="font-mono font-bold text-amber-800 dark:text-amber-300">{approvalPartnerTarget.code}</div>
            </div>
            <div className="text-right">
              <span className="text-slate-400 dark:text-zinc-400 text-[10px] uppercase font-semibold">Status</span>
              <div className="font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded text-[11px]">
                Pending Approval
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <span className="text-slate-400 dark:text-zinc-400 text-[10px]">Company / Entity Name</span>
              <div className="font-semibold text-slate-800 dark:text-zinc-100">{approvalPartnerTarget.name}</div>
            </div>
            <div>
              <span className="text-slate-400 dark:text-zinc-400 text-[10px]">BR Number</span>
              <div className="font-mono font-bold text-slate-800 dark:text-zinc-100">{approvalPartnerTarget.brNumber || 'Not provided'}</div>
            </div>
            <div>
              <span className="text-slate-400 dark:text-zinc-400 text-[10px]">Owner NIC / Identifier</span>
              <div className="font-mono text-slate-800 dark:text-zinc-100">{approvalPartnerTarget.nicNo || approvalPartnerTarget.businessEntityIdentifier || 'Not provided'}</div>
            </div>
            <div>
              <span className="text-slate-400 dark:text-zinc-400 text-[10px]">Contact Person</span>
              <div className="font-medium text-slate-700 dark:text-zinc-200">{approvalPartnerTarget.contactPerson || '—'} ({approvalPartnerTarget.phone || 'No phone'})</div>
            </div>
          </div>

          {/* PDF Scanned Document View Button */}
          {approvalPartnerTarget.documentUrl ? (
            <div className="mt-2 pt-2 border-t border-slate-200 dark:border-obsidian-700 flex items-center justify-between">
              <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium">Scanned Partner Dossier (BR + Owner NIC):</span>
              <a
                href={
                  approvalPartnerTarget.documentUrl.startsWith('http')
                    ? approvalPartnerTarget.documentUrl
                    : `${import.meta.env.VITE_API_URL?.replace(/\/api\/?$/, '') || 'http://localhost:5000'}${
                        approvalPartnerTarget.documentUrl.startsWith('/') ? '' : '/'
                      }${approvalPartnerTarget.documentUrl}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 px-3 py-1 rounded-lg transition-colors"
              >
                <FileText size={13} className="text-rose-600 dark:text-rose-400" />
                <span>Open Scanned PDF</span>
                <ExternalLink size={11} className="text-rose-400" />
              </a>
            </div>
          ) : (
            <div className="mt-2 pt-2 border-t border-slate-200 dark:border-obsidian-700 text-[11px] text-slate-400 dark:text-zinc-400 italic">
              No scanned document attached to this business partner.
            </div>
          )}
        </div>

        <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3 mb-4 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
          <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <strong>Automatic Payroll Unlock:</strong> Approving this subcontractor will immediately unlock payment billing and payroll disbursement for all attached employees whose individual registrations are approved.
          </div>
        </div>

        {/* Official Code Assignment */}
        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-200 mb-1">
            Official Corporate Partner Code <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={suggestedBpCode}
            onChange={(e) => setSuggestedBpCode(e.target.value.toUpperCase())}
            placeholder="e.g. BP1020470"
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:ring-2 focus:ring-emerald-400 focus:outline-none"
            required
          />
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            Replacing provisional code ({approvalPartnerTarget.code}) will automatically sync across all sites and attach to corporate directory.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-obsidian-700">
          <button
            type="button"
            onClick={() => setApprovalPartnerTarget(null)}
            className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApprovePartner}
            disabled={isApprovingPartner || !suggestedBpCode.trim()}
            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shadow-xs"
          >
            <Check size={14} />
            {isApprovingPartner ? 'Approving…' : 'Confirm Approval & Issue Permanent BP Code'}
          </button>
        </div>
      </div>
    </div>
  )}

      {/* ── Add / Edit Business Partner Modal ──────────────────────────── */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 sa-modal"
        >
          <div
            className="bg-white dark:bg-obsidian-900 rounded-2xl shadow-xl border border-violet-100 dark:border-obsidian-700 max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150 text-slate-900 dark:text-zinc-50"
          >
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] px-5 py-4 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 size={18} className="text-[#C9A84C]" />
                <h3 className="font-semibold text-sm">
                  {editingPartner ? 'Edit Business Partner' : 'Add Corporate Business Partner (Add BP)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="text-white/60 hover:text-white transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSavePartner} className="p-5 flex flex-col gap-4 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50">
              {formError && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg p-2.5 flex items-center gap-1.5">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Code */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                    Partner Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!!editingPartner}
                    placeholder="e.g. BP-001 or MAGA-SUB"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-500"
                  />
                </div>

                {/* Type (Optional) */}
                <div>
                  <Select
                    label="Partner Type (Optional)"
                    value={formType}
                    onChange={(e) => setFormType(e.target.value)}
                  >
                    <option value="">— Select Type (Optional) —</option>
                    <option value="subcontractor">Subcontractor</option>
                    <option value="labour_supplier">Labour Supplier</option>
                    <option value="equipment_supplier">Equipment Supplier</option>
                    <option value="specialist">Specialist Contractor</option>
                    <option value="consultant">Consultant / Service Provider</option>
                  </Select>
                </div>
              </div>

              {/* Company / Partner Name */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                  Company / Subcontractor Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Colombo Piling & Foundations Ltd"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </div>

              {/* BR & NIC Numbers */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Business Registration (BR) No
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. PV-12345 or BR-88214"
                    value={formBrNumber}
                    onChange={(e) => setFormBrNumber(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Owner NIC / Identifier
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. 198512345678 or 851234567V"
                    value={formNicNo}
                    onChange={(e) => setFormNicNo(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono"
                  />
                </div>
              </div>

              {/* Scanned Dossier PDF Upload */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                  Scanned Verification Dossier (Combined PDF)
                </label>
                <div className="flex items-center gap-2">
                  <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-violet-50 dark:bg-violet-500/10 text-violet-800 dark:text-violet-300 border border-violet-200 dark:border-violet-500/30 hover:bg-violet-100 dark:hover:bg-violet-500/25 transition-colors">
                    <Upload size={13} />
                    <span>{isUploadingDoc ? 'Uploading…' : formDocumentUrl ? 'Replace PDF' : 'Upload PDF Dossier'}</span>
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={handleDocumentUpload}
                      disabled={isUploadingDoc}
                      className="hidden"
                    />
                  </label>
                  {formDocumentUrl && (
                    <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2.5 py-1.5 rounded-lg flex-1 min-w-0">
                      <FileText size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="truncate flex-1">Dossier PDF Attached</span>
                      <a
                        href={
                          formDocumentUrl.startsWith('http')
                            ? formDocumentUrl
                            : `${import.meta.env.VITE_API_URL?.replace(/\/api\/?$/, '') || 'http://localhost:5000'}${
                                formDocumentUrl.startsWith('/') ? '' : '/'
                              }${formDocumentUrl}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-violet-700 dark:text-violet-400 hover:underline inline-flex items-center gap-0.5 shrink-0"
                      >
                        <ExternalLink size={11} />
                      </a>
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-slate-400 dark:text-zinc-400 mt-1">
                  Single combined PDF scan containing Business Registration (BR) certificate and Owner NIC copy.
                </p>
              </div>

              {/* Physical Address */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                    Office / Street Address
                  </label>
                  <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                </div>
                <input
                  type="text"
                  placeholder="e.g. No. 45/A, Nawala Road, Narahenpita"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </div>

              {/* City & Country */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      City / Town
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Colombo, Kandy, Gampaha"
                    value={formCity}
                    onChange={(e) => setFormCity(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Country
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Sri Lanka"
                    value={formCountry}
                    onChange={(e) => setFormCountry(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Contact Person */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Contact Person
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Mr. K. Silva"
                    value={formContactPerson}
                    onChange={(e) => setFormContactPerson(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>

                {/* Phone */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Phone Number
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. 077-1234567"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Email */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Email Address
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="email"
                    placeholder="e.g. info@partner.lk"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>

                {/* Rating / Grade */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                      Grade / Rating
                    </label>
                    <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">Optional</span>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Grade A, Class 1, ★★★★★"
                    value={formRating}
                    onChange={(e) => setFormRating(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>
              </div>

              {/* Modal Buttons */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-violet-50 dark:border-obsidian-700">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-3 py-2 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:text-slate-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] text-white text-xs font-semibold px-4 py-2 rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  {isSubmitting ? (
                    'Saving…'
                  ) : editingPartner ? (
                    'Update Partner'
                  ) : (
                    <>
                      <Plus size={14} />
                      <span>Save Business Partner</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Universal CSV Import Modal ──────────────────────────────── */}
      <SACsvImportModal
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        title="Import Corporate Business Partners via CSV"
        entityName="Business Partner"
        endpoint="/corporate/business-partners/bulk-import"
        sampleHeaders={BP_SAMPLE_HEADERS}
        sampleData={BP_SAMPLE_DATA}
        requiredFields={BP_REQUIRED_FIELDS}
        columnLabels={{
          code: 'Partner Code',
          name: 'Company / Partner Name',
          type: 'Partner Type',
          contactPerson: 'Contact Person',
          phone: 'Phone Number',
          email: 'Email Address',
          rating: 'Rating / Grade',
        }}
        onSuccess={() => {
          fetchPartners();
        }}
      />

      <ConfirmDialog
        open={Boolean(rejectingPartner)}
        title="Reject Pending Business Partner"
        subtitle={
          rejectingPartner
            ? `${rejectingPartner.name} (${rejectingPartner.code})`
            : undefined
        }
        confirmLabel="Confirm Reject"
        confirmVariant="danger"
        requireReason
        reasonPlaceholder="e.g. Missing BR registration certificate in uploaded PDF."
        isProcessing={isActionLoading}
        onConfirm={handleConfirmRejectPartner}
        onClose={() => setRejectingPartner(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingPartner)}
        title="Delete Business Partner"
        subtitle={
          deletingPartner
            ? `${deletingPartner.name} (${deletingPartner.code})`
            : undefined
        }
        description="Are you sure you want to permanently delete this business partner? This cannot be undone."
        confirmLabel="Delete Partner"
        confirmVariant="danger"
        isProcessing={isActionLoading}
        onConfirm={handleConfirmDeletePartner}
        onClose={() => setDeletingPartner(null)}
      />
    </div>
  );
}
