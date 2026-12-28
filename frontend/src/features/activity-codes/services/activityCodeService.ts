/**
 * activityCodeService.ts
 *
 * API service for Project Activity Codes (MF_L_ACTIVITY_CODE), paginated ERP Master
 * catalog queries (MF_G_ACTIVITY_CODE ~10,000 rows), and strict ALL-OR-NOTHING
 * Monitoring Dept Excel import (preview, commit, template, error report, audit history).
 */
import { API_URL, apiFetch } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';

export type ActivitySource = 'ERP_MASTER' | 'MONITORING_EXCEL' | 'SUPER_ADMIN' | 'SITE_CUSTOM';
export type ActivityExportMode = 'SELF' | 'ROLLUP_PARENT';

export interface ActivityCode {
  id: string;
  code: string;
  description: string;
  unit?: string | null;
  projectId?: string;
  projectCode?: string;
  parentActivityId?: string | null;
  isDerived?: boolean;
  source?: ActivitySource;
  exportMode?: ActivityExportMode;
  status?: 'active' | 'inactive';
  importBatchId?: string | null;
  subActivityOrigin?: ActivitySource | null;
  canAddSiteSub?: boolean;
  corporateActivityCodeId?: string | null;
  corporateActivityCode?: {
    id: string;
    code: string;
    description: string;
    unit?: string | null;
  } | null;
  parentActivity?: {
    id: string;
    code: string;
    description: string;
    source?: ActivitySource;
    exportMode?: ActivityExportMode;
  } | null;
  derivedCount?: number;
}

export interface ActivityCodeFormData {
  code: string;
  description: string;
  unit?: string | null;
  projectId?: string;
  projectCode?: string;
  parentActivityId?: string | null;
  isDerived?: boolean;
  asOfficial?: boolean;
  status?: 'active' | 'inactive';
}

export interface PaginatedCorporateActivityResponse {
  items: Array<{
    id: string;
    code: string;
    description: string;
    unit?: string | null;
    codeType?: 'MASTER' | 'STANDALONE';
    createdAt?: string;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ActivityImportError {
  row: number;
  code: string;
  baseCode: string;
  description: string;
  unit: string;
  field: string;
  reason: string;
  suggestion: string;
}

export interface ActivityPreviewRow {
  rowNumber: number;
  code: string;
  description: string;
  unit: string;
  baseCode: string;
  baseMasterDescription: string | null;
  classification: 'STANDARD_MASTER' | 'DERIVED_CHILD' | 'STANDALONE_SPECIAL';
  action: 'NEW_MASTER' | 'NEW_DERIVED' | 'NEW_STANDALONE' | 'UPDATE' | 'PROMOTE_TO_OFFICIAL' | 'ERROR';
  isValid: boolean;
  errors: ActivityImportError[];
}

export interface ActivityExcelPreviewResponse {
  fileName: string;
  detectedColumns: string[];
  canCommit: boolean;
  summary: {
    totalRows: number;
    newMasters: number;
    newDerived: number;
    newStandalone: number;
    updates: number;
    errorCount: number;
    missingMasterCount: number;
  };
  rows: ActivityPreviewRow[];
  errors: ActivityImportError[];
}

export interface ActivityImportBatch {
  id: string;
  projectId: string;
  fileName: string;
  uploadedByName?: string | null;
  uploadedByRole: string;
  source: string;
  status: 'COMMITTED' | 'REJECTED';
  totalRows: number;
  insertedCount: number;
  updatedCount: number;
  failedCount: number;
  errorSummary?: ActivityImportError[] | null;
  createdAt: string;
}

function mapActivityCode(item: any): ActivityCode {
  return {
    id: item.id,
    code: item.code,
    description: item.description || item.code,
    unit: item.unit || null,
    projectId: item.projectId,
    projectCode: item.projectCode || undefined,
    parentActivityId: item.parentActivityId || null,
    isDerived: Boolean(item.isDerived),
    source: item.source || undefined,
    exportMode: item.exportMode || undefined,
    status: item.status === 'inactive' ? 'inactive' : 'active',
    importBatchId: item.importBatchId || null,
    subActivityOrigin: item.subActivityOrigin || null,
    canAddSiteSub: item.canAddSiteSub,
    corporateActivityCodeId: item.corporateActivityCodeId || null,
    corporateActivityCode: item.corporateActivityCode || null,
    parentActivity: item.parentActivity || null,
    derivedCount: item._count?.derivedActivities ?? 0,
  };
}

export async function getAll(
  params?: string | { projectId?: string; projectCode?: string; status?: 'active' | 'inactive' | 'all' },
  forceRefresh: boolean = false
): Promise<ActivityCode[]> {
  const opts = typeof params === 'string' ? { projectCode: params } : (params || {});
  const qs = new URLSearchParams();
  if (opts.projectId) qs.set('projectId', opts.projectId);
  if (opts.projectCode) qs.set('projectCode', opts.projectCode);
  if (opts.status) qs.set('status', opts.status);

  const cacheKey = qs.toString() ? `activity-codes:list:${qs.toString()}` : 'activity-codes:list';
  return cacheManager.fetchWithCache(
    cacheKey,
    async () => {
      const url = qs.toString()
        ? `${API_URL}/activity-codes?${qs.toString()}`
        : `${API_URL}/activity-codes`;
      const res = await apiFetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || `Failed to fetch activity codes (${res.status})`);
      }
      const data = await res.json();
      return Array.isArray(data) ? data.map(mapActivityCode) : [];
    },
    null,
    forceRefresh
  );
}

/**
 * Fetches server-side paginated ERP Master activity codes (safe for ~10,000+ rows).
 * Intentionally skips caching the full catalog in browser memory.
 */
export async function fetchCorporateMasterPage(params: {
  page: number;
  limit: number;
  search?: string;
  unit?: string;
  codeType?: 'all' | 'MASTER' | 'STANDALONE';
}): Promise<PaginatedCorporateActivityResponse> {
  const qs = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
  });
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.unit && params.unit !== 'all') qs.set('unit', params.unit);
  if (params.codeType && params.codeType !== 'all') qs.set('codeType', params.codeType);

  const res = await apiFetch(`${API_URL}/activity-codes/corporate-master?${qs.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to load ERP Master catalog');
  }
  return res.json();
}

export async function isCodeUnique(code: string, excludeId?: string): Promise<boolean> {
  const codes = await getAll();
  return !codes.some((c) => c.code.toLowerCase() === code.toLowerCase() && c.id !== excludeId);
}

export async function create(data: ActivityCodeFormData): Promise<ActivityCode> {
  const res = await apiFetch(`${API_URL}/activity-codes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || `Failed to create activity code "${data.code}"`);
  }
  const item = await res.json();
  cacheManager.invalidate('activity-codes');
  cacheManager.invalidate('reports');
  return mapActivityCode(item);
}

export async function importFromCorporate(
  items: Array<{ id?: string; code: string; description: string; unit?: string | null }>,
  targetProject?: { projectId?: string; projectCode?: string } | string
): Promise<{ success: boolean; importedCount: number; insertedCount?: number; updatedCount?: number }> {
  const body: Record<string, any> = { items };
  if (typeof targetProject === 'string') {
    body.projectCode = targetProject;
  } else if (targetProject) {
    if (targetProject.projectId) body.projectId = targetProject.projectId;
    if (targetProject.projectCode) body.projectCode = targetProject.projectCode;
  }

  const res = await apiFetch(`${API_URL}/activity-codes/import-from-corporate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to import activity codes from corporate master');
  }
  const data = await res.json();
  cacheManager.invalidate('activity-codes');
  cacheManager.invalidate('reports');
  return data;
}

export async function update(id: string, data: Partial<ActivityCodeFormData>): Promise<ActivityCode> {
  const res = await apiFetch(`${API_URL}/activity-codes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || `Failed to update activity code "${data.code}"`);
  }
  const item = await res.json();
  cacheManager.invalidate('activity-codes');
  cacheManager.invalidate('reports');
  return mapActivityCode(item);
}

export async function updateStatus(id: string, status: 'active' | 'inactive'): Promise<ActivityCode> {
  const res = await apiFetch(`${API_URL}/activity-codes/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to update activity code status');
  }
  const item = await res.json();
  cacheManager.invalidate('activity-codes');
  cacheManager.invalidate('reports');
  return mapActivityCode(item);
}

export async function remove(id: string): Promise<void> {
  const res = await apiFetch(`${API_URL}/activity-codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to delete activity code');
  }
  cacheManager.invalidate('activity-codes');
  cacheManager.invalidate('reports');
}

// ── Monitoring Dept Excel Import & Audit APIs ────────────────────────────────

function triggerBlobDownload(blob: Blob, fallbackName: string, contentDisposition?: string | null) {
  let fileName = fallbackName;
  const match = contentDisposition?.match(/filename="?([^"]+)"?/i);
  if (match?.[1]) fileName = match[1];

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function downloadExcelTemplate(): Promise<void> {
  const res = await apiFetch(`${API_URL}/activity-codes/excel/template`);
  if (!res.ok) throw new Error('Failed to download template');
  const blob = await res.blob();
  triggerBlobDownload(blob, 'monitoring_activity_codes_template.xlsx', res.headers.get('content-disposition'));
}

export async function previewExcelImport(
  file: File,
  projectId?: string
): Promise<ActivityExcelPreviewResponse> {
  const form = new FormData();
  form.append('file', file);
  if (projectId) form.append('projectId', projectId);

  const res = await apiFetch(`${API_URL}/activity-codes/excel/preview`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || 'Failed to preview Excel file');
  return data;
}

export async function commitExcelImport(
  file: File,
  opts?: { projectId?: string; uploadedByName?: string }
): Promise<{
  committed: boolean;
  error?: string;
  projectLabel?: string;
  batch: ActivityImportBatch;
  summary: ActivityExcelPreviewResponse['summary'];
  rows: ActivityPreviewRow[];
  errors: ActivityImportError[];
}> {
  const form = new FormData();
  form.append('file', file);
  if (opts?.projectId) form.append('projectId', opts.projectId);
  if (opts?.uploadedByName) form.append('uploadedByName', opts.uploadedByName);

  const res = await apiFetch(`${API_URL}/activity-codes/excel/commit`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (res.status === 422 && data) {
    return data; // Strict all-or-nothing rejection payload
  }
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to commit Excel import');
  }
  cacheManager.invalidate('activity-codes');
  cacheManager.invalidate('reports');
  return data;
}

export async function downloadErrorReportExcel(params: {
  fileName: string;
  errors: ActivityImportError[];
  projectLabel?: string;
}): Promise<void> {
  const res = await apiFetch(`${API_URL}/activity-codes/excel/error-report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error('Failed to generate error report Excel');
  const blob = await res.blob();
  triggerBlobDownload(blob, 'activity_code_errors.xlsx', res.headers.get('content-disposition'));
}

export async function getImportBatches(projectId?: string): Promise<ActivityImportBatch[]> {
  const url = projectId
    ? `${API_URL}/activity-codes/import-batches?projectId=${encodeURIComponent(projectId)}`
    : `${API_URL}/activity-codes/import-batches`;
  const res = await apiFetch(url);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to load import history');
  }
  return res.json();
}
