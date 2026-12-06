/** Typed functions for every REST endpoint in docs/API_CONTRACTS.md §4. */
import type {
  AnalyticsOverview,
  Approval,
  Asset,
  AssetDetail,
  AssetResolveResult,
  AssetStatus,
  AssetTelemetry,
  AuditEntry,
  ConfirmRequest,
  CreateFaultReportRequest,
  CreateFaultReportResponse,
  CreateProposalRequest,
  DemoUser,
  DomainEvent,
  FactoryLayout,
  FaultCategory,
  FaultReport,
  FaultReportStatus,
  Health,
  InventoryCheck,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  LatestTelemetryRow,
  LoginResponse,
  MaintenanceRecord,
  NavigationTarget,
  NavRoute,
  SopDocument,
  SopDocumentSummary,
  SparePart,
  User,
  WorkOrder,
  WorkOrderDetail,
  WorkOrderStatus,
  Zone,
} from '@/types/contracts';
import { api } from './apiClient';

const enc = encodeURIComponent;

// 4.1 Auth & system
export const authApi = {
  login: (username: string, password: string) =>
    api.post<LoginResponse>('/api/auth/login', { username, password }, { anonymous: true }),
  me: () => api.get<User>('/api/auth/me'),
  demoUsers: () => api.get<DemoUser[]>('/api/auth/demo-users', undefined, { anonymous: true }),
  demoLogin: (username: string) => api.post<LoginResponse>('/api/auth/demo-login', { username }, { anonymous: true }),
};

export const systemApi = {
  health: () => api.get<Health>('/api/health', undefined, { anonymous: true }),
  resetDemo: () => api.post<{ status: 'reset'; scenario: string }>('/api/demo/reset', {}),
};

// 4.2 Factory, assets, navigation
export interface AssetListFilter {
  query?: string;
  zoneId?: string;
  status?: AssetStatus;
}
export interface RouteQuery {
  fromNodeId?: string;
  toAssetId?: string;
  toZoneId?: string;
  toNodeId?: string;
}

export const factoryApi = {
  layout: () => api.get<FactoryLayout>('/api/factory/layout'),
  zones: () => api.get<Zone[]>('/api/zones'),
  zone: (zoneId: string) => api.get<Zone & { assets: Asset[] }>(`/api/zones/${enc(zoneId)}`),
  assets: (f: AssetListFilter = {}) => api.get<Asset[]>('/api/assets', { ...f }),
  resolveAsset: (q: string) => api.get<AssetResolveResult>('/api/assets/resolve', { q }),
  asset: (assetId: string) => api.get<AssetDetail>(`/api/assets/${enc(assetId)}`),
  navigationTarget: (assetId: string) => api.get<NavigationTarget>(`/api/assets/${enc(assetId)}/navigation-target`),
  route: (q: RouteQuery) => api.get<NavRoute>('/api/navigation/route', { ...q }),
};

// 4.3 Telemetry, history, fault reports
export type TelemetryWindow = '1h' | '6h' | '24h';
export const telemetryApi = {
  assetTelemetry: (assetId: string, window: TelemetryWindow = '24h') =>
    api.get<AssetTelemetry>(`/api/assets/${enc(assetId)}/telemetry`, { window }),
  latest: () => api.get<LatestTelemetryRow[]>('/api/telemetry/latest'),
  maintenanceHistory: (assetId: string, limit = 10) =>
    api.get<MaintenanceRecord[]>(`/api/assets/${enc(assetId)}/maintenance-history`, { limit }),
};

export interface FaultReportFilter {
  assetId?: string;
  status?: FaultReportStatus;
  unresolved?: boolean;
}
export const faultReportApi = {
  list: (f: FaultReportFilter = {}) => api.get<FaultReport[]>('/api/fault-reports', { ...f }),
  create: (body: CreateFaultReportRequest) => api.post<CreateFaultReportResponse>('/api/fault-reports', body),
};

// 4.4 Knowledge
export const knowledgeApi = {
  search: (body: KnowledgeSearchRequest) => api.post<KnowledgeSearchResponse>('/api/knowledge/search', body),
  documents: () => api.get<SopDocumentSummary[]>('/api/knowledge/documents'),
  document: (sopCode: string) => api.get<SopDocument>(`/api/knowledge/documents/${enc(sopCode)}`),
};

// 4.5 Inventory
export interface PartFilter {
  query?: string;
  assetId?: string;
  faultCategory?: FaultCategory;
}
export const inventoryApi = {
  parts: (f: PartFilter = {}) => api.get<SparePart[]>('/api/inventory/parts', { ...f }),
  part: (partNumber: string) => api.get<SparePart>(`/api/inventory/parts/${enc(partNumber)}`),
  check: (assetId: string, faultCategory: FaultCategory) =>
    api.get<InventoryCheck>('/api/inventory/check', { assetId, faultCategory }),
};

// 4.6 Work orders & approvals
export interface WorkOrderFilter {
  status?: WorkOrderStatus;
  assetId?: string;
  mine?: boolean;
}
export const workOrderApi = {
  propose: (body: CreateProposalRequest) => api.post<WorkOrder>('/api/work-orders/proposals', body),
  confirm: (id: string, body: ConfirmRequest) => api.post<WorkOrder>(`/api/work-orders/${enc(id)}/confirm`, body),
  cancel: (id: string, reason: string) => api.post<WorkOrder>(`/api/work-orders/${enc(id)}/cancel`, { reason }),
  supersede: (id: string, reason: string) => api.post<WorkOrder>(`/api/work-orders/${enc(id)}/supersede`, { reason }),
  approve: (id: string, reason?: string) =>
    api.post<WorkOrder>(`/api/work-orders/${enc(id)}/approve`, reason ? { reason } : {}),
  reject: (id: string, reason: string) => api.post<WorkOrder>(`/api/work-orders/${enc(id)}/reject`, { reason }),
  commit: (id: string) => api.post<WorkOrder>(`/api/work-orders/${enc(id)}/commit`, {}),
  progress: (id: string, status: 'IN_PROGRESS' | 'COMPLETED', notes?: string) =>
    api.post<WorkOrder>(`/api/work-orders/${enc(id)}/progress`, notes ? { status, notes } : { status }),
  list: (f: WorkOrderFilter = {}) =>
    api.get<WorkOrder[]>('/api/work-orders', { status: f.status, assetId: f.assetId, mine: f.mine ? 'true' : undefined }),
  get: (id: string) => api.get<WorkOrderDetail>(`/api/work-orders/${enc(id)}`),
};

export const approvalApi = {
  pending: () => api.get<WorkOrder[]>('/api/approvals/pending'),
  history: (limit = 50) => api.get<Approval[]>('/api/approvals/history', { limit }),
};

export const auditApi = {
  list: (q: { entityId?: string; entityType?: string; limit?: number } = {}) => api.get<AuditEntry[]>('/api/audit', { ...q }),
};

export const eventsApi = {
  since: (sinceEventId: string) => api.get<DomainEvent[]>('/api/events', { sinceEventId }),
};

// 4.7 Analytics
export const analyticsApi = {
  overview: () => api.get<AnalyticsOverview>('/api/analytics/overview'),
};
