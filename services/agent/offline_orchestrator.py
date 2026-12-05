"""Deterministic Factory Operations workflow without an LLM (agentBackend OFFLINE_RULES).

Runs the same tool sequence the ADK agent is instructed to run:
resolve → telemetry → history → SOP search → inventory → fault report → proposal,
and returns the same ``WorkflowResult``. Every value in the result and the
read-back comes from backend responses; when the backend has no answer
(no SOP found, part out of stock, API error) the result says so.
"""
from __future__ import annotations

import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Optional, Protocol

from .classifier import classify_fault, detect_language, extract_asset_phrase
from .schemas import ClarificationCandidate, WorkflowRequest, WorkflowResult
from .tools import BackendClient, is_error

TERMINAL_WO = {"COMPLETED", "REJECTED", "CANCELLED", "SUPERSEDED"}

DEFAULT_ACTION = {
    "VIBRATION": "INSPECTION",
    "NOISE": "INSPECTION",
    "OVERHEATING": "INSPECTION",
    "PRESSURE": "INSPECTION",
    "LEAK": "REPAIR",
    "STOPPAGE": "INSPECTION",
    "ELECTRICAL": "INSPECTION",
    "QUALITY_DEFECT": "CALIBRATION",
    "OTHER": "INSPECTION",
}

SUSPECTED_CAUSE = {
    "VIBRATION": "mechanical wear, imbalance or looseness in the rotating assembly",
    "NOISE": "a worn or loose component, or cavitation in a pump",
    "OVERHEATING": "a cooling or lubrication problem",
    "PRESSURE": "a valve, seal or regulator fault",
    "LEAK": "a failed seal, fitting or hose",
    "STOPPAGE": "a drive fault, jam or interlock trip",
    "ELECTRICAL": "an electrical supply or control fault",
    "QUALITY_DEFECT": "calibration drift or tooling wear",
    "OTHER": "an unspecified fault",
}


class WorkflowObserver(Protocol):
    async def on_tool_start(self, name: str, args: dict[str, Any]) -> str: ...
    async def on_tool_end(self, call_id: str, name: str, ok: bool, summary: str) -> None: ...
    async def on_stage(self, stage: str, asset_id: Optional[str], message: str, evidence: Optional[dict]) -> None: ...


class _NullObserver:
    async def on_tool_start(self, name: str, args: dict[str, Any]) -> str:
        return str(uuid.uuid4())

    async def on_tool_end(self, call_id: str, name: str, ok: bool, summary: str) -> None:
        return None

    async def on_stage(self, stage, asset_id, message, evidence) -> None:
        return None


def _summ(result: Any) -> str:
    if is_error(result):
        e = result["error"]
        return f"error {e.get('code')}: {e.get('message')}"
    if isinstance(result, list):
        return f"{len(result)} item(s)"
    if isinstance(result, dict):
        for key in ("status", "found", "requestNumber"):
            if key in result:
                return f"{key}={result[key]}"
    return "ok"


async def _tool(obs: WorkflowObserver, trace: list, name: str, fn: Callable[..., Awaitable[Any]], **args) -> Any:
    call_id = await obs.on_tool_start(name, args)
    t = time.perf_counter()
    result = await fn(**args)
    ok = not is_error(result)
    summary = _summ(result)
    trace.append({"tool": name, "args": args, "ok": ok, "summary": summary, "ms": round((time.perf_counter() - t) * 1000, 1)})
    await obs.on_tool_end(call_id, name, ok, summary)
    return result


def _parse_ts(value: Any) -> Optional[datetime]:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


_GENERIC_SECTIONS = re.compile(r"scope|purpose|introduction|references|definitions|revision|safety notice", re.I)


def _primary_citation(citations: list[dict]) -> Optional[dict]:
    """Best actionable citation: not the generic LOTO SOP, not a scope/purpose section."""
    specific = [c for c in citations if c.get("sopCode") != "SOP-GEN-001"] or list(citations)
    for c in specific:
        if not _GENERIC_SECTIONS.search(str(c.get("section") or "")):
            return c
    return specific[0] if specific else None


def _sop_references(citations: list[dict]) -> list[dict]:
    refs: list[dict] = []
    seen: set[tuple] = set()
    for c in citations:
        key = (c.get("sopCode"), c.get("version"), c.get("section"))
        if key in seen:
            continue
        seen.add(key)
        refs.append(
            {
                "sopCode": c.get("sopCode"),
                "version": c.get("version"),
                "title": c.get("title"),
                "section": c.get("section"),
                "headingPath": c.get("headingPath"),
                "page": c.get("page"),
                "pageEnd": c.get("pageEnd"),
                "chunkId": c.get("chunkId"),
            }
        )
    return refs


def _metric_phrase(m: dict) -> str:
    return f"{m.get('label') or m.get('metricKey')} {m.get('value')} {m.get('unit') or ''}".strip() + f" ({m.get('status')})"


def _select_parts(
    category: str, abnormal: list[dict], primary: Optional[dict], inventory: Any
) -> tuple[str, list[dict], list[dict], str]:
    """Return (actionType, requiredParts for the proposal, part details for read-back, note)."""
    action = DEFAULT_ACTION.get(category, "INSPECTION")
    if is_error(inventory) or not isinstance(inventory, dict):
        return action, [], [], "Spare-part availability could not be checked."
    lines = inventory.get("parts") or []
    excerpt = (primary or {}).get("excerpt") or ""
    sop_calls_for_replacement = "replac" in excerpt.lower() or "replac" in str((primary or {}).get("section") or "").lower()
    if not (abnormal and sop_calls_for_replacement and lines):
        return action, [], [], ""
    for line in lines:
        part = line.get("part") or {}
        qty = line.get("recommendedQuantity") or 1
        if line.get("sufficient"):
            return "PART_REPLACEMENT", [{"partNumber": part.get("partNumber"), "quantity": qty}], [
                {**part, "quantity": qty}
            ], ""
        for alt in line.get("alternatives") or []:
            if (alt.get("quantityAvailable") or 0) >= qty:
                return "PART_REPLACEMENT", [{"partNumber": alt.get("partNumber"), "quantity": qty}], [
                    {**alt, "quantity": qty}
                ], f"{part.get('name')} ({part.get('partNumber')}) is {part.get('stockStatus')}; using approved alternative {alt.get('partNumber')}."
    first = (lines[0].get("part") or {}) if lines else {}
    return action, [], [], (
        f"{first.get('name')} ({first.get('partNumber')}) is {first.get('stockStatus')} with no approved alternative in stock; "
        "proposing inspection only."
    )


def build_readback(wo: dict, *, no_sop: bool, parts_note: str = "") -> str:
    """Spoken/printed read-back built only from the backend WorkOrder."""
    parts = []
    parts.append(f"{wo.get('assetName')} ({wo.get('assetId')}): {str(wo.get('faultCategory', '')).lower().replace('_', ' ')} reported.")
    if wo.get("diagnosisNote"):
        parts.append(str(wo["diagnosisNote"]).rstrip(".") + ".")
    if wo.get("proposedAction"):
        parts.append(f"Proposed action: {str(wo['proposedAction']).rstrip('.')}.")
    refs = wo.get("sopReferences") or []
    if refs:
        cites = "; ".join(f"{r.get('sopCode')} version {r.get('version')}, section {r.get('section')}" for r in refs[:2])
        parts.append(f"Procedure: {cites}.")
    elif no_sop:
        parts.append("No approved SOP was found for this issue.")
    req = wo.get("requiredParts") or []
    if req:
        parts.append(
            "Parts: "
            + "; ".join(f"{p.get('name')} ({p.get('partNumber')}) x{p.get('quantity')}, {p.get('stockStatus')}" for p in req)
            + "."
        )
    if parts_note:
        parts.append(parts_note)
    pr = f"Priority {wo.get('priority')}"
    if wo.get("priorityReasons"):
        pr += " (" + "; ".join(wo["priorityReasons"]) + ")"
    parts.append(pr + ".")
    if wo.get("requiresSupervisorApproval"):
        reasons = "; ".join(wo.get("approvalReasons") or [])
        parts.append("Needs supervisor approval" + (f": {reasons}." if reasons else "."))
    else:
        parts.append("No supervisor approval needed.")
    parts.append(f"Request {wo.get('requestNumber')}. Say 'yes, submit' to confirm, or 'cancel'.")
    return " ".join(parts)


async def run_offline_workflow(
    client: BackendClient,
    request: WorkflowRequest,
    observer: Optional[WorkflowObserver] = None,
) -> WorkflowResult:
    obs = observer or _NullObserver()
    started = time.perf_counter()
    trace: list[dict] = []

    def done(**kw) -> WorkflowResult:
        r = WorkflowResult(agent_backend="OFFLINE_RULES", tool_trace=trace, **kw)
        r.duration_ms = round((time.perf_counter() - started) * 1000, 1)
        return r

    text = request.request_text.strip()
    language = request.source_language if request.source_language not in (None, "", "auto") else detect_language(text)
    fault = classify_fault(text)
    category = fault.category

    # 1 ─ resolve the asset through the registry
    phrase = (request.asset_hint or "").strip() or extract_asset_phrase(text)
    resolved: Any = None
    asset: Optional[dict] = None
    if phrase:
        resolved = await _tool(obs, trace, "find_asset", client.find_asset, query=phrase)
        if is_error(resolved):
            return done(stage="FAILED_RETRYABLE", fault_category=category, error=resolved["error"],
                        readback_text=f"I could not reach the asset registry: {resolved['error'].get('message')}")
        if resolved.get("status") == "RESOLVED":
            asset = resolved.get("asset")
        elif resolved.get("status") == "AMBIGUOUS":
            cands = [
                ClarificationCandidate(
                    asset_id=c["asset"]["assetId"], name=c["asset"]["name"], score=c.get("score"), matched_on=c.get("matchedOn")
                )
                for c in resolved.get("candidates") or []
                if c.get("asset")
            ]
            names = " or ".join(f"{c.name} ({c.asset_id})" for c in cands)
            msg = f"Which machine do you mean: {names}?"
            await obs.on_stage("NEEDS_CLARIFICATION", None, msg, None)
            return done(stage="NEEDS_CLARIFICATION", fault_category=category, clarification_candidates=cands, readback_text=msg)
    # The 3-D selection is a default only when the worker named no machine at all. A named machine that
    # is unknown must be asked about, never silently replaced by whatever happens to be selected.
    if asset is None and request.selected_asset_id and not phrase:
        resolved = await _tool(obs, trace, "find_asset", client.find_asset, query=request.selected_asset_id)
        if not is_error(resolved) and resolved.get("status") == "RESOLVED":
            asset = resolved.get("asset")
    if asset is None:
        msg = "I could not identify the machine. Which machine is it? You can say its name or tag, for example CNC-A01."
        await obs.on_stage("NEEDS_CLARIFICATION", None, msg, None)
        return done(stage="NEEDS_CLARIFICATION", fault_category=category, readback_text=msg)

    asset_id = asset["assetId"]
    asset_name = asset.get("name") or asset_id
    await obs.on_stage("ASSET_RESOLVED", asset_id, f"Resolved {asset_name} ({asset_id}).", None)

    # 2 ─ evidence
    telemetry = await _tool(obs, trace, "get_machine_telemetry", client.get_machine_telemetry, asset_id=asset_id, window="24h")
    history = await _tool(obs, trace, "get_maintenance_history", client.get_maintenance_history, asset_id=asset_id, limit=10)
    sop_query = f"{asset_name} {category.lower().replace('_', ' ')} {text}"
    knowledge = await _tool(
        obs, trace, "search_maintenance_sop", client.search_maintenance_sop,
        query=sop_query, asset_id=asset_id, fault_category=None if category == "OTHER" else category,
    )
    inventory: Any = {"parts": []}
    if category != "OTHER":
        inventory = await _tool(obs, trace, "check_spare_parts", client.check_spare_parts, asset_id=asset_id, fault_category=category)

    latest = [] if is_error(telemetry) else list((telemetry or {}).get("latest") or [])
    abnormal = [m for m in latest if m.get("status") in ("WARNING", "CRITICAL")]
    records = history if isinstance(history, list) else []
    now = datetime.now(timezone.utc)
    repeat = [
        r for r in records
        if r.get("faultCategory") == category
        and (_parse_ts(r.get("occurredAt")) or now - timedelta(days=9999)) >= now - timedelta(days=90)
    ]
    citations = [] if is_error(knowledge) else list((knowledge or {}).get("results") or [])
    sop_found = (not is_error(knowledge)) and bool((knowledge or {}).get("found")) and bool(citations)
    if not sop_found:
        citations = []
    parts_lines = [] if is_error(inventory) else list((inventory or {}).get("parts") or [])

    evidence = {
        "telemetry": latest or None,
        "history": records or None,
        "citations": citations or None,
        "parts": parts_lines or None,
    }
    ev_bits = []
    if abnormal:
        ev_bits.append("Simulated telemetry: " + ", ".join(_metric_phrase(m) for m in abnormal) + ".")
    elif latest:
        ev_bits.append("Simulated telemetry within limits.")
    elif is_error(telemetry):
        ev_bits.append("Telemetry unavailable.")
    if repeat:
        ev_bits.append(f"Repeat incident: {repeat[0].get('recordNumber')} ({category}) on {str(repeat[0].get('occurredAt'))[:10]}.")
    if sop_found:
        p = _primary_citation(citations)
        ev_bits.append(f"SOP {p.get('sopCode')} v{p.get('version')} section {p.get('section')}.")
    else:
        ev_bits.append("No approved SOP found.")
    evidence_summary = " ".join(ev_bits)
    await obs.on_stage("EVIDENCE_RETRIEVED", asset_id, evidence_summary, evidence)

    # 3 ─ fault report
    fr = await _tool(
        obs, trace, "report_fault", client.report_fault,
        asset_id=asset_id, symptom=text, fault_category=category, source_language=language,
    )
    if is_error(fr):
        return done(stage="FAILED_RETRYABLE", asset_id=asset_id, asset_name=asset_name, fault_category=category,
                    evidence=evidence, evidence_summary=evidence_summary, error=fr["error"],
                    readback_text=f"The fault report was not saved: {fr['error'].get('message')}")
    fault_report = fr.get("faultReport") or {}
    duplicate_of = fr.get("duplicateOf")
    await obs.on_stage("REPORTED", asset_id, f"Fault report {fault_report.get('reportNumber')} recorded.", None)

    # 4 ─ action + parts from SOP + inventory
    primary = _primary_citation(citations) if sop_found else None
    action_type, required_parts, _part_details, parts_note = _select_parts(category, abnormal, primary, inventory)
    cause = SUSPECTED_CAUSE.get(category, SUSPECTED_CAUSE["OTHER"])
    basis = []
    if abnormal:
        basis.append("simulated " + ", ".join(_metric_phrase(m) for m in abnormal))
    if repeat:
        basis.append(f"repeat of {repeat[0].get('recordNumber')}")
    basis.append("the worker's report")
    diagnosis = f"Suspected {cause}, based on {'; '.join(basis)}. On-site inspection is required to verify"
    cat_words = category.lower().replace("_", " ")
    if action_type == "PART_REPLACEMENT" and _part_details:
        p = _part_details[0]
        action_text = f"Inspect the {cat_words} source and replace {p.get('name')} ({p.get('partNumber')}) x{p.get('quantity')}"
    elif action_type == "REPAIR":
        action_text = f"Locate and repair the {cat_words}"
    elif action_type == "CALIBRATION":
        action_text = "Check and recalibrate"
    else:
        action_text = f"Inspect for the cause of the {cat_words}"
    if primary:
        action_text += f" following {primary.get('sopCode')} v{primary.get('version')} section {primary.get('section')}"
    action_text += ". Apply lockout/tagout before opening guards"

    wo_evidence = {
        "telemetry": latest,
        "historySummary": (f"{len(records)} maintenance record(s); repeat incident {repeat[0].get('recordNumber')}" if repeat
                           else f"{len(records)} maintenance record(s)") if records else None,
        "repeatIncident": bool(repeat),
        "citations": citations,
    }
    proposal = await _tool(
        obs, trace, "create_maintenance_proposal", client.create_maintenance_proposal,
        asset_id=asset_id, symptom=text, fault_category=category, diagnosis_note=diagnosis,
        proposed_action=action_text, action_type=action_type, sop_references=_sop_references(citations),
        required_parts=required_parts, fault_report_id=fault_report.get("id"), evidence=wo_evidence,
        source_language=language, supersedes_work_order_id=request.correction_of_work_order_id,
    )
    if is_error(proposal):
        err = proposal["error"]
        if err.get("code") == "DUPLICATE_OPEN_WORK_ORDER":
            existing = (err.get("details") or {}).get("existingWorkOrder") or {}
            msg = (
                f"There is already an open request for {asset_name} ({asset_id}) {cat_words}: "
                f"{existing.get('workOrderNumber') or existing.get('requestNumber')} with status {existing.get('status')}. "
                "I did not create a second one."
            )
            await obs.on_stage("DUPLICATE_FOUND", asset_id, msg, evidence)
            return done(stage="DUPLICATE_FOUND", asset_id=asset_id, asset_name=asset_name, fault_category=category,
                        evidence=evidence, evidence_summary=evidence_summary, fault_report_id=fault_report.get("id"),
                        work_order_id=existing.get("id"), request_number=existing.get("requestNumber"),
                        work_order=existing or None, duplicate_of=existing or duplicate_of, error=err, readback_text=msg)
        return done(stage="FAILED_RETRYABLE", asset_id=asset_id, asset_name=asset_name, fault_category=category,
                    evidence=evidence, evidence_summary=evidence_summary, fault_report_id=fault_report.get("id"),
                    error=err, readback_text=f"The proposal was not created: {err.get('message')}")

    wo = proposal
    readback = build_readback(wo, no_sop=not sop_found, parts_note=parts_note)
    stage = "AWAITING_WORKER_CONFIRMATION" if wo.get("status") == "AWAITING_WORKER_CONFIRMATION" else "PROPOSAL_READY"
    return done(
        stage=stage,
        asset_id=wo.get("assetId", asset_id),
        asset_name=wo.get("assetName", asset_name),
        fault_category=wo.get("faultCategory", category),
        evidence=evidence,
        evidence_summary=evidence_summary,
        fault_report_id=fault_report.get("id"),
        work_order_id=wo.get("id"),
        request_number=wo.get("requestNumber"),
        confirmation_token=wo.get("confirmationToken"),
        requires_supervisor_approval=wo.get("requiresSupervisorApproval"),
        priority=wo.get("priority"),
        work_order=wo,
        duplicate_of=duplicate_of,
        readback_text=readback,
    )
