"""Follows the session's work orders: factory events and on-screen buttons, reported once and by current status."""
from __future__ import annotations

from typing import Any, Optional

from services.agent.tools import is_error

from .session import OFFLINE_PREFIX, STATUS_TO_STAGE, VoiceSession

WATCHED_EVENTS = {
    "work_order.confirmed",
    "approval.requested",
    "approval.decided",
    "work_order.created",
    "work_order.rejected",
    "work_order.cancelled",
    "work_order.superseded",
    "work_order.status_changed",
}
_COMMITTED = ("CREATED", "IN_PROGRESS", "COMPLETED")


class WorkOrderEvents(VoiceSession):
    async def _handle_ui_event(self, event: str, work_order_id: str) -> None:
        if not work_order_id:
            return
        wo = await self.api.get_work_order(work_order_id)
        if is_error(wo):
            await self.send_error(wo["error"].get("code", "UPSTREAM_ERROR"), wo["error"].get("message", ""), True)
            return
        self.tracked[wo["id"]] = wo
        if self.proposal is not None and self.proposal.work_order_id == wo["id"] and wo.get("status") != "AWAITING_WORKER_CONFIRMATION":
            self.proposal = None
        verb = "confirmed" if event == "work_order.confirmed_via_ui" else "cancelled"
        msg = f"{wo.get('requestNumber')} {verb} using the on-screen button; status {wo.get('status')}."
        await self.workflow_update(STATUS_TO_STAGE.get(str(wo.get("status")), "PROPOSAL_READY"), wo.get("assetId"), wo, None, msg)
        if self.mode == "GEMINI_LIVE" and self.live is not None:
            await self.live.send_text_turn(f"[system] The worker {msg} Do not confirm it again.", turn_complete=False)

    async def on_factory_event(self, ev: dict[str, Any]) -> None:
        typ = ev.get("type")
        if typ not in WATCHED_EVENTS:
            return
        payload = ev.get("payload") or {}
        wo = payload.get("workOrder") if isinstance(payload, dict) else None
        wo_id = (wo or {}).get("id") or (ev.get("entityId") if ev.get("entityType") == "work_order" else None)
        if wo_id in self._committing:
            self._deferred_events.append(ev)
            return
        eid = ev.get("eventId")
        if eid and not self._seen_events.add(eid):
            return
        if not wo_id or wo_id not in self.tracked:
            return
        full = await self.api.get_work_order(wo_id)
        prev_status = (self.tracked.get(wo_id) or {}).get("status")  # after the await: it may just have changed
        if not is_error(full) and isinstance(full, dict):
            wo = full
        if not wo:
            return
        self.tracked[wo_id] = wo
        status = str(wo.get("status"))
        if prev_status == status:
            return  # already reported to the browser (e.g. from our own confirm/supersede response)
        stage = STATUS_TO_STAGE.get(status, "PROPOSAL_READY")
        msg, speak = self._describe_status(wo, prev_status)
        if status in _COMMITTED and wo.get("workOrderNumber"):
            ct = self._commit_turns.pop(wo_id, None)
            if ct is not None and "t6_commit" not in ct.marks:
                self.mark("t6_commit", ct)
                await self.emit_latency(ct, force=True)
        if self.proposal is not None and self.proposal.work_order_id == wo_id and status != "AWAITING_WORKER_CONFIRMATION":
            self.proposal = None
        await self.workflow_update(stage, wo.get("assetId"), wo, None, msg)
        if not speak:
            return
        if self.mode == "GEMINI_LIVE" and self.live is not None:
            await self.live.send_text_turn(f"[system] {msg} Tell the worker briefly, using exactly this number.", turn_complete=True)
        else:
            t = self.new_turn("system")
            t.assistant_text = OFFLINE_PREFIX + msg
            await self.send({"type": "transcript", "role": "assistant", "text": t.assistant_text, "final": True, "turnId": t.id})
            t.completed = True

    @staticmethod
    def _describe_status(wo: dict[str, Any], prev_status: Optional[str]) -> tuple[str, bool]:
        """The message for the work order's status, and whether it is spoken."""
        status = str(wo.get("status"))
        name = f"{wo.get('assetName')} ({wo.get('assetId')})"
        # Message and speech follow the work order's *current* backend status (events may be
        # processed late, e.g. after a reconnect catch-up), never the event name alone.
        speak = False
        if status in _COMMITTED and wo.get("workOrderNumber"):
            msg = f"Work order {wo.get('workOrderNumber')} has been created for {name}."
            speak = prev_status not in _COMMITTED
        elif status == "REJECTED":
            msg = f"Request {wo.get('requestNumber')} for {name} was rejected by the supervisor" + (
                f": {wo.get('rejectionReason')}." if wo.get("rejectionReason") else ".")
            speak = True
        elif status == "PENDING_SUPERVISOR_APPROVAL":
            msg = f"Request {wo.get('requestNumber')} for {name} is waiting for supervisor approval."
        elif status == "CANCELLED":
            msg = f"Request {wo.get('requestNumber')} for {name} was cancelled."
        elif status == "SUPERSEDED":
            msg = f"Request {wo.get('requestNumber')} for {name} was superseded."
        else:
            msg = f"{wo.get('workOrderNumber') or wo.get('requestNumber')} for {name} is now {status}."
        return msg, speak

    async def catch_up_events(self, since_event_id: Optional[str]) -> None:
        res = await self.api.events_since(since_event_id)
        if isinstance(res, list):
            for ev in res:
                await self.on_factory_event(ev)
