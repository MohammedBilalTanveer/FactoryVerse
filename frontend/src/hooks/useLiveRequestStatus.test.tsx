import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { qk } from '@/services/queryKeys';
import { useWorkflowStore } from '@/store/workflowStore';
import { makeWorkOrder } from '@/test/fixtures';
import { useLiveRequestStatus } from './useLiveRequestStatus';

describe('useLiveRequestStatus', () => {
  beforeEach(() => useWorkflowStore.getState().clear());

  it('follows the cached work order, so the Request tab cannot stay on "awaiting confirmation" after creation', async () => {
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
    const proposal = makeWorkOrder({ status: 'AWAITING_WORKER_CONFIRMATION', version: 1 });
    useWorkflowStore.getState().setProposal(proposal, 'voice');
    const { result } = renderHook(() => useLiveRequestStatus(), { wrapper });
    expect(result.current).toBe('AWAITING_WORKER_CONFIRMATION');

    act(() => {
      qc.setQueryData(qk.workOrderDetail(proposal.id), { ...proposal, status: 'CREATED', version: 3 });
    });
    await waitFor(() => expect(result.current).toBe('CREATED'));
  });

  it('ignores an older cached copy (a replayed event cannot roll the status back)', () => {
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
    const proposal = makeWorkOrder({ status: 'CREATED', version: 3 });
    useWorkflowStore.getState().setProposal(proposal, 'voice');
    qc.setQueryData(qk.workOrderDetail(proposal.id), { ...proposal, status: 'AWAITING_WORKER_CONFIRMATION', version: 1 });
    const { result } = renderHook(() => useLiveRequestStatus(), { wrapper });
    expect(result.current).toBe('CREATED');
  });

  it('is null with no active request', () => {
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
    expect(renderHook(() => useLiveRequestStatus(), { wrapper }).result.current).toBeNull();
  });
});
