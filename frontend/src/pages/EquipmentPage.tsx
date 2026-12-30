/**
 * EquipmentPage.tsx — Site Admin Equipment Master page.
 *
 * Allows Site Admins to:
 * - Register new internal or external/hired equipment directly at the site gate
 * - Register a new Business Partner inline (via DirectSitePartnerRegisterModal)
 *   without leaving the equipment registration flow
 * - Enroll existing fleet equipment from the Corporate ERP Master
 * - Edit existing site equipment (including updating owner BP, rate, condition, and unit)
 */
import { useState, useMemo, useCallback } from 'react';
import { Database, AlertCircle, X, Plus, Truck, Building2 } from 'lucide-react';
import { useEquipment } from '../features/equipment/hooks/useEquipment';
import EquipmentTable from '../features/equipment/components/EquipmentTable';
import EquipmentCardList from '../features/equipment/components/EquipmentCardList';
import EquipmentImportView from '../features/equipment/components/EquipmentImportView';
import EquipmentForm from '../features/equipment/components/EquipmentForm';
import DirectSitePartnerRegisterModal from '../features/business-partners/components/DirectSitePartnerRegisterModal';
import {
  fetchCorporateCatalog,
  type BusinessPartner,
} from '../features/business-partners/services/businessPartnerService';
import type { Equipment, EquipmentFormData } from '../features/equipment/services/equipmentService';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import type { CorporateEquipment } from '../features/master-import/services/corporateMasterService';

export default function EquipmentPage() {
  const {
    items: allEquipment,
    filtered,
    isLoading,
    search,
    setSearch,
    add,
    edit,
    remove,
    batchImport,
  } = useEquipment();

  const [showImport, setShowImport] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Add / Edit Equipment Modal State
  const [formOpen, setFormOpen] = useState(false);
  const [editingEquipment, setEditingEquipment] = useState<Equipment | null>(null);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');

  // Quick Business Partner Registration Modal (rendered as sibling outside SlidePanel
  // so Escape only closes the top modal and z-index stacking stays clean)
  const [quickBpOpen, setQuickBpOpen] = useState(false);

  // Active Business Partners directory (Corporate + newly registered inline BPs)
  const [corporatePartners, setCorporatePartners] = useState<BusinessPartner[]>([]);
  const [localPartners, setLocalPartners] = useState<BusinessPartner[]>([]);
  const [isLoadingPartners, setIsLoadingPartners] = useState(false);

  const loadPartners = useCallback(async () => {
    setIsLoadingPartners(true);
    try {
      const list = await fetchCorporateCatalog();
      setCorporatePartners(list);
    } catch (err) {
      console.error('Failed to load business partners catalog:', err);
    } finally {
      setIsLoadingPartners(false);
    }
  }, []);

  // Merge corporate catalog, inline newly registered BPs, and the currently edited item's BP
  const mergedPartners = useMemo(() => {
    const byId = new Map<string, BusinessPartner>();
    for (const bp of corporatePartners) byId.set(bp.id, bp);
    for (const bp of localPartners) byId.set(bp.id, bp);
    if (
      editingEquipment?.businessPartnerId &&
      editingEquipment.businessPartner &&
      !byId.has(editingEquipment.businessPartnerId)
    ) {
      byId.set(editingEquipment.businessPartnerId, {
        id: editingEquipment.businessPartnerId,
        code: editingEquipment.businessPartnerCode || 'BP',
        name: editingEquipment.businessPartner,
        status: 'active',
      });
    }
    return Array.from(byId.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [corporatePartners, localPartners, editingEquipment]);

  // Derive enrolled codes from the FULL project list so an active search filter
  // never hides already-enrolled equipment as "available" in the ERP Master picker.
  const existingCodes = useMemo(() => {
    return new Set(allEquipment.map((e) => e.code.toUpperCase()));
  }, [allEquipment]);

  const externalCount = useMemo(
    () => allEquipment.filter((e) => Boolean(e.businessPartner)).length,
    [allEquipment]
  );

  const openAddEquipment = () => {
    setEditingEquipment(null);
    setSelectedPartnerId('');
    setFormOpen(true);
    void loadPartners();
  };

  const openEditEquipment = (eq: Equipment) => {
    setEditingEquipment(eq);
    setSelectedPartnerId(eq.ownerPartnerId || eq.businessPartnerId || '');
    setFormOpen(true);
    void loadPartners();
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingEquipment(null);
    setSelectedPartnerId('');
  };

  const handleSaveEquipment = async (data: EquipmentFormData) => {
    if (editingEquipment) {
      await edit(editingEquipment.id, data);
    } else {
      await add(data);
    }
    closeForm();
  };

  const handleDeactivateEquipment = async (id: string) => {
    await remove(id);
    closeForm();
  };

  const handleQuickBpResolved = (bp: BusinessPartner) => {
    setLocalPartners((prev) => [bp, ...prev.filter((p) => p.id !== bp.id)]);
    setSelectedPartnerId(bp.id);
    void loadPartners();
  };

  const handleBatchImport = async (items: CorporateEquipment[]) => {
    try {
      const res = await batchImport(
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
      if (res && (res.committed === false || res.failedCount > 0)) {
        setImportError(
          res.error ||
            `Import rejected: ${res.failedCount} error(s) found. No equipment was imported. Error report downloaded.`
        );
        return;
      }
      setImportError(null);
      setShowImport(false);
    } catch (err: unknown) {
      console.error('Batch import failed:', err);
      setImportError(err instanceof Error ? err.message : 'Failed to import equipment');
      setShowImport(false);
    }
  };

  // Shared modals rendered in both normal and ERP Master views so Site Admin can jump
  // straight from "not found in ERP Master" to registering a new external vehicle + BP.
  const modals = (
    <>
      <SlidePanel
        open={formOpen}
        onClose={() => {
          // Guard Escape so pressing Escape closes only the nested Quick BP modal
          if (!quickBpOpen) closeForm();
        }}
        title={editingEquipment ? 'Edit Equipment' : 'Register Equipment / External Vehicle'}
        subtitle={
          editingEquipment
            ? `${editingEquipment.code} — update site rate, unit, or owner Business Partner.`
            : 'Add a hired external vehicle (with BP registration) or internal fleet unit directly to this site.'
        }
        icon={<Truck size={18} />}
        size="lg"
      >
        <EquipmentForm
          key={editingEquipment?.id ?? 'new'}
          equipment={editingEquipment}
          partners={mergedPartners}
          isLoadingPartners={isLoadingPartners}
          selectedPartnerId={selectedPartnerId}
          onSelectedPartnerChange={setSelectedPartnerId}
          onOpenQuickBp={() => setQuickBpOpen(true)}
          onSave={handleSaveEquipment}
          onDeactivate={handleDeactivateEquipment}
          onCancel={closeForm}
        />
      </SlidePanel>

      {quickBpOpen && (
        <DirectSitePartnerRegisterModal
          isOpen={quickBpOpen}
          onClose={() => setQuickBpOpen(false)}
          defaultType="equipment_supplier"
          onSuccess={handleQuickBpResolved}
          onSelectExisting={handleQuickBpResolved}
        />
      )}
    </>
  );

  // ── Full-screen import view ──────────────────────────────────────────────────
  if (showImport) {
    return (
      <div className="h-full max-h-full flex-1 flex flex-col min-h-0 overflow-hidden box-border overscroll-none">
        <EquipmentImportView
          onBack={() => setShowImport(false)}
          existingCodes={existingCodes}
          onImport={handleBatchImport}
          onOpenDirectRegister={() => {
            setShowImport(false);
            openAddEquipment();
          }}
        />
        {modals}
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
          <>
            <Button
              id="equip-import-btn"
              variant="outline"
              icon={<Database size={16} />}
              onClick={() => setShowImport(true)}
            >
              Add from ERP Master
            </Button>
            <Button
              id="equip-add-btn"
              variant="primary"
              icon={<Plus size={16} />}
              onClick={openAddEquipment}
            >
              Add Equipment
            </Button>
          </>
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

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
        <div className="col-span-2 sm:col-span-1 bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-3 flex flex-col gap-0.5">
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1.5">
            <Truck size={12} /> Total Equipment
          </span>
          <span className="text-lg font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
            {allEquipment.length}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-3 flex flex-col gap-0.5">
          <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400 uppercase tracking-wide flex items-center gap-1.5">
            <Building2 size={12} /> External / Hired
          </span>
          <span className="text-lg font-bold text-blue-800 dark:text-blue-300 tabular-nums">
            {externalCount}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-3 flex flex-col gap-0.5">
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 uppercase tracking-wide flex items-center gap-1.5">
            <Truck size={12} /> Internal (Maga)
          </span>
          <span className="text-lg font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
            {allEquipment.length - externalCount}
          </span>
        </div>
      </div>

      <div className="mb-4">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search by code, vehicle no, description, or BP…"
        />
      </div>

      {isLoading && <p className="text-sm text-slate-400 dark:text-zinc-400 py-8 text-center">Loading…</p>}

      {!isLoading && filtered.length === 0 && (
        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-8 text-center my-4">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-obsidian-800 text-slate-400 dark:text-zinc-400 flex items-center justify-center mx-auto mb-3">
            <Truck size={24} />
          </div>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100 mb-1">
            {search ? 'No Matching Equipment' : 'No Equipment Registered on This Site'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto mb-4">
            {search
              ? 'Try searching by a different vehicle number, equipment code, description, or Business Partner.'
              : 'Select machinery from the Corporate ERP Master or register a new internal/external vehicle (with inline BP registration).'}
          </p>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <Button variant="outline" icon={<Database size={14} />} onClick={() => setShowImport(true)}>
              Add from ERP Master
            </Button>
            <Button variant="primary" icon={<Plus size={14} />} onClick={openAddEquipment}>
              Add Equipment
            </Button>
          </div>
        </div>
      )}

      {!isLoading && filtered.length > 0 && (
        <>
          <EquipmentTable data={filtered} onRowClick={openEditEquipment} />
          <EquipmentCardList data={filtered} onCardClick={openEditEquipment} />
          <p className="text-xs text-slate-400 dark:text-zinc-400 mt-3">
            Showing {filtered.length} of {allEquipment.length} item{allEquipment.length !== 1 ? 's' : ''} · Click any row to edit or update owner BP
          </p>
        </>
      )}

      {modals}
    </div>
  );
}
