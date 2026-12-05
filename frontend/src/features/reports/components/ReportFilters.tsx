/**
 * ReportFilters.tsx — Dynamic filter bar for report generation.
 *
 * Filter rules per acceptance criteria:
 *   - Date range (From/To): Always shown.
 *   - Employee: Text search, always shown.
 *   - Business Partner: Dropdown, shown for 'summary', 'day-ot-summary', and 'bp-bill'; hidden for 'erp-upload'.
 *   - Activity Code: Dropdown/search, shown ONLY for 'erp-upload'; hidden for others.
 *   - Run report button.
 */
import type { ReportFilters as Filters, ReportType } from '../services/reportService';
import { Search, RotateCcw, Play } from 'lucide-react';
import SearchableBusinessPartnerSelect, { type BusinessPartnerFilterOption } from '../../../components/SearchableBusinessPartnerSelect';
import Select from '../../../components/Select';
import Button from '../../../components/Button';

interface Props {
  activeTab: ReportType;
  filters: Filters;
  onFilterChange: (key: keyof Filters, value: string) => void;
  onResetFilters: () => void;
  onQuery: () => void;
  isLoading: boolean;
  isLoadingActivityCodes?: boolean;
  businessPartners: (BusinessPartnerFilterOption | string)[];
  activityCodes: { code: string; description: string }[];
}

const INPUT_CLASS =
  'w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-sm text-slate-800 dark:text-zinc-100 min-h-[44px] focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-colors placeholder:text-slate-400';

const LABEL_CLASS =
  'text-xs font-medium text-slate-700 dark:text-zinc-200';

export default function ReportFiltersBar({
  activeTab,
  filters,
  onFilterChange,
  onResetFilters,
  onQuery,
  isLoading,
  isLoadingActivityCodes = false,
  businessPartners,
  activityCodes,
}: Props) {
  const showBusinessPartner = activeTab !== 'erp-upload' && activeTab !== 'equipment-erp-upload';
  const showActivityCode = activeTab === 'erp-upload' || activeTab === 'equipment-erp-upload';
  const showEmployeeType =
    activeTab !== 'equipment-running-chart' &&
    activeTab !== 'equipment-summary' &&
    activeTab !== 'equipment-erp-upload';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onQuery();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-300 dark:border-obsidian-700 p-4 shadow-2xs"
    >
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 ${
          showEmployeeType ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
        } gap-3.5 items-end`}
      >
        {/* Date From */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filter-date-from" className={LABEL_CLASS}>
            From date
          </label>
          <input
            id="filter-date-from"
            type="date"
            value={filters.dateFrom ?? ''}
            onChange={(e) => onFilterChange('dateFrom', e.target.value)}
            className={`${INPUT_CLASS} font-mono`}
          />
        </div>

        {/* Date To */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filter-date-to" className={LABEL_CLASS}>
            To date
          </label>
          <input
            id="filter-date-to"
            type="date"
            value={filters.dateTo ?? ''}
            onChange={(e) => onFilterChange('dateTo', e.target.value)}
            className={`${INPUT_CLASS} font-mono`}
          />
        </div>

        {/* Employee Search */}
        <div className="flex flex-col gap-1">
          <label htmlFor="filter-employee" className={LABEL_CLASS}>
            Employee
          </label>
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none"
            />
            <input
              id="filter-employee"
              type="text"
              placeholder="Search name…"
              value={filters.employeeQuery ?? ''}
              onChange={(e) => onFilterChange('employeeQuery', e.target.value)}
              className={`${INPUT_CLASS} pl-9`}
            />
          </div>
        </div>

        {/* Employee Type Filter — Internal / External */}
        {showEmployeeType && (
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-employee-type" className={LABEL_CLASS}>
              Employee type
            </label>
            <Select
              id="filter-employee-type"
              value={filters.employeeType ?? ''}
              onChange={(e) => onFilterChange('employeeType', e.target.value)}
            >
              <option value="">All Employee Types</option>
              <option value="INTERNAL">Internal (Direct)</option>
              <option value="SUPPLY">Supply Labor</option>
              <option value="FOREIGN">Foreign Worker</option>
            </Select>
          </div>
        )}

        {/* Business Partner Filter — Shown for Summary, Day & OT Summary, BP Bill */}
        {showBusinessPartner && (
          <div className="flex flex-col gap-1">
            <label className={LABEL_CLASS}>
              Business partner
            </label>
            <SearchableBusinessPartnerSelect
              value={filters.businessPartner ?? ''}
              onChange={(val) => onFilterChange('businessPartner', val)}
              options={businessPartners}
              placeholder="All business partners"
              allLabel="All business partners"
            />
          </div>
        )}

        {/* Activity Code Filter — Shown ONLY for ERP Upload Export */}
        {showActivityCode && (
          <div className="flex flex-col gap-1">
            <label htmlFor="filter-activity" className={LABEL_CLASS}>
              Activity code
            </label>
            <Select
              id="filter-activity"
              value={filters.activityCode ?? ''}
              onChange={(e) => onFilterChange('activityCode', e.target.value)}
              disabled={isLoadingActivityCodes}
              className="font-mono"
            >
              <option value="">
                {isLoadingActivityCodes
                  ? 'Loading activities…'
                  : activityCodes.length === 0
                  ? 'No activities in selected dates'
                  : 'All activity codes'}
              </option>
              {activityCodes.map((act) => (
                <option key={act.code} value={act.code}>
                  {act.code} — {act.description}
                </option>
              ))}
            </Select>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-2 sm:col-span-2 md:col-span-3 lg:col-span-1">
          <Button
            type="submit"
            variant="primary"
            className="flex-1"
            icon={<Play size={14} className="fill-current" />}
            isLoading={isLoading}
            loadingText="Loading…"
          >
            Run / Filter
          </Button>

          {(filters.employeeQuery || filters.businessPartner || filters.activityCode || filters.employeeType || filters.dateFrom || filters.dateTo) && (
            <Button
              type="button"
              variant="outline"
              onClick={onResetFilters}
              title="Reset filters"
              aria-label="Reset filters"
              className="px-0 w-[44px] min-w-[44px]"
              icon={<RotateCcw size={15} />}
            />
          )}
        </div>
      </div>
    </form>
  );
}
