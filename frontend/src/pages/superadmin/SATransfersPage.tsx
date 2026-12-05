/**
 * SATransfersPage.tsx — Super Admin: Inter-Project Employee Transfers
 *
 * Manage employee and equipment transfers between project sites.
 * Shows active, completed, and historical transfer records from MF_G_EmployeeTransfer.
 */
import { useState, useEffect } from 'react';
import { GitMerge, Search, ArrowRight, CheckCircle2, Clock, XCircle } from 'lucide-react';
import api from '../../config/api';
import { toast } from '../../context/ToastContext';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import Input from '../../components/Input';
import SlidePanel from '../../components/SlidePanel';
import FormErrorBanner from '../../components/FormErrorBanner';

interface Transfer {
  id: string;
  corporateEmployeeId: string;
  corporateEmployee?: { fullName: string; employeeCode: string };
  fromProjectId?: string;
  toProjectId: string;
  fromProject?: { projectCode: string; name?: string };
  toProject?: { projectCode: string; name?: string };
  startDate: string;
  endDate?: string;
  status: string;
  remarks?: string;
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full">
        <Clock size={9} /> Active
      </span>
    );
  }
  if (status === 'transferred') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-2 py-0.5 rounded-full">
        <CheckCircle2 size={9} /> Transferred
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 px-2 py-0.5 rounded-full">
      {status}
    </span>
  );
}

export default function SATransfersPage() {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'transferred' | 'released'>('all');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function fetch() {
      setIsLoading(true);
      try {
        const res = await api.get('/corporate/transfers');
        if (!cancelled) setTransfers(res.data?.items ?? res.data ?? []);
      } catch {
        if (!cancelled) {
          setError('Failed to load transfers.');
          toast.error('Failed to load transfers.');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    fetch();
    return () => { cancelled = true; };
  }, []);

  const filtered = transfers.filter((t) => {
    const matchSearch =
      !search ||
      t.corporateEmployee?.fullName.toLowerCase().includes(search.toLowerCase()) ||
      t.corporateEmployee?.employeeCode.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'all' || t.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const formatDate = (d: string) =>
    new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [employees, setEmployees] = useState<{ id: string; employeeCode: string; fullName: string }[]>([]);
  const [projects, setProjects] = useState<{ id: string; projectCode: string; projectName: string }[]>([]);
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  const openNewTransferModal = async () => {
    setIsModalOpen(true);
    setModalError('');
    try {
      const [empRes, projRes] = await Promise.all([
        api.get('/corporate/employees?status=active'),
        api.get('/tenants'),
      ]);
      setEmployees(empRes.data?.items ?? []);
      setProjects(projRes.data ?? []);
      if (empRes.data?.items?.length > 0) setSelectedEmpId(empRes.data.items[0].id);
      if (projRes.data?.length > 0) setSelectedProjectId(projRes.data[0].id);
    } catch {
      setModalError('Failed to load employee or project options.');
    }
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmpId || !selectedProjectId) {
      setModalError('Please select both an employee and a target project.');
      return;
    }
    setIsSubmitting(true);
    setModalError('');
    try {
      const res = await api.post('/corporate/transfers', {
        corporateEmployeeId: selectedEmpId,
        toProjectId: selectedProjectId,
        startDate: transferDate,
        remarks: remarks.trim() || undefined,
      });
      if (res.data?.transfer) {
        setTransfers((prev) => [res.data.transfer, ...prev]);
        toast.success('Personnel transfer executed.', { title: 'Transfer Created' });
        setIsModalOpen(false);
        setRemarks('');
      }
    } catch (err: any) {
      const msg = err.message || 'Failed to execute transfer.';
      setModalError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Inter-Project Transfers"
        subtitle="Track employee allocation movements across construction sites"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Transfers' }]}
        actions={
          <Button
            variant="royal"
            icon={<GitMerge size={15} className="text-[#C9A84C]" />}
            onClick={openNewTransferModal}
          >
            New Transfer
          </Button>
        }
      />

      {error && (
        <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg px-4 py-3">
          <XCircle size={16} /> {error}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none" />
          <input
            type="text"
            aria-label="Search employee"
            placeholder="Search employee…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent"
          />
        </div>
        <Select
          aria-label="Filter by transfer status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
        >
          <option value="all">All status</option>
          <option value="active">Active</option>
          <option value="transferred">Transferred</option>
          <option value="released">Released</option>
        </Select>
      </div>

      {/* Cards */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="bg-white dark:bg-obsidian-900 rounded-xl border border-violet-100 dark:border-obsidian-700 p-4 animate-pulse">
              <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-40 mb-2" />
              <div className="h-3 bg-violet-50 dark:bg-violet-500/10 rounded w-24" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 py-16 flex flex-col items-center gap-2">
          <GitMerge size={32} className="text-violet-200" />
          <p className="text-sm text-slate-400 dark:text-zinc-400">No transfers found.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pb-6">
          {filtered.map((t) => (
            <div key={t.id} className="bg-white dark:bg-obsidian-900 rounded-xl border border-violet-100 dark:border-obsidian-700 px-4 py-3.5 shadow-sm hover:shadow-md hover:border-violet-200 transition-all">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                    {t.corporateEmployee?.fullName ?? '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono">{t.corporateEmployee?.employeeCode}</p>
                </div>
                <StatusBadge status={t.status} />
              </div>
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
                <span className="bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded px-1.5 py-0.5 font-mono">
                  {t.fromProject?.projectCode ?? 'HQ'}
                </span>
                <ArrowRight size={12} className="text-[#C9A84C]" />
                <span className="bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-violet-400 rounded px-1.5 py-0.5 font-mono">
                  {t.toProject?.projectCode}
                </span>
              </div>
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-50 dark:border-obsidian-700">
                <p className="text-[11px] text-slate-400 dark:text-zinc-400">
                  From {formatDate(t.startDate)}
                  {t.endDate ? ` → ${formatDate(t.endDate)}` : ' (ongoing)'}
                </p>
                {t.remarks && (
                  <p className="text-[10px] text-slate-400 dark:text-zinc-400 italic truncate max-w-[120px]">{t.remarks}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── New Transfer Modal ────────────────────────────────────────── */}
      <SlidePanel
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Execute Inter-Project Transfer"
        subtitle="Dispatches an employee to a project site, auto-closing previous assignment."
        icon={<GitMerge size={18} />}
      >
        <form onSubmit={handleCreateTransfer} className="space-y-4">
          <FormErrorBanner message={modalError} />

          <Select
            label="Select Employee"
            required
            value={selectedEmpId}
            onChange={(e) => setSelectedEmpId(e.target.value)}
          >
            <option value="">-- Choose Employee --</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.employeeCode} - {emp.fullName}
              </option>
            ))}
          </Select>

          <Select
            label="Target Project Site"
            required
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
          >
            <option value="">-- Choose Project --</option>
            {projects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.projectCode} - {proj.projectName}
              </option>
            ))}
          </Select>

          <Input
            label="Effective Transfer Date"
            required
            type="date"
            value={transferDate}
            onChange={(e) => setTransferDate(e.target.value)}
            className="font-mono"
          />

          <Input
            label="Remarks (Optional)"
            type="text"
            placeholder="e.g. Reallocated for Phase 2 foundation works"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button variant="outline" onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="royal"
              isLoading={isSubmitting}
              loadingText="Transferring…"
            >
              Execute Transfer
            </Button>
          </div>
        </form>
      </SlidePanel>
    </div>
  );
}
