/**
 * Configuration Studio API (FACTORY_LAYOUT_CONTRACT.md §3) + TanStack Query hooks.
 * PUT /draft needs an `If-Match` header, which services/apiClient does not expose, so it uses fetch directly
 * (same base URL, bearer token and error parsing).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EquipmentTypeInfo, LayoutDraft, LayoutFinding, LayoutRevision, LayoutValidationResult } from '@/types/contracts';
import { ApiError, api, apiRequest, getApiBaseUrl, getStoredToken, parseErrorResponse } from '@/services/apiClient';
import { uuid } from '@/utils/uuid';
import type { DraftDoc } from './model';

const BASE = '/api/admin/factory/layout';

export const configKeys = {
  draft: ['factory-config', 'draft'] as const,
  versions: ['factory-config', 'versions'] as const,
  version: (id: string) => ['factory-config', 'version', id] as const,
  equipment: ['factory-config', 'equipment-types'] as const,
};

export interface PublishResult {
  revisionId: string;
  revisionNumber: number;
  publishedAt: string;
}
export interface DraftSaveResult {
  draftVersion: number;
  updatedAt?: string;
}
export interface RevisionRow extends LayoutRevision {
  publishedBy?: LayoutRevision['publishedBy'];
}

export async function fetchDraft(): Promise<LayoutDraft | null> {
  try {
    return await api.get<LayoutDraft>(`${BASE}/draft`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && e.code === 'NO_DRAFT') return null;
    throw e;
  }
}
export const createDraft = (fromRevisionId?: string) =>
  api.post<LayoutDraft>(`${BASE}/draft`, fromRevisionId ? { fromRevisionId } : {});

/** PUT the full document with If-Match. Throws ApiError (409 DRAFT_VERSION_CONFLICT on a stale version). */
export async function saveDraft(doc: DraftDoc, draftVersion: number): Promise<DraftSaveResult> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json', 'If-Match': String(draftVersion) };
  const token = getStoredToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await globalThis.fetch(`${getApiBaseUrl()}${BASE}/draft`, { method: 'PUT', headers, body: JSON.stringify(doc) });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Cannot reach the FactoryVerse backend.' });
  }
  if (!res.ok) throw await parseErrorResponse(res);
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Partial<LayoutDraft>) : {};
  const etag = Number((res.headers.get('ETag') ?? '').replace(/[^0-9]/g, ''));
  const version = body.draftVersion ?? (Number.isFinite(etag) && etag > 0 ? etag : draftVersion + 1);
  return { draftVersion: version, updatedAt: body.updatedAt };
}
export const discardDraft = () => apiRequest<void>('DELETE', `${BASE}/draft`);

export interface ValidateResponse extends LayoutValidationResult {}
export const validateDraft = () => api.post<ValidateResponse>(`${BASE}/draft/validate`, {});
export const publishDraft = (changeSummary: string, idempotencyKey: string) =>
  api.post<PublishResult>(`${BASE}/draft/publish`, { changeSummary }, { idempotencyKey });
export const rollbackTo = (toRevisionId: string, changeSummary: string, idempotencyKey: string) =>
  api.post<PublishResult>(`${BASE}/rollback`, { toRevisionId, changeSummary }, { idempotencyKey });
export const fetchVersions = () => api.get<LayoutRevision[]>('/api/factory/layout/versions');
/** The server wraps the list as `{ equipmentTypes, supportedModelKeys }`; a bare array is accepted too. */
export const fetchEquipmentTypes = async (): Promise<EquipmentTypeInfo[]> => {
  const res = await api.get<EquipmentTypeInfo[] | { equipmentTypes?: EquipmentTypeInfo[] }>('/api/equipment-types');
  return Array.isArray(res) ? res : res.equipmentTypes ?? [];
};

export const newIdempotencyKey = uuid;

/** Findings carried by a 422 LAYOUT_INVALID error (details.errors / details.warnings). */
export function findingsFromError(e: unknown): { errors: LayoutFinding[]; warnings: LayoutFinding[] } | null {
  if (!(e instanceof ApiError) || e.code !== 'LAYOUT_INVALID') return null;
  const d = e.details as { errors?: LayoutFinding[]; warnings?: LayoutFinding[]; findings?: LayoutFinding[] } | undefined;
  if (!d) return { errors: [], warnings: [] };
  const all = d.findings ?? [];
  return {
    errors: d.errors ?? all.filter((f) => f.severity === 'ERROR'),
    warnings: d.warnings ?? all.filter((f) => f.severity === 'WARNING'),
  };
}

// ───────────────────────── hooks ─────────────────────────

export function useDraftQuery(enabled = true) {
  return useQuery({ queryKey: configKeys.draft, queryFn: fetchDraft, enabled, staleTime: Infinity, refetchOnWindowFocus: false });
}
export function useEquipmentTypes() {
  return useQuery({ queryKey: configKeys.equipment, queryFn: fetchEquipmentTypes, staleTime: 5 * 60_000 });
}
export function useVersions(enabled = true) {
  return useQuery({ queryKey: configKeys.versions, queryFn: fetchVersions, enabled });
}
export function useCreateDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fromRevisionId?: string) => createDraft(fromRevisionId),
    onSuccess: (d) => qc.setQueryData(configKeys.draft, d),
  });
}
export function useDiscardDraft() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: discardDraft, onSuccess: () => qc.setQueryData(configKeys.draft, null) });
}
export function useSaveDraft() {
  return useMutation({ mutationFn: (v: { doc: DraftDoc; draftVersion: number }) => saveDraft(v.doc, v.draftVersion) });
}
export function useValidateDraft() {
  return useMutation({ mutationFn: validateDraft });
}
/** After a confirmed publish/rollback: layout-dependent queries are refetched. */
export function useInvalidateLayout() {
  const qc = useQueryClient();
  return () => {
    for (const key of ['layout', 'floors', 'spaces', 'assets'] as const) void qc.invalidateQueries({ queryKey: [key] });
    void qc.invalidateQueries({ queryKey: configKeys.versions });
    void qc.invalidateQueries({ queryKey: configKeys.draft });
  };
}
export function usePublish() {
  return useMutation({ mutationFn: (v: { changeSummary: string; key: string }) => publishDraft(v.changeSummary, v.key) });
}
export function useRollback() {
  return useMutation({ mutationFn: (v: { toRevisionId: string; changeSummary: string; key: string }) => rollbackTo(v.toRevisionId, v.changeSummary, v.key) });
}
