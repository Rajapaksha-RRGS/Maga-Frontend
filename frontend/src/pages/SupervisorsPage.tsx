/**
 * SupervisorsPage.tsx — Admin supervisor management page.
 * Shows temp password in a banner after create/reset, with copy button.
 */
import { useState } from 'react';
import { Plus, Copy, CheckCircle2 } from 'lucide-react';
import { useSupervisors } from '../features/supervisors/hooks/useSupervisors';
import SupervisorTable from '../features/supervisors/components/SupervisorTable';
import SupervisorCardList from '../features/supervisors/components/SupervisorCardList';
import SupervisorForm from '../features/supervisors/components/SupervisorForm';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';

export default function SupervisorsPage() {
  const {
    filtered, employees, isLoading, search, setSearch,
    tempPasswordResult, clearTempPassword,
    add, resetPassword, deactivateSupervisor, deleteSupervisor,
  } = useSupervisors();
  const [panelOpen, setPanelOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const openAdd = () => { clearTempPassword(); setPanelOpen(true); };
  const close = () => { setPanelOpen(false); };

  const handleSave = async (data: { fullName: string; username: string; linkedEmployeeId: string | null }) => {
    await add(data);
    close();
  };

  const handleCopyPassword = async () => {
    if (tempPasswordResult) {
      await navigator.clipboard.writeText(tempPasswordResult.password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="px-4 md:px-6 py-5">
      <PageHeader
        title="Supervisors"
        breadcrumbs={[{ label: 'Supervisors' }]}
        actions={
          <Button id="sup-add-btn" variant="primary" icon={<Plus size={16} />} onClick={openAdd}>
            Add supervisor
          </Button>
        }
      />

      {/* Temp password banner */}
      {tempPasswordResult && (
        <div className="flex items-center gap-3 bg-green-50 dark:bg-emerald-500/10 border border-green-200 dark:border-emerald-500/30 rounded-lg px-4 py-3 mb-4">
          <CheckCircle2 size={18} className="text-green-600 dark:text-emerald-400 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-green-800 dark:text-emerald-300">
              Temporary password for <span className="font-medium">{tempPasswordResult.name}</span>:
            </p>
            <p className="font-mono text-sm text-green-700 dark:text-emerald-400 font-medium mt-0.5">{tempPasswordResult.password}</p>
          </div>
          <button
            onClick={handleCopyPassword}
            title="Copy password"
            className="w-9 h-9 rounded-md flex items-center justify-center text-green-600 dark:text-emerald-400 hover:bg-green-100 dark:hover:bg-emerald-500/25 transition-colors focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {copied ? <CheckCircle2 size={16} /> : <Copy size={16} />}
          </button>
          <button
            onClick={clearTempPassword}
            className="text-xs text-green-600 dark:text-emerald-400 hover:text-green-700 transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search supervisors…" />
      </div>

      {isLoading && <p className="text-sm text-slate-400 dark:text-zinc-400 py-8 text-center">Loading…</p>}
      {!isLoading && filtered.length === 0 && <EmptyState message="No supervisors found." />}
      {!isLoading && filtered.length > 0 && (
        <>
          <SupervisorTable
            data={filtered}
            onRowClick={() => {}}
            onResetPassword={resetPassword}
            onDeactivate={deactivateSupervisor}
            onDelete={deleteSupervisor}
          />
          <SupervisorCardList
            data={filtered}
            onCardClick={() => {}}
            onResetPassword={resetPassword}
            onDeactivate={deactivateSupervisor}
            onDelete={deleteSupervisor}
          />
          <p className="text-xs text-slate-400 dark:text-zinc-400 mt-3">{filtered.length} supervisor{filtered.length !== 1 ? 's' : ''}</p>
        </>
      )}

      <SlidePanel open={panelOpen} onClose={close} title="Add supervisor">
        <SupervisorForm employees={employees} onSave={handleSave} onCancel={close} />
      </SlidePanel>
    </div>
  );
}
