/**
 * ActivityCodesPage.tsx — Site Admin Activity Codes portal.
 *
 * Supports:
 * 1. Importing Monitoring Dept Excel (.xlsx / .csv) with strict ALL-OR-NOTHING validation
 *    and automatic error-report download on failure.
 * 2. Assigning pure ERP Master codes (~10k server-side paginated catalog).
 * 3. Creating SITE_CUSTOM sub-activities under ANY imported official code (master OR -01 derived).
 * 4. Viewing Excel import history (committed + rejected attempts).
 */
import { useState, useMemo } from 'react';
import { Database, FileSpreadsheet, History } from 'lucide-react';
import { useActivityCodes } from '../features/activity-codes/hooks/useActivityCodes';
import ActivityCodeTable from '../features/activity-codes/components/ActivityCodeTable';
import ActivityCodeCardList from '../features/activity-codes/components/ActivityCodeCardList';
import ActivityCodeForm from '../features/activity-codes/components/ActivityCodeForm';
import ActivityCodeImportView, {
  type MasterPickerItem,
} from '../features/activity-codes/components/ActivityCodeImportView';
import ActivityCodeExcelImportModal from '../features/activity-codes/components/ActivityCodeExcelImportModal';
import ActivityCodeImportHistoryModal from '../features/activity-codes/components/ActivityCodeImportHistoryModal';
import DeriveSubActivityModal from '../features/activity-codes/components/DeriveSubActivityModal';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import ConstructionLottieLoader from '../components/ConstructionLottieLoader';
import type { ActivityCode } from '../features/activity-codes/services/activityCodeService';
import { useAuth } from '../context/AuthContext';

export default function ActivityCodesPage() {
  const { user } = useAuth();
  const { items, filtered, isLoading, search, setSearch, add, edit, setStatus, del, checkUnique, batchImport, refresh } =
    useActivityCodes();
  const [panelOpen, setPanelOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityCode | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [deriveParent, setDeriveParent] = useState<ActivityCode | null>(null);

  const openEdit = (c: ActivityCode) => {
    setEditing(c);
    setPanelOpen(true);
  };
  const close = () => {
    setPanelOpen(false);
    setEditing(null);
  };

  const handleSave = async (data: { code: string; description: string; unit?: string | null }) => {
    if (editing) await edit(editing.id, data);
    else await add(data);
    close();
  };
  const handleDelete = async (id: string) => {
    await del(id);
    close();
  };

  const existingCodes = useMemo(() => new Set(items.map((c) => c.code.toUpperCase())), [items]);

  const handleBatchImport = async (pickerItems: MasterPickerItem[]) => {
    await batchImport(
      pickerItems.map((item) => ({
        id: item.id,
        code: item.code,
        description: item.description,
        unit: item.unit,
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
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              icon={<History size={15} />}
              onClick={() => setShowHistoryModal(true)}
            >
              History
            </Button>
            <Button
              variant="outline"
              icon={<Database size={15} />}
              onClick={() => setShowImport(true)}
            >
              Add from ERP Master
            </Button>
            <Button
              id="ac-import-excel-btn"
              variant="primary"
              icon={<FileSpreadsheet size={15} />}
              onClick={() => setShowExcelModal(true)}
            >
              Import Monitoring Excel
            </Button>
          </div>
        }
      />

      <div className="mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search activity code or description…" />
      </div>

      {isLoading && (
        <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] shadow-sm py-6">
          <ConstructionLottieLoader
            text="Loading activity codes"
            subtext="Fetching project BOQ & activity master..."
            minHeight="260px"
            maxWidth="320px"
          />
        </div>
      )}
      {!isLoading && filtered.length === 0 && (
        <EmptyState message="No activity codes found in this project. Import Monitoring Dept Excel or add from ERP Master." />
      )}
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
          <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-3 font-medium">
            {filtered.length} code{filtered.length !== 1 ? 's' : ''}
          </p>
        </>
      )}

      <ActivityCodeExcelImportModal
        isOpen={showExcelModal}
        onClose={() => setShowExcelModal(false)}
        uploadedByName={user?.fullName}
        onSuccess={() => refresh(true)}
      />

      <ActivityCodeImportHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
      />

      <DeriveSubActivityModal
        isOpen={Boolean(deriveParent)}
        onClose={() => setDeriveParent(null)}
        parentActivity={deriveParent}
        existingActivities={items}
        onSubmit={async (data) => {
          await add(data);
        }}
      />

      <SlidePanel open={panelOpen} onClose={close} title={editing ? 'Edit activity code' : 'Add activity code'}>
        <ActivityCodeForm
          activityCode={editing}
          onSave={handleSave}
          onDelete={handleDelete}
          onToggleStatus={setStatus}
          onCancel={close}
          checkUnique={checkUnique}
        />
      </SlidePanel>
    </div>
  );
}
