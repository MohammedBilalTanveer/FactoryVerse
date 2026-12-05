import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { Asset, AssetDetail, WorkOrder } from '@/types/contracts';
import { makeAsset, makeEvent, makeWorkOrder, metric } from '@/test/fixtures';
import { applyDomainEvent, patchAsset, patchAssetList, patchPendingApprovals, patchWorkOrder, patchWorkOrderList, planEvent } from './eventReducer';
import { qk } from './queryKeys';

const cnc = makeAsset();
const press = makeAsset({ assetId: 'HYD-P01', name: 'Hydraulic Press Station', zoneId: 'ASSEMBLY_HALL', status: 'OPERATIONAL' });

describe('eventReducer – assets', () => {
  it('work_order.created patches only the matching asset with the committed badge', () => {
    const wo = makeWorkOrder({ id: 'wo-9', assetId: 'HYD-P01', assetName: press.name, status: 'CREATED', workOrderNumber: 'WO-2026-000123', priority: 'HIGH', version: 4 });
    const e = makeEvent('work_order.created', { workOrder: wo }, { assetId: 'HYD-P01', entityId: 'wo-9' });
    const list = [cnc, { ...press, openWorkOrderCount: 1 }];
    const next = patchAssetList(list, e);
    expect(next[0]).toBe(list[0]); // untouched (same reference)
    expect(next[1].activeWorkOrder).toEqual({
      workOrderId: 'wo-9',
      requestNumber: 'MR-000001',
      workOrderNumber: 'WO-2026-000123',
      status: 'CREATED',
      priority: 'HIGH',
    });
    expect(next[1].openWorkOrderCount).toBe(1);
  });

  it('non-created events never turn the badge into a committed work order', () => {
    const pending = makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL' });
    const requested = patchAsset(cnc, makeEvent('approval.requested', { workOrder: pending }));
    expect(requested.activeWorkOrder?.status).toBe('PENDING_SUPERVISOR_APPROVAL');
    // approval.decided carrying a CREATED order must wait for work_order.created
    const decided = patchAsset(requested, makeEvent('approval.decided', { approval: {}, workOrder: { ...pending, status: 'CREATED', workOrderNumber: 'WO-1', version: 3 } }));
    expect(decided.activeWorkOrder?.status).toBe('PENDING_SUPERVISOR_APPROVAL');
    expect(decided.activeWorkOrder?.workOrderNumber).toBeNull();
  });

  it('tracks openWorkOrderCount across propose → approval → reject and clears the badge', () => {
    const proposed = patchAsset(cnc, makeEvent('work_order.proposed', { workOrder: makeWorkOrder() }));
    expect(proposed.openWorkOrderCount).toBe(1);
    const pending = patchAsset(proposed, makeEvent('approval.requested', { workOrder: makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL', version: 2 }) }));
    const rejected = patchAsset(pending, makeEvent('work_order.rejected', { workOrder: makeWorkOrder({ status: 'REJECTED', version: 3 }) }));
    expect(rejected.activeWorkOrder).toBeNull();
    expect(rejected.openWorkOrderCount).toBe(0);
  });

  it('asset.status_changed and telemetry.updated patch status and latest telemetry', () => {
    const detail = { ...cnc, latestTelemetry: [], hierarchy: {} as AssetDetail['hierarchy'], telemetrySource: 'SIMULATED' } as AssetDetail;
    const s = patchAsset(detail, makeEvent('asset.status_changed', { assetId: 'CNC-A01', previousStatus: 'WARNING', status: 'FAULT', reason: 'x' }, { entityType: 'asset', entityId: 'CNC-A01' }));
    expect(s.status).toBe('FAULT');
    const t = patchAsset(s, makeEvent('telemetry.updated', { assetId: 'CNC-A01', status: 'WARNING', metrics: [metric] }, { entityType: 'asset' }));
    expect(t.status).toBe('WARNING');
    expect(t.latestTelemetry).toEqual([metric]);
  });
});

describe('eventReducer – work orders', () => {
  it('ignores an older version of a work order', () => {
    const cached = makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL', version: 3 });
    const stale = makeEvent('work_order.confirmed', { workOrder: makeWorkOrder({ status: 'AWAITING_WORKER_CONFIRMATION', version: 2 }) });
    expect(patchWorkOrder(cached, stale)).toBe(cached);
  });

  it('adds new matching orders to filtered lists and removes ones that no longer match', () => {
    const list: WorkOrder[] = [];
    const created = makeWorkOrder({ status: 'CREATED', version: 3 });
    const e = makeEvent('work_order.created', { workOrder: created });
    expect(patchWorkOrderList(list, e, { status: 'CREATED' })).toHaveLength(1);
    expect(patchWorkOrderList(list, e, { status: 'PENDING_SUPERVISOR_APPROVAL' })).toHaveLength(0);
    const pendingList = [makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL', version: 2 })];
    expect(patchWorkOrderList(pendingList, e, { status: 'PENDING_SUPERVISOR_APPROVAL' })).toHaveLength(0);
  });

  it('keeps the pending approvals queue oldest first', () => {
    const older = makeWorkOrder({ id: 'a', status: 'PENDING_SUPERVISOR_APPROVAL', createdAt: '2026-12-04T09:00:00Z' });
    const newer = makeWorkOrder({ id: 'b', status: 'PENDING_SUPERVISOR_APPROVAL', createdAt: '2026-12-04T11:00:00Z' });
    const q1 = patchPendingApprovals([newer], makeEvent('approval.requested', { workOrder: older }));
    expect(q1.map((w) => w.id)).toEqual(['a', 'b']);
    const q2 = patchPendingApprovals(q1, makeEvent('work_order.created', { workOrder: { ...older, status: 'CREATED', version: 5 } }));
    expect(q2.map((w) => w.id)).toEqual(['b']);
  });
});

describe('applyDomainEvent', () => {
  it('patches cached asset list, asset detail, work-order detail and pending queue', () => {
    const qc = new QueryClient();
    qc.setQueryData<Asset[]>(qk.assetList(), [cnc, press]);
    const pending = makeWorkOrder({ assetId: 'HYD-P01', status: 'PENDING_SUPERVISOR_APPROVAL', version: 2 });
    qc.setQueryData(qk.approvalsPending, [pending]);
    qc.setQueryData(qk.workOrderDetail('wo-1'), { ...pending, approvals: [], audit: [] });

    const created = { ...pending, status: 'CREATED' as const, workOrderNumber: 'WO-2026-000001', version: 3 };
    applyDomainEvent(qc, makeEvent('work_order.created', { workOrder: created }, { assetId: 'HYD-P01' }));

    const assets = qc.getQueryData<Asset[]>(qk.assetList())!;
    expect(assets.find((a) => a.assetId === 'HYD-P01')!.activeWorkOrder?.workOrderNumber).toBe('WO-2026-000001');
    expect(assets.find((a) => a.assetId === 'CNC-A01')!.activeWorkOrder).toBeNull();
    expect(qc.getQueryData<WorkOrder[]>(qk.approvalsPending)).toEqual([]);
    const detail = qc.getQueryData<WorkOrder & { audit: unknown[] }>(qk.workOrderDetail('wo-1'))!;
    expect(detail.workOrderNumber).toBe('WO-2026-000001');
    expect(detail.audit).toEqual([]); // extra fields kept
  });

  it('demo.reset invalidates every query', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const plan = applyDomainEvent(qc, makeEvent('demo.reset', { scenario: 'demo-default' }, { entityType: 'system', assetId: null }));
    expect(plan.resetAll).toBe(true);
    expect(spy).toHaveBeenCalledWith();
  });

  it('plans analytics + history refresh for workflow events', () => {
    const plan = planEvent(makeEvent('work_order.created', { workOrder: makeWorkOrder({ status: 'CREATED' }) }));
    expect(plan.invalidate).toEqual(expect.arrayContaining([qk.analytics, qk.history('CNC-A01')]));
  });
});
