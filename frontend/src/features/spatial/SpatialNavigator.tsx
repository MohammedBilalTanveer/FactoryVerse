/**
 * Accessible, non-3D way to find and select floors, rooms and machines (the 3-D view is never the only way).
 * A nested list: floor -> room -> machine. Every control is a real button with a text label, the current
 * floor / room / machine is exposed with aria-current, and changes are announced by <SpatialAnnouncer>.
 */
import { clsx } from 'clsx';
import { useMemo, useState } from 'react';
import type { Asset, FactoryLayout } from '@/types/contracts';
import { activeFloors, assetFloorId, isMultiFloor } from '@/scene/utils/floors';
import { useFactoryStore } from '@/store/factoryStore';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { MachineRow } from '@/features/assets/MachineRow';
import { IconButton, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconChevronRight, IconTarget } from '@/components/ui/icons';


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

const floorAction = clsx('h-6 shrink-0 rounded-md px-2 text-[12px] hover:bg-graphite-700 hover:text-graphite-100', focusRing);

export function SpatialNavigator({ layout, assets }: { layout: FactoryLayout; assets: Asset[] }) {
  const groups = useMemo(() => groupPlaces(layout, assets), [layout, assets]);
  const view = useFactoryStore((s) => s.floorView);
  const hidden = useFactoryStore((s) => s.hiddenFloorIds);
  const selected = useFactoryStore((s) => s.selectedAssetId);
  const focus = useFactoryStore((s) => s.focusSpaceRequest);
  const { navigateTo } = useGuidedNavigation();
  const multi = isMultiFloor(layout);
  const allFloors = view.floorId === 'ALL';
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Floors, rooms and machines" className="flex h-full flex-col">
      {multi && (
        <div className="border-b border-graphite-700 p-2.5">
          <button
            type="button"
            className={clsx('h-8 w-full rounded-md border text-[13px] font-medium', focusRing, allFloors ? 'border-accent-500/50 bg-accent-500/15 text-graphite-100' : 'border-graphite-600 text-graphite-200 hover:border-graphite-500 hover:text-graphite-100')}
            aria-current={allFloors ? 'true' : undefined}
            onClick={() => useFactoryStore.getState().setFloorView({ ...view, floorId: 'ALL' })}
          >
            {allFloors ? 'Showing all floors' : 'Show all floors'}
          </button>
        </div>
      )}
      <ul className="scroll-slim min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {groups.map((g) => {
          const key = g.floorId ?? 'plant';
          const open = !collapsed[key];
          const isHidden = !!g.floorId && hidden.includes(g.floorId);
          const current = !!g.floorId && view.floorId === g.floorId;
          return (
            <li key={key} className="pb-2">
              <div className="sticky top-0 z-10 flex items-center gap-0.5 bg-graphite-900 pt-1">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${g.floorName}`}
                  onClick={() => setCollapsed((c) => ({ ...c, [key]: open }))}
                  className={clsx('flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md pl-1 text-left text-graphite-400 hover:text-graphite-100', focusRing)}
                >
                  {open ? <IconChevronDown size={13} className="shrink-0" /> : <IconChevronRight size={13} className="shrink-0" />}
                  <h3 className={clsx('truncate text-[13.5px] font-semibold', isHidden ? 'text-graphite-400 line-through' : 'text-graphite-100')}>{g.floorName}</h3>
                </button>
                {g.floorId && (
                  <>
                    <button
                      type="button"
                      className={clsx(floorAction, current ? 'font-medium text-accent-400' : 'text-graphite-300')}
                      aria-label={`Show ${g.floorName}`}
                      aria-current={current ? 'true' : undefined}
                      onClick={() => useFactoryStore.getState().setFloorView({ ...view, floorId: g.floorId! })}
                    >
                      Show
                    </button>
                    <button
                      type="button"
                      className={clsx(floorAction, 'text-graphite-300')}
                      aria-label={`${isHidden ? 'Unhide' : 'Hide'} ${g.floorName}`}
                      aria-pressed={isHidden}
                      onClick={() => useFactoryStore.getState().toggleFloorHidden(g.floorId!)}
                    >
                      {isHidden ? 'Unhide' : 'Hide'}
                    </button>
                  </>
                )}
              </div>
              {open && (
                <ul>
                  {g.rooms.map((r) => {
                    const roomCurrent = !!r.id && focus?.spaceId === r.id;
                    return (
                      <li key={r.id ?? r.name} className="pb-1">
                        <div className="flex h-7 items-center gap-2 pr-1 pl-2.5">
                          <span className={clsx('min-w-0 truncate text-[12.5px] font-semibold', roomCurrent ? 'text-accent-400' : 'text-graphite-300')} title={r.name}>
                            {r.name}
                          </span>
                          <span className="text-[12px] whitespace-nowrap text-graphite-400 tabular-nums">{r.assets.length || 'No machines'}</span>
                          {r.id && (
                            <IconButton
                              label={`Go to room ${r.name}`}
                              aria-current={roomCurrent ? 'true' : undefined}
                              className={clsx('ml-auto h-7 w-7', roomCurrent && 'text-accent-400')}
                              onClick={() => useFactoryStore.getState().focusSpace(r.id!)}
                            >
                              <IconTarget size={14} />
                            </IconButton>
                          )}
                        </div>
                        {r.assets.length > 0 && (
                          <ul className="space-y-0.5">
                            {r.assets.map((a) => (
                              <MachineRow
                                key={a.assetId}
                                asset={a}
                                selected={a.assetId === selected}
                                onSelect={(asset) => useFactoryStore.getState().focusAsset(asset.assetId)}
                                onNavigate={(asset) => void navigateTo({ assetId: asset.assetId }, asset.name)}
                              />
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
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
