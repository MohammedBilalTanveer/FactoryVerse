/** Contract-shaped fixtures for unit tests (values are test data, not seed data). */
import type { Asset, Citation, DomainEvent, RequiredPart, TelemetryMetric, User, WorkOrder } from '@/types/contracts';

export const operator: User = { id: 'u-op', username: 'operator.test', displayName: 'Test Operator', role: 'OPERATOR' };
export const supervisor: User = { id: 'u-sup', username: 'supervisor.test', displayName: 'Test Supervisor', role: 'SUPERVISOR' };

export function makeAsset(overrides: Partial<Asset> = {}): Asset {
  return {
    assetId: 'CNC-A01',
    name: 'CNC Milling Centre A',
    equipmentType: 'CNC_MILLING',
    zoneId: 'MACHINING_HALL',
    zoneName: 'Machining Hall',
    productionLineId: null,
    description: 'Vertical machining centre',
    makeModel: 'Test VMC',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    footprint: { width: 3, depth: 3, height: 3 },
    modelKey: 'cnc',
    interactionRadius: 3,
    navNodeId: 'APP_CNC_A01',
    viewPosition: { x: 0, y: 1.6, z: 4 },
    status: 'WARNING',
    openWorkOrderCount: 0,
    activeWorkOrder: null,
    aliases: [{ alias: 'milling machine', languageCode: 'en', aliasType: 'COMMON' }],
    sopCodes: ['SOP-CNC-014'],
    ...overrides,
  };
}

export const metric: TelemetryMetric = {
  metricKey: 'spindle_vibration',
  label: 'Spindle vibration',
  value: 6.2,
  unit: 'mm/s',
  status: 'WARNING',
  direction: 'HIGH',
  warn: 4.5,
  crit: 7.1,
  recordedAt: '2026-12-04T10:00:00Z',
  source: 'SIMULATED',
};

export const citation: Citation = {
  chunkId: 'chunk-1',
  sopCode: 'SOP-CNC-014',
  title: 'CNC Spindle Vibration Inspection',
  version: '3.2',
  section: '4. Vibration measurement',
  page: 3,
  excerpt: 'Measure spindle vibration at the bearing housing.',
  score: 0.9,
  keywordScore: 0.8,
  semanticScore: null,
};

export const outOfStockPart: RequiredPart = {
  partNumber: 'PRT-CNC-BRG-01',
  name: 'Spindle bearing set',
  quantity: 1,
  quantityAvailable: 0,
  stockStatus: 'OUT_OF_STOCK',
  unitCost: 100,
};

export function makeWorkOrder(overrides: Partial<WorkOrder> = {}): WorkOrder {
  return {
    id: 'wo-1',
    requestNumber: 'MR-000001',
    workOrderNumber: null,
    status: 'AWAITING_WORKER_CONFIRMATION',
    assetId: 'CNC-A01',
    assetName: 'CNC Milling Centre A',
    zoneId: 'MACHINING_HALL',
    faultReportId: 'fr-1',
    faultCategory: 'VIBRATION',
    symptom: 'Spindle vibrating heavily',
    diagnosisNote: 'Suspected spindle bearing wear',
    proposedAction: 'Inspect spindle bearings per SOP-CNC-014',
    actionType: 'INSPECTION',
    priority: 'HIGH',
    priorityReasons: ['Vibration above warning threshold'],
    requiresSupervisorApproval: true,
    approvalReasons: ['HIGH priority requires supervisor approval'],
    sopReferences: [{ sopCode: 'SOP-CNC-014', version: '3.2', title: 'CNC Spindle Vibration Inspection', section: '4. Vibration measurement', page: 3, chunkId: 'chunk-1' }],
    requiredParts: [outOfStockPart],
    evidence: { telemetry: [metric], historySummary: 'Bearing replaced 40 days ago', repeatIncident: true, citations: [citation] },
    assignedTeam: null,
    sourceLanguage: 'en-IN',
    sessionId: 'sess-1',
    createdBy: operator,
    confirmedBy: null,
    confirmedAt: null,
    confirmationMethod: null,
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectionReason: null,
    cancelledReason: null,
    supersededById: null,
    supersedesId: null,
    confirmationExpiresAt: '2099-01-01T00:00:00Z',
    createdAt: '2026-12-04T10:00:00Z',
    updatedAt: '2026-12-04T10:00:00Z',
    committedAt: null,
    version: 1,
    ...overrides,
  };
}

let seq = 0;
export function makeEvent<P>(type: DomainEvent['type'], payload: P, extra: Partial<DomainEvent> = {}): DomainEvent<P> {
  seq += 1;
  return {
    eventId: `evt-${seq}`,
    type,
    occurredAt: '2026-12-04T10:05:00Z',
    entityType: 'work_order',
    entityId: 'wo-1',
    assetId: 'CNC-A01',
    payload,
    ...extra,
  } as DomainEvent<P>;
}

/** Minimal fetch Response builder. */
export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}
