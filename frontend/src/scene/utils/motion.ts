/** Live `prefers-reduced-motion` check (evaluated per call so a changed OS setting applies without reload). */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
