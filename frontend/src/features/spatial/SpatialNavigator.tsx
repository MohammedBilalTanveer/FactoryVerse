/**
 * Accessible, non-3D way to find and select floors, rooms and machines (the 3-D view is never the only way).
 * A nested list: floor -> room -> machine. Every control is a real button with a text label, the current
 * floor / room / machine is exposed with aria-current, and changes are announced by <SpatialAnnouncer>.
 */
import { clsx } from 'clsx';
import { useMemo } from 'react';
import type { Asset, FactoryLayout } from '@/types/contracts';
import { activeFloors, assetFloorId, isMultiFloor } from '@/scene/utils/floors';
import { useFactoryStore } from '@/store/factoryStore';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { ASSET_STATUS_META, TONE_TEXT } from '@/utils/status';
import { focusRing } from '@/components/ui/primitives';

const btn = clsx('rounded px-2 py-1 text-left text-[13px] text-graphite-200 hover:bg-graphite-800', focusRing);

export interface PlaceGroup {
  floorId: string | null;
  floorName: string;
  rooms: { id: string | null; name: string; assets: Asset[] }[];
}

/** floor -> room -> machines. Single-floor layouts get one group (zones as rooms). Pure and unit-tested. */
export function groupPlaces(layout: FactoryLayout, assets: Asset[]): PlaceGroup[] {
  if (!isMultiFloor(layout)) {
    return [{ floorId: null, floorName: 'Plant', rooms: layout.zones.map((z) => ({ id: null, name: z.name, assets: assets.filter((a) => a.zoneId === z.id) })) }];
  }
  const spaces = (layout.spaces ?? []).filter((s) => s.isActive);
  return activeFloors(layout)
    .slice()
    .reverse()
    .map((f) => {
      const here = spaces.filter((s) => s.floorId === f.id);
      const floorAssets = assets.filter((a) => assetFloorId(a, layout) === f.id);
      const rooms = here.map((s) => ({
        id: s.id as string | null,
        name: s.name,
        assets: floorAssets.filter((a) => (a.spaceId ? a.spaceId === s.id : s.zoneId != null && a.zoneId === s.zoneId)),
      }));
      const placed = new Set(rooms.flatMap((r) => r.assets.map((a) => a.assetId)));
      const loose = floorAssets.filter((a) => !placed.has(a.assetId));
      if (loose.length) rooms.push({ id: null, name: 'Other', assets: loose });
      return { floorId: f.id, floorName: f.name, rooms };
    });
}

export function SpatialNavigator({ layout, assets }: { layout: FactoryLayout; assets: Asset[] }) {
  const groups = useMemo(() => groupPlaces(layout, assets), [layout, assets]);
  const view = useFactoryStore((s) => s.floorView);
  const hidden = useFactoryStore((s) => s.hiddenFloorIds);
  const selected = useFactoryStore((s) => s.selectedAssetId);
  const focus = useFactoryStore((s) => s.focusSpaceRequest);
  const { navigateTo } = useGuidedNavigation();
  const multi = isMultiFloor(layout);
  return (
    <nav aria-label="Floors, rooms and machines" className="h-full overflow-y-auto p-2">
      <p className="px-1 pb-2 text-[12px] text-graphite-400">A list alternative to the 3-D view. Choose a floor, room or machine.</p>
      {multi && (
        <button type="button" className={clsx(btn, 'mb-2 w-full font-medium')} aria-current={view.floorId === 'ALL' ? 'true' : undefined} onClick={() => useFactoryStore.getState().setFloorView({ ...view, floorId: 'ALL' })}>
          Show all floors
        </button>
      )}
      <ul className="space-y-2">
        {groups.map((g) => (
          <li key={g.floorId ?? 'plant'}>
            <div className="flex items-center gap-1">
              <h3 className="flex-1 text-[12px] font-semibold tracking-wider text-graphite-300 uppercase">{g.floorName}</h3>
              {g.floorId && (
                <>
                  <button type="button" className={btn} aria-label={`Show ${g.floorName}`} aria-current={view.floorId === g.floorId ? 'true' : undefined} onClick={() => useFactoryStore.getState().setFloorView({ ...view, floorId: g.floorId! })}>
                    Show {g.floorName}
                  </button>
                  <button type="button" className={btn} aria-label={`${hidden.includes(g.floorId) ? 'Unhide' : 'Hide'} ${g.floorName}`} aria-pressed={hidden.includes(g.floorId)} onClick={() => useFactoryStore.getState().toggleFloorHidden(g.floorId!)}>
                    {hidden.includes(g.floorId) ? 'Unhide' : 'Hide'}
                  </button>
                </>
              )}
            </div>
            <ul className="mt-1 ml-2 space-y-1 border-l border-graphite-700 pl-2">
              {g.rooms.map((r) => (
                <li key={r.id ?? r.name}>
                  <div className="flex items-center gap-1">
                    <span className="flex-1 text-[13px] font-medium text-graphite-200">{r.name}</span>
                    {r.id && (
                      <button type="button" className={btn} aria-label={`Go to room ${r.name}`} aria-current={focus?.spaceId === r.id ? 'true' : undefined} onClick={() => useFactoryStore.getState().focusSpace(r.id!)}>
                        Go to room
                      </button>
                    )}
                  </div>
                  <ul className="ml-2">
                    {r.assets.map((a) => {
                      const meta = ASSET_STATUS_META[a.status];
                      return (
                        <li key={a.assetId} className="flex items-center gap-1">
                          <button type="button" className={clsx(btn, 'min-w-0 flex-1 truncate')} aria-current={a.assetId === selected ? 'true' : undefined} onClick={() => useFactoryStore.getState().focusAsset(a.assetId)}>
                            {a.name} <span className="font-mono text-graphite-400">{a.assetId}</span> <span className={clsx('text-[12px]', TONE_TEXT[meta.tone])}>{meta.label}</span>
                          </button>
                          <button type="button" className={btn} aria-label={`Navigate to ${a.name}`} onClick={() => void navigateTo({ assetId: a.assetId }, a.name)}>
                            Navigate
                          </button>
                        </li>
                      );
                    })}
                    {r.assets.length === 0 && <li className="px-2 py-1 text-[12px] text-graphite-400">No machines</li>}
                  </ul>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Polite live region that announces floor / room / machine changes from the shared store. */
export function SpatialAnnouncer() {
  const text = useFactoryStore((s) => s.announcement);
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="spatial-announcer">
      {text}
    </div>
  );
}
