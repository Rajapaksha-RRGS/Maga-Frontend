/**
 * BusinessPartnerTable.tsx
 *
 * Desktop table view for Business Partners using the core DataTable component.
 */
import DataTable, { type Column } from '../../../components/DataTable';
import type { BusinessPartner } from '../services/businessPartnerService';
import { Building2, Phone, Mail, HardHat, Truck, FileText, ExternalLink } from 'lucide-react';
import { getFileUrl } from '../../../config/api';

interface Props {
  data: BusinessPartner[];
  onRowClick: (partner: BusinessPartner) => void;
}

const columns: Column<BusinessPartner>[] = [
  {
    header: 'Code',
    accessor: 'code',
    className: 'w-[100px]',
    render: (bp) => (
      <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-800 dark:text-zinc-100 border border-slate-200 dark:border-obsidian-700">
        {bp.code}
      </span>
    ),
  },
  {
    header: 'Business Partner Name',
    accessor: 'name',
    render: (bp) => (
      <div className="flex items-center gap-2">
        <div className="w-7 h-7 rounded-md bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
          <Building2 size={14} />
        </div>
        <div>
          <span className="font-medium text-slate-800 dark:text-zinc-100 block text-sm">{bp.name}</span>
          {(bp.brNumber || bp.documentUrl) && (
            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
              {bp.brNumber && (
                <span className="text-[10px] font-semibold bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-300 px-1.5 py-0.5 rounded border border-slate-200 dark:border-obsidian-700 font-mono">
                  BR: {bp.brNumber}
                </span>
              )}
              {bp.documentUrl && (
                <a
                  href={getFileUrl(bp.documentUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 rounded hover:bg-blue-100 dark:hover:bg-blue-500/20"
                  title="View Scanned Dossier (BR / Owner NIC)"
                >
                  <FileText size={10} />
                  <span>PDF</span>
                  <ExternalLink size={8} />
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    ),
  },
  {
    header: 'Contact Person',
    accessor: 'contactPerson',
    render: (bp) => (
      <span className="text-slate-700 dark:text-zinc-200 text-sm">
        {bp.contactPerson || '—'}
      </span>
    ),
  },
  {
    header: 'Phone / Email',
    accessor: 'phone',
    render: (bp) => (
      <div className="flex flex-col gap-0.5 text-xs">
        {bp.phone && (
          <span className="flex items-center gap-1 font-mono text-slate-600 dark:text-zinc-300">
            <Phone size={12} className="text-slate-400 dark:text-zinc-400" />
            {bp.phone}
          </span>
        )}
        {bp.email && (
          <span className="flex items-center gap-1 text-slate-500 dark:text-zinc-400">
            <Mail size={12} className="text-slate-400 dark:text-zinc-400" />
            {bp.email}
          </span>
        )}
        {!bp.phone && !bp.email && <span className="text-slate-400 dark:text-zinc-400">—</span>}
      </div>
    ),
  },
  {
    header: 'Site Resources',
    accessor: 'siteWorkerCount',
    className: 'w-[160px] text-center',
    render: (bp) => {
      const hasWorkers = Boolean(bp.siteWorkerCount && bp.siteWorkerCount > 0);
      const hasEquipment = Boolean(bp.siteEquipmentCount && bp.siteEquipmentCount > 0);

      if (!hasWorkers && !hasEquipment) {
        return <span className="text-slate-400 dark:text-zinc-400 text-xs font-mono">—</span>;
      }

      return (
        <div className="flex items-center justify-center gap-1.5 flex-wrap">
          {hasWorkers && (
            <span
              className="inline-flex items-center gap-1 font-semibold text-[11px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30"
              title={`${bp.siteWorkerCount} active subcontractor workers deployed on this site`}
            >
              <HardHat size={11} className="text-blue-600 dark:text-blue-400" />
              <span>{bp.siteWorkerCount} lab.</span>
            </span>
          )}
          {hasEquipment && (
            <span
              className="inline-flex items-center gap-1 font-semibold text-[11px] px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40"
              title={`${bp.siteEquipmentCount} machinery / equipment active on this site`}
            >
              <Truck size={11} className="text-amber-600 dark:text-amber-400" />
              <span>{bp.siteEquipmentCount} eq.</span>
            </span>
          )}
        </div>
      );
    },
  },
  {
    header: 'Status',
    accessor: 'status',
    className: 'w-[120px] text-center',
    render: (bp) => {
      const isTempCode = /-TMP-/i.test(bp.code || '') || /^BP-TMP/i.test(bp.code || '');
      const isUnsentHo = Boolean(bp.isDirectRegistered && !bp.hoEmailSentAt);
      return (
        <div className="flex flex-col items-center gap-1">
          <span
            className={[
              'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium',
              bp.status === 'inactive'
                ? 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-obsidian-700'
                : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-500/30',
            ].join(' ')}
          >
            <span
              className={[
                'w-1.5 h-1.5 rounded-full',
                bp.status === 'inactive' ? 'bg-slate-400' : 'bg-emerald-500',
              ].join(' ')}
            />
            {bp.status === 'inactive' ? 'Inactive' : 'Active'}
          </span>
          {isTempCode && (
            <span
              className="inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30"
              title="Click row to replace temporary code with official Head Office code"
            >
              Temp Code
            </span>
          )}
          {isUnsentHo && (
            <span
              className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30"
              title="Active on site. Details not yet emailed to Head Office."
            >
              <Mail size={9} />
              <span>Unsent to HO</span>
            </span>
          )}
        </div>
      );
    },
  },
];

export default function BusinessPartnerTable({ data, onRowClick }: Props) {
  return (
    <DataTable
      columns={columns}
      data={data}
      keyField="id"
      onRowClick={onRowClick}
    />
  );
}
