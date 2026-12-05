/**
 * Interface between the App UI (Session 4) and the 3D module (Session 1).
 * Owner: Session 0. The 3D module is a *controlled* component: the app owns state
 * (Zustand) and passes data in; the 3D module reports user intent through callbacks.
 */
import type { Asset, FactoryLayout, NavRoute, Vec3 } from './contracts';

export type CameraMode = 'overview' | 'explore' | 'guided' | 'inspect';
export type RenderQuality = 'high' | 'medium' | 'low';
export type FloorViewMode = 'NORMAL' | 'CUTAWAY' | 'EXPLODED';
export interface FloorView {
  buildingId: string | null;
  /** a floor id, or 'ALL' for the whole-building overview */
  floorId: string | 'ALL';
  mode: FloorViewMode;
}

/** Issue a new navigation by passing a request with a new requestId. */
export interface NavigationRequest {
  requestId: string;
  target: { assetId: string | null; zoneId: string | null };
  /** Route from GET /api/navigation/route. The 3D module animates the camera along it. */
  route: NavRoute;
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Zone the camera/viewer is currently in (derived from zone bounds), or null if outside. */
  zoneId: string | null;
}

export interface PerformanceSample {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  quality: RenderQuality;
}

export interface FactoryWorldProps {
  layout: FactoryLayout;
  assets: Asset[];
  selectedAssetId: string | null;
  cameraMode: CameraMode;
  /** Active navigation; null when idle. */
  navigation: NavigationRequest | null;
  /** Assets to emphasise (e.g. search results). Status overlays always come from asset.status / asset.activeWorkOrder. */
  highlightAssetIds?: string[];
  quality?: RenderQuality;
  /** multi-floor view (FACTORY_LAYOUT_CONTRACT.md §5); omitted = single-floor behaviour as today */
  floorView?: FloorView;
  hiddenFloorIds?: string[];
  onFocusSpace?: (spaceId: string) => void;
  /** Called when the user clicks an asset (null = clicked empty space). */
  onSelectAsset: (assetId: string | null) => void;
  /** User asked to navigate from the in-scene asset label ("Navigate here"). */
  onRequestNavigate?: (target: { assetId?: string; zoneId?: string }) => void;
  onCameraModeChange?: (mode: CameraMode) => void;
  /** Fires when the guided camera reaches the route end. */
  onNavigationArrive?: (requestId: string) => void;
  /** Throttled (≤ 4 Hz) camera pose updates — used by the minimap and zone breadcrumb. */
  onCameraPoseChange?: (pose: CameraPose) => void;
  onPerformanceSample?: (sample: PerformanceSample) => void;
}

export interface FactoryMinimapProps {
  layout: FactoryLayout;
  assets: Asset[];
  selectedAssetId: string | null;
  cameraPose: CameraPose | null;
  route: NavRoute | null;
  /** multi-floor: draw only this floor (omitted = ground floor / legacy) */
  floorId?: string;
  onSelectAsset: (assetId: string) => void;
  onSelectZone: (zoneId: string) => void;
  className?: string;
}
