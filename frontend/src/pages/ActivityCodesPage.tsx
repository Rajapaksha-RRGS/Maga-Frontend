/**
 * ActivityCodesPage.tsx — Admin activity code CRUD page.
 */
import { useState, useMemo } from 'react';
import { Database } from 'lucide-react';
import { useActivityCodes } from '../features/activity-codes/hooks/useActivityCodes';
import ActivityCodeTable from '../features/activity-codes/components/ActivityCodeTable';
import ActivityCodeCardList from '../features/activity-codes/components/ActivityCodeCardList';
import ActivityCodeForm from '../features/activity-codes/components/ActivityCodeForm';
import ActivityCodeImportView from '../features/activity-codes/components/ActivityCodeImportView';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import ConstructionLottieLoader from '../components/ConstructionLottieLoader';
import type { CorporateActivityCode } from '../features/master-import/services/corporateMasterService';
import type { ActivityCode } from '../features/activity-codes/services/activityCodeService';
import DeriveSubActivityModal from '../features/activity-codes/components/DeriveSubActivityModal';

export default function ActivityCodesPage() {
  const { filtered, isLoading, search, setSearch, add, edit, del, checkUnique, batchImport } = useActivityCodes();
  const [panelOpen, setPanelOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityCode | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [deriveParent, setDeriveParent] = useState<ActivityCode | null>(null);

  const openEdit = (c: ActivityCode) => { setEditing(c); setPanelOpen(true); };
  const close = () => { setPanelOpen(false); setEditing(null); };

  const handleSave = async (data: { code: string; description: string }) => {
    if (editing) await edit(editing.id, data); else await add(data);
    close();
  };
  const handleDelete = async (id: string) => { await del(id); close(); };

  const existingCodes = useMemo(() => {
    return new Set(filtered.map((c) => c.code.toUpperCase()));
  }, [filtered]);

  const handleBatchImport = async (items: CorporateActivityCode[]) => {
    await batchImport(
      items.map((item) => ({
        id: item.id,
        code: item.code,
        description: item.description,
        unit: item.unit,
        projectCode: item.projectCode || item.currentWorkingProject,
      }))
    );
  };

  if (showImport) {
    return (
      <div className="h-full max-h-full flex-1 flex flex-col min-h-0 p-2 md:p-3 overflow-hidden box-border overscroll-none">
        <ActivityCodeImportView
          onBack={() => setShowImport(false)}
          existingCodes={existingCodes}
          onImport={handleBatchImport}
        />
      </div>
    );
  }

  return (
    <div className="px-4 md:px-6 py-5">
      <PageHeader
        title="Activity Codes Master"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Activity Codes' }]}
        actions={
          <Button
            id="ac-import-btn"
            variant="primary"
            icon={<Database size={16} />}
            onClick={() => setShowImport(true)}
          >
            Add from ERP Master
          </Button>
        }
      />

      <div className="mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search codes…" />
      </div>

      {isLoading && (
        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm py-6">
          <ConstructionLottieLoader
            text="Loading activity codes"
            subtext="Fetching project BOQ & activity master..."
            minHeight="260px"
            maxWidth="320px"
          />
        </div>
      )}
      {!isLoading && filtered.length === 0 && <EmptyState message="No activity codes found in this project." />}
      {!isLoading && filtered.length > 0 && (
        <>
          <ActivityCodeTable
            data={filtered}
            onRowClick={openEdit}
            onDerive={(parent) => setDeriveParent(parent)}
            search={search}
          />
          <ActivityCodeCardList
            data={filtered}
            onCardClick={openEdit}
            onDerive={(parent) => setDeriveParent(parent)}
          />
          <p className="text-xs text-slate-600 dark:text-zinc-300 mt-3 font-medium">
            {filtered.length} code{filtered.length !== 1 ? 's' : ''}
          </p>
        </>
      )}

      {/* Derive Site Sub-Activity Modal */}
      <DeriveSubActivityModal
        isOpen={Boolean(deriveParent)}
        onClose={() => setDeriveParent(null)}
        parentActivity={deriveParent}
        existingActivities={filtered}
        onSubmit={async (data) => {
          await add(data);
        }}
      />

      {/* Manual Slide Panel Form */}
      <SlidePanel open={panelOpen} onClose={close} title={editing ? 'Edit activity code' : 'Add activity code'}>
        <ActivityCodeForm activityCode={editing} onSave={handleSave} onDelete={handleDelete} onCancel={close} checkUnique={checkUnique} />
      </SlidePanel>
    </div>
  );
}
