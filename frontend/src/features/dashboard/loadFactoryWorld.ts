/**
 * The 3-D world (three.js, postprocessing, procedural models) is the biggest chunk of the app. It is split
 * out, and fetched as early as possible: when the world page mounts (in parallel with the layout / asset
 * requests instead of after them), or during idle time on the sign-in screen for a world route.
 */
let pending: Promise<typeof import('@/scene/FactoryWorld')> | null = null;

export function loadFactoryWorld(): Promise<typeof import('@/scene/FactoryWorld')> {
  if (!pending) {
    pending = import('@/scene/FactoryWorld');
    pending.catch(() => {
      pending = null; // allow a retry (e.g. a flaky network) the next time
    });
  }
  return pending;
}

/** Fire-and-forget prefetch; errors surface later through React.lazy / Suspense. */
export function preloadFactoryWorld(): void {
  void loadFactoryWorld().catch(() => undefined);
}
