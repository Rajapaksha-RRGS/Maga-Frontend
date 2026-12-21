import { useState, useMemo } from 'react';
import { Building2, Plus, HardHat, XCircle, Mail, Hash } from 'lucide-react';
import { useBusinessPartners } from '../features/business-partners/hooks/useBusinessPartners';
import BusinessPartnerTable from '../features/business-partners/components/BusinessPartnerTable';
import BusinessPartnerCardList from '../features/business-partners/components/BusinessPartnerCardList';
import BusinessPartnerForm from '../features/business-partners/components/BusinessPartnerForm';
import DirectSitePartnerRegisterModal from '../features/business-partners/components/DirectSitePartnerRegisterModal';
import BusinessPartnerErpMasterView from '../features/business-partners/components/BusinessPartnerErpMasterView';
import SendToHeadOfficeModal from '../features/employees/components/SendToHeadOfficeModal';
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
  const [isSendHoModalOpen, setIsSendHoModalOpen] = useState(false);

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
  const unsentHoCount = partners.filter((bp) => bp.isDirectRegistered && !bp.hoEmailSentAt).length;
  const tempCodeCount = partners.filter(
    (bp) => /-TMP-/i.test(bp.code || '') || /^BP-TMP/i.test(bp.code || '')
  ).length;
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
                  id="bp-send-ho-btn"
                  variant={unsentHoCount > 0 ? 'secondary' : 'outline'}
                  icon={<Mail size={15} />}
                  title="Email unsent direct-registered Business Partners & workers to Head Office"
                  onClick={() => setIsSendHoModalOpen(true)}
                >
                  Send to Head Office{unsentHoCount > 0 ? ` (${unsentHoCount})` : ''}
                </Button>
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

      {/* Action Banner when new BPs haven't been emailed to Head Office */}
      {unsentHoCount > 0 && (
        <div className="mb-4 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 text-blue-900 dark:text-blue-200 font-medium">
            <Mail size={15} className="text-blue-700 dark:text-blue-400 shrink-0" />
            <span>
              <strong>{unsentHoCount}</strong> newly registered Business Partner{unsentHoCount !== 1 ? 's are' : ' is'} active on site and waiting to be emailed to Head Office.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsSendHoModalOpen(true)}
            className="self-start sm:self-auto px-3.5 min-h-[38px] rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold text-xs transition-colors cursor-pointer"
          >
            Open Dispatch Center
          </button>
        </div>
      )}

      {/* Clickable Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-5">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={[
            'text-left bg-white dark:bg-obsidian-900 rounded-2xl border p-3.5 flex flex-col gap-1 transition-all cursor-pointer',
            statusFilter === 'all'
              ? 'border-blue-500 dark:border-blue-400 ring-1 ring-blue-500/30'
              : 'border-slate-200 dark:border-obsidian-700 hover:border-slate-300 dark:hover:border-obsidian-600',
          ].join(' ')}
        >
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1.5">
            <Building2 size={12} /> Total Partners
          </span>
          <span className="text-xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
            {partners.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('active_on_site')}
          className={[
            'text-left bg-white dark:bg-obsidian-900 rounded-2xl border p-3.5 flex flex-col gap-1 transition-all cursor-pointer',
            statusFilter === 'active_on_site'
              ? 'border-emerald-500 dark:border-emerald-400 ring-1 ring-emerald-500/30'
              : 'border-slate-200 dark:border-obsidian-700 hover:border-emerald-300 dark:hover:border-emerald-500/40',
          ].join(' ')}
        >
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 uppercase tracking-wide flex items-center gap-1.5">
            <HardHat size={12} /> Active on Site
          </span>
          <span className="text-xl font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
            {activeOnSiteCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('unsent_ho')}
          className={[
            'text-left bg-white dark:bg-obsidian-900 rounded-2xl border p-3.5 flex flex-col gap-1 transition-all cursor-pointer',
            statusFilter === 'unsent_ho'
              ? 'border-blue-500 dark:border-blue-400 ring-1 ring-blue-500/30'
              : 'border-blue-200/80 dark:border-blue-500/30 hover:border-blue-400',
          ].join(' ')}
        >
          <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400 uppercase tracking-wide flex items-center gap-1.5">
            <Mail size={12} /> Unsent to HO
          </span>
          <span className="text-xl font-bold text-blue-800 dark:text-blue-300 tabular-nums">
            {unsentHoCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('temp_code')}
          className={[
            'text-left bg-white dark:bg-obsidian-900 rounded-2xl border p-3.5 flex flex-col gap-1 transition-all cursor-pointer',
            statusFilter === 'temp_code'
              ? 'border-amber-500 dark:border-amber-400 ring-1 ring-amber-500/30'
              : 'border-amber-200/80 dark:border-amber-500/30 hover:border-amber-400',
          ].join(' ')}
        >
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 uppercase tracking-wide flex items-center gap-1.5">
            <Hash size={12} /> Temp Code
          </span>
          <span className="text-xl font-bold text-amber-800 dark:text-amber-300 tabular-nums">
            {tempCodeCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('inactive')}
          className={[
            'text-left bg-white dark:bg-obsidian-900 rounded-2xl border p-3.5 flex flex-col gap-1 transition-all cursor-pointer col-span-2 lg:col-span-1',
            statusFilter === 'inactive'
              ? 'border-slate-500 dark:border-zinc-400 ring-1 ring-slate-500/30'
              : 'border-slate-200 dark:border-obsidian-700 hover:border-slate-300 dark:hover:border-obsidian-600',
          ].join(' ')}
        >
          <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-1.5">
            <XCircle size={12} /> Inactive
          </span>
          <span className="text-xl font-bold text-slate-700 dark:text-zinc-200 tabular-nums">
            {inactiveCount}
          </span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-4">
        <div className="flex-1">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search by name, code, BR number, contact person..."
          />
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-obsidian-800 p-1 rounded-xl self-start sm:self-auto border border-slate-200 dark:border-obsidian-700 flex-wrap">
          {[
            { key: 'all', label: `All (${partners.length})` },
            { key: 'active_on_site', label: `On Site (${activeOnSiteCount})` },
            { key: 'unsent_ho', label: `Unsent HO (${unsentHoCount})` },
            { key: 'temp_code', label: `Temp Code (${tempCodeCount})` },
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

      {/* Unified Send to Head Office Dispatch Command Center */}
      <SendToHeadOfficeModal
        isOpen={isSendHoModalOpen}
        onClose={() => setIsSendHoModalOpen(false)}
        onSuccess={() => {
          void refresh(true);
        }}
        initialFocus="partners"
      />
    </>
  )}
</div>
);
}
