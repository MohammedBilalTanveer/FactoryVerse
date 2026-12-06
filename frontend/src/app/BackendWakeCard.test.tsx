import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendWakeCard } from './BackendWakeCard';

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BackendWakeCard />
    </QueryClientProvider>,
  );
}

describe('BackendWakeCard', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stays hidden while the backend answers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.queryByText(/waking up/i)).toBeNull();
  });

  it('shows the wake-up card while the health check fails, then confirms when it recovers', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText(/backend server is waking up/i)).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();

    fetchMock.mockResolvedValue({ ok: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(screen.queryByText(/backend server is waking up/i)).toBeNull();
    expect(screen.getByText(/backend is awake/i)).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByText(/backend is awake/i)).toBeNull();
  });
});
