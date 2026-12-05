/**
 * Mutation hooks for state-changing endpoints. No optimistic updates: the cache is only
 * written with what the backend returned. Idempotency keys are handled by apiClient
 * (a retried identical action reuses its key).
 */
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  ConfirmRequest,
  CreateFaultReportRequest,
  CreateProposalRequest,
  WorkOrder,
} from '@/types/contracts';
import { faultReportApi, systemApi, workOrderApi } from '@/services/endpoints';
import { qk } from '@/services/queryKeys';
import { patchPendingApprovals } from '@/services/eventReducer';

/** Write a work order returned by the backend into every cached place that holds it. */
export function applyWorkOrderResponse(qc: QueryClient, withToken: WorkOrder) {
  // The confirmation token never goes into the shared cache (it lives in the workflow store only).
  const { confirmationToken: _token, ...wo } = withToken;
  void _token;
  for (const q of qc.getQueryCache().findAll({ queryKey: qk.workOrders })) {
    const data = q.state.data;
    if (Array.isArray(data)) {
      qc.setQueryData<WorkOrder[]>(q.queryKey, (old) => old?.map((w) => (w.id === wo.id && w.version <= wo.version ? { ...w, ...wo } : w)));
    } else if (data && (data as WorkOrder).id === wo.id) {
      qc.setQueryData<WorkOrder>(q.queryKey, (old) => (old && old.version > wo.version ? old : { ...old, ...wo } as WorkOrder));
    }
  }
  if (!qc.getQueryData(qk.workOrderDetail(wo.id))) {
    // Seed the detail cache so live views (proposal card) can follow this order.
    qc.setQueryData(qk.workOrderDetail(wo.id), { ...wo, approvals: [], audit: [] }, { updatedAt: 0 });
  }
  const pseudo = { eventId: '', type: 'work_order.confirmed', occurredAt: '', entityType: 'work_order', entityId: wo.id, assetId: wo.assetId, payload: { workOrder: wo } } as const;
  qc.setQueryData<WorkOrder[]>(qk.approvalsPending, (old) => (old ? patchPendingApprovals(old, pseudo) : old));
  void qc.invalidateQueries({ queryKey: qk.workOrders, refetchType: 'active' });
  void qc.invalidateQueries({ queryKey: qk.assets, refetchType: 'active' });
  void qc.invalidateQueries({ queryKey: qk.analytics });
}

export function useCreateFaultReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateFaultReportRequest) => faultReportApi.create(body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.faultReports });
    },
  });
}

export function useCreateProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProposalRequest) => workOrderApi.propose(body),
    onSuccess: (wo) => applyWorkOrderResponse(qc, wo),
  });
}

export function useConfirmWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ConfirmRequest }) => workOrderApi.confirm(id, body),
    onSuccess: (wo) => applyWorkOrderResponse(qc, wo),
  });
}

export function useCancelWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => workOrderApi.cancel(id, reason),
    onSuccess: (wo) => applyWorkOrderResponse(qc, wo),
  });
}

export function useApproveWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => workOrderApi.approve(id, reason),
    onSuccess: (wo) => {
      applyWorkOrderResponse(qc, wo);
      void qc.invalidateQueries({ queryKey: qk.approvals });
    },
  });
}

export function useRejectWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => workOrderApi.reject(id, reason),
    onSuccess: (wo) => {
      applyWorkOrderResponse(qc, wo);
      void qc.invalidateQueries({ queryKey: qk.approvals });
    },
  });
}

export function useCommitWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => workOrderApi.commit(id),
    onSuccess: (wo) => applyWorkOrderResponse(qc, wo),
  });
}

export function useProgressWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, notes }: { id: string; status: 'IN_PROGRESS' | 'COMPLETED'; notes?: string }) =>
      workOrderApi.progress(id, status, notes),
    onSuccess: (wo) => {
      applyWorkOrderResponse(qc, wo);
      void qc.invalidateQueries({ queryKey: qk.history(wo.assetId) });
    },
  });
}

export function useResetDemo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: systemApi.resetDemo,
    onSuccess: () => {
      void qc.invalidateQueries();
    },
  });
}
