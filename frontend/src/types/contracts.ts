/**
 * FactoryVerse 3D — wire contracts (TypeScript mirror of docs/API_CONTRACTS.md v1.0).
 * Owner: Session 0. Do not edit without a contract change (docs/INTEGRATION_GUIDE.md §6).
 * All payloads are camelCase JSON.
 */

// ───────────────────────── enums ─────────────────────────
export type Role = 'OPERATOR' | 'TECHNICIAN' | 'SUPERVISOR' | 'MANAGER' | 'PLANT_ADMIN' | 'AGENT';
export type AssetStatus = 'OPERATIONAL' | 'WARNING' | 'FAULT' | 'UNDER_MAINTENANCE' | 'OFFLINE';
export type EquipmentType =
  | 'CNC_MILLING'
  | 'CNC_TURNING'
  | 'HYDRAULIC_PRESS'
  | 'CONVEYOR'
  | 'WELDING_ROBOT'
  | 'AIR_COMPRESSOR'
  | 'PACKAGING_ROBOT'
  | 'INSPECTION_STATION'
  | 'MATERIAL_HANDLING';
export type MetricStatus = 'NORMAL' | 'WARNING' | 'CRITICAL';
export type MetricDirection = 'HIGH' | 'LOW' | 'NONE';
export type FaultCategory =
  | 'VIBRATION'
  | 'OVERHEATING'
  | 'NOISE'
  | 'PRESSURE'
  | 'STOPPAGE'
  | 'LEAK'
  | 'ELECTRICAL'
  | 'QUALITY_DEFECT'
  | 'OTHER';
export type ActionType = 'INSPECTION' | 'REPAIR' | 'PART_REPLACEMENT' | 'CALIBRATION' | 'LUBRICATION' | 'CLEANING';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type FaultReportStatus = 'OPEN' | 'LINKED' | 'DUPLICATE' | 'CANCELLED' | 'CLOSED';
export type WorkOrderStatus =
  | 'DRAFT'
  | 'AWAITING_WORKER_CONFIRMATION'
  | 'PENDING_SUPERVISOR_APPROVAL'
  | 'APPROVED'
  | 'CREATED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'SUPERSEDED';
export type SopStatus = 'APPROVED' | 'SUPERSEDED' | 'DRAFT';
export type StockStatus = 'IN_STOCK' | 'LOW' | 'OUT_OF_STOCK';
export type Channel = 'VOICE' | 'UI' | 'AGENT';

export const TERMINAL_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
  'SUPERSEDED',
];

// ───────────────────────── errors ─────────────────────────
export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown>; requestId?: string };
}

// ───────────────────────── core shapes ─────────────────────────
export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
}
export interface LoginResponse {
  accessToken: string;
  user: User;
}
export interface DemoUser {
  username: string;
  displayName: string;
  role: Role;
}
export interface Health {
  status: 'ok' | 'degraded';
  db: 'ok' | 'error';
  telemetrySimulator: 'running' | 'stopped';
  geminiConfigured: boolean;
  agentBackendMode: AgentBackend;
  version: string;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export type Rect = [xMin: number, zMin: number, xMax: number, zMax: number];

export type StatusSummary = Record<AssetStatus, number>;

export interface Zone {
  id: string;
  name: string;
  buildingId: string;
  zoneType: 'PRODUCTION' | 'CIRCULATION' | 'LAB' | 'SUPPORT' | 'STORAGE' | 'LOGISTICS' | 'UTILITY';
  bounds: Rect;
  floorFinish: string;
  productionLines: { id: string; name: string }[];
  description: string;
  assetIds: string[];
  statusSummary: StatusSummary;
}

export interface WallOpening {
  from: number;
  to: number;
  kind: 'OPEN_BAY' | 'PERSONNEL_DOOR' | 'ROLLER_DOOR' | 'MAIN_ENTRANCE' | 'LOADING_DOCK' | 'DOOR' | 'WINDOW';
  /** layout v2 (FACTORY_LAYOUT_CONTRACT.md) */
  id?: string;
  label: string;
}
export interface WallSegment {
  id: string;
  from: [number, number];
  to: [number, number];
  height: number;
  material?: 'STEEL_MESH_GUARD' | 'WELDING_SCREEN' | 'BLOCKWORK' | 'GLAZED_PARTITION';
  openings: WallOpening[];
  /** layout v2 */
  floorId?: string;
  thicknessM?: number;
  /** false = archived wall (kept for history, not rendered or used for route checks) */
  isActive?: boolean;
}
export interface Building {
  id: string;
  name: string;
  floor: { id: string; name: string; level: number };
  footprint: Rect;
  eaveHeight: number;
  ridgeHeight: number;
  structuralGrid: { spacingX: number; spacingZ: number };
  /** layout v2 */
  origin?: { x: number; z: number };
  rotationDeg?: number;
  defaultFloorHeightM?: number;
  isActive?: boolean;
}
export interface NavNode {
  id: string;
  position: Vec3;
  zoneId: string | null;
  kind: 'ENTRANCE' | 'DOOR' | 'AISLE' | 'OUTDOOR' | 'ZONE_ENTRY' | 'JUNCTION' | 'ASSET_APPROACH' | 'STAIR_LANDING' | 'LIFT_LOBBY';
  label: string;
  /** layout v2: null = outdoor / site ground */
  floorId?: string | null;
  spaceId?: string | null;
  /** ASSET_APPROACH nodes: the machine this node serves */
  assetId?: string | null;
}
export type NavEdgeType = 'WALK' | 'DOOR' | 'STAIRS' | 'ELEVATOR' | 'ACCESS_TRANSITION';
export interface NavEdge {
  from: string;
  to: string;
  /** layout v2 (default WALK) */
  type?: NavEdgeType;
  costM?: number | null;
  bidirectional?: boolean;
  restricted?: boolean;
  structuralElementId?: string | null;
}

// ───────────── layout v2: floors, spaces, structural elements, revisions (FACTORY_LAYOUT_CONTRACT.md) ─────────────
export interface RectGeometry { kind: 'RECT'; x0: number; z0: number; x1: number; z1: number }
export interface PolygonGeometry { kind: 'POLYGON'; points: [number, number][] }
export type Geometry = RectGeometry | PolygonGeometry;
export type SpaceType = 'ROOM' | 'CORRIDOR' | 'OPEN_AREA' | 'PRODUCTION' | 'STORAGE' | 'MAINTENANCE' | 'UTILITY' | 'LAB' | 'OFFICE';
export interface Floor {
  id: string;
  buildingId: string;
  name: string;
  floorNumber: number;
  elevationM: number;
  floorToCeilingHeightM: number;
  footprint: Geometry;
  displayOrder: number;
  isActive: boolean;
}
export interface Space {
  id: string;
  floorId: string;
  zoneId: string | null;
  name: string;
  code: string;
  spaceType: SpaceType;
  geometry: Geometry;
  areaSqM: number;
  ceilingHeightM: number | null;
  floorMaterial: string | null;
  allowOverlap: boolean;
  isActive: boolean;
}
export type StructuralElementKind = 'STAIRS' | 'ELEVATOR' | 'PLATFORM' | 'WALKWAY';
export interface StructuralElement {
  id: string;
  buildingId: string;
  kind: StructuralElementKind;
  name: string;
  baseFloorId: string;
  servesFloorIds: string[];
  geometry: Geometry;
  properties: { stepCount?: number; capacityKg?: number; travelTimeS?: number; [k: string]: unknown };
  endpoints: { floorId: string; navNodeId: string }[];
  isActive: boolean;
}
export type LayoutRevisionStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export interface LayoutRevision {
  id: string;
  number: number | null;
  status: LayoutRevisionStatus;
  publishedAt: string | null;
  publishedBy?: User | null;
  changeSummary?: string;
  basedOnRevisionId: string | null;
}
export type AssetLifecycleStatus = 'ACTIVE' | 'RETIRED';
export interface AssetLocation {
  buildingId: string;
  buildingName: string;
  floorId: string;
  floorName: string;
  floorNumber: number;
  spaceId: string;
  spaceName: string;
  zoneId: string;
  zoneName: string;
}
export interface AssetPlacement {
  assetId: string;
  name: string;
  equipmentType: EquipmentType | string;
  makeModel: string | null;
  zoneId: string;
  productionLineId: string | null;
  buildingId: string;
  floorId: string;
  spaceId: string;
  position: Vec3;
  rotationYDeg: number;
  footprint: { width: number; depth: number; height: number };
  modelKey: string;
  interactionRadius: number;
  navNodeId: string | null;
  lifecycleStatus: AssetLifecycleStatus;
  aliases: AssetAlias[];
  sopCodes: string[];
  description: string | null;
  allowOverlap: boolean;
}
export interface LayoutFinding {
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  objectType: string;
  objectId: string | null;
  field?: string;
  floorId?: string;
  at?: { x: number; z: number };
}
export interface LayoutValidationResult {
  valid: boolean;
  errors: LayoutFinding[];
  warnings: LayoutFinding[];
  stats: Record<string, number>;
}
export interface EquipmentTypeInfo {
  code: string;
  label: string;
  defaultModelKey: string;
  defaultFootprint: { width: number; depth: number; height: number };
  telemetryProfile: string | null;
  modelKeySupported?: boolean;
}
/** GET /api/equipment-types */
export interface EquipmentTypesResponse {
  equipmentTypes: EquipmentTypeInfo[];
  supportedModelKeys: string[];
}

export interface FactoryLayout {
  site: { id: string; code: string; name: string; timezone: string; description: string };
  buildings: Building[];
  zones: Zone[];
  walls: { exterior: WallSegment[]; interior: WallSegment[] };
  navNodes: NavNode[];
  navEdges: NavEdge[];
  defaultStartNodeId: string;
  cameraPresets: { overview: { position: [number, number, number]; target: [number, number, number] }; humanEyeHeight: number };
  /** layout v2 — optional so v1 payloads and fixtures stay valid */
  schemaVersion?: 1 | 2;
  revision?: LayoutRevision;
  floors?: Floor[];
  spaces?: Space[];
  structuralElements?: StructuralElement[];
}
/** Draft document (admin only): the layout plus asset placements. */
export interface LayoutDraft {
  draft: FactoryLayout & { assetPlacements: AssetPlacement[] };
  draftVersion: number;
  basedOnRevisionId: string | null;
  updatedAt: string;
  updatedBy: User | null;
}

export interface AssetAlias {
  alias: string;
  languageCode: string | null;
  aliasType: string;
}
export interface WorkOrderBadge {
  workOrderId: string;
  requestNumber: string;
  workOrderNumber: string | null;
  status: WorkOrderStatus;
  priority: Priority;
}
export interface Asset {
  assetId: string;
  name: string;
  equipmentType: EquipmentType;
  zoneId: string;
  zoneName: string;
  productionLineId: string | null;
  description: string;
  makeModel: string;
  position: Vec3;
  /** degrees */
  rotation: Vec3;
  footprint: { width: number; depth: number; height: number };
  modelKey: string;
  interactionRadius: number;
  navNodeId: string;
  viewPosition: Vec3;
  status: AssetStatus;
  openWorkOrderCount: number;
  activeWorkOrder: WorkOrderBadge | null;
  aliases: AssetAlias[];
  sopCodes: string[];
  /** layout v2 */
  floorId?: string;
  spaceId?: string;
  lifecycleStatus?: AssetLifecycleStatus;
  location?: AssetLocation;
}
export interface AssetHierarchy {
  site: { id: string; name: string };
  building: { id: string; name: string };
  floor: { id: string; name: string };
  zone: { id: string; name: string };
  productionLine: { id: string; name: string } | null;
}
export interface TelemetryMetric {
  metricKey: string;
  label: string;
  value: number;
  unit: string;
  status: MetricStatus;
  direction: MetricDirection;
  warn: number | null;
  crit: number | null;
  recordedAt: string;
  source: 'SIMULATED';
}
export interface AssetDetail extends Asset {
  hierarchy: AssetHierarchy;
  latestTelemetry: TelemetryMetric[];
  telemetrySource: 'SIMULATED';
}
export interface AssetResolveResult {
  status: 'RESOLVED' | 'AMBIGUOUS' | 'NOT_FOUND';
  asset: Asset | null;
  candidates: { asset: Asset; score: number; matchedOn: string }[];
}
export interface NavigationTarget {
  assetId: string;
  navNodeId: string;
  viewPosition: Vec3;
  lookAt: Vec3;
}
export interface NavRoute {
  fromNodeId: string;
  toNodeId: string;
  nodeIds: string[];
  points: Vec3[];
  distanceM: number;
  target: { assetId: string | null; zoneId: string | null; viewPosition: Vec3; lookAt: Vec3; buildingId?: string | null; floorId?: string | null; spaceId?: string | null };
  /** multi-floor (MULTI_FLOOR_NAVIGATION_SPEC.md) */
  floorsVisited?: string[];
  segments?: NavRouteSegment[];
}
export interface NavRouteSegment {
  index: number;
  kind: NavEdgeType;
  floorId?: string | null;
  fromFloorId?: string;
  toFloorId?: string;
  structuralElementId?: string;
  label?: string;
  nodeIds: string[];
  points: Vec3[];
  distanceM: number;
  instruction: string;
}

export interface TelemetrySeries {
  metricKey: string;
  label: string;
  unit: string;
  points: { t: string; v: number }[];
}
export interface AssetTelemetry {
  assetId: string;
  source: 'SIMULATED';
  scenario: string;
  latest: TelemetryMetric[];
  series: TelemetrySeries[];
}
export interface LatestTelemetryRow {
  assetId: string;
  status: AssetStatus;
  metrics: TelemetryMetric[];
}
export interface MaintenanceRecord {
  id: string;
  recordNumber: string;
  assetId: string;
  faultCategory: FaultCategory;
  symptom: string;
  actionTaken: string;
  resolutionNotes: string;
  technicianName: string;
  workOrderNumber: string | null;
  occurredAt: string;
  closedAt: string | null;
}

export interface Citation {
  chunkId: string;
  sopCode: string;
  title: string;
  version: string;
  section: string;
  page: number | null;
  excerpt: string;
  score: number;
  keywordScore: number;
  semanticScore: number | null;
}
export interface KnowledgeSearchRequest {
  query: string;
  assetId?: string;
  equipmentType?: EquipmentType;
  faultCategory?: FaultCategory;
  topK?: number;
}
export interface KnowledgeSearchResponse {
  query: string;
  mode: 'HYBRID' | 'KEYWORD_ONLY';
  found: boolean;
  results: Citation[];
  filtersApplied: Record<string, unknown>;
}
export interface SopDocumentSummary {
  sopCode: string;
  title: string;
  version: string;
  status: SopStatus;
  effectiveDate: string;
  equipmentTypes: EquipmentType[];
  faultCategories: FaultCategory[];
  chunkCount: number;
}
export interface SopDocument extends SopDocumentSummary {
  sections: { section: string; page: number | null; text: string }[];
}

export interface SparePart {
  partNumber: string;
  name: string;
  description: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
  unit: string;
  unitCost: number;
  currency: string;
  location: { warehouse: string; rack: string; shelf: string; bin: string; label: string };
  compatibleEquipmentTypes: EquipmentType[];
  compatibleAssetIds: string[];
  faultCategories: FaultCategory[];
  approvedAlternatives: string[];
  stockStatus: StockStatus;
}
export interface InventoryCheck {
  assetId: string;
  faultCategory: FaultCategory;
  parts: { part: SparePart; recommendedQuantity: number; sufficient: boolean; alternatives: SparePart[] }[];
}

export interface FaultReport {
  id: string;
  reportNumber: string;
  assetId: string;
  assetName: string;
  reportedBy: User;
  symptom: string;
  faultCategory: FaultCategory;
  severityHint: string | null;
  sourceLanguage: string | null;
  channel: Channel;
  sessionId: string | null;
  status: FaultReportStatus;
  duplicateOfId: string | null;
  createdAt: string;
}
export interface CreateFaultReportRequest {
  assetId: string;
  symptom: string;
  faultCategory?: FaultCategory;
  severityHint?: string;
  sourceLanguage?: string;
  channel: Channel;
  sessionId?: string;
}
export interface CreateFaultReportResponse {
  faultReport: FaultReport;
  duplicateOf: FaultReport | null;
  openWorkOrders: WorkOrder[];
}

export interface RequiredPart {
  partNumber: string;
  name: string;
  quantity: number;
  quantityAvailable: number;
  stockStatus: StockStatus;
  unitCost: number;
}
export interface SopReference {
  sopCode: string;
  version: string;
  title: string;
  section: string;
  page: number | null;
  chunkId: string | null;
}
export interface WorkOrderEvidence {
  telemetry: TelemetryMetric[];
  historySummary: string | null;
  repeatIncident: boolean;
  citations: Citation[];
}
export interface WorkOrder {
  id: string;
  requestNumber: string;
  workOrderNumber: string | null;
  status: WorkOrderStatus;
  assetId: string;
  assetName: string;
  zoneId: string;
  faultReportId: string | null;
  faultCategory: FaultCategory;
  symptom: string;
  diagnosisNote: string;
  proposedAction: string;
  actionType: ActionType;
  priority: Priority;
  priorityReasons: string[];
  requiresSupervisorApproval: boolean;
  approvalReasons: string[];
  sopReferences: SopReference[];
  requiredParts: RequiredPart[];
  evidence: WorkOrderEvidence;
  assignedTeam: string | null;
  sourceLanguage: string | null;
  sessionId: string | null;
  createdBy: User;
  confirmedBy: User | null;
  confirmedAt: string | null;
  confirmationMethod: 'VOICE' | 'UI_BUTTON' | null;
  approvedBy: User | null;
  approvedAt: string | null;
  rejectedBy: User | null;
  rejectionReason: string | null;
  cancelledReason: string | null;
  supersededById: string | null;
  supersedesId: string | null;
  /** Present only in the proposal response returned to its creator. */
  confirmationToken?: string;
  confirmationExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  committedAt: string | null;
  version: number;
}
export interface Approval {
  id: string;
  workOrderId: string;
  approver: User;
  decision: 'APPROVED' | 'REJECTED';
  reason: string | null;
  createdAt: string;
  workOrder?: WorkOrderBadge;
}
export interface AuditEntry {
  id: string;
  actor: User | null;
  actorRole: Role | null;
  entityType: string;
  entityId: string;
  action: string;
  requestId: string | null;
  idempotencyKey: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}
export interface WorkOrderDetail extends WorkOrder {
  approvals: Approval[];
  audit: AuditEntry[];
}
export interface CreateProposalRequest {
  assetId: string;
  faultReportId?: string;
  symptom: string;
  faultCategory: FaultCategory;
  diagnosisNote: string;
  proposedAction: string;
  actionType: ActionType;
  sopReferences: SopReference[];
  requiredParts: { partNumber: string; quantity: number }[];
  evidence?: Partial<WorkOrderEvidence>;
  sourceLanguage?: string;
  sessionId?: string;
  supersedesWorkOrderId?: string;
}
export interface ConfirmRequest {
  confirmationToken: string;
  expectedAssetId: string;
  method: 'VOICE' | 'UI_BUTTON';
  utterance?: string;
}

export interface AnalyticsOverview {
  simulated: true;
  generatedAt: string;
  assets: { total: number; byStatus: StatusSummary };
  openFaultReports: number;
  pendingApprovals: number;
  workOrdersByStatus: Partial<Record<WorkOrderStatus, number>>;
  faultCategoryCounts: { faultCategory: FaultCategory; count: number }[];
  maintenanceTrend: { date: string; reported: number; completed: number }[];
  mttrHoursSimulated: number | null;
}

// ───────────────────────── factory events WS ─────────────────────────
export type DomainEventType =
  | 'asset.status_changed'
  | 'telemetry.updated'
  | 'fault_report.created'
  | 'work_order.proposed'
  | 'work_order.confirmed'
  | 'approval.requested'
  | 'approval.decided'
  | 'work_order.created'
  | 'work_order.status_changed'
  | 'work_order.cancelled'
  | 'work_order.superseded'
  | 'work_order.rejected'
  | 'demo.reset'
  | 'factory.layout_published'
  | 'factory.layout_rolled_back'
  | 'factory.building_changed'
  | 'factory.floor_changed'
  | 'factory.space_changed'
  | 'factory.asset_configuration_changed'
  | 'factory.asset_retired'
  | 'factory.draft_updated'
  | 'knowledge.document_uploaded'
  | 'knowledge.document_approved'
  | 'knowledge.ingestion_completed'
  | 'knowledge.ingestion_failed';

export interface DomainEvent<P = Record<string, unknown>> {
  eventId: string;
  type: DomainEventType;
  occurredAt: string;
  entityType: 'asset' | 'fault_report' | 'work_order' | 'approval' | 'system';
  entityId: string;
  assetId: string | null;
  payload: P;
}

// ───────────────────────── voice WS ─────────────────────────
export type AgentBackend = 'AGENT_RUNTIME' | 'LOCAL_ADK' | 'OFFLINE_RULES';
export type VoiceMode = 'GEMINI_LIVE' | 'OFFLINE_TEXT';
export type VoiceLanguage = 'auto' | 'en-IN' | 'kn-IN' | 'hi-IN';
export type VoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'calling_tool'
  | 'speaking'
  | 'interrupted'
  | 'awaiting_confirmation'
  | 'error';
export type WorkflowStage =
  | 'REPORTED'
  | 'ASSET_RESOLVED'
  | 'NEEDS_CLARIFICATION'
  | 'EVIDENCE_RETRIEVED'
  | 'PROPOSAL_READY'
  | 'AWAITING_WORKER_CONFIRMATION'
  | 'AWAITING_SUPERVISOR_APPROVAL'
  | 'COMMITTED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'SUPERSEDED'
  | 'DUPLICATE_FOUND'
  | 'FAILED_RETRYABLE';

export interface VoiceContext {
  selectedAssetId: string | null;
  currentZoneId: string | null;
  viewMode: string;
}

export type VoiceClientMessage =
  | { type: 'auth'; token: string } // first frame on the socket
  | { type: 'session.start'; language: VoiceLanguage; context: VoiceContext; inputSampleRate: 16000 }
  | { type: 'audio.stream_end' }
  | { type: 'text.input'; text: string }
  | { type: 'context.update'; context: VoiceContext }
  | { type: 'ui.event'; event: 'work_order.confirmed_via_ui' | 'work_order.cancelled_via_ui'; workOrderId: string }
  | { type: 'session.end' };

export interface WorkflowEvidence {
  telemetry: TelemetryMetric[] | null;
  history: MaintenanceRecord[] | null;
  citations: Citation[] | null;
  parts: InventoryCheck['parts'] | null;
}

export type VoiceServerMessage =
  | {
      type: 'session.ready';
      sessionId: string;
      mode: VoiceMode;
      liveModel: string | null;
      agentBackend: AgentBackend;
      outputSampleRate: 24000;
      languages: VoiceLanguage[];
    }
  | { type: 'state'; state: VoiceState }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; final: boolean; turnId: string }
  | { type: 'interrupted'; turnId: string }
  | { type: 'tool.call'; callId: string; name: string; args: Record<string, unknown> }
  | { type: 'tool.result'; callId: string; name: string; ok: boolean; summary: string }
  | { type: 'ui.navigate'; assetId?: string; zoneId?: string }
  | { type: 'ui.select_asset'; assetId: string }
  | { type: 'ui.navigate_page'; page: UiPageId; params?: Record<string, string> }
  | { type: 'ui.show_summary'; summary: AssistantSummary }
  | {
      type: 'workflow.update';
      stage: WorkflowStage;
      assetId: string | null;
      workOrder: WorkOrder | null;
      evidence: WorkflowEvidence | null;
      message: string;
    }
  | {
      type: 'latency';
      turnId: string;
      marks: Partial<Record<'t0_endOfSpeech' | 't1_firstResponse' | 't2_firstAudio' | 't4_toolStart' | 't5_toolEnd' | 't6_commit', number>>;
    }
  | { type: 'error'; code: string; message: string; retryable: boolean };

/** Pages the voice agent may open (strict allow-list; see docs/API_CONTRACTS.md). */
export type UiPageId = 'world' | 'maintenance' | 'approvals' | 'inventory' | 'analytics' | 'knowledge';

/** Read-only answer card produced by the gateway from backend aggregate data. */
export interface AssistantSummary {
  id: string;
  title: string;
  /** one-line spoken/typed answer built from the structured data */
  headline: string;
  /** label, count, optional tone */
  counts: { label: string; value: number; tone?: 'ok' | 'warn' | 'crit' | 'info' }[];
  /** short bullet rows, e.g. recent unresolved reports */
  items: { primary: string; secondary?: string }[];
  /** where the numbers came from, e.g. "GET /api/fault-reports/summary" */
  source: string;
  generatedAt: string;
  simulated: boolean;
  /** page the card relates to, so the user can open the full list */
  page?: UiPageId;
  params?: Record<string, string>;
}
