import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const TITLES: [prefix: string, title: string][] = [
  ['/maintenance', 'Maintenance'],
  ['/approvals', 'Approvals'],
  ['/inventory', 'Inventory'],
  ['/analytics', 'Analytics'],
  ['/knowledge', 'Knowledge Library'],
  ['/configuration', 'Configuration'],
];

/** Page name for a path. The world page covers `/` and `/assets/:id`, which share one page key. */
export function pageTitleFor(pathname: string): { key: string; title: string } {
  const hit = TITLES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
  return hit ? { key: hit[0], title: hit[1] } : { key: '/', title: 'Factory World' };
}

/**
 * Single-page apps do not move focus or change the title when the route changes. This sets the document
 * title and moves focus to the main region (not on first load, and not when only the selected asset changed).
 */
export function RouteAnnouncer() {
  const { pathname } = useLocation();
  const { key, title } = pageTitleFor(pathname);
  const first = useRef(true);
  // Back to the app title when the shell goes away (sign-out). Runs first, before the title changes.
  useEffect(() => {
    const original = document.title;
    return () => {
      document.title = original;
    };
  }, []);
  useEffect(() => {
    document.title = `${title} · FactoryVerse`;
    if (first.current) {
      first.current = false;
      return;
    }
    // The assistant can open a page while the worker is typing the next message: leave the cursor where it is.
    if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [key, title]);
  return null;
}
