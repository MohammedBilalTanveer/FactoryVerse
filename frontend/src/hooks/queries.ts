/** TanStack Query hooks for read endpoints. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { FaultCategory, KnowledgeSearchRequest } from '@/types/contracts';
import {
  analyticsApi,
  approvalApi,
  authApi,
  factoryApi,
  faultReportApi,
  inventoryApi,
  knowledgeApi,
  systemApi,
  telemetryApi,
  workOrderApi,
  type FaultReportFilter,
  type PartFilter,
  type TelemetryWindow,
  type WorkOrderFilter,
} from '@/services/endpoints';
import { qk } from '@/services/queryKeys';
import { useAuthStore } from '@/store/authStore';
import { can } from '@/utils/roles';

const useAuthed = () => useAuthStore((s) => s.status === 'authenticated');

export function useHealth() {
  return useQuery({ queryKey: qk.health, queryFn: systemApi.health, refetchInterval: 30_000, retry: 0 });
}

export function useDemoUsers() {
  return useQuery({ queryKey: qk.demoUsers, queryFn: authApi.demoUsers, staleTime: 5 * 60_000, retry: 1 });
}

export function useFactoryLayout() {
  const authed = useAuthed();
  return useQuery({ queryKey: qk.layout, queryFn: factoryApi.layout, staleTime: Infinity, enabled: authed });
}

/** Unfiltered asset list; patched in place by factory events. */
export function useAssets() {
  const authed = useAuthed();
  return useQuery({ queryKey: qk.assetList(), queryFn: () => factoryApi.assets(), staleTime: 60_000, enabled: authed });
}

export function useAssetDetail(assetId: string | null) {
  return useQuery({
    queryKey: qk.assetDetail(assetId ?? '-'),
    queryFn: () => factoryApi.asset(assetId!),
    enabled: !!assetId,
    staleTime: 30_000,
  });
}

export function useAssetTelemetry(assetId: string | null, window: TelemetryWindow = '24h') {
  return useQuery({
    queryKey: qk.telemetry(assetId ?? '-', window),
    queryFn: () => telemetryApi.assetTelemetry(assetId!, window),
    enabled: !!assetId,
    staleTime: 60_000,
  });
}

export function useMaintenanceHistory(assetId: string | null, limit = 10) {
  return useQuery({
    queryKey: qk.history(assetId ?? '-'),
    queryFn: () => telemetryApi.maintenanceHistory(assetId!, limit),
    enabled: !!assetId,
  });
}

export function useFaultReports(filter: FaultReportFilter = {}) {
  const authed = useAuthed();
  return useQuery({
    queryKey: qk.faultReportList(filter),
    queryFn: () => faultReportApi.list(filter),
    enabled: authed,
    placeholderData: keepPreviousData,
  });
}

export function useWorkOrders(filter: WorkOrderFilter = {}, enabled = true) {
  const authed = useAuthed();
  return useQuery({
    queryKey: qk.workOrderList(filter),
    queryFn: () => workOrderApi.list(filter),
    enabled: authed && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useWorkOrderDetail(id: string | null) {
  return useQuery({
    queryKey: qk.workOrderDetail(id ?? '-'),
    queryFn: () => workOrderApi.get(id!),
    enabled: !!id,
  });
}

export function usePendingApprovals() {
  const role = useAuthStore((s) => s.user?.role);
  return useQuery({
    queryKey: qk.approvalsPending,
    queryFn: approvalApi.pending,
    enabled: can(role, 'approve'),
    refetchInterval: 60_000,
  });
}

export function useApprovalHistory() {
  const role = useAuthStore((s) => s.user?.role);
  return useQuery({ queryKey: qk.approvalsHistory, queryFn: () => approvalApi.history(50), enabled: can(role, 'approve') });
}

export function useParts(filter: PartFilter = {}) {
  const authed = useAuthed();
  return useQuery({
    queryKey: qk.parts(filter),
    queryFn: () => inventoryApi.parts(filter),
    enabled: authed,
    placeholderData: keepPreviousData,
  });
}

export function useInventoryCheck(assetId: string | null, faultCategory: FaultCategory | null) {
  return useQuery({
    queryKey: qk.inventoryCheck(assetId ?? '-', faultCategory ?? '-'),
    queryFn: () => inventoryApi.check(assetId!, faultCategory!),
    enabled: !!assetId && !!faultCategory,
  });
}

export function useKnowledgeSearch(body: KnowledgeSearchRequest | null) {
  return useQuery({
    queryKey: qk.knowledgeSearch(body),
    // POST but read-only: the endpoint does not change state.
    queryFn: () => knowledgeApi.search(body!),
    enabled: !!body && body.query.trim().length > 0,
    staleTime: 5 * 60_000,
  });
}

export function useSopDocument(sopCode: string | null) {
  return useQuery({
    queryKey: qk.sopDocument(sopCode ?? '-'),
    queryFn: () => knowledgeApi.document(sopCode!),
    enabled: !!sopCode,
    staleTime: Infinity,
  });
}

export function useAnalytics() {
  const authed = useAuthed();
  const allowed = can(useAuthStore((s) => s.user?.role), 'viewAnalytics');
  return useQuery({ queryKey: qk.analytics, queryFn: analyticsApi.overview, enabled: authed && allowed, refetchInterval: 60_000 });
}
