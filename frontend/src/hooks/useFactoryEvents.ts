/** Connects /ws/factory-events for the signed-in user and feeds the query cache. Mount once (app shell). */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { DomainEvent, WorkOrder } from '@/types/contracts';
import { applyDomainEvent, eventWorkOrder } from '@/services/eventReducer';
import { FactoryEventsClient, defaultEventsTicketUrl, defaultEventsUrl } from '@/services/eventsClient';
import { eventsApi } from '@/services/endpoints';
import { api, getStoredToken } from '@/services/apiClient';
import { useAuthStore } from '@/store/authStore';
import { useConnectionStore } from '@/store/connectionStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { useFactoryStore } from '@/store/factoryStore';
import { toast } from '@/store/toastStore';

const LAYOUT_EVENTS = new Set(['factory.layout_published', 'factory.layout_rolled_back']);

function sideEffects(e: DomainEvent, qc: ReturnType<typeof useQueryClient>) {
  if (LAYOUT_EVENTS.has(e.type)) {
    for (const key of ['layout', 'floors', 'spaces', 'assets'] as const) void qc.invalidateQueries({ queryKey: [key] });
    return;
  }
  const wf = useWorkflowStore.getState();
  if (e.type === 'demo.reset') {
    wf.clear();
    useFactoryStore.getState().endNavigation();
    toast({ tone: 'info', title: 'Demo was reset', body: 'Scenario restored by a supervisor. Data reloaded.' });
    return;
  }
  const wo: WorkOrder | null = eventWorkOrder(e);
  if (!wo || wf.active?.workOrderId !== wo.id) return;
  if (e.type === 'work_order.superseded') wf.markSuperseded(wo);
  if (e.type === 'work_order.created' && wo.workOrderNumber) {
    toast({ tone: 'ok', title: `Work order ${wo.workOrderNumber} created`, body: `${wo.assetName} (${wo.assetId})` });
  }
  if (e.type === 'work_order.rejected') {
    toast({ tone: 'crit', title: `Request ${wo.requestNumber} rejected`, body: wo.rejectionReason ?? undefined });
  }
}

export function useFactoryEvents() {
  const qc = useQueryClient();
  const token = useAuthStore((s) => s.token);
  const setStatus = useConnectionStore((s) => s.setEvents);

  useEffect(() => {
    if (!token) return;
    const client = new FactoryEventsClient({
      url: defaultEventsUrl,
      getTicket: () => api.post<{ ticket: string }>('/api/auth/ws-ticket', { purpose: 'factory-events' }).then((r) => r.ticket),
      ticketUrl: defaultEventsTicketUrl,
      getToken: getStoredToken,
      fetchSince: eventsApi.since,
      onEvent: (e) => {
        applyDomainEvent(qc, e);
        sideEffects(e, qc);
      },
      onResync: () => void qc.invalidateQueries(),
      onStatus: setStatus,
    });
    client.start();
    return () => client.stop();
  }, [token, qc, setStatus]);
}
