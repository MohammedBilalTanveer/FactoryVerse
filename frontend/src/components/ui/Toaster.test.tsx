import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast, useToastStore } from '@/store/toastStore';
import { Toaster } from './Toaster';

describe('Toaster', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useToastStore.setState({ toasts: [] });
  });
  afterEach(() => vi.useRealTimers());

  it('does not dismiss a toast while the pointer is over it', () => {
    render(<Toaster />);
    act(() => void toast({ tone: 'ok', title: 'Saved', ttlMs: 1000 }));
    const item = screen.getByText('Saved').closest('div[class*="pointer-events-auto"]') as HTMLElement;
    fireEvent.mouseEnter(item);
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    fireEvent.mouseLeave(item);
    act(() => void vi.advanceTimersByTime(1100));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });
});
