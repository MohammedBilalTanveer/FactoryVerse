/** Building + floor selector (ALL / per floor), NORMAL / CUTAWAY / EXPLODED, per-floor visibility, focus room. */
import { clsx } from 'clsx';
import type { FactoryLayout } from '@/types/contracts';
import type { FloorView, FloorViewMode } from '@/types/spatial';
import { activeFloors } from '@/scene/utils/floors';
import { useT, type MessageKey } from '@/i18n';

const MODES: FloorViewMode[] = ['NORMAL', 'CUTAWAY', 'EXPLODED'];
const chip = (on: boolean) =>
  clsx(
    'rounded px-2 py-0.5 text-[12px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400',
    on ? 'bg-accent-500/20 text-accent-300' : 'text-graphite-300 hover:text-graphite-100',
  );

/** Building with the most floors (the one the selector controls by default). */
export function defaultFloorBuilding(layout: FactoryLayout): string | null {
  const counts = new Map<string, number>();
  for (const f of activeFloors(layout)) counts.set(f.buildingId, (counts.get(f.buildingId) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export interface FloorSelectorProps {
  layout: FactoryLayout;
  view: FloorView;
  onChange: (v: FloorView) => void;
  hiddenFloorIds: string[];
  onToggleHidden: (floorId: string) => void;
  onFocusSpace: (spaceId: string) => void;
  className?: string;
}

export function FloorSelector({ layout, view, onChange, hiddenFloorIds, onToggleHidden, onFocusSpace, className }: FloorSelectorProps) {
  const t = useT();
  const floors = activeFloors(layout);
  if (floors.length === 0) return null;
  const buildingIds = [...new Set(floors.map((f) => f.buildingId))];
  const bId = view.buildingId ?? buildingIds[0];
  const list = floors.filter((f) => f.buildingId === bId).reverse(); // top floor first
  const spaces = (layout.spaces ?? []).filter((s) => s.isActive && s.floorId === view.floorId);
  return (
    <div role="group" aria-label="Floor view" className={clsx('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-graphite-700 glass-bg px-2 py-1 shadow-lg shadow-black/30', className)}>
      {buildingIds.length > 1 && (
        <select
          aria-label="Building"
          className="rounded bg-graphite-800 px-1 py-0.5 text-[12px] text-graphite-100"
          value={bId}
          onChange={(e) => onChange({ ...view, buildingId: e.target.value, floorId: 'ALL' })}
        >
          {buildingIds.map((id) => (
            <option key={id} value={id}>
              {layout.buildings.find((b) => b.id === id)?.name ?? id}
            </option>
          ))}
        </select>
      )}
      {buildingIds.length === 1 && <span className="text-[12px] font-semibold text-graphite-300">{layout.buildings.find((b) => b.id === bId)?.name}</span>}
      <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Floor">
        <button type="button" role="radio" aria-checked={view.floorId === 'ALL'} className={chip(view.floorId === 'ALL')} onClick={() => onChange({ ...view, buildingId: bId, floorId: 'ALL' })}>
          {t('floor.all')}
        </button>
        {list.map((f) => {
          const hidden = hiddenFloorIds.includes(f.id);
          return (
            <span key={f.id} className="flex items-center">
              <button type="button" role="radio" aria-checked={view.floorId === f.id} className={clsx(chip(view.floorId === f.id), hidden && 'line-through opacity-60')} onClick={() => onChange({ ...view, buildingId: bId, floorId: f.id })}>
                {f.name}
              </button>
              <button
                type="button"
                aria-pressed={!hidden}
                aria-label={`${hidden ? 'Show' : 'Hide'} ${f.name}`}
                title={hidden ? `Show ${f.name}` : `Hide ${f.name}`}
                className="h-6 min-w-6 rounded px-1 text-[12px] text-graphite-300 hover:text-graphite-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
                onClick={() => onToggleHidden(f.id)}
              >
                <span aria-hidden="true">{hidden ? '○' : '●'}</span>
              </button>
            </span>
          );
        })}
      </div>
      <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Floor view mode">
        {MODES.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={view.mode === m} className={chip(view.mode === m)} onClick={() => onChange({ ...view, mode: m })}>
            {t(`floor.${m.toLowerCase()}` as MessageKey)}
          </button>
        ))}
      </div>
      {spaces.length > 0 && (
        <select aria-label="Focus room" className="rounded bg-graphite-800 px-1 py-0.5 text-[12px] text-graphite-100" value="" onChange={(e) => e.target.value && onFocusSpace(e.target.value)}>
          <option value="">{t('floor.focusRoom')}</option>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
