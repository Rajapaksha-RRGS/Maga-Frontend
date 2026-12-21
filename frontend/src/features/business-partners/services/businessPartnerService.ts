/**
 * businessPartnerService.ts
 *
 * Real API service for Business Partners (contractors & subcontractors)
 * connected to backend PostgreSQL, with fallback to in-memory mock data
 * when backend is offline.
 *
 * Backend endpoints:
 *   GET    /api/business-partners                 -> getAll()
 *   GET    /api/business-partners/:id             -> getById(id)
 *   GET    /api/business-partners/next-code       -> getNextPartnerCode()
 *   POST   /api/business-partners                 -> create(data)
 *   PUT    /api/business-partners/:id             -> update(id, data)
 *   PATCH  /api/business-partners/:id/status      -> toggleStatus(id)
 *   DELETE /api/business-partners/:id             -> remove(id)
 */

export interface BusinessPartner {
  id: string;
  code: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  nicNo?: string;
  brNumber?: string;
  documentUrl?: string;
  isDirectRegistered?: boolean;
  hoEmailSentAt?: string | null;
  registeredProjectId?: string | null;
  status: 'active' | 'inactive' | 'pending_approval' | 'rejected' | string;
  createdAt?: string;
  employeeCount?: number;
  equipmentCount?: number;
  siteWorkerCount?: number;
  siteEquipmentCount?: number;
  isActiveOnSite?: boolean;
  type?: string;
  rating?: string;
}

export interface BusinessPartnerFormData {
  code?: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  nicNo?: string;
  brNumber?: string;
  documentUrl?: string;
  status?: string;
}

import { API_URL, apiFetch } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';

// Backend response mapper
function mapPartner(raw: any): BusinessPartner {
  return {
    id: raw.id,
    code: raw.code,
    name: raw.name,
    contactPerson: raw.contactPerson || raw.contact_person || undefined,
    phone: raw.phone || undefined,
    email: raw.email || undefined,
    address: raw.address || undefined,
    nicNo: raw.nicNo || raw.nic_no || undefined,
    brNumber: raw.brNumber || raw.br_number || undefined,
    documentUrl: raw.documentUrl || raw.document_url || undefined,
    isDirectRegistered: Boolean(raw.isDirectRegistered ?? raw.is_direct_registered),
    hoEmailSentAt: raw.hoEmailSentAt || raw.ho_email_sent_at || null,
    registeredProjectId: raw.registeredProjectId || raw.registered_project_id || null,
    status: raw.status || 'active',
    type: raw.type || undefined,
    rating: raw.rating || undefined,
    createdAt: raw.createdAt || raw.created_at || undefined,
    employeeCount: raw.employeeCount ?? raw._count?.employees ?? undefined,
    equipmentCount: raw.equipmentCount ?? raw._count?.equipment ?? undefined,
    siteWorkerCount: raw.siteWorkerCount ?? 0,
    siteEquipmentCount: raw.siteEquipmentCount ?? 0,
    isActiveOnSite: raw.isActiveOnSite ?? (Boolean(raw.siteWorkerCount > 0 || raw.siteEquipmentCount > 0)),
  };
}

export async function getNextPartnerCode(): Promise<string> {
  const res = await apiFetch(`${API_URL}/business-partners/next-code`);
  if (res.ok) {
    const data = await res.json();
    return data.nextCode as string;
  }
  return 'BP1001001';
}

export interface DuplicateBpMatch {
  id: string;
  code: string;
  name: string;
  type?: string | null;
  brNumber?: string | null;
  nicNo?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  status: string;
  matchReason: 'brNumber' | 'name';
}

export async function checkDuplicate(params: {
  brNumber?: string;
  name?: string;
}): Promise<DuplicateBpMatch[]> {
  const qs = new URLSearchParams();
  if (params.brNumber?.trim()) qs.append('brNumber', params.brNumber.trim());
  if (params.name?.trim()) qs.append('name', params.name.trim());
  if (!qs.toString()) return [];
  const res = await apiFetch(`${API_URL}/business-partners/check-duplicate?${qs.toString()}`);
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  return Array.isArray(data?.matches) ? data.matches : [];
}

export interface PendingHoDispatchBpItem {
  id: string;
  code: string;
  name: string;
  type: string;
  brNumber: string | null;
  nicNo: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  documentUrl: string | null;
  registeredAt: string;
  siteWorkerCount: number;
  unsentLinkedWorkerCount: number;
  projectCode: string;
  projectName: string;
}

export interface PendingHoDispatchBpResponse {
  items: PendingHoDispatchBpItem[];
  total: number;
  config: {
    bpEmailConfigured: boolean;
    bpEmailEnvKey: string;
    smtpConfigured: boolean;
  };
}

export interface SendBpToHoResponse {
  success: boolean;
  sentCount: number;
  mock?: boolean;
  envKey?: string;
  message?: string;
  error?: string;
}

export async function getPendingHoDispatch(): Promise<PendingHoDispatchBpResponse> {
  const res = await apiFetch(`${API_URL}/business-partners/ho-dispatch-pending`);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to fetch unsent Business Partners for Head Office');
  }
  return data;
}

export async function sendToHeadOffice(partnerIds?: string[]): Promise<SendBpToHoResponse> {
  const res = await apiFetch(`${API_URL}/business-partners/send-to-ho`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(partnerIds && partnerIds.length > 0 ? { partnerIds } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to send Business Partners to Head Office');
  }
  cacheManager.invalidate('business-partners');
  return data;
}

export async function getAll(scope?: 'site' | 'corporate', forceRefresh: boolean = false): Promise<BusinessPartner[]> {
  const cacheKey = scope === 'corporate' ? 'business-partners:corporate' : 'business-partners:list';
  return cacheManager.fetchWithCache(cacheKey, async () => {
    const url = scope === 'corporate' ? `${API_URL}/business-partners?scope=corporate` : `${API_URL}/business-partners`;
    const res = await apiFetch(url);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || `Failed to fetch business partners (${res.status})`);
    }
    const data = await res.json();
    if (Array.isArray(data)) return data.map(mapPartner);
    return [];
  }, null, forceRefresh);
}

export async function getById(id: string): Promise<BusinessPartner | undefined> {
  return cacheManager.fetchWithCache(`business-partners:id:${id}`, async () => {
    const res = await apiFetch(`${API_URL}/business-partners/${encodeURIComponent(id)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || `Failed to fetch business partner (${res.status})`);
    }
    return mapPartner(await res.json());
  });
}

export async function create(data: BusinessPartnerFormData): Promise<BusinessPartner> {
  const res = await apiFetch(`${API_URL}/business-partners`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to create business partner');
  }
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('reports');
  return mapPartner(await res.json());
}

export async function update(id: string, data: Partial<BusinessPartnerFormData>): Promise<BusinessPartner> {
  const res = await apiFetch(`${API_URL}/business-partners/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to update business partner');
  }
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('reports');
  return mapPartner(await res.json());
}

export async function remove(id: string): Promise<void> {
  const res = await apiFetch(`${API_URL}/business-partners/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to delete business partner');
  }
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('reports');
}

export async function toggleStatus(id: string, currentStatus: 'active' | 'inactive' = 'active'): Promise<BusinessPartner> {
  const newStatus: 'active' | 'inactive' = currentStatus === 'active' ? 'inactive' : 'active';
  const res = await apiFetch(`${API_URL}/business-partners/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: newStatus }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || 'Failed to update business partner status');
  }
  cacheManager.invalidate('business-partners');
  cacheManager.invalidate('reports');
  return mapPartner(await res.json());
}

export async function fetchCorporateCatalog(): Promise<BusinessPartner[]> {
  const res = await apiFetch(`${API_URL}/business-partners/corporate-master`);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || `Failed to fetch corporate business partners (${res.status})`);
  }
  const data = await res.json();
  if (Array.isArray(data)) return data.map(mapPartner);
  return [];
}

export async function assignToSite(partnerIds: string[] | string): Promise<{ success: boolean; count: number }> {
  const ids = Array.isArray(partnerIds) ? partnerIds : [partnerIds];
  const res = await apiFetch(`${API_URL}/business-partners/assign-site`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ partnerIds: ids }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to assign partner to site');
  }
  cacheManager.invalidate('business-partners');
  return res.json();
}

export async function unassignFromSite(partnerId: string): Promise<void> {
  const res = await apiFetch(`${API_URL}/business-partners/${encodeURIComponent(partnerId)}/site-assignment`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Failed to remove partner from site');
  }
  cacheManager.invalidate('business-partners');
}


