/**
 * EquipmentPage.tsx — Admin equipment CRUD page.
 * Assembles feature components only — no business logic (per spec).
 */
import { useState, useMemo } from 'react';
import { Database, AlertCircle, X } from 'lucide-react';
import { useEquipment } from '../features/equipment/hooks/useEquipment';
import EquipmentTable from '../features/equipment/components/EquipmentTable';
import EquipmentCardList from '../features/equipment/components/EquipmentCardList';
import EquipmentImportView from '../features/equipment/components/EquipmentImportView';
import SearchInput from '../components/SearchInput';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import type { CorporateEquipment } from '../features/master-import/services/corporateMasterService';

export default function EquipmentPage() {
  const { items: allEquipment, filtered, isLoading, search, setSearch, batchImport } = useEquipment();
  const [showImport, setShowImport] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Derive enrolled codes from the FULL project list so an active search filter
  // never hides already-enrolled equipment as "available" in the ERP Master picker.
  const existingCodes = useMemo(() => {
    return new Set(allEquipment.map((e) => e.code.toUpperCase()));
  }, [allEquipment]);

  const handleBatchImport = async (items: CorporateEquipment[]) => {
    try {
      await batchImport(
        items.map((item) => ({
          code: item.code,
          name: item.name,
          type: item.type,
          costRate: item.costRate !== undefined && item.costRate !== null ? Number(item.costRate) : 0,
          primaryUnit: item.primaryUnit || item.unit || 'Hrs',
          availableUnits: Array.isArray(item.availableUnits) && item.availableUnits.length > 0
            ? item.availableUnits
            : [item.unit || item.primaryUnit || 'Hrs'],
        }))
      );
      setImportError(null);
      setShowImport(false);
    } catch (err: any) {
      console.error('Batch import failed:', err);
      setImportError(err.message || 'Failed to import equipment');
      setShowImport(false);
    }
  };

  // ── Full-screen import view ──────────────────────────────────────────────────
  if (showImport) {
    return (
      <div className="h-full max-h-full flex-1 flex flex-col min-h-0 overflow-hidden box-border overscroll-none">
        <EquipmentImportView
          onBack={() => setShowImport(false)}
          existingCodes={existingCodes}
          onImport={handleBatchImport}
        />
      </div>
    );
  }

  // ── Normal page ──────────────────────────────────────────────────────────────
  return (
    <div className="px-4 md:px-6 py-5">
      <PageHeader
        title="Equipment Master"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Equipment Master' }]}
        actions={
          <Button
            id="equip-import-btn"
            variant="primary"
            icon={<Database size={16} />}
            onClick={() => setShowImport(true)}
          >
            Add from ERP Master
          </Button>
        }
      />

      {importError && (
        <div
          role="alert"
          className="mb-4 bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/40 text-red-900 dark:text-red-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0" />
            <span className="font-semibold">{importError}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setImportError(null)}
            className="text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/25 p-1.5 rounded-lg cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search equipment…" />
      </div>

      {isLoading && <p className="text-sm text-slate-400 dark:text-zinc-400 py-8 text-center">Loading…</p>}
      {!isLoading && filtered.length === 0 && <EmptyState message="No equipment found in this project." />}
      {!isLoading && filtered.length > 0 && (
        <>
          <EquipmentTable data={filtered} />
          <EquipmentCardList data={filtered} />
          <p className="text-xs text-slate-400 dark:text-zinc-400 mt-3">{filtered.length} item{filtered.length !== 1 ? 's' : ''}</p>
        </>
      )}
    </div>
  );
}
