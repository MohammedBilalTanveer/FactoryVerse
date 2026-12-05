"""Structured request/result types shared by every agent backend.

``WorkflowResult`` is what the voice gateway consumes, whichever backend ran
(Agent Runtime, local ADK or offline rules). Authoritative fields
(workOrderId, requestNumber, confirmationToken, requiresSupervisorApproval,
priority) are always copied from backend tool responses, never from model text.
"""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

WorkflowStage = Literal[
    "REPORTED",
    "ASSET_RESOLVED",
    "NEEDS_CLARIFICATION",
    "EVIDENCE_RETRIEVED",
    "PROPOSAL_READY",
    "AWAITING_WORKER_CONFIRMATION",
    "AWAITING_SUPERVISOR_APPROVAL",
    "COMMITTED",
    "CANCELLED",
    "REJECTED",
    "SUPERSEDED",
    "DUPLICATE_FOUND",
    "FAILED_RETRYABLE",
]


class _Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    def wire(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, mode="json")


class ClarificationCandidate(_Camel):
    asset_id: str
    name: str
    score: Optional[float] = None
    matched_on: Optional[str] = None


class WorkflowRequest(_Camel):
    """Input to one workflow run (a fault report turn)."""

    request_text: str
    asset_hint: Optional[str] = None
    source_language: Optional[str] = None
    selected_asset_id: Optional[str] = None
    current_zone_id: Optional[str] = None
    session_id: Optional[str] = None
    correction_of_work_order_id: Optional[str] = None
    correlation_id: Optional[str] = None


class WorkflowResult(_Camel):
    stage: WorkflowStage
    asset_id: Optional[str] = None
    asset_name: Optional[str] = None
    fault_category: Optional[str] = None
    clarification_candidates: list[ClarificationCandidate] = Field(default_factory=list)
    evidence_summary: str = ""
    evidence: Optional[dict[str, Any]] = None  # {telemetry, history, citations, parts}
    fault_report_id: Optional[str] = None
    work_order_id: Optional[str] = None
    request_number: Optional[str] = None
    confirmation_token: Optional[str] = None
    readback_text: str = ""
    requires_supervisor_approval: Optional[bool] = None
    priority: Optional[str] = None
    work_order: Optional[dict[str, Any]] = None  # backend WorkOrder JSON verbatim
    duplicate_of: Optional[dict[str, Any]] = None
    error: Optional[dict[str, Any]] = None  # backend error object verbatim
    agent_backend: Optional[str] = None
    invocation_id: Optional[str] = None
    tool_trace: list[dict[str, Any]] = Field(default_factory=list)
    duration_ms: Optional[float] = None


class AgentFinalOutput(BaseModel):
    """Schema the LLM agent must return as its final answer (ADK output_schema).

    The invoker overrides workOrderId / requestNumber / confirmationToken /
    requiresSupervisorApproval with values taken from the backend tool
    responses, so a model can never fabricate them.
    """

    stage: WorkflowStage
    assetId: Optional[str] = None
    clarificationCandidates: list[str] = Field(
        default_factory=list, description="Asset tags to ask the worker to choose between."
    )
    evidenceSummary: str = ""
    workOrderId: Optional[str] = None
    requestNumber: Optional[str] = None
    confirmationToken: Optional[str] = None
    readbackText: str = Field(
        "", description="Short spoken read-back. Must ask the worker to confirm; never claims success."
    )
    requiresSupervisorApproval: Optional[bool] = None
