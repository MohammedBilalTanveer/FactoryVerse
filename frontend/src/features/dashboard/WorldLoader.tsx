/**
 * Loading screen of the 3D world: an isometric model of the real plant that assembles itself from the layout while the
 * 3D engine downloads and compiles. Machines can already be inspected and selected here.
 *
 * Everything that moves is an HTML element animating only transform / opacity, so the browser's compositor keeps it
 * running while building the scene blocks the main thread (SVG or JS-driven animation would freeze).
 */
import { clsx } from 'clsx';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Asset, FactoryLayout } from '@/types/contracts';
import { prefersReducedMotion } from '@/scene/utils/motion';
import { ASSET_STATUS_META, TONE_HEX, TONE_TEXT } from '@/utils/status';

/** Loading stages, in order. `done` starts the fade-out. */
export type WorldLoadStage = 'layout' | 'engine' | 'scene' | 'done';

const STEPS: Record<WorldLoadStage, { n: number; label: string; progress: number }> = {
  layout: { n: 1, label: 'Loading the factory layout', progress: 0.25 },
  engine: { n: 2, label: 'Loading the 3D engine', progress: 0.55 },
  scene: { n: 3, label: 'Building your factory', progress: 0.94 },
  done: { n: 3, label: 'Factory ready', progress: 1 },
};
const FADE_MS = 500;
const TOUR_MS = 1600;

const pct = (v: number) => `${v * 100}%`;

/** Positions as fractions of the plan. Pure and unit-tested. */
export function planModel(layout: FactoryLayout, assets: Asset[]) {
  const zones = layout.zones;
  if (!zones.length) return null;
  const x0 = Math.min(...zones.map((z) => z.bounds[0]));
  const y0 = Math.min(...zones.map((z) => z.bounds[1]));
  const w = Math.max(...zones.map((z) => z.bounds[2])) - x0;
  const d = Math.max(...zones.map((z) => z.bounds[3])) - y0;
  if (!(w > 0 && d > 0)) return null;
  return {
    aspect: w / d,
    zones: zones.map((z) => ({ id: z.id, x: (z.bounds[0] - x0) / w, y: (z.bounds[1] - y0) / d, w: (z.bounds[2] - z.bounds[0]) / w, d: (z.bounds[3] - z.bounds[1]) / d })),
    machines: assets
      .map((asset) => ({ asset, x: (asset.position.x - x0) / w, y: (asset.position.z - y0) / d, w: asset.footprint.width / w, d: asset.footprint.depth / d }))
      .filter((m) => m.x >= 0 && m.x <= 1 && m.y >= 0 && m.y <= 1),
  };
}

export interface WorldLoaderProps {
  stage: WorldLoadStage;
  layout?: FactoryLayout;
  assets?: Asset[];
  onSelectAsset?: (assetId: string) => void;
  /** Insets that keep the model clear of the side panels. */
  className?: string;
}

export function WorldLoader({ stage, layout, assets, onSelectAsset, className }: WorldLoaderProps) {
  const done = stage === 'done';
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setGone(true), FADE_MS + 100);
    return () => clearTimeout(t);
  }, [done]);

  const plan = useMemo(() => (layout && assets ? planModel(layout, assets) : null), [layout, assets]);
  const machines = plan?.machines ?? [];

  // Introduces the machines one after another until the pointer takes over.
  const [hovered, setHovered] = useState<string | null>(null);
  const [tour, setTour] = useState(0);
  useEffect(() => {
    if (done || !machines.length || prefersReducedMotion()) return;
    const t = setInterval(() => setTour((i) => i + 1), TOUR_MS);
    return () => clearInterval(t);
  }, [done, machines.length]);

  if (gone) return null;
  const step = STEPS[stage];
  const shown = machines.find((m) => m.asset.assetId === hovered)?.asset ?? machines[tour % (machines.length || 1)]?.asset;

  return (
    <div
      className={clsx('absolute inset-0 overflow-hidden bg-graphite-950 transition-opacity ease-out', done && 'pointer-events-none opacity-0')}
      style={{ transitionDuration: `${FADE_MS}ms` }}
      data-testid="world-loader"
    >
      <div className={clsx('absolute inset-0 flex flex-col items-center justify-center gap-5 px-6 pt-24 pb-28', className)}>
        <div aria-hidden="true" className="flex min-h-0 w-full flex-1 items-center justify-center">
          <div className="wl-plan" style={{ aspectRatio: String(plan?.aspect ?? 1.6) }}>
            <div className="wl-grid" />
            {plan?.zones.map((z, i) => (
              <div key={z.id} className="wl-zone" style={{ left: pct(z.x), top: pct(z.y), width: pct(z.w), height: pct(z.d), animationDelay: `${i * 70}ms` }} />
            ))}
            <div className="wl-scan" />
            {machines.map((m, i) => (
              <button
                key={m.asset.assetId}
                type="button"
                tabIndex={-1}
                className={clsx('wl-machine', shown?.assetId === m.asset.assetId && 'wl-machine-on')}
                onPointerEnter={() => setHovered(m.asset.assetId)}
                onPointerLeave={() => setHovered(null)}
                onClick={() => onSelectAsset?.(m.asset.assetId)}
                style={
                  {
                    left: pct(m.x),
                    top: pct(m.y),
                    width: `max(16px, ${pct(m.w)})`,
                    height: `max(16px, ${pct(m.d)})`,
                    '--wl-tone': TONE_HEX[ASSET_STATUS_META[m.asset.status].tone],
                    animationDelay: `${350 + i * 110}ms`,
                  } as CSSProperties
                }
              >
                <span className="wl-face wl-left" />
                <span className="wl-face wl-front" />
                <span className="wl-face wl-top" />
              </button>
            ))}
          </div>
        </div>

        <div className="w-full max-w-sm shrink-0 text-center">
          <p aria-hidden="true" className="flex h-5 items-center justify-center gap-1.5 text-[13px] whitespace-nowrap text-graphite-400">
            {shown && (
              <span key={shown.assetId} className="fv-fade-in flex items-center gap-1.5">
                <span className="font-mono text-[12px]">{shown.assetId}</span>
                <span className="text-graphite-200">{shown.name}</span>
                <span className={TONE_TEXT[ASSET_STATUS_META[shown.status].tone]}>{ASSET_STATUS_META[shown.status].label}</span>
              </span>
            )}
          </p>
          <div aria-hidden="true" className="mt-3 h-1 overflow-hidden rounded-full bg-graphite-700">
            <div className="wl-bar" style={{ transform: `scaleX(${step.progress})`, transitionDuration: done ? '200ms' : '6s' }} />
          </div>
          <p role="status" className="mt-3 text-[15px] font-medium text-graphite-100">
            {step.label}
          </p>
          <p className="mt-0.5 text-[12.5px] text-graphite-400">Step {step.n} of 3</p>
        </div>
      </div>
    </div>
  );
}
