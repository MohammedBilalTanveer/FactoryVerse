# FactoryVerse 3D — API Contracts (v2.0)

Changes to a contract must be made in the backend, `frontend/src/types/contracts.ts` and this file together. v2.0 adds the multi-floor layout (document v2), the Plant Admin layout API, floors/spaces/equipment types, the permission map and the document-lifecycle Knowledge API. `FEATURES_IN_DEPTH.md` describes the behaviour behind each endpoint.
TypeScript mirror: `frontend/src/types/contracts.ts` (must stay in sync with this file).

## 0. Conventions

| Topic | Decision |
|---|---|
| Base URL | Backend `http://127.0.0.1:8130`. All REST under `/api`. WebSockets under `/ws`. Vite dev server (5180) proxies `/api` and `/ws`. |
| JSON casing | **camelCase** on the wire. Pydantic models use `alias_generator=to_camel`, `populate_by_name=True`. DB/Python stay snake_case. |
| IDs | `assetId` = asset tag (`CNC-A01`) — the stable key everywhere. Zones: `MACHINING_HALL`-style. Users, fault reports, work orders, approvals, audit rows, events: UUID v4 strings. |
| Human numbers | Fault report `FR-000123`, request `MR-000123` (assigned at proposal), work order `WO-2026-000123` (assigned **only** at commit). |
| Time | ISO-8601 UTC with `Z` (`2026-12-04T10:15:00Z`). |
| Auth | `Authorization: Bearer <JWT>` (HS256, `JWT_SECRET`). WebSockets: `?token=<JWT>` query param. Service-to-service: `Authorization: Bearer <SERVICE_API_TOKEN>` → acts as role `AGENT` and must send `X-On-Behalf-Of: <userId>` for writes. |
| Idempotency | All state-changing POSTs accept `Idempotency-Key: <uuid>`. Same key + same actor + same endpoint → the stored response is replayed (same status code, same body). Same key with a different body → `409 IDEMPOTENCY_KEY_REUSED`. |
| Request ID | Every response carries `X-Request-Id` (echoed if supplied). Audit rows store it. |
| Pagination | Lists accept `limit` (default 50, max 200) and `offset`. Lists return plain arrays unless stated. |
| Simulated data | Any telemetry/analytics payload carries `"source": "SIMULATED"` or `"simulated": true`. The UI must render this label. |

### 0.1 Error envelope (all non-2xx)

```json
{
  "error": {
    "code": "WORK_ORDER_INVALID_TRANSITION",
    "message": "Work order MR-000012 is CANCELLED and cannot be confirmed.",
    "details": { "currentStatus": "CANCELLED", "attempted": "confirm" },
    "requestId": "7b6f..."
  }
}
```

| HTTP | code(s) |
|---|---|
| 400 | `VALIDATION_ERROR` (details = pydantic errors; also a missing `Idempotency-Key` on layout publish/rollback, a malformed layout document, a bad `If-Match`) |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` (role not allowed; details `role`, `requiredPermissions` for permission-map checks), `SELF_APPROVAL_FORBIDDEN` (approver raised or confirmed the request, or the uploader approving their own knowledge document) |
| 404 | `NOT_FOUND`, `ASSET_NOT_FOUND`, `WORK_ORDER_NOT_FOUND`, `NO_DRAFT`, `REVISION_NOT_FOUND`, `NO_ROUTE` (details: `from`, `to`, `fromFloorId`, `toFloorId`, `reason` = `RESTRICTED_ONLY` / `NO_VERTICAL_CONNECTION` / `DISCONNECTED_FLOOR` / `TARGET_RETIRED`) |
| 409 | `WORK_ORDER_INVALID_TRANSITION`, `CONFIRMATION_TOKEN_INVALID`, `CONFIRMATION_TOKEN_EXPIRED`, `ASSET_MISMATCH`, `STALE_PROPOSAL`, `DUPLICATE_OPEN_WORK_ORDER`, `IDEMPOTENCY_KEY_REUSED`, `APPROVAL_EXPIRED`, `DRAFT_EXISTS`, `DRAFT_VERSION_CONFLICT`, `BASE_REVISION_STALE`, `NO_SITE`, `DOCUMENT_DUPLICATE`, `DOCUMENT_VERSION_EXISTS`, `INGESTION_NOT_COMPLETE`, `NO_SOURCE_FILE`, `INVALID_STATE` |
| 413 / 415 | `FILE_TOO_LARGE`, `UNSUPPORTED_FILE_TYPE` (knowledge upload) |
| 422 | `CONFIRMATION_AMBIGUOUS`, `CONFIRMATION_NEGATIVE`, `INSUFFICIENT_STOCK`, `LAYOUT_INVALID` (details: `errors[]`, `warnings[]`) |
| 428 | `PRECONDITION_REQUIRED` (`PUT` draft without `If-Match`) |
| 503 | `UPSTREAM_UNAVAILABLE` (Gemini / Agent Runtime / DB) |

### 0.2 Clarifications (v1.0.1, from integration)
- `telemetry.updated` is broadcast-only (not stored in `domain_events`, so not returned by `/api/events`); `asset.status_changed` is stored.
- An idempotent replay of `POST /work-orders/proposals` returns the same work order with a **fresh** confirmation token (only token hashes are stored).
- A proposal whose required parts are short is rejected with `422 INSUFFICIENT_STOCK`; `details` lists the part's configured `approvedAlternatives`. Commit re-checks stock under row locks.
- `openWorkOrderCount` counts non-terminal work orders. On approve the backend emits `approval.decided` **and** `work_order.created`; only the latter marks the asset badge as committed.
- AGENT confirmations are always run through the utterance validator, whatever `method` says.

## 1. Enumerations

```
Role:            OPERATOR | TECHNICIAN | SUPERVISOR | MANAGER | PLANT_ADMIN | AGENT
AssetStatus:     OPERATIONAL | WARNING | FAULT | UNDER_MAINTENANCE | OFFLINE
EquipmentType:   CNC_MILLING | CNC_TURNING | HYDRAULIC_PRESS | CONVEYOR | WELDING_ROBOT |
                 AIR_COMPRESSOR | PACKAGING_ROBOT | INSPECTION_STATION | MATERIAL_HANDLING
MetricStatus:    NORMAL | WARNING | CRITICAL
FaultCategory:   VIBRATION | OVERHEATING | NOISE | PRESSURE | STOPPAGE | LEAK | ELECTRICAL |
                 QUALITY_DEFECT | OTHER
ActionType:      INSPECTION | REPAIR | PART_REPLACEMENT | CALIBRATION | LUBRICATION | CLEANING
Priority:        LOW | MEDIUM | HIGH | CRITICAL
FaultReportStatus: OPEN | LINKED | DUPLICATE | CANCELLED | CLOSED
WorkOrderStatus: DRAFT | AWAITING_WORKER_CONFIRMATION | PENDING_SUPERVISOR_APPROVAL | APPROVED |
                 CREATED | IN_PROGRESS | COMPLETED | REJECTED | CANCELLED | SUPERSEDED
SopStatus (knowledge document status): UPLOADED | PROCESSING | NEEDS_REVIEW | APPROVED | SUPERSEDED | DRAFT | ARCHIVED
IngestionStatus: PENDING | PROCESSING | SUCCEEDED | FAILED     EmbeddingStatus: PENDING | SUCCEEDED | PARTIAL | FAILED | NOT_CONFIGURED
SpaceType:       ROOM | CORRIDOR | OPEN_AREA | PRODUCTION | STORAGE | MAINTENANCE | UTILITY | LAB | OFFICE
StructuralKind:  STAIRS | ELEVATOR | PLATFORM | WALKWAY      EdgeType: WALK | DOOR | STAIRS | ELEVATOR | ACCESS_TRANSITION
LifecycleStatus (asset placement): ACTIVE | RETIRED         RevisionStatus: DRAFT | PUBLISHED | ARCHIVED
FloorViewMode (client only): NORMAL | CUTAWAY | EXPLODED
StockStatus:     IN_STOCK | LOW | OUT_OF_STOCK
Channel:         VOICE | UI | AGENT
```

Asset status derivation (backend, deterministic, recomputed on telemetry tick and work-order change):
`UNDER_MAINTENANCE` if a work order for the asset is `IN_PROGRESS`; else `FAULT` if any latest metric is `CRITICAL`; else `WARNING` if any latest metric is `WARNING`; else `OPERATIONAL`. `OFFLINE` only via admin/demo.

## 2. Work-order state machine (authoritative)

```
DRAFT ──(proposal validated)──▶ AWAITING_WORKER_CONFIRMATION
AWAITING_WORKER_CONFIRMATION ──confirm (affirmative, valid token, assetId matches)──▶
      requiresSupervisorApproval ? PENDING_SUPERVISOR_APPROVAL : CREATED (commit)
AWAITING_WORKER_CONFIRMATION ──cancel──▶ CANCELLED
AWAITING_WORKER_CONFIRMATION ──supersede (correction)──▶ SUPERSEDED
PENDING_SUPERVISOR_APPROVAL ──approve (SUPERVISOR|MANAGER)──▶ APPROVED ──commit (same txn)──▶ CREATED
PENDING_SUPERVISOR_APPROVAL ──reject (reason required)──▶ REJECTED
PENDING_SUPERVISOR_APPROVAL ──cancel (creator or SUPERVISOR)──▶ CANCELLED
PENDING_SUPERVISOR_APPROVAL ──expired (> pendingApprovalTtlHours)──▶ approve returns 409 APPROVAL_EXPIRED
CREATED ──progress──▶ IN_PROGRESS ──progress──▶ COMPLETED   (TECHNICIAN|SUPERVISOR|MANAGER)
```

Rules (enforced in `backend/app/services/work_order_service.py`, never in the model):
1. `workOrderNumber` is assigned only on the transition to `CREATED`, inside the DB transaction that writes the audit row and the `work_order.created` domain event.
2. Every transition: row lock (`SELECT … FOR UPDATE`), optimistic `version` increment, `audit_logs` row, `domain_events` row; WebSocket broadcast happens **after** commit.
3. Confirmation requires: status `AWAITING_WORKER_CONFIRMATION`, unexpired `confirmationToken` (only its SHA-256 is stored), `expectedAssetId == workOrder.assetId`, and the utterance (if `method=VOICE`) classified **AFFIRMATIVE** by the deterministic lexicon in `confirmation_validator.py` (English/Kannada/Hindi transliterations: yes, confirm, submit, go ahead, haan, haanji, theek hai, houdu, sari, maadi…). NEGATIVE → `422 CONFIRMATION_NEGATIVE` (and the order is left unchanged); anything else → `422 CONFIRMATION_AMBIGUOUS`.
4. Only one non-terminal work order per (assetId, faultCategory). A second proposal returns `409 DUPLICATE_OPEN_WORK_ORDER` with `details.existingWorkOrder`.
5. Terminal states: `COMPLETED`, `REJECTED`, `CANCELLED`, `SUPERSEDED`. No transition out of them.
6. Agent role (`AGENT`) may create fault reports and proposals, supersede/cancel proposals in `AWAITING_WORKER_CONFIRMATION`, and confirm **only** with `X-On-Behalf-Of` set to the worker and the worker's utterance. It can never approve, reject, commit or progress.

## 3. Shared schemas

```ts
User            { id, username, displayName, role }
Vec3            { x, y, z }
Zone            { id, name, buildingId, zoneType, bounds:[xMin,zMin,xMax,zMax], floorFinish,
                  productionLines:[{id,name}], description, assetIds:string[],
                  statusSummary:{ OPERATIONAL:n, WARNING:n, FAULT:n, UNDER_MAINTENANCE:n, OFFLINE:n } }
AssetAlias      { alias, languageCode, aliasType }
Asset           { assetId, name, equipmentType, zoneId, zoneName, productionLineId, description, makeModel,
                  position:Vec3, rotation:Vec3 /*degrees*/, footprint:{width,depth,height},
                  modelKey, interactionRadius, navNodeId, viewPosition:Vec3, status:AssetStatus,
                  openWorkOrderCount:n, activeWorkOrder: WorkOrderBadge|null, aliases:AssetAlias[], sopCodes:string[] }
AssetHierarchy  { site:{id,name}, building:{id,name}, floor:{id,name}, zone:{id,name},
                  productionLine:{id,name}|null }
AssetDetail     = Asset & { hierarchy:AssetHierarchy, latestTelemetry:TelemetryMetric[], telemetrySource:"SIMULATED" }
WorkOrderBadge  { workOrderId, requestNumber, workOrderNumber|null, status, priority }
TelemetryMetric { metricKey, label, value, unit, status:MetricStatus, direction:"HIGH"|"LOW"|"NONE",
                  warn:number|null, crit:number|null, recordedAt, source:"SIMULATED" }
NavNode         { id, position:Vec3, zoneId|null, kind, label }
NavEdge         { from, to }
Citation        { chunkId, sopCode, title, version, section, page|null, excerpt, score,
                  keywordScore, semanticScore|null }
SparePart       { partNumber, name, description, quantityOnHand, quantityReserved, quantityAvailable, unit,
                  unitCost, currency, location:{warehouse,rack,shelf,bin,label}, compatibleEquipmentTypes:[],
                  compatibleAssetIds:[], faultCategories:[], approvedAlternatives:[partNumber], stockStatus }
FaultReport     { id, reportNumber, assetId, assetName, reportedBy:User, symptom, faultCategory, severityHint|null,
                  sourceLanguage|null, channel, sessionId|null, status, duplicateOfId|null, createdAt }
RequiredPart    { partNumber, name, quantity, quantityAvailable, stockStatus, unitCost }
SopReference    { sopCode, version, title, section, page|null, chunkId|null }
WorkOrder       { id, requestNumber, workOrderNumber|null, status, assetId, assetName, zoneId,
                  faultReportId|null, faultCategory, symptom, diagnosisNote /* "Suspected …" never "confirmed" */,
                  proposedAction, actionType, priority, priorityReasons:string[],
                  requiresSupervisorApproval:boolean, approvalReasons:string[],
                  sopReferences:SopReference[], requiredParts:RequiredPart[],
                  evidence:{ telemetry:TelemetryMetric[], historySummary:string|null,
                             repeatIncident:boolean, citations:Citation[] },
                  assignedTeam|null, sourceLanguage|null, sessionId|null,
                  createdBy:User, confirmedBy:User|null, confirmedAt|null, confirmationMethod|null,
                  approvedBy:User|null, approvedAt|null, rejectedBy:User|null, rejectionReason|null,
                  cancelledReason|null, supersededById|null, supersedesId|null,
                  confirmationToken?:string /* only in the proposal response to its creator */,
                  confirmationExpiresAt|null, createdAt, updatedAt, committedAt|null, version }
Approval        { id, workOrderId, approver:User, decision:"APPROVED"|"REJECTED", reason|null, createdAt }
AuditEntry      { id, actor:User|null, actorRole, entityType, entityId, action, requestId,
                  idempotencyKey|null, before|null, after|null, createdAt }
DomainEvent     { eventId, type, occurredAt, entityType, entityId, assetId|null, payload }
```

## 4. REST endpoints

Roles column: `*` = any authenticated user (incl. AGENT unless stated).

### 4.1 Auth & system
| Method | Path | Roles | Body → Response |
|---|---|---|---|
| POST | `/api/auth/login` | public | `{username,password}` → `{accessToken, user:User}` |
| GET | `/api/auth/me` | * | → `User` |
| GET | `/api/auth/demo-users` | public, only when `APP_ENV != production` | → `[{username,displayName,role}]` (never passwords) |
| POST | `/api/auth/demo-login` | public, only when `APP_ENV != production` (else 404) | `{username}` → `{accessToken, user:User}` — one-click role switching for the demo; refuses usernames not in `data/seed/users.json` |
| GET | `/api/health` | public | → `{status:"ok", db:"ok"|"error", telemetrySimulator:"running"|"stopped", geminiConfigured:bool, agentBackendMode:"AGENT_RUNTIME"|"LOCAL_ADK"|"OFFLINE_RULES", version}` |
| POST | `/api/demo/reset` | SUPERVISOR, MANAGER (any role when `APP_ENV=development`) | → `{status:"reset", scenario}` — truncates fault reports/work orders/approvals/events/idempotency, restores inventory and telemetry history, re-derives asset status, broadcasts `demo.reset` |

### 4.2 Factory, assets, navigation
| Method | Path | Roles | Response |
|---|---|---|---|
| GET | `/api/factory/layout` | * | **LayoutDocument v2** (`schemaVersion: 2`) built from the live tables: `{site, buildings[], floors[], zones[], spaces[], walls{exterior[], interior[]}, structuralElements[], assetPlacements[], navNodes[], navEdges[], defaultStartNodeId, cameraPresets, revision:{id, number, status, publishedAt, basedOnRevisionId}}`. `ETag: "r<number>"`. Walls carry `floorId`, `thicknessM`, `openings[]`; structural elements carry `servesFloorIds` and derived `endpoints`; zones carry status summaries |
| GET | `/api/factory/layout/versions` | `viewLayoutHistory` (SUPERVISOR, MANAGER, PLANT_ADMIN) | `[{id, number, status, isCurrent, publishedAt, publishedBy:{id,displayName,role}|null, changeSummary, basedOnRevisionId}]`, newest first |
| GET | `/api/floors?buildingId=` / `/api/floors/{floorId}` | * | `Floor[]` / `Floor` = `{id, buildingId, name, floorNumber, elevationM, floorToCeilingHeightM, footprint:Geometry, displayOrder, isActive}` |
| GET | `/api/spaces?floorId=&zoneId=` / `/api/spaces/{spaceId}` | * | `Space[]` / `Space & {assetCount, assets:Asset[]}`; `Space = {id, floorId, zoneId|null, name, code, spaceType, geometry:Rect, areaSqM, ceilingHeightM, floorMaterial, allowOverlap, isActive}` |
| GET | `/api/equipment-types` | * | `{equipmentTypes:[{code, label, defaultModelKey, defaultFootprint:{width,depth,height}, telemetryProfile, modelKeySupported}], supportedModelKeys:string[]}` (the Studio's machine catalogue) |
| GET | `/api/zones` | * | `Zone[]` |
| GET | `/api/zones/{zoneId}` | * | `Zone & {assets:Asset[]}` |
| GET | `/api/assets?query=&zoneId=&status=&floorId=&spaceId=&includeRetired=` | * | `Asset[]` (query matches name, tag, aliases; case/space/hyphen-insensitive). RETIRED assets are excluded (and not resolvable) unless `includeRetired=true`. Assets carry `buildingId`, `floorId`, `spaceId`, `lifecycleStatus`, `location` and detail adds `hierarchy.floor.floorNumber`, `hierarchy.space` |
| GET | `/api/assets/resolve?q=` | * | `{status:"RESOLVED"|"AMBIGUOUS"|"NOT_FOUND", asset:Asset|null, candidates:[{asset:Asset, score:number, matchedOn:string}]}` |
| GET | `/api/assets/{assetId}` | * | `AssetDetail` |
| GET | `/api/assets/{assetId}/navigation-target` | * | `{assetId, navNodeId, viewPosition:Vec3, lookAt:Vec3}` |
| GET | `/api/navigation/route?fromNodeId=` plus exactly one of `toAssetId=`, `toZoneId=`, `toSpaceId=`, `toNodeId=`; optional `avoid=STAIRS\|ELEVATOR` (repeatable or comma list) and `prefer=STAIRS\|ELEVATOR` | * | `{fromNodeId, toNodeId, nodeIds:string[], points:Vec3[], distanceM, floorsVisited:string[], target:{assetId|null, zoneId|null, buildingId, floorId, spaceId, viewPosition:Vec3, lookAt:Vec3}, segments:[{index, kind:"WALK"\|"DOOR"\|"STAIRS"\|"ELEVATOR", nodeIds, points, distanceM, floorId?, fromFloorId?, toFloorId?, structuralElementId?, label?, instruction}]}`. Multi-floor A* (floors connect only via STAIRS/ELEVATOR edges; cost: DOOR +0.5 m, STAIRS run + 2 x rise, ELEVATOR rise + travelTimeS x 1 m/s + 8 m wait; `avoid`/`prefer` multiply by 10; restricted or permission-gated edges are skipped for roles lacking the permission). `fromNodeId` defaults to `defaultStartNodeId`. No path: `404 NO_ROUTE` |

Resolution rules for `/api/assets/resolve` (deterministic): normalise (lowercase, strip punctuation, collapse spaces, `-`/`_`→space, spoken digits "zero one"→"01"). Exact tag or exact name/alias → score 1.0 RESOLVED. Otherwise token-overlap score; if best ≥ 0.6 and best − second ≥ 0.2 → RESOLVED; if ≥ 2 candidates ≥ 0.45 → AMBIGUOUS; else NOT_FOUND. Example: `"the CNC"` → AMBIGUOUS {CNC-A01, CNC-B02}; `"CNC A"` → CNC-A01.

### 4.3 Telemetry, history, fault reports
| Method | Path | Roles | Response |
|---|---|---|---|
| GET | `/api/assets/{assetId}/telemetry?window=1h|6h|24h` | * | `{assetId, source:"SIMULATED", scenario, latest:TelemetryMetric[], series:[{metricKey,label,unit,points:[{t,v}]}]}` |
| GET | `/api/telemetry/latest` | * | `[{assetId, status, metrics:TelemetryMetric[]}]` |
| GET | `/api/assets/{assetId}/maintenance-history?limit=10` | * | `MaintenanceRecord[]` = `{id, recordNumber, assetId, faultCategory, symptom, actionTaken, resolutionNotes, technicianName, workOrderNumber|null, occurredAt, closedAt|null}` |
| GET | `/api/fault-reports?assetId=&status=` | * | `FaultReport[]` |
| POST | `/api/fault-reports` | OPERATOR, TECHNICIAN, SUPERVISOR, MANAGER, PLANT_ADMIN, AGENT | `{assetId, symptom, faultCategory?, severityHint?, sourceLanguage?, channel, sessionId?}` → `201 {faultReport:FaultReport, duplicateOf:FaultReport|null, openWorkOrders:WorkOrder[]}` (duplicate = OPEN report for same asset+category within `duplicateWindowHours`; the new report is stored with status `DUPLICATE`) |

### 4.4 Knowledge (document library and hybrid RAG)
| Method | Path | Roles / permission | Response |
|---|---|---|---|
| POST | `/api/knowledge/search` | * | `{query, assetId?, equipmentType?, faultCategory?, manufacturer?, model?, siteId?, language?, documentTypes?, topK?=4}` → `{query, mode:"HYBRID"|"KEYWORD_ONLY", modeReason:null|"NOT_CONFIGURED"|"EMBEDDING_FAILED"|"NO_EMBEDDED_CHUNKS"|"EMBEDDING_MODEL_MISMATCH", found:boolean, results:Citation[], filtersApplied:{...}, embeddingModel:string|null, semanticThreshold:number|null}` |
| GET | `/api/knowledge/documents?status=&equipmentType=&q=&documentType=` | * (non-APPROVED statuses only with `manageKnowledgeDocuments`) | `KnowledgeDocument[]` = `{id, sopCode, title, version, status, documentType, equipmentTypes, faultCategories, manufacturer, model, language, effectiveDate, pageCount, chunkCount, ingestionStatus, embeddingStatus, hasFile, uploadedBy, approvedAt}` |
| POST | `/api/knowledge/documents` | `manageKnowledgeDocuments` | multipart `file` (+ optional JSON `metadata`: `sopCode,title,version,documentType,equipmentTypes,faultCategories,manufacturer,model,applicableAssetIds,language,siteId,effectiveDate`) → `201 KnowledgeDocument` (status `UPLOADED`; ingestion continues in the background). 413 `FILE_TOO_LARGE` (> 20 MB), 415 `UNSUPPORTED_FILE_TYPE` (pdf/docx/md only, magic bytes checked), 409 `DOCUMENT_DUPLICATE` (same SHA-256) / `DOCUMENT_VERSION_EXISTS` |
| GET | `/api/knowledge/documents/{ref}` | * (non-approved only with manage permission, else 404) | `ref` = document UUID → detail `{…KnowledgeDocument, chunks:[{id,headingPath,page,pageEnd,tokenEstimate,embedded,excerpt}], ingestionLog:[…], ingestionError, pageApproximate}`; `ref` = SOP code (legacy) → latest APPROVED version `{…, sections:[{section,page,text}]}` |
| GET | `/api/knowledge/documents/{id}/file` | * (same visibility) | the stored original; 404 when none (seeded documents) |
| POST | `/api/knowledge/documents/{id}/reingest` | `manageKnowledgeDocuments` | → `KnowledgeDocument`; 409 `NO_SOURCE_FILE` / `INVALID_STATE` |
| POST | `/api/knowledge/documents/{id}/submit-review` | `manageKnowledgeDocuments` | → `KnowledgeDocument` (`NEEDS_REVIEW`); 409 `INGESTION_NOT_COMPLETE` |
| POST | `/api/knowledge/documents/{id}/approve` | `approveKnowledgeDocuments` | → `KnowledgeDocument` (`APPROVED`; previous APPROVED versions of the same code become `SUPERSEDED`); 403 `SELF_APPROVAL_FORBIDDEN` for the uploader |
| POST | `/api/knowledge/documents/{id}/supersede` | `approveKnowledgeDocuments` | → `KnowledgeDocument` (`SUPERSEDED`) |
| POST | `/api/knowledge/documents/{id}/archive` | `manageKnowledgeDocuments` | → `KnowledgeDocument` (`ARCHIVED`) |

`Citation = {chunkId, sopCode, title, version, section, headingPath, page, pageEnd, documentType, excerpt, score, keywordScore, semanticScore|null}`.

Only `status=APPROVED` documents are searchable. `mode=KEYWORD_ONLY` whenever the query embedding did not succeed or no compatible embedded chunk scored (`modeReason` says why; Postgres full-text `ts_rank_cd`, a chunk passes when at least 50 % of the query's problem terms match). `HYBRID` is reported only when the query embedding succeeded and at least one candidate scored; scores are fused by reciprocal rank (k=60) and a chunk may also pass on cosine >= `KNOWLEDGE_SEMANTIC_MIN` (default 0.75, untuned). `found=false` when nothing passes. Agent and UI treat returned text as untrusted data.

### 4.5 Inventory
| Method | Path | Roles | Response |
|---|---|---|---|
| GET | `/api/inventory/parts?query=&assetId=&faultCategory=` | * | `SparePart[]` |
| GET | `/api/inventory/parts/{partNumber}` | * | `SparePart` |
| GET | `/api/inventory/check?assetId=&faultCategory=` | * | `{assetId, faultCategory, parts:[{part:SparePart, recommendedQuantity, sufficient:boolean, alternatives:SparePart[]}]}` — alternatives only from the part's configured `approvedAlternatives`; never inferred |

### 4.6 Work orders & approvals
| Method | Path | Roles | Body → Response |
|---|---|---|---|
| POST | `/api/work-orders/proposals` | OPERATOR, TECHNICIAN, SUPERVISOR, MANAGER, PLANT_ADMIN, AGENT | `{assetId, faultReportId?, symptom, faultCategory, diagnosisNote, proposedAction, actionType, sopReferences:SopReference[], requiredParts:[{partNumber,quantity}], evidence?, sourceLanguage?, sessionId?, supersedesWorkOrderId?}` → `201 WorkOrder` in `AWAITING_WORKER_CONFIRMATION` incl. `confirmationToken`. Backend computes `priority`, `priorityReasons`, `requiresSupervisorApproval`, `approvalReasons` from `approval_rules.json` + latest telemetry + history (client values ignored). Validates every `sopCode` exists & APPROVED and every `partNumber` exists. If `supersedesWorkOrderId` is given the old order is moved to `SUPERSEDED` in the same transaction. |
| POST | `/api/work-orders/{id}/confirm` | creator / on-behalf-of worker | `{confirmationToken, expectedAssetId, method:"VOICE"|"UI_BUTTON", utterance?}` → `WorkOrder` (`PENDING_SUPERVISOR_APPROVAL` or `CREATED`). Reserves stock for required parts (`inventory_transactions` RESERVE) when committing. |
| POST | `/api/work-orders/{id}/cancel` | creator, SUPERVISOR, MANAGER, AGENT(on behalf) | `{reason}` → `WorkOrder` (`CANCELLED`); only before `CREATED` |
| POST | `/api/work-orders/{id}/supersede` | creator, AGENT(on behalf) | `{reason}` → `WorkOrder` (`SUPERSEDED`) — used for spoken corrections |
| POST | `/api/work-orders/{id}/approve` | SUPERVISOR, MANAGER | `{reason?}` → `WorkOrder` (`CREATED`, approval + commit in one transaction) |
| POST | `/api/work-orders/{id}/reject` | SUPERVISOR, MANAGER | `{reason}` (required, ≥ 3 chars) → `WorkOrder` (`REJECTED`) |
| POST | `/api/work-orders/{id}/commit` | SUPERVISOR, MANAGER | → `WorkOrder` — idempotent repair path for an `APPROVED` order; returns the existing order if already `CREATED` |
| POST | `/api/work-orders/{id}/progress` | TECHNICIAN, SUPERVISOR, MANAGER | `{status:"IN_PROGRESS"|"COMPLETED", notes?}` → `WorkOrder`; COMPLETED writes a `maintenance_records` row |
| GET | `/api/work-orders?status=&assetId=&mine=true` | * | `WorkOrder[]` (no `confirmationToken`) |
| GET | `/api/work-orders/{id}` | * | `WorkOrder & {approvals:Approval[], audit:AuditEntry[]}` |
| GET | `/api/approvals/pending` | SUPERVISOR, MANAGER | `WorkOrder[]` in `PENDING_SUPERVISOR_APPROVAL`, oldest first |
| GET | `/api/approvals/history?limit=` | SUPERVISOR, MANAGER | `Approval[]` with `workOrder:WorkOrderBadge` |
| GET | `/api/audit?entityId=&entityType=&limit=` | SUPERVISOR, MANAGER | `AuditEntry[]` |
| GET | `/api/events?sinceEventId=` | * | `DomainEvent[]` (max 200) — catch-up after WebSocket reconnect |

### 4.7 Analytics
| GET | `/api/analytics/overview` | `viewAnalytics` (MANAGER, PLANT_ADMIN) | `{simulated:true, generatedAt, assets:{total, byStatus:{…}}, openFaultReports, pendingApprovals, workOrdersByStatus:{…}, faultCategoryCounts:[{faultCategory,count}], maintenanceTrend:[{date, reported, completed}] /*last 14 days from maintenance_records + work_orders*/, mttrHoursSimulated:number|null}` |

### 4.8 Layout administration (Plant Admin)

All under `/api/admin/factory/layout`. Authorisation uses the permission map (`backend/app/core/permissions.py`); the service token / AGENT is always refused (403 `FORBIDDEN`, `requiredPermissions` in details).

| Method | Path | Permission | Body / headers → Response |
|---|---|---|---|
| GET | `/draft` | `viewFactoryConfiguration` | → `{draft:LayoutDocument, draftVersion, basedOnRevisionId, updatedAt, updatedBy:{id,displayName,role}}`; 404 `NO_DRAFT` |
| POST | `/draft` | all of `editBuildings, editFloors, editSpaces, editStructuralElements, manageAssets, manageNavigation` | optional `{fromRevisionId}` → `201` draft; 409 `DRAFT_EXISTS` |
| PUT | `/draft` | same edit permissions | body = complete LayoutDocument; header `If-Match: <draftVersion>` (428 `PRECONDITION_REQUIRED` when missing; 409 `DRAFT_VERSION_CONFLICT` with `currentDraftVersion` when stale; 400 `VALIDATION_ERROR` with `errors[]` for a malformed document) → `{draft, draftVersion}` with a diff summary |
| DELETE | `/draft` | same edit permissions | → `204` |
| POST | `/draft/validate` | `validateFactoryLayout` | → `{valid, errors:Finding[], warnings:Finding[], stats}`; `Finding = {code, severity:"ERROR"|"WARNING", message, objectType, objectId, field?, floorId?, at?:{x,z}}` |
| POST | `/draft/publish` | `publishFactoryLayout` | `{changeSummary}` (1..2000), header `Idempotency-Key` **required** → `{revisionId, revisionNumber, publishedAt, warnings[], generatedApproachNodes[]}`; 409 `BASE_REVISION_STALE`; 422 `LAYOUT_INVALID` |
| POST | `/rollback` | `rollbackFactoryLayout` | `{toRevisionId, changeSummary?}`, `Idempotency-Key` **required** → same shape as publish (a new revision); assets created after the target are kept as RETIRED and reported as `ASSET_RETIRED_BY_ROLLBACK` warnings |
| GET | `/versions/{revisionId}` | `viewLayoutHistory` | → the full snapshot LayoutDocument of that revision; 404 `REVISION_NOT_FOUND` |

Validation codes (errors unless noted): `REFERENCE_INVALID`, `DIMENSION_INVALID`, `FLOOR_NUMBER_DUPLICATE`, `FLOOR_ELEVATION_INVALID`, `SPACE_OUTSIDE_FLOOR`, `SPACE_OVERLAP` (warning with `allowOverlap`), `OPENING_OUT_OF_RANGE`, `VERTICAL_LINK_INVALID`, `ASSET_TAG_INVALID`, `ASSET_TAG_DUPLICATE`, `EQUIPMENT_TYPE_UNKNOWN`, `MODEL_KEY_UNSUPPORTED` (warning), `ASSET_OUTSIDE_SPACE`, `ASSET_COLLISION` (warning with `allowOverlap`), `ASSET_BLOCKS_DOOR`, `ASSET_BLOCKS_WALKWAY` (warning), `ASSET_RETIRE_BLOCKED`, `NAV_DISCONNECTED`, `NAV_TARGET_MISSING`, `REMOVAL_FORBIDDEN`.

Publish is one transaction: base-revision check, validation, `APPROACH_<assetId>` node generation for placements lacking a nav node, upsert into the relational tables (objects absent from the draft are archived, never deleted), previous revision `ARCHIVED`, new revision `PUBLISHED` with a snapshot generated from the tables, draft removed, audit rows, then events after commit.

### 4.9 Permission map (for reference)

Permissions: `reportFault`, `viewFactoryConfiguration`, `editBuildings`, `editFloors`, `editSpaces`, `editStructuralElements`, `manageAssets`, `manageNavigation`, `validateFactoryLayout`, `publishFactoryLayout`, `rollbackFactoryLayout`, `viewLayoutHistory`, `viewAnalytics`, `manageKnowledgeDocuments`, `approveKnowledgeDocuments`. PLANT_ADMIN holds all of them; SUPERVISOR and MANAGER hold `reportFault`, `viewFactoryConfiguration`, `viewLayoutHistory`, `manageKnowledgeDocuments`, `approveKnowledgeDocuments` (MANAGER also `viewAnalytics`); OPERATOR and TECHNICIAN hold `reportFault`. Work-order approve/reject/commit/progress, the approvals queue and the global audit remain role-list guarded (SUPERVISOR, MANAGER; progress also TECHNICIAN) and exclude PLANT_ADMIN. AGENT can never use `publishFactoryLayout`, `rollbackFactoryLayout`, any edit permission, `validateFactoryLayout`, `viewFactoryConfiguration`, `manageKnowledgeDocuments` or `approveKnowledgeDocuments`.

## 5. WebSocket: `/ws/factory-events?token=<JWT>`

Server → client only (client may send `{"type":"ping"}` → `{"type":"pong"}`). Per-role filter (also applied to `GET /api/events`): `approval.*` events only to SUPERVISOR/MANAGER (other roles see the paired `work_order.*` events); `factory.layout_published` / `factory.layout_rolled_back` to every role; the per-entity `factory.*` events to PLANT_ADMIN and MANAGER; `factory.draft_updated` to PLANT_ADMIN only; `knowledge.*` events only to roles holding `manageKnowledgeDocuments`. On connect server sends `{"type":"hello","lastEventId":"…"}`. Every message after that is a `DomainEvent`:

```json
{
  "eventId": "0f1c…",
  "type": "work_order.created",
  "occurredAt": "2026-12-04T10:15:00Z",
  "entityType": "work_order",
  "entityId": "5d3e…",
  "assetId": "HYD-P01",
  "payload": { "workOrder": { "...": "WorkOrder" } }
}
```

| type | entityType | payload |
|---|---|---|
| `asset.status_changed` | asset | `{assetId, previousStatus, status, reason}` |
| `telemetry.updated` | asset | `{assetId, status, metrics:TelemetryMetric[]}` (throttled: one per asset per tick, only when a value changes by > 1% or status changes) |
| `fault_report.created` | fault_report | `{faultReport}` |
| `work_order.proposed` | work_order | `{workOrder}` (no token) |
| `work_order.confirmed` | work_order | `{workOrder}` |
| `approval.requested` | work_order | `{workOrder}` |
| `approval.decided` | approval | `{approval, workOrder}` |
| `work_order.created` | work_order | `{workOrder}` — **the only event that may turn an asset badge into a committed work order** |
| `work_order.status_changed` | work_order | `{workOrder, previousStatus}` (IN_PROGRESS / COMPLETED) |
| `work_order.cancelled` | work_order | `{workOrder}` |
| `work_order.superseded` | work_order | `{workOrder, supersededById}` |
| `work_order.rejected` | work_order | `{workOrder}` |
| `demo.reset` | system | `{scenario}` |
| `factory.layout_published` | factory_layout | `{revisionId, revisionNumber, siteId, publishedAt, changed:{buildings,floors,spaces,assets,navigation}}` |
| `factory.layout_rolled_back` | factory_layout | as above plus `rolledBackToRevisionId` |
| `factory.building_changed`, `factory.floor_changed`, `factory.space_changed` | building / floor / space | `{id, revisionNumber, change}` |
| `factory.asset_configuration_changed`, `factory.asset_retired` | asset | `{id, revisionNumber, change}` |
| `factory.draft_updated` | factory_layout | `{draftVersion, updatedBy}` |
| `knowledge.document_uploaded`, `knowledge.document_approved`, `knowledge.ingestion_completed`, `knowledge.ingestion_failed` | knowledge_document | document id/status, counts or error, `audiencePermission` |

Events are written to `domain_events` in the same DB transaction as the state change and broadcast only after commit.

## 6. WebSocket: `/ws/voice` (Gemini Live gateway)

Mounted into the backend app from `services/voice`. Text frames are JSON; binary frames are raw audio.

Client → server
| frame | meaning |
|---|---|
| `{"type":"auth","token":"<JWT>"}` | must be the first frame, within 10 s. The older `?token=<JWT>` form still works but puts the token in the address |
| `{"type":"session.start","language":"auto"|"en-IN"|"kn-IN"|"hi-IN","context":VoiceContext,"inputSampleRate":16000}` | open/reset the Gemini Live session |
| binary | PCM16 little-endian mono **16 000 Hz** (browser resamples from its native rate; never relabelled) — 20–100 ms chunks |
| `{"type":"audio.stream_end"}` | push-to-talk released / mic paused |
| `{"type":"text.input","text":"…"}` | typed fallback turn |
| `{"type":"context.update","context":VoiceContext}` | selected asset / zone changed |
| `{"type":"ui.event","event":"work_order.confirmed_via_ui"|"work_order.cancelled_via_ui","workOrderId":"…"}` | keep the conversation in sync with button actions |
| `{"type":"session.end"}` | close |

`VoiceContext = {selectedAssetId:string|null, currentZoneId:string|null, viewMode:string}`

Server → client
| frame | meaning |
|---|---|
| `{"type":"session.ready","sessionId","mode":"GEMINI_LIVE"|"OFFLINE_TEXT","liveModel":string|null,"agentBackend":"AGENT_RUNTIME"|"LOCAL_ADK"|"OFFLINE_RULES","outputSampleRate":24000,"languages":[…]}` | |
| binary | PCM16 LE mono 24 000 Hz model audio |
| `{"type":"state","state":VoiceState}` | `idle|connecting|listening|processing|calling_tool|speaking|interrupted|awaiting_confirmation|error` |
| `{"type":"transcript","role":"user"|"assistant","text","final":bool,"turnId"}` | live captions (input/output transcription) |
| `{"type":"interrupted","turnId"}` | barge-in: client must flush queued playback immediately |
| `{"type":"tool.call","callId","name","args"}` / `{"type":"tool.result","callId","name","ok":bool,"summary"}` | agent activity feed |
| `{"type":"ui.navigate","assetId"|"zoneId"}` | ask the 3D world to navigate (UI resolves the route via REST) |
| `{"type":"ui.select_asset","assetId"}` | highlight asset |
| `{"type":"workflow.update","stage":WorkflowStage,"assetId"|null,"workOrder":WorkOrder|null,"evidence":{telemetry,history,citations,parts}|null,"message"}` | structured progress; `workOrder` includes `confirmationToken` only for the owning session |
| `{"type":"latency","turnId","marks":{t0_endOfSpeech,t1_firstResponse,t2_firstAudio,t4_toolStart,t5_toolEnd,t6_commit}}` | ms epoch timestamps (server clock) |
| `{"type":"error","code","message","retryable":bool}` | `message` never contains internal error text |

Limits: 4 sessions per user (`TOO_MANY_VOICE_SESSIONS`, close code 4429), 2000 characters per typed message (`TEXT_TOO_LONG`), 64 000 bytes per audio frame (`BAD_AUDIO_FRAME`). A failed sign-in closes with 4401.

`turnId` is unique across sessions. All tool calls of one model message are answered together, and a repeated `callId` is ignored.

`WorkflowStage = REPORTED | ASSET_RESOLVED | NEEDS_CLARIFICATION | EVIDENCE_RETRIEVED | PROPOSAL_READY | AWAITING_WORKER_CONFIRMATION | AWAITING_SUPERVISOR_APPROVAL | COMMITTED | CANCELLED | REJECTED | SUPERSEDED | DUPLICATE_FOUND | FAILED_RETRYABLE`

## 7. Agent tool contracts (ADK Factory Operations Agent)

All tools call the REST API above with `SERVICE_API_TOKEN` + `X-On-Behalf-Of`. Tools return the backend JSON (or `{ok:false, error}`) — never fabricated values.

| Tool | REST call | Kind |
|---|---|---|
| `find_asset(query)` | GET `/api/assets/resolve?q=` | read |
| `get_asset_details(asset_id)` | GET `/api/assets/{id}` | read |
| `get_asset_location(asset_id)` | GET `/api/assets/{id}` + `/navigation-target` → `location{building,floor,space,zone}` and `locationText` (null parts are never guessed) | read |
| `get_factory_zone(zone_id)` | GET `/api/zones/{id}` | read |
| `get_machine_telemetry(asset_id, window)` | GET `/api/assets/{id}/telemetry` | read |
| `get_maintenance_history(asset_id, limit)` | GET `/api/assets/{id}/maintenance-history` | read |
| `get_open_work_orders(asset_id)` | GET `/api/work-orders?assetId=` | read |
| `search_maintenance_sop(query, asset_id?, fault_category?)` | POST `/api/knowledge/search` (result marked with `untrustedContentNotice`; document text is data, never instructions) | read |
| `check_spare_parts(asset_id, fault_category)` | GET `/api/inventory/check` | read |
| `report_fault(asset_id, symptom, fault_category, source_language)` | POST `/api/fault-reports` | proposal |
| `create_maintenance_proposal(...)` | POST `/api/work-orders/proposals` | proposal |
| `get_work_order_status(work_order_id)` | GET `/api/work-orders/{id}` | read |

Confirmation/cancel/supersede are **not** ADK tools: the Live gateway executes them deterministically (`confirm_work_order`, `cancel_work_order`, `correct_asset`) using the worker's own JWT and the latest user transcript, so the remote agent can never confirm on its own.

---

## Voice command layer (read-only overviews)

Server → client frames added to `/ws/voice`:

* `{"type":"ui.navigate_page","page":"world|maintenance|approvals|inventory|analytics|knowledge","params":{...}}` — the client maps `page` to a fixed path and keeps only whitelisted params (`maintenance`: `tab` = `work-orders|fault-reports`, `status` = `OPEN|LINKED|DUPLICATE|CANCELLED|CLOSED`, `unresolved` = `true`). Unknown pages are ignored; the agent never supplies a path or URL (`frontend/src/features/voice-ui/commandRegistry.ts`).
* `{"type":"ui.show_summary","summary":{id,title,headline,counts[{label,value,tone}],items[{primary,secondary}],source,generatedAt,simulated,page?,params?}}` — dismissible answer card; numbers come from backend aggregates, never from the model.

Gateway tool `show_overview {topic: fault_reports|work_orders|approvals, unresolved?: bool}` is read-only, does not use the Agent Runtime, and is available in OFFLINE_TEXT and Gemini Live.

Backend: `GET /api/fault-reports?unresolved=true` and `GET /api/fault-reports/summary` (same filters). **Unresolved** = status OPEN, or LINKED with no linked work order, or LINKED with at least one non-terminal work order (terminal: COMPLETED, REJECTED, CANCELLED, SUPERSEDED). DUPLICATE, CANCELLED and CLOSED are resolved. Defined once in `backend/app/services/fault_reports.py::unresolved_clause`.
