/**
 * Home: full-bleed 3D Factory World (controlled component from Session 1) with collapsible overlays.
 * Overlays: left directory, right drawer (asset / request), minimap + legend, camera modes, navigation banner.
 */
import { clsx } from 'clsx';
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FactoryMinimap } from '@/features/spatial/FactoryMinimap';
import { FloorSelector } from '@/features/spatial/FloorSelector';
import { SpatialAnnouncer, SpatialNavigator } from '@/features/spatial/SpatialNavigator';
import { isMultiFloor } from '@/scene/utils/floors';
import { buildSpatialIndex } from '@/store/spatial';
import { loadFactoryWorld, preloadFactoryWorld } from './loadFactoryWorld';

// three.js + postprocessing are heavy: load the 3D world in its own chunk (prefetched on mount, see below).
const FactoryWorld = lazy(() => loadFactoryWorld().then((m) => ({ default: m.FactoryWorld })));
import { useAssets, useFactoryLayout } from '@/hooks/queries';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { useFactoryStore } from '@/store/factoryStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { toast } from '@/store/toastStore';
import { ErrorState, IconButton, Skeleton, Tabs, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronUp, IconClose, IconMap } from '@/components/ui/icons';
import { AssetDrawer } from '@/features/assets/AssetDrawer';
import { useLiveRequestStatus } from '@/hooks/useLiveRequestStatus';
import { ProposalCard } from '@/features/maintenance/ProposalCard';
import { useOptionalVoice } from '@/features/voice-ui/VoiceProvider';
import { WORK_ORDER_STATUS_META } from '@/utils/status';
import { AssetDirectory } from './AssetDirectory';
import { CameraModeSwitch, NavigationBanner, StatusLegend } from './WorldOverlays';
import type { CameraPose, FloorView } from '@/types/spatial';

function RequestPanel() {
  const active = useWorkflowStore((s) => s.active);
  const superseded = useWorkflowStore((s) => s.superseded);
  const voice = useOptionalVoice();
  if (!active) return <p className="p-4 text-[13px] text-graphite-400">No request in progress.</p>;
  return (
    <div className="px-3 pt-3">
      <ProposalCard
        key={active.workOrderId}
        entry={active}
        superseded={superseded}
        onConfirmed={(wo) => voice?.notifyUiEvent('work_order.confirmed_via_ui', wo.id)}
        onCancelled={(wo) => voice?.notifyUiEvent('work_order.cancelled_via_ui', wo.id)}
        onHide={() => {
          useWorkflowStore.getState().dismiss();
          useFactoryStore.getState().setDrawerTab('asset');
        }}
      />
    </div>
  );
}

/** Live FPS readout. Own subscription so the once-a-second sample does not re-render the whole page and 3D scene props. */
function PerfBadge() {
  const perf = useFactoryStore((s) => s.performance);
  if (!perf) return null;
  return (
    <span className="text-[11px] text-graphite-400 tabular-nums" title={`${perf.drawCalls} draw calls · ${perf.triangles.toLocaleString()} triangles`}>
      {Math.round(perf.fps)} fps · {perf.quality}
    </span>
  );
}

function RightDrawer() {
  const liveStatus = useLiveRequestStatus();
  const open = useFactoryStore((s) => s.drawerOpen);
  const tab = useFactoryStore((s) => s.drawerTab);
  const selected = useFactoryStore((s) => s.selectedAssetId);
  const active = useWorkflowStore((s) => s.active);
  // The request tab is visible whenever a proposal exists; the drawer opens on a new proposal.
  const effectiveTab = tab === 'request' && !active ? 'asset' : tab === 'asset' && !selected && active ? 'request' : tab;
  if (!open || (!selected && !active)) return null;
  const awaiting = liveStatus === 'AWAITING_WORKER_CONFIRMATION';
  return (
    <aside
      aria-label={effectiveTab === 'asset' ? 'Asset details' : 'Maintenance request'}
      className="pointer-events-auto absolute top-3 right-3 bottom-3 flex w-[360px] flex-col overflow-hidden rounded-lg border border-graphite-700 glass-bg shadow-lg shadow-black/30 max-md:top-auto max-md:right-3 max-md:bottom-[112px] max-md:left-3 max-md:h-[min(58vh,520px)] max-md:w-auto 2xl:w-[400px]"
    >
      <div className="flex items-center justify-between border-b border-graphite-700 pr-1.5 pl-1">
        <Tabs
          label="Drawer content"
          className="border-b-0"
          value={effectiveTab}
          onChange={(v) => useFactoryStore.getState().setDrawerTab(v)}
          items={[
            ...(selected ? [{ value: 'asset' as const, label: 'Asset' }] : []),
            ...(active
              ? [
                  {
                    value: 'request' as const,
                    label: (
                      <span className="flex items-center gap-1.5">
                        Request
                        {awaiting && <span className="h-1.5 w-1.5 rounded-full bg-accent-400" aria-label="awaiting confirmation" />}
                        <span className="text-[11px] text-graphite-400">{WORK_ORDER_STATUS_META[liveStatus ?? active.snapshot.status].label}</span>
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
        />
        <IconButton label="Close panel" onClick={() => useFactoryStore.getState().setDrawerOpen(false)}>
          <IconClose size={14} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {effectiveTab === 'asset' && selected ? <AssetDrawer key={selected} assetId={selected} /> : <RequestPanel />}
      </div>
    </aside>
  );
}

export function FactoryWorldPage() {
  // Download the 3-D chunk while the layout and asset requests are in flight, not after they return.
  useEffect(preloadFactoryWorld, []);
  const layout = useFactoryLayout();
  const assets = useAssets();
  const params = useParams<{ assetId?: string }>();
  const routerNavigate = useNavigate();
  const { navigateTo, stop } = useGuidedNavigation();

  const selectedAssetId = useFactoryStore((s) => s.selectedAssetId);
  const cameraMode = useFactoryStore((s) => s.cameraMode);
  const navigation = useFactoryStore((s) => s.navigation);
  const highlight = useFactoryStore((s) => s.highlightAssetIds);
  const cameraPose = useFactoryStore((s) => s.cameraPose);
  const leftOpen = useFactoryStore((s) => s.leftPanelOpen);
  const drawerOpen = useFactoryStore((s) => s.drawerOpen);
  const hasProposal = useWorkflowStore((s) => !!s.active);

  // multi-floor view state lives in the shared store (voice, selection and the accessible navigator use it too)
  const multi = !!layout.data && isMultiFloor(layout.data);
  const floorView = useFactoryStore((s) => s.floorView);
  const hiddenFloorIds = useFactoryStore((s) => s.hiddenFloorIds);
  const focusSpaceRequest = useFactoryStore((s) => s.focusSpaceRequest);
  const defaultBuildingId = useFactoryStore((s) => s.spatialIndex.defaultBuildingId);
  useEffect(() => {
    if (layout.data && assets.data) useFactoryStore.getState().setSpatialIndex(buildSpatialIndex(layout.data, assets.data));
  }, [layout.data, assets.data]);
  const activeView = useMemo<FloorView | undefined>(
    () => (multi ? { ...floorView, buildingId: floorView.buildingId ?? defaultBuildingId } : undefined),
    [multi, floorView, defaultBuildingId],
  );
  const focusRoom = useCallback((spaceId: string) => useFactoryStore.getState().focusSpace(spaceId), []);
  const onActiveFloor = useCallback((floorId: string) => useFactoryStore.getState().followFloor(floorId), []);

  // Deep link /assets/:assetId → select that asset.
  const paramId = params.assetId ? decodeURIComponent(params.assetId) : null;
  useEffect(() => {
    if (paramId && paramId !== useFactoryStore.getState().selectedAssetId) useFactoryStore.getState().selectAsset(paramId);
  }, [paramId]);

  // Keep the URL in step with the selection (shareable deep link).
  useEffect(() => {
    // Read the store directly: on a deep-link mount the param effect above has just selected it.
    const current = useFactoryStore.getState().selectedAssetId;
    const target = current ? `/assets/${encodeURIComponent(current)}` : '/';
    if ((current ?? null) !== paramId) routerNavigate(target, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAssetId]);

  const [leftTab, setLeftTab] = useState<'assets' | 'places'>('assets');
  const [mapOpen, setMapOpen] = useState(true);
  // Escape ends guided navigation (keyboard alternative to the Stop button)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (useFactoryStore.getState().navigationStatus !== 'idle') {
        useFactoryStore.getState().endNavigation();
        useFactoryStore.getState().announce('Navigation stopped');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const unknownAsset = !!paramId && !!assets.data && !assets.data.some((a) => a.assetId === paramId);

  const zoneNames = useMemo(() => Object.fromEntries((layout.data?.zones ?? []).map((z) => [z.id, z.name])), [layout.data]);

  const onArrive = useCallback(
    (requestId: string) => {
      const nav = useFactoryStore.getState().navigation;
      if (!nav || nav.requestId !== requestId) return;
      const asset = nav.target.assetId ? assets.data?.find((a) => a.assetId === nav.target.assetId) : undefined;
      const where = asset?.name ?? (nav.target.zoneId ? zoneNames[nav.target.zoneId] : null) ?? 'your destination';
      useFactoryStore.getState().endNavigation(nav.route.toNodeId);
      if (asset) useFactoryStore.getState().selectAsset(asset.assetId, { openDrawer: true });
      toast({ tone: 'ok', title: `You are at ${where}`, body: asset ? asset.assetId : undefined, ttlMs: 4000 });
    },
    [assets.data, zoneNames],
  );

  const onPose = useCallback((p: CameraPose) => useFactoryStore.getState().setCameraPose(p), []);

  if (layout.isError || assets.isError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-md">
          <ErrorState
            error={layout.error ?? assets.error}
            title="Factory World could not load"
            onRetry={() => {
              void layout.refetch();
              void assets.refetch();
            }}
          />
        </div>
      </div>
    );
  }
  if (!layout.data || !assets.data) {
    return (
      <div className="relative h-full" role="status" aria-label="Loading factory">
        <Skeleton className="absolute inset-0 rounded-none" />
        <p className="absolute inset-0 flex items-center justify-center text-sm text-graphite-400">Loading factory layout…</p>
      </div>
    );
  }

  const panelOpenRight = drawerOpen && (!!selectedAssetId || hasProposal);

  return (
    <div className="relative h-full overflow-hidden">
      <SpatialAnnouncer />
      <div className="absolute inset-0">
        <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-graphite-400">Loading 3D factory…</div>}>
        <FactoryWorld
          layout={layout.data}
          assets={assets.data}
          selectedAssetId={selectedAssetId}
          cameraMode={cameraMode}
          navigation={navigation}
          highlightAssetIds={highlight}
          floorView={activeView}
          hiddenFloorIds={multi ? hiddenFloorIds : undefined}
          focusSpace={focusSpaceRequest}
          onFocusSpace={focusRoom}
          onActiveFloorChange={onActiveFloor}
          onSelectAsset={(id) => useFactoryStore.getState().selectAsset(id)}
          onRequestNavigate={(t) => void navigateTo(t)}
          onCameraModeChange={(m) => useFactoryStore.getState().setCameraMode(m)}
          onNavigationArrive={onArrive}
          onCameraPoseChange={onPose}
          onPerformanceSample={(s) => useFactoryStore.getState().setPerformance(s)}
        />
        </Suspense>
      </div>

      <div className="pointer-events-none absolute inset-0">
        {/* Left: zone tree + directory */}
        {leftOpen ? (
          <aside
            aria-label="Asset directory"
            className={clsx('pointer-events-auto absolute top-3 left-3 flex w-[288px] flex-col overflow-hidden rounded-lg border border-graphite-700 glass-bg shadow-lg shadow-black/30', mapOpen ? 'bottom-[232px]' : 'bottom-[52px]', 'max-md:bottom-[120px] max-md:w-[calc(100vw-1.5rem)]', panelOpenRight && 'max-lg:hidden')}
          >
            <div className="flex items-center justify-between border-b border-graphite-700 py-1 pr-1 pl-3">
              <h2 className="text-[13px] font-semibold tracking-wide text-graphite-100">Asset Explorer</h2>
              <IconButton label="Collapse asset directory" onClick={() => useFactoryStore.getState().setLeftPanelOpen(false)}>
                <IconChevronLeft size={14} />
              </IconButton>
            </div>
            <Tabs
              label="Directory view"
              value={leftTab}
              onChange={setLeftTab}
              items={[
                { value: 'assets', label: 'Assets' },
                { value: 'places', label: 'Floors & rooms' },
              ]}
            />
            <div className="min-h-0 flex-1" role="tabpanel" aria-label={leftTab === 'assets' ? 'Assets' : 'Floors and rooms'}>
              {leftTab === 'assets' ? <AssetDirectory layout={layout.data} assets={assets.data} /> : <SpatialNavigator layout={layout.data} assets={assets.data} />}
            </div>
          </aside>
        ) : (
          <button
            type="button"
            onClick={() => useFactoryStore.getState().setLeftPanelOpen(true)}
            className={clsx('pointer-events-auto absolute top-3 left-3 flex h-8 items-center gap-1.5 rounded-lg border border-graphite-700 glass-bg px-2.5 text-[13px] text-graphite-200 hover:border-graphite-500', focusRing)}
          >
            Asset Explorer <IconChevronRight size={13} />
          </button>
        )}

        {/* Top centre: camera modes + navigation banner */}
        <div className="absolute top-3 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
          <div className="pointer-events-auto">
            <CameraModeSwitch />
          </div>
          {multi && layout.data && activeView && (
            <div className="pointer-events-auto">
              <FloorSelector
                layout={layout.data}
                view={activeView}
                onChange={(v) => useFactoryStore.getState().setFloorView(v)}
                hiddenFloorIds={hiddenFloorIds}
                onToggleHidden={(id) => useFactoryStore.getState().toggleFloorHidden(id)}
                onFocusSpace={focusRoom}
              />
            </div>
          )}
          <div className="pointer-events-auto">
            <NavigationBanner assets={assets.data} zoneNames={zoneNames} onStop={stop} />
          </div>
          {unknownAsset && (
            <div role="alert" className="pointer-events-auto rounded-lg border border-status-warn/50 glass-bg px-3 py-1.5 text-[13px] text-graphite-200">
              No asset with tag <span className="font-mono">{paramId}</span> exists in this plant.
            </div>
          )}
        </div>

        {/* Bottom left: minimap + legend */}
        <section
          aria-label="Minimap and status legend"
          className="pointer-events-auto absolute bottom-3 left-3 w-[288px] overflow-hidden rounded-lg border border-graphite-700 glass-bg shadow-lg shadow-black/30 max-md:hidden"
        >
          <div className="flex items-center justify-between py-1 pr-1 pl-2.5">
            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wider text-graphite-300 uppercase">
              <IconMap size={12} /> Plan view
            </h2>
            <span className="flex items-center gap-1">
              <PerfBadge />
              <IconButton label={mapOpen ? 'Collapse plan view' : 'Expand plan view'} aria-expanded={mapOpen} onClick={() => setMapOpen((o) => !o)}>
                {mapOpen ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />}
              </IconButton>
            </span>
          </div>
          {mapOpen && (
          <>
          <div className="h-[132px] px-2 pt-1">
            <FactoryMinimap
              layout={layout.data}
              assets={assets.data}
              selectedAssetId={selectedAssetId}
              cameraPose={cameraPose}
              route={navigation?.route ?? null}
              floorId={activeView && activeView.floorId !== 'ALL' ? activeView.floorId : undefined}
              onSelectAsset={(id) => useFactoryStore.getState().selectAsset(id)}
              onSelectZone={(zoneId) => void navigateTo({ zoneId }, zoneNames[zoneId])}
              className="h-full w-full"
            />
          </div>
          <div className="border-t border-graphite-700 px-2.5 py-1.5">
            <StatusLegend assets={assets.data} />
          </div>
          </>
          )}
        </section>

        <RightDrawer />
        {!panelOpenRight && (selectedAssetId || hasProposal) && (
          <button
            type="button"
            onClick={() => useFactoryStore.getState().setDrawerOpen(true)}
            className={clsx('pointer-events-auto absolute top-3 right-3 flex h-8 items-center gap-1.5 rounded-lg border border-graphite-700 glass-bg px-2.5 text-[13px] text-graphite-200 hover:border-graphite-500', focusRing)}
          >
            <IconChevronLeft size={13} /> {hasProposal ? 'Request & details' : 'Asset details'}
          </button>
        )}
      </div>
    </div>
  );
}
