import { useState, useMemo } from 'react';
import { Building2, Plus, Clock, HardHat, XCircle } from 'lucide-react';
import { useBusinessPartners } from '../features/business-partners/hooks/useBusinessPartners';
import BusinessPartnerTable from '../features/business-partners/components/BusinessPartnerTable';
import BusinessPartnerCardList from '../features/business-partners/components/BusinessPartnerCardList';
import BusinessPartnerForm from '../features/business-partners/components/BusinessPartnerForm';
import DirectSitePartnerRegisterModal from '../features/business-partners/components/DirectSitePartnerRegisterModal';
import BusinessPartnerErpMasterView from '../features/business-partners/components/BusinessPartnerErpMasterView';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import type {
  BusinessPartner,
  BusinessPartnerFormData,
} from '../features/business-partners/services/businessPartnerService';

export default function BusinessPartnersPage() {
  const {
    partners,
    filteredPartners,
    isLoading,
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    addPartner,
    addPartnerDirectly,
    assignCorporatePartners,
    updatePartner,
    deletePartner,
    checkUniqueCode,
    suggestNextCode,
    refresh,
  } = useBusinessPartners();

  const [panelOpen, setPanelOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<BusinessPartner | null>(null);
  const [isDirectRegisterModalOpen, setIsDirectRegisterModalOpen] = useState(false);

  // Corporate Master selection view state
  const [corporateModalOpen, setCorporateModalOpen] = useState(false);

  const existingCodes = useMemo(() => {
    return new Set(partners.map((p) => p.code.toUpperCase()));
  }, [partners]);

  const handleAssignCorporate = async (selected: BusinessPartner[]) => {
    const ids = selected.map((s) => s.id);
    await assignCorporatePartners(ids);
    await refresh(true);
  };

  const openEdit = (partner: BusinessPartner) => {
    setEditingPartner(partner);
    setPanelOpen(true);
  };

  const closePanel = () => {
    setPanelOpen(false);
    setEditingPartner(null);
  };

  const handleSave = async (data: BusinessPartnerFormData) => {
    if (editingPartner) {
      await updatePartner(editingPartner.id, data);
    } else {
      await addPartner(data);
    }
    closePanel();
  };

  const handleDelete = async (id: string) => {
    await deletePartner(id);
    closePanel();
  };

  const activeOnSiteCount = partners.filter(
    (bp) =>
      bp.isActiveOnSite ||
      (bp.siteWorkerCount && bp.siteWorkerCount > 0) ||
      (bp.siteEquipmentCount && bp.siteEquipmentCount > 0)
  ).length;
  const pendingCount = partners.filter((bp) => bp.status === 'pending_approval').length;
  const inactiveCount = partners.filter((bp) => bp.status === 'inactive').length;

  return (
    <div
      className={[
        'bg-[#F7F8FA] dark:bg-obsidian-950 w-full min-h-full',
        corporateModalOpen
          ? 'h-full max-h-full flex-1 flex flex-col min-h-0 p-2 md:p-3 overflow-hidden box-border overscroll-none'
          : 'min-h-full px-4 md:px-6 py-5',
      ].join(' ')}
    >
      {corporateModalOpen ? (
        <div className="flex-1 min-h-0 h-full flex flex-col animate-in fade-in duration-150">
          <BusinessPartnerErpMasterView
            existingCodes={existingCodes}
            onClose={() => setCorporateModalOpen(false)}
            onImport={handleAssignCorporate}
            onOpenDirectRegister={() => setIsDirectRegisterModalOpen(true)}
          />
        </div>
      ) : (
        <>
          {/* Header */}
          <PageHeader
            title="Business Partners & Subcontractors"
            breadcrumbs={[{ label: 'Master Data' }, { label: 'Site Business Partners' }]}
            actions={
              <>
                <Button
                  id="bp-corporate-select-btn"
                  variant="outline"
                  icon={<Building2 size={15} className="text-blue-700 dark:text-blue-400" />}
                  onClick={() => setCorporateModalOpen(true)}
                >
                  Select from Corporate Master
                </Button>
                <Button
                  id="bp-direct-register-btn"
                  variant="primary"
                  icon={<Plus size={15} />}
                  onClick={() => setIsDirectRegisterModalOpen(true)}
                >
                  Direct Site Register (Gate)
                </Button>
              </>
            }
          />

      {/* Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3 flex flex-col gap-0.5 shadow-2xs">
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1">
            <Building2 size={12} /> Total Site Partners
          </span>
          <span className="text-lg font-semibold text-slate-800 dark:text-zinc-100 tabular-nums">
            {partners.length}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-blue-200/80 dark:border-blue-500/30 bg-blue-50/20 p-3 flex flex-col gap-0.5 shadow-2xs">
          <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400 uppercase tracking-wide flex items-center gap-1">
            <HardHat size={12} /> Active on This Site
          </span>
          <span className="text-lg font-semibold text-blue-800 dark:text-blue-300 tabular-nums">
            {activeOnSiteCount}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50/30 p-3 flex flex-col gap-0.5 shadow-2xs">
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 uppercase tracking-wide flex items-center gap-1">
            <Clock size={12} /> Pending HO
          </span>
          <span className="text-lg font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
            {pendingCount}
          </span>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-lg border border-slate-200 dark:border-obsidian-700 p-3 flex flex-col gap-0.5 shadow-2xs">
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1">
            <XCircle size={12} /> Inactive
          </span>
          <span className="text-lg font-semibold text-slate-700 dark:text-zinc-200 tabular-nums">
            {inactiveCount}
          </span>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-4">
        <div className="flex-1">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search site partners by name, code, contact person..."
          />
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-obsidian-800 p-1 rounded-lg self-start sm:self-auto border border-slate-200 dark:border-obsidian-700 flex-wrap">
          {[
            { key: 'all', label: `All Site Partners (${partners.length})` },
            { key: 'active_on_site', label: `Active on Site (${activeOnSiteCount})` },
            { key: 'pending_approval', label: `Pending HO (${pendingCount})` },
            { key: 'inactive', label: `Inactive (${inactiveCount})` },
          ].map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key as any)}
              className={[
                'px-3 py-1 text-xs font-medium rounded-md transition-all cursor-pointer',
                statusFilter === key
                  ? 'bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100 shadow-2xs font-semibold'
                  : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Table / Cards / Empty State */}
      {isLoading && (
        <div className="py-12 text-center text-sm text-slate-400 dark:text-zinc-400">
          Loading site business partners…
        </div>
      )}

      {!isLoading && filteredPartners.length === 0 && (
        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-8 text-center my-4">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-obsidian-800 text-slate-400 dark:text-zinc-400 flex items-center justify-center mx-auto mb-3">
            <Building2 size={24} />
          </div>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100 mb-1">
            {search ? 'No Matching Partners' : 'No Business Partners on This Site'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto mb-4">
            {search
              ? 'No business partners matched your search query on this site.'
              : 'Select an approved partner from the Corporate Master Directory or register a walk-in subcontractor at the gate.'}
          </p>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setCorporateModalOpen(true)}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 hover:bg-slate-200 dark:hover:bg-obsidian-700 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <Building2 size={13} className="text-blue-700 dark:text-blue-400" />
              <span>+ Select from Corporate Master</span>
            </button>
            <button
              type="button"
              onClick={() => setIsDirectRegisterModalOpen(true)}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <Plus size={13} />
              <span>+ Direct Site Register Subcontractor</span>
            </button>
          </div>
        </div>
      )}

      {!isLoading && filteredPartners.length > 0 && (
        <>
          <BusinessPartnerTable
            data={filteredPartners}
            onRowClick={openEdit}
          />
          <BusinessPartnerCardList
            data={filteredPartners}
            onCardClick={openEdit}
          />
          <p className="mt-3 text-xs text-slate-400 dark:text-zinc-400">
            Showing {filteredPartners.length} of {partners.length} business partners on this site
          </p>
        </>
      )}

      {/* SlidePanel for Add / Edit */}
      <SlidePanel
        open={panelOpen}
        onClose={closePanel}
        title={editingPartner ? 'Edit business partner' : 'Add business partner'}
      >
        <BusinessPartnerForm
          partner={editingPartner}
          onSave={handleSave}
          onDelete={handleDelete}
          onCancel={closePanel}
          checkUniqueCode={checkUniqueCode}
          suggestNextCode={suggestNextCode}
        />
      </SlidePanel>

      {/* Direct Site Subcontractor Walk-In Registration Modal */}
      <DirectSitePartnerRegisterModal
        isOpen={isDirectRegisterModalOpen}
        onClose={() => setIsDirectRegisterModalOpen(false)}
        onSuccess={(newPartner) => {
          addPartnerDirectly(newPartner);
          refresh(true);
        }}
      />
    </>
  )}
</div>
);
}
