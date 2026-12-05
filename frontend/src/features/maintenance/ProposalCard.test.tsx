import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetIdempotencyKeys, setFetchImpl } from '@/services/apiClient';
import type { ProposalEntry } from '@/store/workflowStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { jsonResponse, makeWorkOrder } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { ProposalCard } from './ProposalCard';
import { timelineSteps } from './WorkflowTimeline';

function entry(overrides: Partial<ProposalEntry> = {}): ProposalEntry {
  const wo = makeWorkOrder({ confirmationToken: 'secret-token' });
  return {
    workOrderId: wo.id,
    snapshot: wo,
    token: 'secret-token',
    expiresAt: '2099-01-01T00:00:00Z',
    source: 'voice',
    evidence: null,
    receivedAt: Date.now(),
    ...overrides,
  };
}

describe('ProposalCard', () => {
  beforeEach(() => {
    resetIdempotencyKeys();
    useWorkflowStore.getState().clear();
  });
  afterEach(() => setFetchImpl(null));

  it('renders the read-back, SOP citation, parts stock and SIMULATED evidence', () => {
    renderWithProviders(<ProposalCard entry={entry()} />);
    expect(screen.getByText('CNC Milling Centre A')).toBeInTheDocument();
    expect(screen.getAllByText('CNC-A01').length).toBeGreaterThan(0);
    expect(screen.getByText('Spindle vibrating heavily')).toBeInTheDocument();
    expect(screen.getByText(/Suspected diagnosis/i)).toBeInTheDocument();
    expect(screen.getByText('Suspected spindle bearing wear')).toBeInTheDocument();
    expect(screen.getByText('Inspect spindle bearings per SOP-CNC-014')).toBeInTheDocument();
    expect(screen.getByText('Supervisor approval required')).toBeInTheDocument();
    expect(screen.getByText('HIGH priority requires supervisor approval')).toBeInTheDocument();
    const cite = screen.getByRole('button', { name: /Open SOP-CNC-014 version 3.2/ });
    expect(within(cite).getByText('p. 3')).toBeInTheDocument();
    expect(within(cite).getByText(/Measure spindle vibration/)).toBeInTheDocument();
    expect(screen.getByText('Spindle bearing set')).toBeInTheDocument();
    expect(screen.getByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByText(/No approved alternative/)).toBeInTheDocument();
    expect(screen.getByText('SIMULATED')).toBeInTheDocument();
    expect(screen.getByText('Repeat incident')).toBeInTheDocument();
    expect(screen.getByText(/Confirmation expires in/)).toBeInTheDocument();
  });

  it('shows approved alternatives only when the backend provided them', () => {
    const alt = {
      partNumber: 'PRT-ALT-2',
      name: 'Alt bearing',
      stockStatus: 'IN_STOCK',
      quantityAvailable: 4,
    };
    const e = entry({
      evidence: {
        telemetry: null,
        history: null,
        citations: null,
        parts: [{ part: { partNumber: 'PRT-CNC-BRG-01' }, recommendedQuantity: 1, sufficient: false, alternatives: [alt] }] as never,
      },
    });
    renderWithProviders(<ProposalCard entry={e} />);
    expect(screen.getByText(/Approved alternative/)).toBeInTheDocument();
    expect(screen.getByText('PRT-ALT-2')).toBeInTheDocument();
    expect(screen.queryByText(/No approved alternative/)).not.toBeInTheDocument();
  });

  it('Confirm posts token, expectedAssetId and UI_BUTTON; the timeline only advances from the response', async () => {
    let resolve!: (r: Response) => void;
    const fetchMock = vi.fn().mockImplementation(() => new Promise<Response>((r) => (resolve = r)));
    setFetchImpl(fetchMock as never);
    const onConfirmed = vi.fn();
    renderWithProviders(<ProposalCard entry={entry()} onConfirmed={onConfirmed} />);

    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Proposed');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm request' }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/work-orders/wo-1/confirm');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ confirmationToken: 'secret-token', expectedAssetId: 'CNC-A01', method: 'UI_BUTTON' });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();

    // Still "Proposed" while the request is in flight: no optimistic transition.
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Proposed');

    resolve(jsonResponse(makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL', version: 2, confirmedAt: '2026-12-04T10:01:00Z' })));
    await waitFor(() => expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Pending approval'));
    expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING_SUPERVISOR_APPROVAL' }));
    expect(screen.queryByRole('button', { name: 'Confirm request' })).not.toBeInTheDocument();
  });

  it('disables Confirm without a token or after expiry', () => {
    const { unmount } = renderWithProviders(<ProposalCard entry={entry({ token: null })} />);
    expect(screen.getByRole('button', { name: 'Confirm request' })).toBeDisabled();
    unmount();
    renderWithProviders(<ProposalCard entry={entry({ expiresAt: '2000-01-01T00:00:00Z' })} />);
    expect(screen.getByRole('button', { name: 'Confirm request' })).toBeDisabled();
    expect(screen.getByText(/Confirmation expired/)).toBeInTheDocument();
  });

  it('shows superseded proposals struck through with the correction', () => {
    renderWithProviders(
      <ProposalCard
        entry={entry()}
        superseded={[{ workOrderId: 'old', requestNumber: 'MR-000000', assetId: 'HYD-P01', assetName: 'Hydraulic Press Station', symptom: 'noise', correctedTo: { workOrderId: 'wo-1', assetId: 'CNC-A01', assetName: 'CNC Milling Centre A' } }]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Superseded proposals' });
    expect(within(list).getByText(/MR-000000 · Hydraulic Press Station/)).toHaveClass('line-through');
    expect(within(list).getByText(/Corrected to/)).toBeInTheDocument();
  });
});

describe('timelineSteps', () => {
  it('shows the real work order number only once created', () => {
    expect(timelineSteps(makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL' })).find((s) => s.key === 'final')?.detail).toBeUndefined();
    const created = timelineSteps(makeWorkOrder({ status: 'CREATED', workOrderNumber: 'WO-2026-000123' }));
    expect(created.find((s) => s.key === 'final')).toMatchObject({ state: 'done', detail: 'WO-2026-000123' });
    const rejected = timelineSteps(makeWorkOrder({ status: 'REJECTED' }));
    expect(rejected.find((s) => s.key === 'final')).toMatchObject({ state: 'failed', label: 'Rejected' });
  });
  it('marks approval as skipped when not required', () => {
    const steps = timelineSteps(makeWorkOrder({ status: 'CREATED', requiresSupervisorApproval: false, workOrderNumber: 'WO-1' }));
    expect(steps.find((s) => s.key === 'approval')?.state).toBe('skipped');
  });
});
