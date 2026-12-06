import { useQuery } from '@tanstack/react-query';
import { newer } from '@/features/maintenance/ProposalCard';
import { workOrderApi } from '@/services/endpoints';
import { qk } from '@/services/queryKeys';
import { useWorkflowStore } from '@/store/workflowStore';
import type { WorkOrderStatus } from '@/types/contracts';

/**
 * Status of the active request as the backend last reported it (query cache, kept current by responses and
 * events), falling back to the proposal snapshot. The snapshot alone goes stale once the request is confirmed.
 */
export function useLiveRequestStatus(): WorkOrderStatus | null {
  const active = useWorkflowStore((s) => s.active);
  const live = useQuery({
    queryKey: qk.workOrderDetail(active?.workOrderId ?? '-'),
    queryFn: () => workOrderApi.get(active!.workOrderId),
    enabled: false, // read-only subscription to what events and responses already put in the cache
  });
  if (!active) return null;
  return newer(live.data, active.snapshot).status;
}
