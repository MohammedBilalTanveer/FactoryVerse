"""The assistant's tools, shared by Gemini Live and typed offline input."""
from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from typing import Any, Optional

from services.agent.classifier import detect_language, extract_asset_phrase
from services.agent.schemas import WorkflowRequest, WorkflowResult
from services.agent.tools import is_error
from services.redact import describe_exception

from . import diagnostics
from .read_queries import build_fault_report_summary, build_work_order_summary
from .session import STATUS_TO_STAGE, ActiveProposal, Turn, Utterance, VoiceSession, now_ms
from .work_order_events import WorkOrderEvents

log = logging.getLogger("factoryverse.voice.gateway")

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


class AgentObserver:
    """Shows the nested agent's tool activity in the activity feed, unless its run has been superseded."""

    def __init__(self, gw: "VoiceSession", generation: int) -> None:
        self.gw = gw
        self.generation = generation

    def _live(self) -> bool:
        return self.generation == self.gw.generation

    async def on_tool_start(self, name: str, args: dict[str, Any]) -> str:
        cid = str(uuid.uuid4())
        if self._live():
            await self.gw.send({"type": "tool.call", "callId": cid, "name": f"agent.{name}", "args": args})
        return cid

    async def on_tool_end(self, call_id: str, name: str, ok: bool, summary: str) -> None:
        if self._live():
            await self.gw.send({"type": "tool.result", "callId": call_id, "name": f"agent.{name}", "ok": ok, "summary": summary})

    async def on_stage(self, stage: str, asset_id: Optional[str], message: str, evidence: Optional[dict]) -> None:
        if self._live():
            await self.gw.workflow_update(stage, asset_id, None, evidence, message)


class VoiceTools(WorkOrderEvents):
    async def execute_tool(self, name: str, args: dict[str, Any], *, call_id: Optional[str] = None, turn: Optional[Turn] = None) -> dict[str, Any]:
        call_id = call_id or str(uuid.uuid4())
        turn = turn or self.turn
        self.metrics["toolCalls"] += 1
        await self.send({"type": "tool.call", "callId": call_id, "name": name, "args": args})
        self.mark("t4_toolStart", turn)
        await self.set_state("calling_tool")
        handler = {
            "run_factory_workflow": self.tool_run_factory_workflow,
            "navigate_to_asset": self.tool_navigate_to_asset,
            "confirm_work_order": self.tool_confirm_work_order,
            "cancel_work_order": self.tool_cancel_work_order,
            "correct_asset": self.tool_correct_asset,
            "get_work_order_status": self.tool_get_work_order_status,
            "show_overview": self.tool_show_overview,
        }.get(name)
        self.api.correlation_id = diagnostics.correlation_id(self.session_id, turn.id) if turn is not None else None
        t_tool = time.perf_counter()
        try:
            if handler is None:
                result = {"ok": False, "error": {"code": "UNKNOWN_TOOL", "message": f"Unknown tool {name}"}, "summary": f"Unknown tool {name}"}
            else:
                result = await handler(args, turn=turn)
        except Exception as exc:  # noqa: BLE001
            log.exception("tool %s failed", name)
            msg = describe_exception(exc, self.settings.api_key, self.token)
            result = {"ok": False, "error": {"code": "GATEWAY_ERROR", "message": msg}, "summary": f"Gateway error: {msg}"}
        if turn is not None:
            turn.marks["t5_toolEnd"] = now_ms()
            turn.tools.append({
                "name": name, "ms": round((time.perf_counter() - t_tool) * 1000), "ok": bool(result.get("ok")),
                "errorCode": (result.get("error") or {}).get("code") if isinstance(result.get("error"), dict) else None,
            })
        await self.send({"type": "tool.result", "callId": call_id, "name": name, "ok": bool(result.get("ok")),
                         "summary": str(result.get("summary") or "")})
        return result

    # ───────────────────────── factory workflow ─────────────────────────
    async def tool_run_factory_workflow(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        text = str(args.get("request") or "").strip()
        if not text:
            return {"ok": False, "error": {"code": "VALIDATION_ERROR", "message": "request is required"}, "summary": "No request text."}
        hint = (args.get("asset_hint") or None)
        if self.proposal is not None:
            # A new report while another proposal awaits confirmation: leave it pending (backend TTL) but stop
            # treating it as the active one, so a later "yes" can't confirm the wrong request.
            self.proposal = None
        return await self._run_workflow(text, hint, args.get("language"), turn)

    async def tool_correct_asset(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        corrected = str(args.get("corrected_asset") or "").strip()
        if not corrected:
            return {"ok": False, "summary": "Which machine did you mean?", "say": "Which machine did you mean?"}
        # 1. invalidate everything in flight for the old asset (stale runs are discarded by generation)
        self.generation += 1
        old = self.proposal
        self.proposal = None
        # 2. re-run the workflow for the corrected asset. The old proposal is superseded atomically by the
        #    backend as part of the single POST /api/work-orders/proposals call (supersedesWorkOrderId).
        symptom = str(args.get("symptom") or "").strip()
        lang = None
        if not symptom and self._last_request:
            symptom = self._strip_phrase(self._last_request["text"], self._last_request.get("phrase"))
            lang = self._last_request.get("language")
        request_text = f"{corrected} {symptom}".strip() if symptom else corrected
        result = await self._run_workflow(request_text, corrected, lang, turn, correction_of=old.work_order_id if old else None)
        result = dict(result)
        superseded_note = ""
        if old is not None and not result.get("stale"):
            old_wo = await self.api.get_work_order(old.work_order_id)
            if not is_error(old_wo) and isinstance(old_wo, dict) and old_wo.get("status") == "SUPERSEDED":
                self.tracked[old_wo["id"]] = old_wo
                superseded_note = f"Request {old_wo.get('requestNumber')} for {old_wo.get('assetName')} is superseded. "
            elif result.get("stage") in ("AWAITING_WORKER_CONFIRMATION", "PROPOSAL_READY"):
                superseded_note = f"Could not confirm that {old.request_number} was superseded. "
            else:
                # The replacement never reached a proposal (clarification, duplicate, failure): the backend
                # rolled the atomic call back, so the old wrong-asset proposal is still live. Withdraw it
                # explicitly rather than leave it confirmable from the on-screen button.
                reason = "Worker corrected the asset" + (f": {self.last_utterance.text}" if self.last_utterance else "")
                res = await self.api.supersede(old.work_order_id, reason[:500])
                if is_error(res):
                    superseded_note = f"Could not supersede {old.request_number}: {res['error'].get('message')}. "
                else:
                    self.tracked[res["id"]] = res
                    superseded_note = f"Request {res.get('requestNumber')} for {res.get('assetName')} is superseded. "
        result["supersededRequestNumber"] = old.request_number if old else None
        result["say"] = (superseded_note + (result.get("say") or "")).strip()
        result["summary"] = result["say"] or result.get("summary")
        result["sideEffect"] = old is not None
        return result

    @staticmethod
    def _strip_phrase(text: str, phrase: Optional[str]) -> str:
        if not phrase:
            return text
        out = text
        for tok in sorted(set(phrase.split()), key=len, reverse=True):
            out = re.sub(r"(?<![\w-])" + re.escape(tok) + r"(?![\w-])", " ", out, flags=re.I)
        return re.sub(r"\s+", " ", out).strip(" ,.-")

    async def _run_workflow(self, request_text: str, asset_hint: Optional[str], language: Optional[str], turn: Optional[Turn],
                            correction_of: Optional[str] = None) -> dict[str, Any]:
        generation = self.generation
        lang = language or (None if self.language == "auto" else self.language) or detect_language(request_text)
        self._last_request = {"text": request_text, "phrase": asset_hint or extract_asset_phrase(request_text), "language": lang}
        req = WorkflowRequest(
            request_text=request_text,
            asset_hint=asset_hint,
            source_language=lang,
            selected_asset_id=self.context.get("selectedAssetId"),
            current_zone_id=self.context.get("currentZoneId"),
            session_id=self.persisted_session_id,
            correction_of_work_order_id=correction_of,
            correlation_id=diagnostics.correlation_id(self.session_id, turn.id) if turn is not None else None,
        )
        result = await self.invoker.run(req, user_id=self.user_id, observer=AgentObserver(self, generation))
        self.mark("t7_workflowComplete", turn)

        if generation != self.generation:
            # A correction (or new session) happened while this run was in flight: discard it,
            # and make sure a proposal it created can never be confirmed.
            if result.work_order_id and result.stage == "AWAITING_WORKER_CONFIRMATION":
                await self.api.supersede(result.work_order_id, "Discarded: the worker corrected the asset while this proposal was being prepared")
            return {"ok": False, "stale": True, "stage": "SUPERSEDED",
                    "summary": "This result was superseded by the worker's correction; ignore it.", "say": ""}

        self._pending_clarification = result.stage == "NEEDS_CLARIFICATION"
        payload = self._result_payload(result)
        wo = result.work_order
        if wo and wo.get("id"):
            wo = await self._fetch_full_work_order(wo)
            self.tracked[wo["id"]] = wo
            if result.stage == "AWAITING_WORKER_CONFIRMATION" and result.confirmation_token:
                self.proposal = ActiveProposal(
                    work_order_id=wo["id"],
                    asset_id=wo.get("assetId") or result.asset_id or "",
                    asset_name=wo.get("assetName") or result.asset_name or "",
                    request_number=wo.get("requestNumber"),
                    confirmation_token=result.confirmation_token,
                    presented_seq=next(self._seq),
                    generation=generation,
                )
        if result.asset_id:
            await self.send({"type": "ui.select_asset", "assetId": result.asset_id})
            if result.asset_id != self.context.get("selectedAssetId"):
                await self.send({"type": "ui.navigate", "assetId": result.asset_id})
        await self.workflow_update(result.stage, result.asset_id, wo, result.evidence, result.readback_text or result.stage)
        return payload

    async def _fetch_full_work_order(self, wo: dict[str, Any]) -> dict[str, Any]:
        """GET the work order by id (worker JWT); keep the confirmation token from the proposal response."""
        full = await self.api.get_work_order(wo["id"])
        if is_error(full) or not isinstance(full, dict):
            return wo
        if wo.get("confirmationToken") and not full.get("confirmationToken"):
            full = {**full, "confirmationToken": wo["confirmationToken"]}
        return full

    def _result_payload(self, r: WorkflowResult) -> dict[str, Any]:
        return {
            "ok": r.stage not in ("FAILED_RETRYABLE",),
            "stage": r.stage,
            "assetId": r.asset_id,
            "assetName": r.asset_name,
            "faultCategory": r.fault_category,
            "requestNumber": r.request_number,
            "priority": r.priority,
            "requiresSupervisorApproval": r.requires_supervisor_approval,
            "clarificationCandidates": [c.wire() for c in r.clarification_candidates],
            "evidenceSummary": r.evidence_summary,
            "readbackText": r.readback_text,
            "agentBackend": r.agent_backend,
            "error": r.error,
            "summary": r.readback_text or r.stage,
            "say": r.readback_text,
        }

    # ───────────────────────── confirm and cancel ─────────────────────────
    async def tool_confirm_work_order(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        p = self.proposal
        if p is None:
            say = "There is no proposal waiting for your confirmation."
            return {"ok": False, "error": {"code": "NO_PENDING_PROPOSAL", "message": say}, "summary": say, "say": say}
        await self._await_user_transcript()
        u = self._fresh_utterance()
        if u is None:
            say = "I need to hear you say yes to submit it. Should I submit the request?"
            return {"ok": False, "error": {"code": "NO_FRESH_USER_UTTERANCE",
                                           "message": "No new worker utterance since the read-back; ask the worker to confirm in their own words."},
                    "summary": say, "say": say}
        u.consumed = True
        # The backend can publish work_order.created before this request returns. Hold such events back until the
        # outcome is known, or the worker hears the same work order announced twice.
        self._committing.add(p.work_order_id)
        try:
            return await self._submit_confirmation(p, u, turn)
        finally:
            self._committing.discard(p.work_order_id)
            held, self._deferred_events = self._deferred_events, []
            for ev in held:
                await self.on_factory_event(ev)

    async def _await_user_transcript(self) -> None:
        """Input transcription can lag the model's tool call: wait briefly for it to settle, then finalise."""
        deadline = time.monotonic() + self.confirm_transcript_wait_s
        while time.monotonic() < deadline:
            t = self.turn
            pending = t is not None and bool(t.user_text) and not t.user_final
            if self._fresh_utterance() is not None and not pending:
                break
            if pending and time.monotonic() - self._last_fragment_at >= 0.4:
                break
            await asyncio.sleep(0.05)
        await self._finalize_user_transcript()

    def _fresh_utterance(self) -> Optional[Utterance]:
        u = self.last_utterance
        p = self.proposal
        if u is None or p is None or u.consumed or u.seq <= p.presented_seq or not u.text.strip():
            return None
        return u

    async def _submit_confirmation(self, p: ActiveProposal, u: Utterance, turn: Optional[Turn]) -> dict[str, Any]:
        res = await self.api.confirm(
            p.work_order_id, confirmation_token=p.confirmation_token or "", expected_asset_id=p.asset_id, utterance=u.text
        )
        if is_error(res):
            err = res["error"]
            code = err.get("code")
            if code in ("WORK_ORDER_INVALID_TRANSITION", "CONFIRMATION_TOKEN_INVALID", "CONFIRMATION_TOKEN_EXPIRED", "STALE_PROPOSAL", "ASSET_MISMATCH"):
                self.proposal = None
            say = f"Not submitted. The system said: {err.get('message')}"
            await self.workflow_update(
                "AWAITING_WORKER_CONFIRMATION" if self.proposal else "FAILED_RETRYABLE", p.asset_id, self.tracked.get(p.work_order_id), None, say
            )
            return {"ok": False, "error": err, "summary": say, "say": say, "sideEffect": False}
        wo = res
        self.tracked[wo["id"]] = wo
        self.proposal = None
        status = wo.get("status")
        stage = STATUS_TO_STAGE.get(status, "AWAITING_SUPERVISOR_APPROVAL")
        if status == "CREATED":
            self.mark("t6_commit", turn)
            say = f"Submitted. Work order {wo.get('workOrderNumber')} is created for {wo.get('assetName')}."
        elif status == "PENDING_SUPERVISOR_APPROVAL":
            if turn is not None:
                self._commit_turns[wo["id"]] = turn
            say = f"Submitted. Request {wo.get('requestNumber')} is waiting for supervisor approval."
        else:
            say = f"Request {wo.get('requestNumber')} is now {status}."
        await self.workflow_update(stage, wo.get("assetId"), wo, None, say)
        return {"ok": True, "status": status, "requestNumber": wo.get("requestNumber"), "workOrderNumber": wo.get("workOrderNumber"),
                "assetId": wo.get("assetId"), "summary": say, "say": say, "sideEffect": True}

    async def tool_cancel_work_order(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        p = self.proposal
        if p is None:
            say = "There is no pending proposal to cancel."
            return {"ok": False, "error": {"code": "NO_PENDING_PROPOSAL", "message": say}, "summary": say, "say": say}
        reason = str(args.get("reason") or "").strip() or "Cancelled by the worker by voice"
        res = await self.api.cancel(p.work_order_id, reason)
        if is_error(res):
            say = f"Could not cancel: {res['error'].get('message')}"
            return {"ok": False, "error": res["error"], "summary": say, "say": say}
        self.proposal = None
        self.tracked[res["id"]] = res
        say = f"Request {res.get('requestNumber')} cancelled. Nothing was submitted."
        await self.workflow_update("CANCELLED", res.get("assetId"), res, None, say)
        return {"ok": True, "status": res.get("status"), "requestNumber": res.get("requestNumber"), "summary": say, "say": say, "sideEffect": True}

    # ───────────────────────── read-only tools ─────────────────────────
    async def tool_show_overview(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        """Read-only: aggregate answer + page navigation. Never touches the Agent Runtime and never writes."""
        topic = str(args.get("topic") or "")
        unresolved = bool(args.get("unresolved"))
        if topic == "fault_reports":
            data = await self.api.request("GET", "/api/fault-reports/summary", params={"unresolved": "true"} if unresolved else None)
            if is_error(data):
                return {"ok": False, "error": data["error"], "summary": data["error"].get("message"), "say": f"I could not read the fault reports: {data['error'].get('message')}"}
            built = build_fault_report_summary(data, unresolved)
        elif topic in ("work_orders", "approvals"):
            rows = await self.api.list_work_orders()
            if is_error(rows):
                return {"ok": False, "error": rows["error"], "summary": rows["error"].get("message"), "say": f"I could not read the work orders: {rows['error'].get('message')}"}
            built = build_work_order_summary(rows if isinstance(rows, list) else [], topic == "approvals")
        else:
            return {"ok": False, "summary": "Unknown overview topic", "say": "I can show fault reports, work orders or approvals."}
        self._last_query = {"topic": topic, "unresolved": unresolved}
        await self.send({"type": "ui.navigate_page", "page": built["page"], "params": built["params"]})
        await self.send({"type": "ui.show_summary", "summary": built["summary"]})
        return {"ok": True, "summary": built["say"], "say": built["say"]}

    async def tool_navigate_to_asset(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        q = str(args.get("asset") or "").strip()
        if not q:
            return {"ok": False, "summary": "Which machine?", "say": "Which machine should I take you to?"}
        res = await self.api.resolve(q)
        if is_error(res):
            return {"ok": False, "error": res["error"], "summary": res["error"].get("message"), "say": f"I could not look that up: {res['error'].get('message')}"}
        status = res.get("status")
        if status == "RESOLVED" and res.get("asset"):
            a = res["asset"]
            await self.send({"type": "ui.navigate", "assetId": a["assetId"]})
            await self.send({"type": "ui.select_asset", "assetId": a["assetId"]})
            say = f"Taking you to {a.get('name')} ({a['assetId']})."
            return {"ok": True, "assetId": a["assetId"], "name": a.get("name"), "zoneId": a.get("zoneId"), "summary": say, "say": say}
        if status == "AMBIGUOUS":
            cands = [{"assetId": c["asset"]["assetId"], "name": c["asset"].get("name")} for c in res.get("candidates") or [] if c.get("asset")]
            q2 = "Which one: " + " or ".join(f"{c['name']} ({c['assetId']})" for c in cands) + "?"
            await self.workflow_update("NEEDS_CLARIFICATION", None, None, None, q2)
            return {"ok": False, "needsClarification": True, "candidates": cands, "summary": q2, "say": q2}
        say = f"I could not find a machine called '{q}'. Which machine do you mean?"
        return {"ok": False, "notFound": True, "summary": say, "say": say}

    async def tool_get_work_order_status(self, args: dict[str, Any], turn: Optional[Turn] = None) -> dict[str, Any]:
        ref = str(args.get("work_order") or "").strip()
        asset = str(args.get("asset") or "").strip()
        wo: Optional[dict] = None
        if ref and _UUID_RE.match(ref):
            r = await self.api.get_work_order(ref)
            wo = None if is_error(r) else r
        elif ref:
            num = ref.upper()
            r = await self.api.list_work_orders(mine="true")
            if not is_error(r):
                wo = next((w for w in r if num in (str(w.get("workOrderNumber") or "").upper(), str(w.get("requestNumber") or "").upper())), None)
        elif asset:
            res = await self.api.resolve(asset)
            if not is_error(res) and res.get("status") == "RESOLVED":
                r = await self.api.list_work_orders(assetId=res["asset"]["assetId"])
                if not is_error(r) and r:
                    wo = sorted(r, key=lambda w: str(w.get("updatedAt") or ""), reverse=True)[0]
            elif not is_error(res) and res.get("status") == "AMBIGUOUS":
                return await self.tool_navigate_to_asset({"asset": asset})  # asks which one, no navigation
        else:
            candidates = sorted(self.tracked.values(), key=lambda w: str(w.get("updatedAt") or ""), reverse=True)
            if candidates:
                r = await self.api.get_work_order(candidates[0]["id"])
                wo = candidates[0] if is_error(r) else r
        if not wo:
            say = "I could not find that request."
            return {"ok": False, "summary": say, "say": say}
        self.tracked.setdefault(wo["id"], wo)
        number = wo.get("workOrderNumber") or wo.get("requestNumber")
        say = f"{wo.get('assetName')} ({wo.get('assetId')}): {number} is {wo.get('status')}."
        if wo.get("status") == "REJECTED" and wo.get("rejectionReason"):
            say += f" Reason: {wo['rejectionReason']}."
        await self.workflow_update(STATUS_TO_STAGE.get(str(wo.get("status")), "PROPOSAL_READY"), wo.get("assetId"), wo, None, say)
        return {"ok": True, "status": wo.get("status"), "requestNumber": wo.get("requestNumber"),
                "workOrderNumber": wo.get("workOrderNumber"), "assetId": wo.get("assetId"), "summary": say, "say": say}
