/**
 * ActivityCodesPage.tsx — Admin activity code CRUD page.
 */
import { useState, useMemo, useEffect } from 'react';
import { Database } from 'lucide-react';
import { useActivityCodes } from '../features/activity-codes/hooks/useActivityCodes';
import ActivityCodeTable from '../features/activity-codes/components/ActivityCodeTable';
import ActivityCodeCardList from '../features/activity-codes/components/ActivityCodeCardList';
import ActivityCodeForm from '../features/activity-codes/components/ActivityCodeForm';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import EmptyState from '../components/EmptyState';
import MasterImportModal from '../features/master-import/components/MasterImportModal';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import ConstructionLottieLoader from '../components/ConstructionLottieLoader';
import { fetchCorporateActivityCodes, type CorporateActivityCode } from '../features/master-import/services/corporateMasterService';
import type { ActivityCode } from '../features/activity-codes/services/activityCodeService';
import DeriveSubActivityModal from '../features/activity-codes/components/DeriveSubActivityModal';
import { cacheManager } from '../utils/cacheManager';

export default function ActivityCodesPage() {
  const { filtered, isLoading, search, setSearch, add, edit, del, checkUnique, batchImport } = useActivityCodes();
  const [panelOpen, setPanelOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityCode | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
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

  // Instant opening from memory cache
  const cachedCatalog = cacheManager.get<CorporateActivityCode[]>('corporate:activity-codes:catalog');
  const [catalogItems, setCatalogItems] = useState<CorporateActivityCode[]>(() => cachedCatalog || []);

  useEffect(() => {
    if (importModalOpen) {
      fetchCorporateActivityCodes()
        .then((data) => {
          if (Array.isArray(data)) {
            setCatalogItems(data);
          }
        })
        .catch((e) => console.error(e));
    }
  }, [importModalOpen]);

  const handleBatchImport = async (items: CorporateActivityCode[]) => {
    return await batchImport(
      items.map((item) => ({
        id: item.id,
        code: item.code,
        description: item.description,
        unit: item.unit,
        projectCode: item.projectCode || item.currentWorkingProject,
      }))
    );
  };

  const activityColumns = [
    {
      key: 'projectCode',
      header: 'Project Code',
      render: (item: CorporateActivityCode) => (
        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
          {item.projectCode || item.currentWorkingProject || 'Global'}
        </span>
      ),
    },
    {
      key: 'searchKey',
      header: 'Search Key',
      render: (item: CorporateActivityCode) => (
        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
          {item.searchKey || '—'}
        </span>
      ),
    },
    {
      key: 'activityType',
      header: 'Activity Type',
      render: (item: CorporateActivityCode) => (
        <span className="text-xs font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-100">
          {item.activityType || 'Work Package'}
        </span>
      ),
    },
    {
      key: 'unit',
      header: 'Unit / Time',
      render: (item: CorporateActivityCode) => (
        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
          {item.unit || '—'} {item.timeUnit ? `(${item.timeUnit})` : ''}
        </span>
      ),
    },
  ];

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
            onClick={() => setImportModalOpen(true)}
          >
            Add from ERP Master
          </Button>
        }
      />

      <div className="mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search codes…" />
      </div>

      {isLoading && (
        <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm py-6">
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
          <p className="text-xs text-slate-600 mt-3 font-medium">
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

      {/* Corporate ERP Master Import Modal */}
      <MasterImportModal<CorporateActivityCode>
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Corporate ERP Master Catalog — Activity & BOQ Codes"
        subtitle="Search standard CIDA/ICTAD & SSCM construction activity codes and import into this project."
        entityName="Activity Code"
        catalog={catalogItems}
        existingCodes={existingCodes}
        getItemCode={(item) => item.code}
        getItemName={(item) => item.description}
        getItemCategory={(item) => item.activityType || item.tradeGroup || 'Work Package'}
        getItemSourceProject={(item) => item.projectCode || item.currentWorkingProject || item.sourceProject || 'Maga - CWS'}
        columns={activityColumns}
        onImport={handleBatchImport}
      />

      {/* Manual Slide Panel Form */}
      <SlidePanel open={panelOpen} onClose={close} title={editing ? 'Edit activity code' : 'Add activity code'}>
        <ActivityCodeForm activityCode={editing} onSave={handleSave} onDelete={handleDelete} onCancel={close} checkUnique={checkUnique} />
      </SlidePanel>
    </div>
  );
}
