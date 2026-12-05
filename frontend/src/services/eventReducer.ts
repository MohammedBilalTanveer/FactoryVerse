/**
 * Domain event → query cache reducer.
 *
 * The pure functions (patchAsset, patchAssetList, patchWorkOrder, patchWorkOrderList,
 * patchPendingApprovals, patchTelemetry) take cached data + one DomainEvent and return new data
 * (same reference when nothing changed). applyDomainEvent wires them into a QueryClient.
 *
 * Rules taken from docs/API_CONTRACTS.md §5:
 * - only `work_order.created` may turn an asset badge into a committed work order;
 * - `demo.reset` invalidates everything;
 * - payload.workOrder is authoritative; an older `version` never overwrites a newer one.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type {
  Approval,
  Asset,
  AssetDetail,
  AssetStatus,
  AssetTelemetry,
  DomainEvent,
  FaultReport,
  LatestTelemetryRow,
  TelemetryMetric,
  WorkOrder,
  WorkOrderBadge,
  WorkOrderStatus,
} from '@/types/contracts';
import { TERMINAL_WORK_ORDER_STATUSES } from '@/types/contracts';
import type { FaultReportFilter, WorkOrderFilter } from './endpoints';
import { qk } from './queryKeys';

// ───────────────────────── payload helpers ─────────────────────────

export function eventWorkOrder(e: DomainEvent): WorkOrder | null {
  const wo = (e.payload as { workOrder?: unknown }).workOrder;
  return wo && typeof wo === 'object' && typeof (wo as WorkOrder).id === 'string' ? (wo as WorkOrder) : null;
}

function eventAssetId(e: DomainEvent): string | null {
  if (e.assetId) return e.assetId;
  const p = e.payload as { assetId?: unknown };
  if (typeof p.assetId === 'string') return p.assetId;
  return eventWorkOrder(e)?.assetId ?? null;
}

export function toBadge(wo: WorkOrder): WorkOrderBadge {
  return {
    workOrderId: wo.id,
    requestNumber: wo.requestNumber,
    workOrderNumber: wo.workOrderNumber,
    status: wo.status,
    priority: wo.priority,
  };
}

const isTerminal = (s: WorkOrderStatus) => TERMINAL_WORK_ORDER_STATUSES.includes(s);
const COMMITTED: WorkOrderStatus[] = ['CREATED', 'IN_PROGRESS', 'COMPLETED'];

/**
 * Change in the asset's non-terminal work-order count implied by the event.
 * Assumption (documented in docs/FRONTEND.md): openWorkOrderCount counts non-terminal work orders.
 */
function openCountDelta(e: DomainEvent, wo: WorkOrder): number {
  switch (e.type) {
    case 'work_order.proposed':
      return 1;
    case 'work_order.cancelled':
    case 'work_order.superseded':
    case 'work_order.rejected':
      return -1;
    case 'work_order.status_changed':
      return wo.status === 'COMPLETED' ? -1 : 0;
    default:
      return 0;
  }
}

function nextBadge(current: WorkOrderBadge | null, e: DomainEvent, wo: WorkOrder): WorkOrderBadge | null {
  const same = current?.workOrderId === wo.id;
  switch (e.type) {
    case 'work_order.created':
      return toBadge(wo);
    case 'work_order.status_changed':
      if (wo.status === 'COMPLETED' || isTerminal(wo.status)) return same ? null : current;
      return same || !current ? toBadge(wo) : current;
    case 'work_order.cancelled':
    case 'work_order.superseded':
    case 'work_order.rejected':
      return same ? null : current;
    case 'approval.requested':
      return !current || same ? toBadge(wo) : current;
    case 'approval.decided':
    case 'work_order.proposed':
    case 'work_order.confirmed':
      if (!same) return current;
      if (isTerminal(wo.status)) return null;
      // Never show a committed badge from anything but work_order.created.
      if (COMMITTED.includes(wo.status)) return current;
      return toBadge(wo);
    default:
      return current;
  }
}

// ───────────────────────── pure patchers ─────────────────────────

export function patchAsset<A extends Asset>(asset: A, e: DomainEvent): A {
  if (eventAssetId(e) !== asset.assetId) return asset;
  switch (e.type) {
    case 'asset.status_changed':
    case 'telemetry.updated': {
      const p = e.payload as { status?: AssetStatus; metrics?: TelemetryMetric[] };
      let next: A = asset;
      if (p.status && p.status !== asset.status) next = { ...next, status: p.status };
      if (e.type === 'telemetry.updated' && p.metrics && 'latestTelemetry' in asset) {
        next = { ...next, latestTelemetry: p.metrics } as A;
      }
      return next;
    }
    default: {
      const wo = eventWorkOrder(e);
      if (!wo) return asset;
      const badge = nextBadge(asset.activeWorkOrder, e, wo);
      const count = Math.max(0, asset.openWorkOrderCount + openCountDelta(e, wo));
      if (badge === asset.activeWorkOrder && count === asset.openWorkOrderCount) return asset;
      return { ...asset, activeWorkOrder: badge, openWorkOrderCount: count };
    }
  }
}

export function patchAssetList(list: Asset[], e: DomainEvent): Asset[] {
  let changed = false;
  const next = list.map((a) => {
    const p = patchAsset(a, e);
    if (p !== a) changed = true;
    return p;
  });
  return changed ? next : list;
}

/** Replace a cached work order with the event's copy unless the cached one is newer. Extra fields (approvals, audit) are kept. */
export function patchWorkOrder<W extends WorkOrder>(cached: W, e: DomainEvent): W {
  const wo = eventWorkOrder(e);
  if (!wo || wo.id !== cached.id) {
    // A superseding event may reference the cached order only by id.
    if (e.type === 'work_order.superseded' && cached.id === e.entityId && cached.status !== 'SUPERSEDED') {
      return { ...cached, status: 'SUPERSEDED' };
    }
    return cached;
  }
  if (typeof cached.version === 'number' && typeof wo.version === 'number' && wo.version < cached.version) return cached;
  // Never drop a token we hold locally (events never carry it).
  return { ...cached, ...wo, confirmationToken: wo.confirmationToken ?? cached.confirmationToken };
}

function matchesWorkOrderFilter(wo: WorkOrder, f: WorkOrderFilter | undefined): boolean {
  if (!f) return true;
  if (f.mine) return false; // ownership unknown client-side → let a refetch decide
  if (f.status && f.status !== wo.status) return false;
  if (f.assetId && f.assetId !== wo.assetId) return false;
  return true;
}

export function patchWorkOrderList(list: WorkOrder[], e: DomainEvent, filter?: WorkOrderFilter): WorkOrder[] {
  const wo = eventWorkOrder(e);
  if (!wo) return list;
  const idx = list.findIndex((w) => w.id === wo.id);
  if (idx >= 0) {
    const patched = patchWorkOrder(list[idx], e);
    if (filter && !matchesWorkOrderFilter(patched, { ...filter, mine: false })) {
      return list.filter((_, i) => i !== idx);
    }
    if (patched === list[idx]) return list;
    const next = list.slice();
    next[idx] = patched;
    return next;
  }
  if (matchesWorkOrderFilter(wo, filter)) return [wo, ...list];
  return list;
}

/** Pending approvals: oldest first, only PENDING_SUPERVISOR_APPROVAL. */
export function patchPendingApprovals(list: WorkOrder[], e: DomainEvent): WorkOrder[] {
  const wo = eventWorkOrder(e);
  if (!wo) return list;
  const idx = list.findIndex((w) => w.id === wo.id);
  if (wo.status === 'PENDING_SUPERVISOR_APPROVAL') {
    if (idx >= 0) {
      const patched = patchWorkOrder(list[idx], e);
      if (patched === list[idx]) return list;
      const next = list.slice();
      next[idx] = patched;
      return next;
    }
    return [...list, wo].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return idx >= 0 ? list.filter((w) => w.id !== wo.id) : list;
}

export function patchFaultReportList(list: FaultReport[], e: DomainEvent, filter?: FaultReportFilter): FaultReport[] {
  if (e.type !== 'fault_report.created') return list;
  const fr = (e.payload as { faultReport?: FaultReport }).faultReport;
  if (!fr || list.some((r) => r.id === fr.id)) return list;
  if (filter?.assetId && filter.assetId !== fr.assetId) return list;
  if (filter?.status && filter.status !== fr.status) return list;
  return [fr, ...list];
}

const WINDOW_MS: Record<string, number> = { '1h': 3_600_000, '6h': 21_600_000, '24h': 86_400_000 };

export function patchTelemetry(t: AssetTelemetry, e: DomainEvent, window = '24h'): AssetTelemetry {
  if (e.type !== 'telemetry.updated' || eventAssetId(e) !== t.assetId) return t;
  const metrics = (e.payload as { metrics?: TelemetryMetric[] }).metrics;
  if (!metrics?.length) return t;
  const span = WINDOW_MS[window] ?? WINDOW_MS['24h'];
  const series = t.series.map((s) => {
    const m = metrics.find((x) => x.metricKey === s.metricKey);
    if (!m) return s;
    const last = s.points[s.points.length - 1];
    if (last && last.t >= m.recordedAt) return s;
    const cutoff = new Date(new Date(m.recordedAt).getTime() - span).toISOString();
    return { ...s, points: [...s.points.filter((p) => p.t >= cutoff), { t: m.recordedAt, v: m.value }] };
  });
  return { ...t, latest: metrics, series };
}

export function patchLatestTelemetry(rows: LatestTelemetryRow[], e: DomainEvent): LatestTelemetryRow[] {
  if (e.type !== 'telemetry.updated') return rows;
  const p = e.payload as { assetId?: string; status?: AssetStatus; metrics?: TelemetryMetric[] };
  const id = eventAssetId(e);
  const idx = rows.findIndex((r) => r.assetId === id);
  if (idx < 0 || !p.metrics) return rows;
  const next = rows.slice();
  next[idx] = { ...rows[idx], status: p.status ?? rows[idx].status, metrics: p.metrics };
  return next;
}

// ───────────────────────── plan + apply ─────────────────────────

export interface EventPlan {
  /** demo.reset: drop all local assumptions. */
  resetAll: boolean;
  /** Queries to refetch (active ones refetch immediately). */
  invalidate: QueryKey[];
}

/** Pure: which queries need a server refetch in addition to the in-place patches. */
export function planEvent(e: DomainEvent): EventPlan {
  if (e.type === 'demo.reset') return { resetAll: true, invalidate: [] };
  const invalidate: QueryKey[] = [];
  const assetId = eventAssetId(e);
  if (e.type.startsWith('work_order.') || e.type.startsWith('approval.') || e.type === 'fault_report.created') {
    invalidate.push(qk.analytics);
    if (assetId) invalidate.push(qk.history(assetId));
  }
  if (e.type === 'approval.decided') invalidate.push(qk.approvalsHistory);
  return { resetAll: false, invalidate };
}

/** Apply one event to every relevant cached query. Returns the plan that was executed. */
export function applyDomainEvent(qc: QueryClient, e: DomainEvent): EventPlan {
  const plan = planEvent(e);
  if (plan.resetAll) {
    void qc.invalidateQueries();
    return plan;
  }
  const cache = qc.getQueryCache();

  // Assets: list(s) + detail
  for (const q of cache.findAll({ queryKey: qk.assets })) {
    const data = q.state.data;
    if (Array.isArray(data)) qc.setQueryData<Asset[]>(q.queryKey, (old) => (old ? patchAssetList(old, e) : old));
    else if (data && typeof data === 'object' && 'assetId' in data)
      qc.setQueryData<AssetDetail>(q.queryKey, (old) => (old ? patchAsset(old, e) : old));
  }

  // Telemetry
  if (e.type === 'telemetry.updated') {
    for (const q of cache.findAll({ queryKey: qk.telemetryAll })) {
      const window = String(q.queryKey[2] ?? '24h');
      const data = q.state.data;
      if (Array.isArray(data)) qc.setQueryData<LatestTelemetryRow[]>(q.queryKey, (old) => (old ? patchLatestTelemetry(old, e) : old));
      else if (data) qc.setQueryData<AssetTelemetry>(q.queryKey, (old) => (old ? patchTelemetry(old, e, window) : old));
    }
  }

  // Work orders: lists and details
  if (eventWorkOrder(e) || e.type === 'work_order.superseded') {
    for (const q of cache.findAll({ queryKey: qk.workOrders })) {
      const kind = q.queryKey[1];
      if (kind === 'list') {
        const filter = q.queryKey[2] as WorkOrderFilter | undefined;
        qc.setQueryData<WorkOrder[]>(q.queryKey, (old) => (old ? patchWorkOrderList(old, e, filter) : old));
      } else if (kind === 'detail' && q.queryKey.length === 3) {
        qc.setQueryData<WorkOrder>(q.queryKey, (old) => (old ? patchWorkOrder(old, e) : old));
      }
    }
    qc.setQueryData<WorkOrder[]>(qk.approvalsPending, (old) => (old ? patchPendingApprovals(old, e) : old));
    const wo = eventWorkOrder(e);
    if (wo) {
      // Detail views refetch to pick up approvals + audit rows written in the same transaction.
      void qc.invalidateQueries({ queryKey: qk.workOrderDetail(wo.id), exact: true, refetchType: 'active' });
    }
  }

  if (e.type === 'approval.decided') {
    const approval = (e.payload as { approval?: Approval }).approval;
    const wo = eventWorkOrder(e);
    if (approval) {
      qc.setQueryData<Approval[]>(qk.approvalsHistory, (old) =>
        old && !old.some((a) => a.id === approval.id)
          ? [{ ...approval, workOrder: approval.workOrder ?? (wo ? toBadge(wo) : undefined) }, ...old]
          : old,
      );
    }
  }

  if (e.type === 'fault_report.created') {
    for (const q of cache.findAll({ queryKey: qk.faultReports })) {
      const filter = q.queryKey[1] as FaultReportFilter | undefined;
      qc.setQueryData<FaultReport[]>(q.queryKey, (old) => (old ? patchFaultReportList(old, e, filter) : old));
    }
  }

  for (const key of plan.invalidate) void qc.invalidateQueries({ queryKey: key });
  return plan;
}
