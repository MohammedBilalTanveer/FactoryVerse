/**
 * Home: full-bleed 3D Factory World (controlled component from Session 1) with collapsible overlays.
 * Overlays: left directory, right drawer (asset / request), minimap + legend, camera modes, navigation banner.
 */
import { clsx } from 'clsx';
import { Suspense, lazy, type ComponentProps, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FactoryMinimap } from '@/features/spatial/FactoryMinimap';
import { FloorSelector } from '@/features/spatial/FloorSelector';
import { SpatialAnnouncer, SpatialNavigator } from '@/features/spatial/SpatialNavigator';
import { isMultiFloor } from '@/scene/utils/floors';
import { isWebGLAvailable } from '@/scene/utils/webgl';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { buildSpatialIndex } from '@/store/spatial';
import { loadFactoryWorld } from './loadFactoryWorld';

// three.js + postprocessing are heavy: load the 3D world in its own chunk (prefetched on mount, see below).
const FactoryWorld = lazy(() => loadFactoryWorld().then((m) => ({ default: m.FactoryWorld })));
import { useAssets, useFactoryLayout } from '@/hooks/queries';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { useFactoryStore } from '@/store/factoryStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { toast } from '@/store/toastStore';
import { ErrorState, IconButton, Tabs, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronUp, IconClose, IconEye, IconMap } from '@/components/ui/icons';
import { AssetDrawer } from '@/features/assets/AssetDrawer';
import { useLiveRequestStatus } from '@/hooks/useLiveRequestStatus';
import { ProposalCard } from '@/features/maintenance/ProposalCard';
import { useOptionalVoice } from '@/features/voice-ui/VoiceProvider';
import { WORK_ORDER_STATUS_META } from '@/utils/status';
import { AssetDirectory } from './AssetDirectory';
import { WorldLoader, type WorldLoadStage } from './WorldLoader';
import { CameraModeSwitch, NavigationBanner, StatusLegend } from './WorldOverlays';
import type { CameraPose, FactoryMinimapProps, FloorView } from '@/types/spatial';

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

/** Shown in place of the 3D view when WebGL is unavailable or the 3D code failed. The lists beside it keep working. */
function WorldUnavailable({ reason, onRetry }: { reason: 'no-webgl' | 'failed'; onRetry?: () => void }) {
  return (
    <div className="flex h-full items-center justify-center bg-graphite-950 p-6">
      <div role="status" className="max-w-md rounded-xl border border-graphite-700 bg-graphite-900 p-5 text-center">
        <p className="text-[15px] font-semibold text-graphite-100">3D view unavailable</p>
        <p className="mt-1 text-[13px] text-graphite-300">
          {reason === 'no-webgl' ? 'This browser or device cannot run WebGL, which the 3D view needs.' : 'The 3D view could not start.'} Use the Asset Explorer and the Floors &amp; rooms list to find machines, read their status and open their details.
        </p>
        {onRetry && (
          <button type="button" onClick={onRetry} className={clsx('mt-3 rounded-lg border border-graphite-600 bg-graphite-800 px-3 py-1.5 text-[13px] font-medium text-graphite-100 hover:bg-graphite-700', focusRing)}>
            Reload page
          </button>
        )}
      </div>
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

/** Own highlight subscription, so hovering the asset list does not re-render the whole page. */
function LiveFactoryWorld(props: Omit<ComponentProps<typeof FactoryWorld>, 'highlightAssetIds'>) {
  const highlight = useFactoryStore((s) => s.highlightAssetIds);
  return <FactoryWorld {...props} highlightAssetIds={highlight} />;
}

function LiveMinimap(props: Omit<FactoryMinimapProps, 'cameraPose'>) {
  const cameraPose = useFactoryStore((s) => s.cameraPose);
  return <FactoryMinimap {...props} cameraPose={cameraPose} />;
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
      data-map-overlay
      aria-label={effectiveTab === 'asset' ? 'Asset details' : 'Maintenance request'}
      className="pointer-events-auto absolute top-3 right-3 bottom-3 flex w-[360px] flex-col overflow-hidden rounded-lg border border-graphite-700 glass-bg shadow-lg shadow-black/30 max-lg:top-[104px] max-md:top-auto max-md:right-3 max-md:bottom-[112px] max-md:left-3 max-md:h-[min(58vh,520px)] max-md:w-auto 2xl:w-[400px]"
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
  const [engineLoaded, setEngineLoaded] = useState(false);
  const [worldReady, setWorldReady] = useState(false);
  const [webgl] = useState(isWebGLAvailable);
  const [worldFailed, setWorldFailed] = useState(false);
  useEffect(() => {
    let live = true;
    // a failed download is reported by React.lazy below
    loadFactoryWorld().then(() => live && setEngineLoaded(true), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  const onWorldReady = useCallback(() => setWorldReady(true), []);
  const layout = useFactoryLayout();
  const assets = useAssets();
  const params = useParams<{ assetId?: string }>();
  const routerNavigate = useNavigate();
  const { navigateTo, stop } = useGuidedNavigation();

  const selectedAssetId = useFactoryStore((s) => s.selectedAssetId);
  const cameraMode = useFactoryStore((s) => s.cameraMode);
  const navigation = useFactoryStore((s) => s.navigation);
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
  const [showLabels, setShowLabels] = useState(true);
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
  const panelOpenRight = drawerOpen && (!!selectedAssetId || hasProposal);
  const stage: WorldLoadStage = !layout.data || !assets.data ? 'layout' : !engineLoaded ? 'engine' : worldReady || !webgl || worldFailed ? 'done' : 'scene';
  // same key in both returns below: the loading screen carries on when the data arrives instead of starting over
  const loader = (
    <WorldLoader
      key="world-loader"
      stage={stage}
      layout={layout.data}
      assets={assets.data}
      onSelectAsset={(id) => useFactoryStore.getState().selectAsset(id)}
      className={clsx(leftOpen && 'lg:left-[316px]', panelOpenRight && 'lg:right-[372px] 2xl:right-[412px]')}
    />
  );
  if (!layout.data || !assets.data) {
    return (
      <div className="relative h-full overflow-hidden" aria-busy="true">
        <h1 className="sr-only">Factory World</h1>
        {loader}
      </div>
    );
  }

  return (
    <div className="relative h-full overflow-hidden">
      <h1 className="sr-only">Factory World</h1>
      <SpatialAnnouncer />
      <div className="absolute inset-0 isolate">
        {!webgl ? (
          <WorldUnavailable reason="no-webgl" />
        ) : (
        <ErrorBoundary
          onError={() => setWorldFailed(true)}
          // a failed lazy chunk stays failed until the page reloads, so retrying means reloading
          fallback={() => <WorldUnavailable reason="failed" onRetry={() => window.location.reload()} />}
        >
        <Suspense fallback={null}>
          <LiveFactoryWorld
            onReady={onWorldReady}
            layout={layout.data}
            assets={assets.data}
            selectedAssetId={selectedAssetId}
            showLabels={showLabels}
            cameraMode={cameraMode}
            navigation={navigation}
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
        </ErrorBoundary>
        )}
      </div>
      {loader}

      <div className="pointer-events-none absolute inset-0">
        {/* Left column: asset explorer above, plan view below */}
        <div className="absolute top-3 bottom-3 left-3 flex w-[304px] flex-col gap-2 max-lg:top-[104px] max-[26.25rem]:top-[136px] max-lg:bottom-[120px] max-md:w-[calc(100vw-1.5rem)]">
        {leftOpen && (
          <aside
            data-map-overlay
            aria-label="Asset directory"
            className={clsx('flex min-h-0 flex-1 flex-col pointer-events-auto overflow-hidden rounded-lg border border-graphite-700 bg-graphite-900 shadow-lg shadow-black/30', panelOpenRight && 'max-lg:hidden')}
          >
            <div className="flex items-center justify-between pt-1 pr-1 pl-3">
              <h2 className="text-[14px] font-semibold text-graphite-100">Asset Explorer</h2>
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
        )}

        <section
          data-map-overlay
          aria-label="Minimap and status legend"
          className={clsx('mt-auto shrink-0 pointer-events-auto overflow-hidden rounded-lg border border-graphite-700 bg-graphite-900 shadow-lg shadow-black/30 max-md:hidden', leftOpen && 'max-lg:hidden')}
        >
          <div className="flex items-center justify-between py-1 pr-1 pl-2.5">
            <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-graphite-100">
              <IconMap size={13} className="text-graphite-400" /> Plan view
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
          <div className="h-[136px] px-2 pb-2">
            <LiveMinimap
              layout={layout.data}
              assets={assets.data}
              selectedAssetId={selectedAssetId}
              route={navigation?.route ?? null}
              floorId={activeView && activeView.floorId !== 'ALL' ? activeView.floorId : undefined}
              onSelectAsset={(id) => useFactoryStore.getState().selectAsset(id)}
              onSelectZone={(zoneId) => void navigateTo({ zoneId }, zoneNames[zoneId])}
              className="h-full w-full"
            />
          </div>
          {/* the status filter of the open asset list doubles as the legend */}
          {!(leftOpen && leftTab === 'assets') && (
            <div className="px-2.5 pb-2">
              <StatusLegend assets={assets.data} />
            </div>
          )}
          </>
          )}
        </section>
        </div>
        {!leftOpen && (
          <button
            type="button"
            data-map-overlay
            onClick={() => useFactoryStore.getState().setLeftPanelOpen(true)}
            className={clsx('pointer-events-auto absolute top-3 max-lg:top-[60px] max-[26.25rem]:top-24 left-3 flex h-8 items-center gap-1.5 rounded-lg border border-graphite-700 glass-bg px-2.5 text-[13px] text-graphite-200 hover:border-graphite-500', focusRing)}
          >
            Asset Explorer <IconChevronRight size={13} />
          </button>
        )}

        {/* Top centre: camera modes + navigation banner */}
        <div className={clsx("pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-center gap-2", leftOpen && "lg:left-[328px]", panelOpenRight && "lg:right-[384px] 2xl:right-[424px]")}>
          <div data-map-overlay className="pointer-events-auto flex max-w-full items-center gap-1">
            <CameraModeSwitch />
            <IconButton label="Map labels" title="Show or hide map labels" aria-pressed={showLabels} onClick={() => setShowLabels((on) => !on)}
              className={clsx('glass-bg shrink-0 border', showLabels && 'text-accent-400')}>
              <IconEye size={15} />
            </IconButton>
          </div>
          {multi && layout.data && activeView && (
            <details className="group pointer-events-auto relative max-w-full">
              <summary data-map-overlay className={clsx("glass-bg mx-auto w-fit cursor-pointer rounded-md border px-2.5 py-1 text-xs text-graphite-200", focusRing)}>Floors &amp; rooms</summary>
              <div data-map-overlay className="mt-1 hidden max-h-[40vh] overflow-auto group-open:block">
                <FloorSelector
                  layout={layout.data}
                  view={activeView}
                  onChange={(v) => useFactoryStore.getState().setFloorView(v)}
                  hiddenFloorIds={hiddenFloorIds}
                  onToggleHidden={(id) => useFactoryStore.getState().toggleFloorHidden(id)}
                  onFocusSpace={focusRoom}
                />
              </div>
            </details>
          )}
          <div data-map-overlay className="pointer-events-auto">
            <NavigationBanner assets={assets.data} zoneNames={zoneNames} onStop={stop} />
          </div>
          {unknownAsset && (
            <div role="alert" data-map-overlay className="pointer-events-auto rounded-lg border border-status-warn/50 glass-bg px-3 py-1.5 text-[13px] text-graphite-200">
              No asset with tag <span className="font-mono">{paramId}</span> exists in this plant.
            </div>
          )}
        </div>

        <RightDrawer />
        {!panelOpenRight && (selectedAssetId || hasProposal) && (
          <button
            type="button"
            data-map-overlay
            onClick={() => useFactoryStore.getState().setDrawerOpen(true)}
            className={clsx('pointer-events-auto absolute top-3 max-lg:top-[60px] max-[26.25rem]:top-24 right-3 flex h-8 items-center gap-1.5 rounded-lg border border-graphite-700 glass-bg px-2.5 text-[13px] text-graphite-200 hover:border-graphite-500', focusRing)}
          >
            <IconChevronLeft size={13} /> {hasProposal ? 'Request & details' : 'Asset details'}
          </button>
        )}
      </div>
    </div>
  );
}
