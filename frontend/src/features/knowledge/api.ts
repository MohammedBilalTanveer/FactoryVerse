/** Knowledge Library API (KNOWLEDGE_RAG_UPGRADE_SPEC §3). Types are local until the orchestrator promotes them to contracts.ts. */
import { api, getApiBaseUrl, getStoredToken, parseErrorResponse } from '@/services/apiClient';
import type { Role } from '@/types/contracts';

export type DocStatus = 'UPLOADED' | 'PROCESSING' | 'NEEDS_REVIEW' | 'APPROVED' | 'SUPERSEDED' | 'ARCHIVED' | 'DRAFT';
export type IngestionStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
export type EmbeddingStatus = 'PENDING' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'NOT_CONFIGURED';

export const DOCUMENT_TYPES = [
  'MAINTENANCE_SOP',
  'EQUIPMENT_MANUAL',
  'TROUBLESHOOTING_GUIDE',
  'SAFETY_PROCEDURE',
  'EQUIPMENT_SPEC',
  'INSTALLATION_GUIDE',
  'OTHER',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const EQUIPMENT_TYPES = [
  'CNC_MILLING',
  'CNC_TURNING',
  'HYDRAULIC_PRESS',
  'CONVEYOR',
  'WELDING_ROBOT',
  'AIR_COMPRESSOR',
  'PACKAGING_ROBOT',
  'INSPECTION_STATION',
  'MATERIAL_HANDLING',
] as const;

export interface KnowledgeDoc {
  id: string;
  sopCode: string;
  title: string;
  version: string;
  status: DocStatus;
  documentType: DocumentType;
  effectiveDate: string;
  equipmentTypes: string[];
  faultCategories: string[];
  manufacturer: string | null;
  model: string | null;
  applicableAssetIds: string[];
  language: string;
  siteId: string | null;
  mimeType: string | null;
  pageCount: number | null;
  pageApproximate: boolean;
  ingestionStatus: IngestionStatus;
  ingestionError: string | null;
  embeddingStatus: EmbeddingStatus;
  chunkCount: number;
  hasFile: boolean;
  uploadedBy: string | null;
  reviewedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string | null;
  /** Provenance. Absent on older backends. */
  sourceType?: 'UPLOADED_FILE' | 'SEEDED';
  fileChecksum?: string | null;
  embeddingModel?: string | null;
  updatedAt?: string | null;
}

export interface ChunkSummary {
  id: string;
  index: number;
  section: string;
  headingPath: string;
  page: number | null;
  pageEnd: number | null;
  tokenEstimate: number | null;
  embedded: boolean;
  excerpt: string;
}
export interface IngestionLogEntry {
  at: string;
  action: string;
  role: string | null;
  details: Record<string, unknown> | null;
}
export interface KnowledgeDocDetail extends KnowledgeDoc {
  chunks: ChunkSummary[];
  ingestionLog: IngestionLogEntry[];
  sourceFileName?: string | null;
}

export interface DocFilter {
  status?: string;
  equipmentType?: string;
  q?: string;
}

export interface UploadMetadata {
  sopCode?: string;
  title?: string;
  version?: string;
  documentType?: DocumentType;
  equipmentTypes?: string[];
  manufacturer?: string;
  model?: string;
  language?: string;
}

export interface KnowledgeCitation {
  chunkId: string;
  sopCode: string;
  title: string;
  version: string;
  section: string;
  headingPath: string;
  page: number | null;
  pageEnd: number | null;
  documentType: string | null;
  excerpt: string;
  score: number;
  keywordScore: number;
  semanticScore: number | null;
}
export type ModeReason = 'NOT_CONFIGURED' | 'EMBEDDING_FAILED' | 'NO_EMBEDDED_CHUNKS' | 'EMBEDDING_MODEL_MISMATCH';
export interface KnowledgeQueryResponse {
  query: string;
  mode: 'HYBRID' | 'KEYWORD_ONLY';
  modeReason: ModeReason | null;
  /** Secret-free failure class when the semantic side failed (e.g. PERMISSION_DENIED, TIMEOUT). */
  modeDetail?: string | null;
  /** How the query was understood: each term with its English index words. */
  queryNormalization?: { script: string; terms: { source: string; words: string[]; unmapped: boolean }[]; rules: string[] };
  embeddingModel: string | null;
  semanticThreshold: number | null;
  found: boolean;
  results: KnowledgeCitation[];
  filtersApplied: Record<string, unknown>;
}
export interface KnowledgeQuery {
  query: string;
  assetId?: string;
  topK?: number;
}

const enc = encodeURIComponent;

/** Multipart upload. `apiRequest` only sends JSON, so this uses the same token / base URL / error parsing. */
async function upload(file: File, metadata: UploadMetadata): Promise<KnowledgeDoc> {
  const form = new FormData();
  form.append('file', file);
  form.append('metadata', JSON.stringify(metadata));
  const token = getStoredToken();
  let res: Response;
  try {
    res = await globalThis.fetch(`${getApiBaseUrl()}/api/knowledge/documents`, {
      method: 'POST',
      headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: form,
    });
  } catch {
    const { ApiError } = await import('@/services/apiClient');
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Cannot reach the FactoryVerse backend.' });
  }
  if (!res.ok) throw await parseErrorResponse(res);
  return (await res.json()) as KnowledgeDoc;
}

export const knowledgeLibraryApi = {
  list: (f: DocFilter = {}) => api.get<KnowledgeDoc[]>('/api/knowledge/documents', { ...f }),
  detail: (id: string) => api.get<KnowledgeDocDetail>(`/api/knowledge/documents/${enc(id)}`),
  upload,
  action: (id: string, action: 'submit-review' | 'approve' | 'supersede' | 'archive' | 'reingest') =>
    api.post<KnowledgeDocDetail>(`/api/knowledge/documents/${enc(id)}/${action}`),
  query: (body: KnowledgeQuery) => api.post<KnowledgeQueryResponse>('/api/knowledge/search', body),
  fileUrl: (id: string) => `${getApiBaseUrl()}/api/knowledge/documents/${enc(id)}/file`,
};

/** UI-side gating mirroring the backend permission map (the backend still enforces; see permissions.py). */
const MANAGE_ROLES: Role[] = ['SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'];
export const canManageKnowledge = (role: Role | null | undefined) => !!role && MANAGE_ROLES.includes(role);
export const canApproveKnowledge = (role: Role | null | undefined) => !!role && MANAGE_ROLES.includes(role);
