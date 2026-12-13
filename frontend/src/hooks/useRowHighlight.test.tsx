import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFactoryStore } from '@/store/factoryStore';
import { HIGHLIGHT_DELAY_MS, SCROLL_SETTLE_MS, useRowHighlight } from './useRowHighlight';

const ids = () => useFactoryStore.getState().highlightAssetIds;

describe('useRowHighlight', () => {
  let changes = 0;
  let unsubscribe = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    useFactoryStore.setState({ highlightAssetIds: [] });
    changes = 0;
    unsubscribe = useFactoryStore.subscribe((s, p) => {
      if (s.highlightAssetIds !== p.highlightAssetIds) changes++;
    });
  });
  afterEach(() => {
    unsubscribe();
    vi.useRealTimers();
  });

  it('highlights a row once the pointer has rested on it, and clears after it leaves', () => {
    const { result } = renderHook(() => useRowHighlight());
    act(() => result.current.onRowHover('CNC-A01'));
    expect(ids()).toEqual([]);
    act(() => void vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS));
    expect(ids()).toEqual(['CNC-A01']);
    act(() => result.current.onRowHover(null));
    act(() => void vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS));
    expect(ids()).toEqual([]);
  });

  it('does not touch the 3D scene while scrolling, then changes it once', () => {
    const { result } = renderHook(() => useRowHighlight());
    for (let i = 0; i < 20; i++) {
      act(() => {
        result.current.onRowHover(null);
        result.current.onRowHover(`A-${i}`);
        result.current.onScroll();
        vi.advanceTimersByTime(300); // slow mouse-wheel steps
      });
    }
    expect(changes).toBe(0);
    act(() => void vi.advanceTimersByTime(SCROLL_SETTLE_MS));
    expect(ids()).toEqual(['A-19']);
    expect(changes).toBe(1);
  });

  it('clears its highlight on unmount and leaves nothing pending', () => {
    const { result, unmount } = renderHook(() => useRowHighlight());
    act(() => result.current.onRowHover('CNC-A01'));
    act(() => void vi.advanceTimersByTime(HIGHLIGHT_DELAY_MS));
    unmount();
    expect(ids()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a repeated identical highlight', () => {
    useFactoryStore.getState().setHighlights(['X']);
    useFactoryStore.getState().setHighlights(['X']);
    useFactoryStore.getState().setHighlights([]);
    useFactoryStore.getState().setHighlights([]);
    expect(changes).toBe(2);
  });
});
