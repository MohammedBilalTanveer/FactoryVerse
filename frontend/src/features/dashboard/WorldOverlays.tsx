import { clsx } from 'clsx';
import { useT } from '@/i18n';
import type { Asset, AssetStatus } from '@/types/contracts';
import type { CameraMode } from '@/types/spatial';
import { useFactoryStore } from '@/store/factoryStore';
import { formatDistance } from '@/utils/format';
import { ASSET_STATUS_META, TONE_BG } from '@/utils/status';
import { Button, IconButton, Segmented } from '@/components/ui/primitives';
import { IconClose, IconEye, IconLayers, IconNavigate, IconSpinner, IconWalk } from '@/components/ui/icons';

const LEGEND_ORDER: AssetStatus[] = ['OPERATIONAL', 'WARNING', 'FAULT', 'UNDER_MAINTENANCE', 'OFFLINE'];

export function StatusLegend({ assets }: { assets: Asset[] }) {
  return (
    <ul aria-label="Status legend" className="flex flex-wrap gap-x-3 gap-y-1">
      {LEGEND_ORDER.map((s) => {
        const meta = ASSET_STATUS_META[s];
        const n = assets.filter((a) => a.status === s).length;
        return (
          <li key={s} className="flex items-center gap-1 text-[12px] text-graphite-300">
            <span className={clsx('h-2 w-2 rounded-full', TONE_BG[meta.tone])} aria-hidden="true" />
            {meta.label}
            <span className="text-graphite-400 tabular-nums">{n}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function CameraModeSwitch() {
  const t = useT();
  const mode = useFactoryStore((s) => s.cameraMode);
  const selected = useFactoryStore((s) => s.selectedAssetId);
  const setMode = useFactoryStore((s) => s.setCameraMode);
  const guided = mode === 'guided';
  return (
    <div className="flex items-center gap-2 rounded-lg border border-graphite-700 glass-bg px-1.5 py-1">
      <Segmented<CameraMode>
        label="Camera mode"
        value={guided ? null : mode}
        onChange={(m) => {
          if (m === 'inspect' && !selected) return;
          setMode(m);
        }}
        items={[
          { value: 'overview', label: <><IconLayers size={13} /> {t('camera.overview')}</>, title: t('camera.overviewTip') },
          { value: 'explore', label: <><IconWalk size={13} /> {t('camera.explore')}</>, title: t('camera.exploreTip') },
          { value: 'inspect', label: <><IconEye size={13} /> {t('camera.inspect')}</>, title: selected ? t('camera.inspectTip') : t('camera.inspectNeedsAsset') },
        ]}
      />
      {guided && <span className="pr-1 text-[12px] font-medium text-accent-400">{t('camera.guided')}</span>}
    </div>
  );
}

export function NavigationBanner({ assets, zoneNames, onStop }: { assets: Asset[]; zoneNames: Record<string, string>; onStop: () => void }) {
  const nav = useFactoryStore((s) => s.navigation);
  const status = useFactoryStore((s) => s.navigationStatus);
  const error = useFactoryStore((s) => s.navigationError);
  if (status === 'idle') return null;
  if (status === 'routing') {
    return (
      <div role="status" className="flex items-center gap-2 rounded-lg border border-graphite-600 glass-bg px-3 py-1.5 text-[13px] text-graphite-200">
        <IconSpinner size={13} /> Planning route…
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div role="alert" className="flex items-center gap-2 rounded-lg border border-status-crit/50 glass-bg px-3 py-1.5 text-[13px] text-graphite-200">
        Route unavailable: {error}
        <IconButton label="Dismiss" className="h-6 w-6" onClick={() => useFactoryStore.getState().endNavigation()}>
          <IconClose size={12} />
        </IconButton>
      </div>
    );
  }
  if (!nav) return null;
  const asset = nav.target.assetId ? assets.find((a) => a.assetId === nav.target.assetId) : undefined;
  const zoneId = nav.target.zoneId;
  const label = asset?.name ?? (zoneId ? (zoneNames[zoneId] ?? zoneId) : 'destination');
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-lg border border-accent-600 glass-bg py-1 pr-1 pl-3 text-[13px] text-graphite-100">
      <IconNavigate size={14} className="text-accent-400" />
      <span>
        Navigating to <span className="font-semibold">{label}</span>
        {asset && <span className="ml-1 font-mono text-graphite-400">{asset.assetId}</span>}
        <span className="mx-1.5 text-graphite-400">·</span>
        <span className="tabular-nums">{formatDistance(nav.route.distanceM)}</span>
      </span>
      <Button size="sm" variant="secondary" onClick={onStop}>
        Stop
      </Button>
    </div>
  );
}
