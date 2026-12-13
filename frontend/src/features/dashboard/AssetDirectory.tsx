/** Left panel: zones and machines with live status (text + colour), text filter and one-click status filter. */
import { clsx } from 'clsx';
import { useMemo, useState } from 'react';
import type { Asset, AssetStatus, FactoryLayout } from '@/types/contracts';
import { useFactoryStore } from '@/store/factoryStore';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { useRowHighlight } from '@/hooks/useRowHighlight';
import { MachineRow, StatusDot, revealOnHover } from '@/features/assets/MachineRow';
import { searchAssets } from '@/utils/assetSearch';
import { ASSET_STATUS_META, ASSET_STATUS_ORDER, TONE_BORDER, TONE_TEXT } from '@/utils/status';
import { IconButton, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconChevronRight, IconClose, IconNavigate, IconSearch } from '@/components/ui/icons';

function worstStatus(assets: Asset[]): AssetStatus | null {
  for (const s of ASSET_STATUS_ORDER) if (assets.some((a) => a.status === s)) return s;
  return null;
}

function StatusFilter({ assets, value, onChange }: { assets: Asset[]; value: AssetStatus | null; onChange: (s: AssetStatus | null) => void }) {
  return (
    <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
      {ASSET_STATUS_ORDER.map((s) => {
        const count = assets.filter((a) => a.status === s).length;
        const active = value === s;
        // an active filter stays on screen when its last machine changes status, so it can be switched off
        if (!count && !active) return null;
        const { label, tone } = ASSET_STATUS_META[s];
        return (
          <button
            key={s}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? null : s)}
            className={clsx(
              'flex h-6 items-center gap-1.5 rounded-full border px-2 text-[12px] whitespace-nowrap transition-colors',
              focusRing,
              active ? clsx(TONE_BORDER[tone], 'bg-graphite-700 text-graphite-100') : 'border-graphite-700 text-graphite-300 hover:border-graphite-500 hover:text-graphite-100',
            )}
          >
            <StatusDot status={s} />
            {label}
            <span className="font-semibold text-graphite-100 tabular-nums">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

export function AssetDirectory({ layout, assets }: { layout: FactoryLayout; assets: Asset[] }) {
  const selectedAssetId = useFactoryStore((s) => s.selectedAssetId);
  const { navigateTo } = useGuidedNavigation();
  const { onRowHover, onScroll } = useRowHighlight();
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState<AssetStatus | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const matches = useMemo(() => (filter.trim() ? new Set(searchAssets(assets, filter, 50).map((m) => m.asset.assetId)) : null), [assets, filter]);
  const filtering = !!matches || !!status;

  const zones = layout.zones
    .map((z) => ({ zone: z, assets: assets.filter((a) => a.zoneId === z.id && (!matches || matches.has(a.assetId)) && (!status || a.status === status)) }))
    .filter((z) => z.assets.length > 0 || (!filtering && z.zone.assetIds.length > 0));

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-graphite-700 p-2.5">
        <div className="relative">
          <IconSearch size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-graphite-400" />
          <label htmlFor="dir-filter" className="sr-only">
            Filter assets
          </label>
          <input
            id="dir-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by name, tag or alias"
            className="h-8 w-full rounded-md border border-graphite-600 bg-graphite-850 pr-8 pl-8 text-[13px] text-graphite-100 placeholder:text-graphite-400 focus:border-accent-500 focus:outline-none"
          />
          {filter && (
            <IconButton label="Clear text filter" className="absolute top-1 right-1 h-6 w-6" onClick={() => setFilter('')}>
              <IconClose size={12} />
            </IconButton>
          )}
        </div>
        <StatusFilter assets={assets} value={status} onChange={setStatus} />
      </div>
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5" onScroll={onScroll}>
        {zones.length === 0 && (
          <div className="px-3 py-6 text-center text-[13px] text-graphite-400">
            <p>{filtering ? 'No machine matches these filters.' : 'No machines in this layout yet.'}</p>
            {filtering && (
              <button
                type="button"
                onClick={() => {
                  setFilter('');
                  setStatus(null);
                }}
                className={clsx('mt-2 rounded-md px-2 py-1 font-medium text-accent-400 hover:text-accent-500', focusRing)}
              >
                Clear filters
              </button>
            )}
          </div>
        )}
        <ul aria-label="Zones and assets">
          {zones.map(({ zone, assets: zAssets }) => {
            const open = !collapsed[zone.id] || filtering;
            const worst = worstStatus(zAssets);
            return (
              <li key={zone.id} className="pb-1">
                <div className="group sticky top-0 z-10 flex items-center bg-graphite-900 pt-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    disabled={filtering}
                    onClick={() => setCollapsed((c) => ({ ...c, [zone.id]: open }))}
                    className={clsx('flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md pr-9 pl-1 text-left text-graphite-400 enabled:hover:text-graphite-100', focusRing)}
                  >
                    {open ? <IconChevronDown size={13} className="shrink-0" /> : <IconChevronRight size={13} className="shrink-0" />}
                    <span className="truncate text-[12.5px] font-semibold text-graphite-300">{zone.name}</span>
                    <span className="text-[12px] tabular-nums">{zAssets.length}</span>
                    {/* a closed zone still tells when something inside needs attention */}
                    {!open && worst && worst !== 'OPERATIONAL' && (
                      <span className={clsx('ml-auto flex shrink-0 items-center gap-1.5 text-[12px] font-medium', TONE_TEXT[ASSET_STATUS_META[worst].tone])}>
                        <StatusDot status={worst} />
                        {ASSET_STATUS_META[worst].label}
                      </span>
                    )}
                  </button>
                  <IconButton label={`Navigate to ${zone.name}`} className={clsx('absolute right-1 h-7 w-7', revealOnHover)} onClick={() => void navigateTo({ zoneId: zone.id }, zone.name)}>
                    <IconNavigate size={14} />
                  </IconButton>
                </div>
                {open && (
                  <ul className="space-y-0.5">
                    {zAssets.map((a) => (
                      <MachineRow
                        key={a.assetId}
                        asset={a}
                        selected={a.assetId === selectedAssetId}
                        onSelect={(asset) => useFactoryStore.getState().selectAsset(asset.assetId)}
                        onHover={onRowHover}
                        onNavigate={(asset) => void navigateTo({ assetId: asset.assetId }, asset.name)}
                      />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
