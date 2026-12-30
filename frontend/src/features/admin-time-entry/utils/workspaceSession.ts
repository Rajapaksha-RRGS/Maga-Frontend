/**
 * workspaceSession.ts
 *
 * Persists Admin Daily Time Entry context (date, supervisor, resource tab) in
 * sessionStorage scoped by user + tenant so navigating away (e.g., to Employees)
 * and returning via the sidebar restores the exact working context without
 * leaking across browser sessions, users, or tenants.
 *
 * Also tracks in-flight saves triggered during unmount so returning quickly to
 * Time Entry waits for those writes to settle before refetching server state.
 */

export type AdminTimeEntryTab = 'labor' | 'operators' | 'equipment';

export interface AdminTimeEntrySessionContext {
  date?: string;
  supervisorId?: string;
  tab?: AdminTimeEntryTab;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STORAGE_PREFIX = 'maga_admin_time_entry_ctx';

// Registry of unmount/in-flight flush promises keyed by `${tenantId}|${supervisorId}|${date}`
const pendingFlushMap = new Map<string, Set<Promise<unknown>>>();

export function isValidDateParam(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isValidResourceTab(value: string | null | undefined): value is AdminTimeEntryTab {
  return value === 'labor' || value === 'operators' || value === 'equipment';
}

function getStorageKey(userId?: string, tenantId?: string): string {
  return `${STORAGE_PREFIX}:${userId || 'anon'}:${tenantId || 'default'}`;
}

function getFlushKey(tenantId: string, supervisorId: string, date: string): string {
  return `${tenantId || 'default'}|${supervisorId}|${date}`;
}

export function loadWorkspaceSession(
  userId?: string,
  tenantId?: string
): AdminTimeEntrySessionContext {
  try {
    const raw = sessionStorage.getItem(getStorageKey(userId, tenantId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const date = typeof parsed.date === 'string' && isValidDateParam(parsed.date)
      ? parsed.date
      : undefined;
    const supervisorId = typeof parsed.supervisorId === 'string'
      ? parsed.supervisorId
      : undefined;
    const tab = typeof parsed.tab === 'string' && isValidResourceTab(parsed.tab)
      ? parsed.tab
      : undefined;
    return { date, supervisorId, tab };
  } catch {
    // Ignore storage access or malformed JSON errors (e.g., restricted browser contexts)
    return {};
  }
}

export function saveWorkspaceSession(
  userId: string | undefined,
  tenantId: string | undefined,
  context: { date: string; supervisorId: string; tab: AdminTimeEntryTab }
): void {
  try {
    sessionStorage.setItem(getStorageKey(userId, tenantId), JSON.stringify(context));
  } catch {
    // Ignore quota or storage access errors
  }
}

export function registerPendingFlush(
  tenantId: string,
  supervisorId: string,
  date: string,
  promise: Promise<unknown>
): void {
  const key = getFlushKey(tenantId, supervisorId, date);
  let bucket = pendingFlushMap.get(key);
  if (!bucket) {
    bucket = new Set();
    pendingFlushMap.set(key, bucket);
  }
  bucket.add(promise);
  const cleanup = () => {
    const current = pendingFlushMap.get(key);
    if (!current) return;
    current.delete(promise);
    if (current.size === 0) pendingFlushMap.delete(key);
  };
  // Use onFulfilled/onRejected rather than .finally() so rejected in-flight promises
  // don't produce unhandled rejection noise while still cleaning up the registry bucket.
  promise.then(cleanup, cleanup);
}

export async function waitForPendingFlushes(
  tenantId: string,
  supervisorId: string,
  date: string
): Promise<void> {
  const bucket = pendingFlushMap.get(getFlushKey(tenantId, supervisorId, date));
  if (!bucket || bucket.size === 0) return;
  await Promise.allSettled(Array.from(bucket));
}
