/**
 * DEV ONLY benchmark for the 3-D scene. Installed by the harness (scene-dev.html) as `window.__fvBench`.
 *
 * Fixed scenario (document it with the result): `scene-dev.html?multi=1` (two-floor fixture), ALL floors,
 * NORMAL mode, overview camera left at its default pose, quality as selected in the harness, no selection.
 * Run:  await window.__fvBench({ warmupMs: 4000, durationMs: 15000 })
 *
 * Reports frame-time statistics from requestAnimationFrame deltas, the renderer's draw calls and triangles
 * for the last frame, geometry / texture counts, JS heap (Chromium only) and the hardware / browser strings.
 */
export interface BenchResult {
  when: string;
  url: string;
  userAgent: string;
  gpu: string;
  viewport: { cssWidth: number; cssHeight: number; dpr: number };
  quality: string | null;
  frames: number;
  durationMs: number;
  fps: number;
  frameMs: { mean: number; p50: number; p95: number; p99: number; max: number };
  drawCalls: number | null;
  triangles: number | null;
  geometries: number | null;
  textures: number | null;
  jsHeapMB: number | null;
  domLabelsShown: number | null;
}

type Fv = { gl?: { info: { render: { calls: number; triangles: number }; memory: { geometries: number; textures: number } }; getContext: () => WebGL2RenderingContext | WebGLRenderingContext } };

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

export async function runBench(opts: { warmupMs?: number; durationMs?: number } = {}): Promise<BenchResult> {
  const warmup = opts.warmupMs ?? 4000;
  const duration = opts.durationMs ?? 15000;
  const w = window as unknown as { __fv?: Fv; __fvPerf?: { quality?: string; drawCalls?: number; triangles?: number }; __fvLabelsShown?: () => number };
  await new Promise((r) => setTimeout(r, warmup));
  const deltas: number[] = [];
  await new Promise<void>((resolve) => {
    let last = performance.now();
    const start = last;
    const tick = (t: number) => {
      deltas.push(t - last);
      last = t;
      if (t - start < duration) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  deltas.shift();
  const sorted = [...deltas].sort((a, b) => a - b);
  const total = deltas.reduce((a, b) => a + b, 0);
  const gl = w.__fv?.gl;
  let gpu = 'unknown';
  try {
    const ctx = gl?.getContext();
    const ext = ctx?.getExtension('WEBGL_debug_renderer_info');
    if (ctx && ext) gpu = String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  } catch {
    /* ignore */
  }
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    when: new Date().toISOString(),
    url: location.href,
    userAgent: navigator.userAgent,
    gpu,
    viewport: { cssWidth: window.innerWidth, cssHeight: window.innerHeight, dpr: window.devicePixelRatio },
    quality: w.__fvPerf?.quality ?? null,
    frames: deltas.length,
    durationMs: Math.round(total),
    fps: r((deltas.length * 1000) / total),
    frameMs: { mean: r(total / deltas.length), p50: r(pct(sorted, 50)), p95: r(pct(sorted, 95)), p99: r(pct(sorted, 99)), max: r(sorted[sorted.length - 1]) },
    drawCalls: w.__fvPerf?.drawCalls ?? null,
    triangles: w.__fvPerf?.triangles ?? null,
    geometries: gl?.info.memory.geometries ?? null,
    textures: gl?.info.memory.textures ?? null,
    jsHeapMB: mem ? r(mem.usedJSHeapSize / 1048576) : null,
    domLabelsShown: w.__fvLabelsShown?.() ?? null,
  };
}

export function installBench(): void {
  (window as unknown as { __fvBench: typeof runBench }).__fvBench = runBench;
}
