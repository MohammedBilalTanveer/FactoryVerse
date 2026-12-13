/**
 * Hover highlight for the asset list. Each highlight change re-renders the 3D scene, and scrolling drags rows under a
 * resting pointer, so highlighting on every mouseenter makes the list stutter. The machine is highlighted only once
 * the pointer has rested on its row; while the list scrolls nothing changes.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useFactoryStore } from '@/store/factoryStore';

export const HIGHLIGHT_DELAY_MS = 150;
/** Longer after a scroll: the pauses between mouse-wheel steps must not count as resting. */
export const SCROLL_SETTLE_MS = 500;

export function useRowHighlight() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const row = useRef<string | null>(null);
  const shown = useRef<string | null>(null);

  const scrolledAt = useRef(-Infinity);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (shown.current === row.current) return;
      shown.current = row.current;
      useFactoryStore.getState().setHighlights(row.current ? [row.current] : []);
    }, Math.max(HIGHLIGHT_DELAY_MS, scrolledAt.current + SCROLL_SETTLE_MS - Date.now()));
  }, []);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (shown.current) useFactoryStore.getState().setHighlights([]);
    },
    [],
  );

  const onRowHover = useCallback(
    (assetId: string | null) => {
      row.current = assetId;
      schedule();
    },
    [schedule],
  );
  /** Restarts the wait on every scroll event, so the highlight changes at most once, after the list has settled. */
  const onScroll = useCallback(() => {
    scrolledAt.current = Date.now();
    if (shown.current !== row.current) schedule();
  }, [schedule]);

  return { onRowHover, onScroll };
}
