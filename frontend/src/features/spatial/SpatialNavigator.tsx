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
import { ASSET_STATUS_META, TONE_TEXT } from '@/utils/status';
import { IconButton, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconChevronRight, IconNavigate } from '@/components/ui/icons';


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

const chip = clsx('rounded-md border border-graphite-600 px-2 py-0.5 text-[12px] text-graphite-200 hover:border-accent-500 hover:text-graphite-100', focusRing);

export function SpatialNavigator({ layout, assets }: { layout: FactoryLayout; assets: Asset[] }) {
  const groups = useMemo(() => groupPlaces(layout, assets), [layout, assets]);
  const view = useFactoryStore((s) => s.floorView);
  const hidden = useFactoryStore((s) => s.hiddenFloorIds);
  const selected = useFactoryStore((s) => s.selectedAssetId);
  const focus = useFactoryStore((s) => s.focusSpaceRequest);
  const { navigateTo } = useGuidedNavigation();
  const multi = isMultiFloor(layout);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Floors, rooms and machines" className="h-full overflow-y-auto p-2">
      <p className="px-1 pb-2 text-[12px] leading-snug text-graphite-400">Building, floor, room, machine. Select a machine to inspect it, or use the arrow to guide yourself there.</p>
      {multi && (
        <button type="button" className={clsx(chip, 'mb-2 w-full py-1 text-[13px] font-medium', view.floorId === 'ALL' && 'border-accent-500 bg-accent-600/15 text-graphite-100')} aria-current={view.floorId === 'ALL' ? 'true' : undefined} onClick={() => useFactoryStore.getState().setFloorView({ ...view, floorId: 'ALL' })}>
          Show all floors
        </button>
      )}
      <ul className="space-y-2">
        {groups.map((g) => {
          const key = g.floorId ?? 'plant';
          const open = !collapsed[key];
          const isHidden = !!g.floorId && hidden.includes(g.floorId);
          const current = !!g.floorId && view.floorId === g.floorId;
          return (
            <li key={key} className={clsx('rounded-lg border bg-graphite-900/60', current ? 'border-accent-500/70' : 'border-graphite-700')}>
              <div className="flex items-center gap-1 px-1.5 py-1.5">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${g.floorName}`}
                  onClick={() => setCollapsed((c) => ({ ...c, [key]: open }))}
                  className={clsx('flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left hover:bg-graphite-800', focusRing)}
                >
                  {open ? <IconChevronDown size={13} className="shrink-0 text-graphite-400" /> : <IconChevronRight size={13} className="shrink-0 text-graphite-400" />}
                  <h3 className={clsx('truncate text-[12px] font-semibold tracking-wider uppercase', isHidden ? 'text-graphite-500 line-through' : 'text-graphite-200')}>{g.floorName}</h3>
                </button>
                {g.floorId && (
                  <>
                    <button type="button" className={clsx(chip, current && 'border-accent-500 text-accent-400')} aria-label={`Show ${g.floorName}`} aria-current={current ? 'true' : undefined} onClick={() => useFactoryStore.getState().setFloorView({ ...view, floorId: g.floorId! })}>
                      Show
                    </button>
                    <button type="button" className={chip} aria-label={`${isHidden ? 'Unhide' : 'Hide'} ${g.floorName}`} aria-pressed={isHidden} onClick={() => useFactoryStore.getState().toggleFloorHidden(g.floorId!)}>
                      {isHidden ? 'Unhide' : 'Hide'}
                    </button>
                  </>
                )}
              </div>
              {open && (
                <ul className="space-y-1.5 border-t border-graphite-700 px-1.5 py-1.5">
                  {g.rooms.map((r) => {
                    const roomCurrent = !!r.id && focus?.spaceId === r.id;
                    return (
                      <li key={r.id ?? r.name}>
                        <div className="flex items-center gap-1 px-1">
                          <span className={clsx('min-w-0 flex-1 truncate text-[13px] font-medium', roomCurrent ? 'text-accent-400' : 'text-graphite-100')} title={r.name}>{r.name}</span>
                          {r.id && (
                            <button type="button" className={chip} aria-label={`Go to room ${r.name}`} aria-current={roomCurrent ? 'true' : undefined} onClick={() => useFactoryStore.getState().focusSpace(r.id!)}>
                              Go to room
                            </button>
                          )}
                        </div>
                        <ul className="mt-0.5 ml-2 border-l border-graphite-700 pl-1.5">
                          {r.assets.map((a) => {
                            const meta = ASSET_STATUS_META[a.status];
                            const isSel = a.assetId === selected;
                            return (
                              <li key={a.assetId} className="flex items-center gap-1">
                                <button
                                  type="button"
                                  className={clsx('min-w-0 flex-1 rounded-md border-l-2 px-2 py-1 text-left', focusRing, isSel ? 'border-accent-400 bg-graphite-700' : 'border-transparent hover:bg-graphite-800')}
                                  aria-current={isSel ? 'true' : undefined}
                                  title={`${a.name} (${a.assetId}), ${meta.label}`}
                                  onClick={() => useFactoryStore.getState().focusAsset(a.assetId)}
                                >
                                  <span className="block text-[13px] leading-snug break-words text-graphite-100">{a.name}</span>
                                  <span className="flex items-center gap-1.5 text-[11.5px]">
                                    <span className="font-mono whitespace-nowrap text-graphite-400">{a.assetId}</span>
                                    <span className={clsx('whitespace-nowrap', TONE_TEXT[meta.tone])}>{meta.label}</span>
                                  </span>
                                </button>
                                <IconButton label={`Navigate to ${a.name}`} className="h-7 w-7 shrink-0" onClick={() => void navigateTo({ assetId: a.assetId }, a.name)}>
                                  <IconNavigate size={13} />
                                </IconButton>
                              </li>
                            );
                          })}
                          {r.assets.length === 0 && <li className="px-2 py-1 text-[12px] text-graphite-500">No machines</li>}
                        </ul>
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
