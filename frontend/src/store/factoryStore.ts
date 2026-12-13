/** State the app owns for the controlled 3D world (types/spatial.ts). */
import { create } from 'zustand';
import type { CameraMode, CameraPose, FloorView, NavigationRequest, PerformanceSample } from '@/types/spatial';
import { DEFAULT_FLOOR_VIEW, EMPTY_INDEX, revealFloor, viewFollowingFloor, type SpatialIndex } from './spatial';

export type DrawerTab = 'asset' | 'request';

interface FactoryState {
  selectedAssetId: string | null;
  cameraMode: CameraMode;
  /** Mode to return to after guided navigation ends. */
  navigation: NavigationRequest | null;
  navigationStatus: 'idle' | 'routing' | 'active' | 'error';
  navigationError: string | null;
  /** Node the viewer last arrived at; next route starts from here. */
  lastNodeId: string | null;
  cameraPose: CameraPose | null;
  highlightAssetIds: string[];
  leftPanelOpen: boolean;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
  performance: PerformanceSample | null;

  // ── shared spatial state (3-D scene, floor controls, accessible navigator, voice) ──
  floorView: FloorView;
  hiddenFloorIds: string[];
  /** change `nonce` to (re)fly the camera to a room */
  focusSpaceRequest: { spaceId: string; nonce: number } | null;
  /** polite live-region text for floor / room / machine changes */
  announcement: string;
  spatialIndex: SpatialIndex;

  setSpatialIndex: (index: SpatialIndex) => void;
  /** Sets the whole floor view (building, floor or 'ALL', mode). */
  setFloorView: (view: FloorView) => void;
  toggleFloorHidden: (floorId: string) => void;
  /** Shows the room's floor and flies the camera to the room. */
  focusSpace: (spaceId: string) => void;
  /** Selects the machine and switches to its floor (floor view follows when a single floor is shown). */
  focusAsset: (assetId: string, opts?: { openDrawer?: boolean }) => void;
  /** The guided camera moved to another floor. */
  followFloor: (floorId: string) => void;
  announce: (message: string) => void;

  selectAsset: (assetId: string | null, opts?: { openDrawer?: boolean }) => void;
  setCameraMode: (mode: CameraMode) => void;
  setCameraPose: (pose: CameraPose) => void;
  setHighlights: (ids: string[]) => void;
  setLeftPanelOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setDrawerTab: (tab: DrawerTab) => void;
  beginRouting: () => void;
  startNavigation: (nav: NavigationRequest) => void;
  failNavigation: (message: string) => void;
  /** Ends guided navigation (arrival or stop). */
  endNavigation: (arrivedNodeId?: string) => void;
  setPerformance: (s: PerformanceSample) => void;
  reset: () => void;
}

const initial = {
  selectedAssetId: null,
  cameraMode: 'overview' as CameraMode,
  navigation: null,
  navigationStatus: 'idle' as const,
  navigationError: null,
  lastNodeId: null,
  cameraPose: null,
  highlightAssetIds: [] as string[],
  leftPanelOpen: typeof window === 'undefined' || window.innerWidth >= 1024,
  drawerOpen: false,
  drawerTab: 'asset' as DrawerTab,
  performance: null,
  floorView: DEFAULT_FLOOR_VIEW,
  hiddenFloorIds: [] as string[],
  focusSpaceRequest: null as { spaceId: string; nonce: number } | null,
  announcement: '',
  spatialIndex: EMPTY_INDEX,
};

export const useFactoryStore = create<FactoryState>()((set, get) => ({
  ...initial,
  setSpatialIndex: (spatialIndex) => set({ spatialIndex }),
  setFloorView: (floorView) => set({ floorView }),
  toggleFloorHidden: (id) =>
    set((s) => {
      const hidden = s.hiddenFloorIds.includes(id);
      const name = s.spatialIndex.floors[id]?.name ?? id;
      return { hiddenFloorIds: hidden ? s.hiddenFloorIds.filter((x) => x !== id) : [...s.hiddenFloorIds, id], announcement: `${name} ${hidden ? 'shown' : 'hidden'}` };
    }),
  focusSpace: (idOrZoneId) =>
    set((s) => {
      // accept a space id or a zone id (the voice agent reports locations by zone)
      const spaceId = s.spatialIndex.spaces[idOrZoneId] ? idOrZoneId : s.spatialIndex.spaceByZone[idOrZoneId] ?? idOrZoneId;
      const sp = s.spatialIndex.spaces[spaceId];
      if (!sp) return {};
      const floorName = s.spatialIndex.floors[sp.floorId]?.name;
      return {
        floorView: viewFollowingFloor(s.spatialIndex, s.floorView, sp.floorId),
        hiddenFloorIds: revealFloor(s.hiddenFloorIds, sp.floorId),
        focusSpaceRequest: { spaceId, nonce: (s.focusSpaceRequest?.nonce ?? 0) + 1 },
        announcement: `Showing ${sp.name}${floorName ? `, ${floorName}` : ''}`,
      };
    }),
  focusAsset: (assetId, opts) => {
    get().selectAsset(assetId, opts);
    const a = get().spatialIndex.assets[assetId];
    set((s) => ({
      floorView: viewFollowingFloor(s.spatialIndex, s.floorView, a?.floorId),
      hiddenFloorIds: revealFloor(s.hiddenFloorIds, a?.floorId),
      announcement: a ? `Selected ${a.name}, ${assetId}${a.floorId && s.spatialIndex.floors[a.floorId] ? `, ${s.spatialIndex.floors[a.floorId].name}` : ''}` : s.announcement,
    }));
  },
  followFloor: (floorId) => set((s) => ({ floorView: viewFollowingFloor(s.spatialIndex, s.floorView, floorId) })),
  announce: (announcement) => set({ announcement }),
  selectAsset: (assetId, opts) =>
    set((s) => ({
      selectedAssetId: assetId,
      drawerOpen: assetId ? (opts?.openDrawer ?? true) : s.drawerTab === 'request' ? s.drawerOpen : false,
      drawerTab: assetId ? 'asset' : s.drawerTab,
      // a selection made anywhere (list, minimap, voice, 3-D click) brings its floor into view
      floorView: assetId ? viewFollowingFloor(s.spatialIndex, s.floorView, s.spatialIndex.assets[assetId]?.floorId) : s.floorView,
      hiddenFloorIds: assetId ? revealFloor(s.hiddenFloorIds, s.spatialIndex.assets[assetId]?.floorId) : s.hiddenFloorIds,
    })),
  setCameraMode: (cameraMode) => set({ cameraMode }),
  setCameraPose: (cameraPose) => set({ cameraPose }),
  // Same ids: keep the old array, so subscribers (the whole 3D scene) do not re-render for nothing.
  setHighlights: (ids) =>
    set((s) => (ids.length === s.highlightAssetIds.length && ids.every((id, i) => id === s.highlightAssetIds[i]) ? s : { highlightAssetIds: ids })),
  setLeftPanelOpen: (leftPanelOpen) => set({ leftPanelOpen }),
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  setDrawerTab: (drawerTab) => set({ drawerTab, drawerOpen: true }),
  beginRouting: () => set({ navigationStatus: 'routing', navigationError: null }),
  startNavigation: (navigation) =>
    set({
      navigation,
      navigationStatus: 'active',
      navigationError: null,
      cameraMode: 'guided',
      highlightAssetIds: navigation.target.assetId ? [navigation.target.assetId] : [],
    }),
  failNavigation: (navigationError) => set({ navigationStatus: 'error', navigationError }),
  endNavigation: (arrivedNodeId) =>
    set((s) => ({
      navigation: null,
      navigationStatus: 'idle',
      navigationError: null,
      lastNodeId: arrivedNodeId ?? s.lastNodeId,
      cameraMode: s.cameraMode === 'guided' ? (arrivedNodeId && s.navigation?.target.assetId ? 'inspect' : 'explore') : s.cameraMode,
      highlightAssetIds: [],
    })),
  setPerformance: (performance) => set({ performance }),
  reset: () => set((s) => ({ ...initial, spatialIndex: s.spatialIndex })),
}));
