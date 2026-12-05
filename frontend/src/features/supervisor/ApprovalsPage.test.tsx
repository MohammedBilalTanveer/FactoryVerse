import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetIdempotencyKeys, setFetchImpl } from '@/services/apiClient';
import { useAuthStore } from '@/store/authStore';
import { jsonResponse, makeWorkOrder, operator, supervisor } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { can } from '@/utils/roles';
import { ApprovalsPage } from './ApprovalsPage';
import { DecisionBox } from './DecisionBox';

const pending = makeWorkOrder({ status: 'PENDING_SUPERVISOR_APPROVAL', confirmedAt: '2026-12-04T10:01:00Z' });

describe('DecisionBox', () => {
  beforeEach(() => resetIdempotencyKeys());
  afterEach(() => setFetchImpl(null));

  it('requires a reason of at least 3 characters to reject and sends it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(makeWorkOrder({ status: 'REJECTED', version: 3 })));
    setFetchImpl(fetchMock as never);
    renderWithProviders(<DecisionBox wo={pending} />);
    const reject = screen.getByRole('button', { name: 'Reject' });
    expect(reject).toBeDisabled();
    const box = screen.getByLabelText('Decision reason');
    await userEvent.type(box, 'no');
    expect(reject).toBeDisabled();
    await userEvent.type(box, 't needed now');
    expect(reject).toBeEnabled();
    await userEvent.click(reject);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/work-orders/wo-1/reject');
    expect(JSON.parse(init.body as string)).toEqual({ reason: 'not needed now' });
  });

  it('approves without a reason and surfaces a 403 from the backend', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: { code: 'FORBIDDEN', message: 'Role OPERATOR may not approve' } }, 403));
    setFetchImpl(fetchMock as never);
    renderWithProviders(<DecisionBox wo={pending} />);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Role OPERATOR may not approve (FORBIDDEN)');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/work-orders/wo-1/approve');
    expect(JSON.parse(init.body as string)).toEqual({});
  });
});

describe('ApprovalsPage role gating', () => {
  afterEach(() => {
    setFetchImpl(null);
    useAuthStore.setState({ user: null, token: null, status: 'anonymous' });
  });

  it('shows an explanation and no decision buttons to operators (and does not call the endpoint)', () => {
    const fetchMock = vi.fn();
    setFetchImpl(fetchMock as never);
    useAuthStore.setState({ user: operator, token: 't', status: 'authenticated' });
    renderWithProviders(<ApprovalsPage />);
    expect(screen.getByText('Approvals are for supervisors and managers')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the pending queue with full context and decision controls to supervisors', async () => {
    setFetchImpl(vi.fn().mockImplementation((url: string) => Promise.resolve(jsonResponse(url.includes('/pending') ? [pending] : []))) as never);
    useAuthStore.setState({ user: supervisor, token: 't', status: 'authenticated' });
    renderWithProviders(<ApprovalsPage />);
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getAllByText('CNC Milling Centre A').length).toBeGreaterThan(0);
    expect(screen.getByText('Suspected spindle bearing wear')).toBeInTheDocument();
    expect(screen.getAllByText('Repeat incident').length).toBeGreaterThan(0);
    expect(screen.getByText('sess-1')).toBeInTheDocument();
  });

  it('role matrix matches the contract', () => {
    expect(can('OPERATOR', 'approve')).toBe(false);
    expect(can('TECHNICIAN', 'approve')).toBe(false);
    expect(can('SUPERVISOR', 'approve')).toBe(true);
    expect(can('MANAGER', 'approve')).toBe(true);
    expect(can('OPERATOR', 'progressWorkOrder')).toBe(false);
    expect(can('TECHNICIAN', 'progressWorkOrder')).toBe(true);
    expect(can('OPERATOR', 'resetDemo')).toBe(false);
    expect(can('AGENT', 'approve')).toBe(false);
  });
});
