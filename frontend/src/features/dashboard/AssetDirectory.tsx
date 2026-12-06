/** Left panel: zone tree + asset directory with live status (text + colour). */
import { clsx } from 'clsx';
import { useMemo, useState } from 'react';
import type { Asset, AssetStatus, FactoryLayout } from '@/types/contracts';
import { useFactoryStore } from '@/store/factoryStore';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { searchAssets } from '@/utils/assetSearch';
import { ASSET_STATUS_META, ASSET_STATUS_ORDER, TONE_BG, TONE_TEXT, WORK_ORDER_STATUS_META } from '@/utils/status';
import { IconButton, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconChevronRight, IconNavigate, IconSearch } from '@/components/ui/icons';

function worstStatus(assets: Asset[]): AssetStatus | null {
  for (const s of ASSET_STATUS_ORDER) if (assets.some((a) => a.status === s)) return s;
  return null;
}

function AssetRow({ asset, selected }: { asset: Asset; selected: boolean }) {
  const meta = ASSET_STATUS_META[asset.status];
  const badge = asset.activeWorkOrder;
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={() => useFactoryStore.getState().selectAsset(asset.assetId)}
        onMouseEnter={() => useFactoryStore.getState().setHighlights([asset.assetId])}
        onMouseLeave={() => useFactoryStore.getState().setHighlights([])}
        className={clsx(
          'w-full rounded-md border-l-2 px-2.5 py-1.5 text-left',
          focusRing,
          selected ? 'border-accent-400 bg-graphite-700' : 'border-transparent hover:bg-graphite-800',
        )}
        title={`${asset.name} (${asset.assetId}), ${meta.label}`}
      >
        <div className="flex items-start justify-between gap-2">
          <span className={clsx('min-w-0 text-[13.5px] leading-snug break-words', selected ? 'font-semibold text-graphite-100' : 'text-graphite-200')}>{asset.name}</span>
          <span className={clsx('mt-0.5 flex shrink-0 items-center gap-1 text-[11px] font-medium', TONE_TEXT[meta.tone])}>
            <span className={clsx('h-1.5 w-1.5 rounded-full', TONE_BG[meta.tone])} aria-hidden="true" />
            {meta.label}
          </span>
        </div>
        <div className="mt-0.5 font-mono text-[11.5px] tracking-tight whitespace-nowrap text-graphite-400">{asset.assetId}</div>
        {badge && (
          <div className={clsx('mt-0.5 flex items-center gap-1 text-[11.5px]', TONE_TEXT[WORK_ORDER_STATUS_META[badge.status].tone])}>
            <span className="font-mono whitespace-nowrap">{badge.workOrderNumber ?? badge.requestNumber}</span>
            <span className="truncate">{WORK_ORDER_STATUS_META[badge.status].label}</span>
          </div>
        )}
        {!badge && asset.openWorkOrderCount > 0 && <div className="mt-0.5 text-[11.5px] text-graphite-400">{asset.openWorkOrderCount} open</div>}
      </button>
    </li>
  );
}

export function AssetDirectory({ layout, assets }: { layout: FactoryLayout; assets: Asset[] }) {
  const selectedAssetId = useFactoryStore((s) => s.selectedAssetId);
  const { navigateTo } = useGuidedNavigation();
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => (filter.trim() ? new Set(searchAssets(assets, filter, 50).map((m) => m.asset.assetId)) : null), [assets, filter]);

  const zones = layout.zones
    .map((z) => ({ zone: z, assets: assets.filter((a) => a.zoneId === z.id && (!filtered || filtered.has(a.assetId))) }))
    .filter((z) => z.assets.length > 0 || (!filtered && z.zone.assetIds.length > 0));

  return (
    <div className="flex h-full flex-col">
      <div className="relative border-b border-graphite-700 p-2">
        <IconSearch size={13} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-graphite-400" />
        <label htmlFor="dir-filter" className="sr-only">
          Filter assets
        </label>
        <input
          id="dir-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by name, tag, alias"
          className="h-7 w-full rounded-md border border-graphite-600 bg-graphite-850 pr-2 pl-7 text-[13px] text-graphite-100 placeholder:text-graphite-400 focus:border-accent-500 focus:outline-none"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {zones.length === 0 && <p className="p-3 text-center text-[13px] text-graphite-400">No asset matches “{filter}”.</p>}
        <ul aria-label="Zones and assets" className="space-y-1">
          {zones.map(({ zone, assets: zAssets }) => {
            const open = !collapsed[zone.id] || !!filtered;
            const worst = worstStatus(zAssets);
            const worstMeta = worst ? ASSET_STATUS_META[worst] : null;
            return (
              <li key={zone.id}>
                <div className="group flex items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setCollapsed((c) => ({ ...c, [zone.id]: open }))}
                    className={clsx('flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-left hover:bg-graphite-800', focusRing)}
                  >
                    {open ? <IconChevronDown size={13} className="shrink-0 text-graphite-400" /> : <IconChevronRight size={13} className="shrink-0 text-graphite-400" />}
                    <span className="truncate text-[12px] font-semibold tracking-wide text-graphite-300 uppercase">{zone.name}</span>
                    <span className="text-[11px] text-graphite-400 tabular-nums">{zAssets.length}</span>
                    {worstMeta && worst !== 'OPERATIONAL' && (
                      <span className={clsx('ml-auto flex shrink-0 items-center gap-1 text-[11px]', TONE_TEXT[worstMeta.tone])}>
                        <span className={clsx('h-1.5 w-1.5 rounded-full', TONE_BG[worstMeta.tone])} aria-hidden="true" />
                        {worstMeta.label}
                      </span>
                    )}
                  </button>
                  <IconButton label={`Navigate to ${zone.name}`} className="h-6 w-6" onClick={() => void navigateTo({ zoneId: zone.id }, zone.name)}>
                    <IconNavigate size={12} />
                  </IconButton>
                </div>
                {open && (
                  <ul className="mt-0.5 ml-3 space-y-0.5 border-l border-graphite-700 pl-1.5">
                    {zAssets.map((a) => (
                      <AssetRow key={a.assetId} asset={a} selected={a.assetId === selectedAssetId} />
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
