/** Machine row shared by the two Asset Explorer lists (by zone, and by floor and room). */
import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';
import type { Asset, AssetStatus } from '@/types/contracts';
import { ASSET_STATUS_META, TONE_BG, TONE_TEXT, WORK_ORDER_STATUS_META } from '@/utils/status';
import { IconButton, focusRing } from '@/components/ui/primitives';
import { IconNavigate, IconWrench } from '@/components/ui/icons';

/** Secondary action: appears with the pointer or keyboard focus, always there on touch screens. */
export const revealOnHover = 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100';

export function StatusDot({ status, className }: { status: AssetStatus; className?: string }) {
  return <span className={clsx('h-2 w-2 shrink-0 rounded-full', TONE_BG[ASSET_STATUS_META[status].tone], className)} aria-hidden="true" />;
}

export interface MachineRowProps {
  asset: Asset;
  selected: boolean;
  onSelect: (asset: Asset) => void;
  onNavigate: (asset: Asset) => void;
  onHover?: (assetId: string | null) => void;
}

/** One machine: select button (name, tag, status, work order) plus a "navigate there" button. */
export function MachineRow({ asset, selected, onSelect, onNavigate, onHover }: MachineRowProps) {
  const meta = ASSET_STATUS_META[asset.status];
  const work = asset.activeWorkOrder;
  const ref = useRef<HTMLLIElement>(null);
  // a machine picked in the 3D view, the plan or by voice is brought into view here
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  return (
    <li ref={ref} className="group relative scroll-mt-9 scroll-mb-2" onMouseEnter={() => onHover?.(asset.assetId)} onMouseLeave={() => onHover?.(null)}>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(asset)}
        className={clsx(
          'flex w-full items-start gap-2.5 rounded-md py-1.5 pr-9 pl-2.5 text-left',
          focusRing,
          selected ? 'bg-accent-500/15 ring-1 ring-accent-500/50 ring-inset' : 'group-hover:bg-graphite-800',
        )}
      >
        <StatusDot status={asset.status} className="mt-[5px]" />
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] leading-snug font-medium text-graphite-100">{asset.name}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-snug whitespace-nowrap text-graphite-400">
            <span className="font-mono text-[11.5px]">{asset.assetId}</span>
            <span aria-hidden="true">·</span>
            <span className={clsx(asset.status !== 'OPERATIONAL' && ['font-medium', TONE_TEXT[meta.tone]])}>{meta.label}</span>
          </span>
          {work ? (
            <span className="mt-1 flex items-center gap-1.5 text-[12px] leading-snug whitespace-nowrap">
              <IconWrench size={12} className="shrink-0 text-graphite-400" />
              <span className="font-mono text-[11.5px] text-graphite-300">{work.workOrderNumber ?? work.requestNumber}</span>
              <span className={TONE_TEXT[WORK_ORDER_STATUS_META[work.status].tone]}>{WORK_ORDER_STATUS_META[work.status].label}</span>
            </span>
          ) : (
            asset.openWorkOrderCount > 0 && (
              <span className="mt-1 flex items-center gap-1.5 text-[12px] leading-snug text-graphite-300">
                <IconWrench size={12} className="shrink-0 text-graphite-400" />
                {asset.openWorkOrderCount} open work {asset.openWorkOrderCount === 1 ? 'order' : 'orders'}
              </span>
            )
          )}
        </span>
      </button>
      <IconButton label={`Navigate to ${asset.name}`} className={clsx('absolute top-1.5 right-1 h-7 w-7', revealOnHover)} onClick={() => onNavigate(asset)}>
        <IconNavigate size={14} />
      </IconButton>
    </li>
  );
}
