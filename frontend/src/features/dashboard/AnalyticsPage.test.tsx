import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetIdempotencyKeys, setFetchImpl } from '@/services/apiClient';
import { useAuthStore } from '@/store/authStore';
import { jsonResponse } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import type { AnalyticsOverview } from '@/types/contracts';
import { AnalyticsPage } from './AnalyticsPage';

const overview: AnalyticsOverview = {
  simulated: true,
  generatedAt: '2026-12-05T10:00:00Z',
  assets: { total: 6, byStatus: { OPERATIONAL: 4, WARNING: 0, FAULT: 2, UNDER_MAINTENANCE: 0, OFFLINE: 0 } },
  openFaultReports: 2,
  pendingApprovals: 1,
  workOrdersByStatus: { COMPLETED: 3, IN_PROGRESS: 1 },
  faultCategoryCounts: [
    { faultCategory: 'VIBRATION', count: 1 },
    { faultCategory: 'OVERHEATING', count: 4 },
  ],
  maintenanceTrend: [
    { date: '2026-12-04', reported: 2, completed: 1 },
    { date: '2026-12-05', reported: 0, completed: 3 },
  ],
  mttrHoursSimulated: 3.5,
};

afterEach(() => {
  setFetchImpl(null);
  vi.unstubAllGlobals();
  resetIdempotencyKeys();
  useAuthStore.setState({ user: null, token: null, status: 'anonymous' });
});

describe('AnalyticsPage', () => {
  it('gives every chart a text alternative with the same figures, and hides the drawing from screen readers', async () => {
    useAuthStore.setState({ user: { id: 'u-m', username: 'm', displayName: 'Mgr', role: 'MANAGER' }, token: 't', status: 'authenticated' });
    setFetchImpl((async () => jsonResponse(overview)) as never);
    const { container } = renderWithProviders(<AnalyticsPage />);
    const faults = await screen.findByRole('table', { name: /Fault categories/ });
    const rows = within(faults).getAllByRole('row').slice(1);
    // sorted by count, highest first
    expect(within(rows[0]).getByRole('rowheader')).toHaveTextContent('Overheating');
    expect(within(rows[0]).getByRole('cell')).toHaveTextContent('4');
    expect(screen.getAllByRole('table')).toHaveLength(4);
    expect(screen.getByRole('table', { name: /Maintenance trend/ })).toHaveTextContent('Completed');
    expect(container.querySelectorAll('.h-56[aria-hidden="true"]')).toHaveLength(4);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
