"""Pydantic wire schemas (camelCase on the wire, snake_case in Python). Mirrors
frontend/src/types/contracts.ts and docs/API_CONTRACTS.md §3."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, StringConstraints
from pydantic.alias_generators import to_camel

from app.core.enums import (
    ActionType,
    AssetStatus,
    Channel,
    EquipmentType,
    FaultCategory,
    MetricStatus,
    Priority,
    Role,
    WorkOrderStatus,
)
from app.core.timeutil import iso_z

UtcDT = Annotated[datetime, PlainSerializer(iso_z, return_type=str)]
NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    def dump(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, mode="json")


class RequestModel(CamelModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")


# ───────────── shared shapes ─────────────
class UserOut(CamelModel):
    id: str
    username: str
    display_name: str
    role: Role


class Vec3(CamelModel):
    x: float
    y: float
    z: float


class StatusSummary(BaseModel):
    OPERATIONAL: int = 0
    WARNING: int = 0
    FAULT: int = 0
    UNDER_MAINTENANCE: int = 0
    OFFLINE: int = 0


class IdName(CamelModel):
    id: str
    name: str


class ZoneOut(CamelModel):
    id: str
    name: str
    building_id: str
    zone_type: str
    bounds: list[float]
    floor_finish: Optional[str]
    production_lines: list[IdName]
    description: Optional[str]
    asset_ids: list[str]
    status_summary: StatusSummary


class AssetAliasOut(CamelModel):
    alias: str
    language_code: Optional[str]
    alias_type: str


class WorkOrderBadge(CamelModel):
    work_order_id: str
    request_number: str
    work_order_number: Optional[str]
    status: WorkOrderStatus
    priority: Priority


class Footprint(CamelModel):
    width: float
    depth: float
    height: float


class AssetLocation(CamelModel):
    building_id: Optional[str]
    building_name: Optional[str]
    floor_id: Optional[str]
    floor_name: Optional[str]
    floor_number: Optional[int]
    space_id: Optional[str]
    space_name: Optional[str]
    zone_id: str
    zone_name: str


class AssetOut(CamelModel):
    asset_id: str
    name: str
    equipment_type: str  # catalogue code (equipment_types table)
    zone_id: str
    zone_name: str
    production_line_id: Optional[str]
    description: Optional[str]
    make_model: Optional[str]
    position: Vec3
    rotation: Vec3
    footprint: Footprint
    model_key: str
    interaction_radius: float
    nav_node_id: str
    view_position: Vec3
    status: AssetStatus
    open_work_order_count: int
    active_work_order: Optional[WorkOrderBadge]
    aliases: list[AssetAliasOut]
    sop_codes: list[str]
    building_id: Optional[str] = None
    floor_id: Optional[str] = None
    space_id: Optional[str] = None
    lifecycle_status: str = "ACTIVE"
    location: Optional[AssetLocation] = None


class AssetHierarchy(CamelModel):
    site: IdName
    building: IdName
    floor: IdName
    zone: IdName
    production_line: Optional[IdName]


class TelemetryMetricOut(CamelModel):
    metric_key: str
    label: str
    value: float
    unit: str
    status: MetricStatus
    direction: Literal["HIGH", "LOW", "NONE"]
    warn: Optional[float]
    crit: Optional[float]
    recorded_at: UtcDT
    source: Literal["SIMULATED"] = "SIMULATED"


class AssetDetailOut(AssetOut):
    hierarchy: AssetHierarchy
    latest_telemetry: list[TelemetryMetricOut]
    telemetry_source: Literal["SIMULATED"] = "SIMULATED"


class NavNodeOut(CamelModel):
    id: str
    position: Vec3
    zone_id: Optional[str]
    kind: str
    label: str


class NavEdgeOut(CamelModel):
    from_: str = Field(serialization_alias="from", validation_alias="from")
    to: str


class CitationOut(CamelModel):
    chunk_id: str
    sop_code: str
    title: str
    version: str
    section: str
    page: Optional[int]
    excerpt: str
    score: float
    keyword_score: float
    semantic_score: Optional[float]


class SopReferenceIO(CamelModel):
    sop_code: NonEmpty
    version: Optional[str] = None
    title: Optional[str] = None
    section: Optional[str] = None
    page: Optional[int] = None
    chunk_id: Optional[str] = None


class PartLocation(CamelModel):
    warehouse: str
    rack: str
    shelf: str
    bin: str
    label: str


class SparePartOut(CamelModel):
    part_number: str
    name: str
    description: Optional[str]
    quantity_on_hand: int
    quantity_reserved: int
    quantity_available: int
    unit: str
    unit_cost: float
    currency: str
    location: PartLocation
    compatible_equipment_types: list[str]
    compatible_asset_ids: list[str]
    fault_categories: list[str]
    approved_alternatives: list[str]
    stock_status: Literal["IN_STOCK", "LOW", "OUT_OF_STOCK"]


class FaultReportOut(CamelModel):
    id: str
    report_number: str
    asset_id: str
    asset_name: str
    reported_by: UserOut
    symptom: str
    fault_category: FaultCategory
    severity_hint: Optional[str]
    source_language: Optional[str]
    channel: Channel
    session_id: Optional[str]
    status: str
    duplicate_of_id: Optional[str]
    created_at: UtcDT


class RequiredPartOut(CamelModel):
    part_number: str
    name: str
    quantity: int
    quantity_available: int
    stock_status: Literal["IN_STOCK", "LOW", "OUT_OF_STOCK"]
    unit_cost: float


class EvidenceOut(CamelModel):
    telemetry: list[TelemetryMetricOut] = []
    history_summary: Optional[str] = None
    repeat_incident: bool = False
    citations: list[CitationOut] = []


class WorkOrderOut(CamelModel):
    id: str
    request_number: str
    work_order_number: Optional[str]
    status: WorkOrderStatus
    asset_id: str
    asset_name: str
    zone_id: str
    fault_report_id: Optional[str]
    fault_category: FaultCategory
    symptom: str
    diagnosis_note: str
    proposed_action: str
    action_type: ActionType
    priority: Priority
    priority_reasons: list[str]
    requires_supervisor_approval: bool
    approval_reasons: list[str]
    sop_references: list[SopReferenceIO]
    required_parts: list[RequiredPartOut]
    evidence: EvidenceOut
    assigned_team: Optional[str]
    source_language: Optional[str]
    session_id: Optional[str]
    created_by: UserOut
    confirmed_by: Optional[UserOut]
    confirmed_at: Optional[UtcDT]
    confirmation_method: Optional[Literal["VOICE", "UI_BUTTON"]]
    approved_by: Optional[UserOut]
    approved_at: Optional[UtcDT]
    rejected_by: Optional[UserOut]
    rejection_reason: Optional[str]
    cancelled_reason: Optional[str]
    superseded_by_id: Optional[str]
    supersedes_id: Optional[str]
    confirmation_token: Optional[str] = None
    confirmation_expires_at: Optional[UtcDT]
    created_at: UtcDT
    updated_at: UtcDT
    committed_at: Optional[UtcDT]
    version: int


class ApprovalOut(CamelModel):
    id: str
    work_order_id: str
    approver: UserOut
    decision: Literal["APPROVED", "REJECTED"]
    reason: Optional[str]
    created_at: UtcDT
    work_order: Optional[WorkOrderBadge] = None


class AuditEntryOut(CamelModel):
    id: str
    actor: Optional[UserOut]
    actor_role: Optional[str]
    entity_type: str
    entity_id: str
    action: str
    request_id: Optional[str]
    idempotency_key: Optional[str]
    before: Optional[dict[str, Any]]
    after: Optional[dict[str, Any]]
    created_at: UtcDT


class MaintenanceRecordOut(CamelModel):
    id: str
    record_number: str
    asset_id: str
    fault_category: FaultCategory
    symptom: str
    action_taken: str
    resolution_notes: str
    technician_name: str
    work_order_number: Optional[str]
    occurred_at: UtcDT
    closed_at: Optional[UtcDT]


# ───────────── request bodies ─────────────
class LoginIn(RequestModel):
    username: NonEmpty
    password: str


class DemoLoginIn(RequestModel):
    username: NonEmpty


class FaultReportIn(RequestModel):
    asset_id: NonEmpty
    symptom: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=2000)]
    fault_category: Optional[FaultCategory] = None
    severity_hint: Optional[str] = None
    source_language: Optional[str] = None
    channel: Channel
    session_id: Optional[str] = None


class KnowledgeSearchIn(RequestModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    asset_id: Optional[str] = None
    equipment_type: Optional[EquipmentType] = None
    fault_category: Optional[FaultCategory] = None
    top_k: int = Field(default=4, ge=1, le=20)


class RequiredPartIn(RequestModel):
    part_number: NonEmpty
    quantity: int = Field(ge=1, le=100)


class EvidenceIn(RequestModel):
    telemetry: Optional[list[dict[str, Any]]] = None
    history_summary: Optional[str] = None
    repeat_incident: Optional[bool] = None
    citations: Optional[list[dict[str, Any]]] = None


class ProposalIn(RequestModel):
    asset_id: NonEmpty
    fault_report_id: Optional[str] = None
    symptom: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=2000)]
    fault_category: FaultCategory
    diagnosis_note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=4000)]
    proposed_action: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=4000)]
    action_type: ActionType
    sop_references: list[SopReferenceIO] = []
    required_parts: list[RequiredPartIn] = []
    evidence: Optional[EvidenceIn] = None
    source_language: Optional[str] = None
    session_id: Optional[str] = None
    supersedes_work_order_id: Optional[str] = None
    # Client-supplied priority/approval fields are ignored by design (backend computes them).
    priority: Optional[Any] = None
    requires_supervisor_approval: Optional[Any] = None


class ConfirmIn(RequestModel):
    confirmation_token: NonEmpty
    expected_asset_id: NonEmpty
    method: Literal["VOICE", "UI_BUTTON"]
    utterance: Optional[str] = None


class ReasonIn(RequestModel):
    reason: Optional[str] = None


class RequiredReasonIn(RequestModel):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=2000)]


class ProgressIn(RequestModel):
    status: Literal["IN_PROGRESS", "COMPLETED"]
    notes: Optional[str] = None


class VoiceSessionIn(RequestModel):
    user_id: Optional[str] = None
    mode: NonEmpty
    agent_backend: Optional[str] = None
    language: Optional[str] = None
    started_at: Optional[datetime] = None
    metrics: dict[str, Any] = {}


class VoiceSessionPatch(RequestModel):
    mode: Optional[str] = None
    agent_backend: Optional[str] = None
    language: Optional[str] = None
    ended_at: Optional[datetime] = None
    ended: Optional[bool] = None
    metrics: Optional[dict[str, Any]] = None
