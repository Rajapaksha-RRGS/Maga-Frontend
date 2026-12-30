/**
 * equipmentService.ts
 *
 * Real API service for equipment CRUD connected to backend PostgreSQL,
 * with fallback to mock data when backend is offline.
 *
 * Backend endpoints:
 *   GET    /api/equipment
 *   GET    /api/equipment/:id
 *   POST   /api/equipment
 *   PUT    /api/equipment/:id
 *   PATCH  /api/equipment/:id/status
 *   DELETE /api/equipment/:id
 */

export interface EquipmentUnitRate {
  id?: string;
  equipmentId?: string;
  unit: string;
  erpBillingCode?: string;
  rate: number;
  minUtilization?: number;
}

export interface Equipment {
  id: string;
  corporateEquipmentId?: string;
  code: string;
  vehicleNo?: string;
  magaNo?: string;
  name: string;
  type?: string;
  condition?: 'DRY' | 'WET';
  costRate?: number;
  primaryUnit?: string;      // 'Days' | 'Hrs' | 'EX.hrs' | 'mth' | 'm2' | 'km' | 'ton' | 'tri'
  availableUnits?: string[]; // subset; empty = all units available
  unitRates?: EquipmentUnitRate[];
  ownerPartnerId?: string | null;
  businessPartnerId?: string | null;
  businessPartner?: string | null;
  businessPartnerCode?: string;
  status: 'active' | 'inactive';
}

export interface DuplicateEquipmentMatch {
  id: string;
  code: string;
  name: string;
  vehicleNo: string;
  type: string;
  condition: 'DRY' | 'WET' | string;
  primaryUnit: string;
  costRate: number;
  status: string;
  businessPartnerId: string | null;
  businessPartnerCode: string;
  businessPartnerName: string;
  matchState: 'SAME_SITE' | 'OTHER_SITE' | 'AVAILABLE';
  activeProject: {
    id: string;
    projectCode: string;
    projectName: string;
  } | null;
}

export type EquipmentFormData = Omit<Equipment, 'id' | 'status'>;

import { API_URL, apiFetch } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';

function mapEquipment(item: any): Equipment {
  const rawRate = item.costRate ?? item.cost_rate;
  const ownerPartnerId = item.ownerPartnerId || item.businessPartnerId || null;
  return {
    id: item.id,
    corporateEquipmentId: item.corporateEquipmentId || undefined,
    code: item.code || '',
    vehicleNo: item.vehicleNo || item.vehicle_no || item.code || '',
    magaNo: item.magaNo || item.maga_no || '',
    name: item.name,
    type: item.type || '',
    condition: (item.condition || 'DRY').toUpperCase() as 'DRY' | 'WET',
    costRate: rawRate !== null && rawRate !== undefined && !isNaN(Number(rawRate)) ? Number(rawRate) : 0,
    primaryUnit: item.primaryUnit || item.primary_unit || 'Hrs',
    availableUnits: Array.isArray(item.availableUnits || item.available_units)
      ? (item.availableUnits || item.available_units)
      : [],
    unitRates: Array.isArray(item.unitRates) ? item.unitRates : [],
    ownerPartnerId,
    businessPartnerId: ownerPartnerId,
    businessPartner: item.businessPartner || null,
    businessPartnerCode: item.businessPartnerCode || '',
    status: item.status === 'inactive' ? 'inactive' : 'active',
  };
}

export async function checkDuplicate(params: {
  code?: string;
  vehicleNo?: string;
}): Promise<DuplicateEquipmentMatch[]> {
  const qs = new URLSearchParams();
  if (params.code?.trim()) qs.append('code', params.code.trim());
  if (params.vehicleNo?.trim()) qs.append('vehicleNo', params.vehicleNo.trim());
  if (!qs.toString()) return [];
  const res = await apiFetch(`${API_URL}/equipment/check-duplicate?${qs.toString()}`);
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  return Array.isArray(data?.matches) ? data.matches : [];
}

export async function getAll(forceRefresh = false): Promise<Equipment[]> {
  return cacheManager.fetchWithCache('equipment:list', async () => {
    const res = await apiFetch(`${API_URL}/equipment`);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || `Failed to fetch equipment (${res.status})`);
    }
    const data = await res.json();
    if (Array.isArray(data)) {
      return data.map(mapEquipment);
    }
    return [];
  }, null, forceRefresh);
}

export async function getById(id: string): Promise<Equipment> {
  return cacheManager.fetchWithCache(`equipment:id:${id}`, async () => {
    const res = await apiFetch(`${API_URL}/equipment/${id}`);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || `Failed to fetch equipment details (${res.status})`);
    }
    const data = await res.json();
    return mapEquipment(data);
  });
}

export async function create(data: EquipmentFormData): Promise<Equipment> {
  const res = await apiFetch(`${API_URL}/equipment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to create equipment');
  }
  const created = await res.json();
  cacheManager.invalidate('equipment');
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('corporate:equipment');
  return mapEquipment(created);
}

export async function update(id: string, data: Partial<EquipmentFormData>): Promise<Equipment> {
  const res = await apiFetch(`${API_URL}/equipment/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to update equipment');
  }
  const updated = await res.json();
  cacheManager.invalidate('equipment');
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('corporate:equipment');
  return mapEquipment(updated);
}

export async function deactivate(id: string): Promise<Equipment> {
  const res = await apiFetch(`${API_URL}/equipment/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'inactive' }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to deactivate equipment');
  }
  const updated = await res.json();
  cacheManager.invalidate('equipment');
  return mapEquipment(updated);
}

export async function deleteEquipment(id: string): Promise<void> {
  const res = await apiFetch(`${API_URL}/equipment/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to delete equipment');
  }
  cacheManager.invalidate('equipment');
}

export async function batchImportErp(items: any[]): Promise<{
  success: boolean;
  committed?: boolean;
  error?: string;
  importedCount: number;
  failedCount: number;
  errors: Array<{ row?: number; code: string; name?: string; field?: string; reason: string; suggestion?: string }>;
  equipment: Equipment[];
}> {
  const res = await apiFetch(`${API_URL}/equipment/batch-erp-import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  const result = await res.json().catch(() => null);
  if (res.status === 422 && result) {
    const errors = Array.isArray(result.errors) ? result.errors : [];
    return {
      success: false,
      committed: false,
      error: result.error || 'Import rejected due to validation errors. No equipment was imported.',
      importedCount: 0,
      failedCount: result.failedCount ?? errors.length,
      errors,
      equipment: [],
    };
  }
  if (!res.ok) {
    throw new Error(result?.error || 'Failed to batch import equipment from ERP');
  }
  cacheManager.invalidate('equipment');
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('corporate:equipment');
  const rawList = Array.isArray(result.equipment)
    ? result.equipment
    : Array.isArray(result.items)
    ? result.items
    : [];
  const errors = Array.isArray(result.errors) ? result.errors : [];
  return {
    success: true,
    committed: true,
    importedCount: result.importedCount ?? result.count ?? rawList.length,
    failedCount: result.failedCount ?? errors.length,
    errors,
    equipment: rawList.map(mapEquipment),
  };
}


