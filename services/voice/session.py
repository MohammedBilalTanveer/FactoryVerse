"""State and shared helpers of one voice session: output frames, turns, latency marks and the 3D context.

The behaviour is layered on top of it, each layer using only the ones before it:
work_order_events → tools → live_turns / offline_turns → gateway.
"""
from __future__ import annotations

import asyncio
import itertools
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Optional

from services.agent.invoker import AgentInvoker
from services.config import ServiceSettings

from . import diagnostics
from .backend_api import ServiceApi, WorkerApi

OFFLINE_PREFIX = "[offline rules, no LLM] "

STATUS_TO_STAGE = {
    "DRAFT": "PROPOSAL_READY",
    "AWAITING_WORKER_CONFIRMATION": "AWAITING_WORKER_CONFIRMATION",
    "PENDING_SUPERVISOR_APPROVAL": "AWAITING_SUPERVISOR_APPROVAL",
    "APPROVED": "COMMITTED",
    "CREATED": "COMMITTED",
    "IN_PROGRESS": "COMMITTED",
    "COMPLETED": "COMMITTED",
    "REJECTED": "REJECTED",
    "CANCELLED": "CANCELLED",
    "SUPERSEDED": "SUPERSEDED",
}
MAX_CONTEXT_CHARS = 64
# Input transcription can trail the model's first words. A fragment later than this after the previous one is the
# worker speaking again (barge-in), not the tail of the sentence the model is answering.
TRANSCRIPT_LAG_S = 2.0

SendJson = Callable[[dict[str, Any]], Awaitable[None]]
SendBytes = Callable[[bytes], Awaitable[None]]


def now_ms() -> int:
    return int(time.time() * 1000)


class RecentIds:
    """Insertion-ordered ids with a size cap: remembers what was already handled without growing for ever."""

    def __init__(self, limit: int = 1000) -> None:
        self._limit = limit
        self._items: OrderedDict[str, str] = OrderedDict()

    def add(self, key: str, value: str = "") -> bool:
        """Remember ``key``; False when it was already known."""
        if key in self._items:
            return False
        self._items[key] = value
        if len(self._items) > self._limit:
            self._items.popitem(last=False)
        return True

    def get(self, key: str) -> Optional[str]:
        return self._items.get(key)

    def discard(self, key: str) -> None:
        self._items.pop(key, None)

    def __contains__(self, key: object) -> bool:
        return key in self._items

    def __len__(self) -> int:
        return len(self._items)


@dataclass
class Turn:
    id: str
    kind: str  # voice | text | system
    marks: dict[str, int] = field(default_factory=dict)
    user_text: str = ""
    user_final: bool = False
    assistant_text: str = ""
    model_started: bool = False
    completed: bool = False
    interrupted: bool = False
    latency_sent: bool = False
    tools: list[dict[str, Any]] = field(default_factory=list)  # {name, ms, ok, errorCode}: no arguments, no text


@dataclass
class Utterance:
    text: str
    turn_id: str
    seq: int
    consumed: bool = False


@dataclass
class ActiveProposal:
    work_order_id: str
    asset_id: str
    asset_name: str
    request_number: Optional[str]
    confirmation_token: Optional[str]
    presented_seq: int
    generation: int


class VoiceSession:
    PROCESSING_TIMEOUT_S = 25.0

    def __init__(
        self,
        *,
        settings: ServiceSettings,
        user: dict[str, Any],
        token: str,
        send_json: SendJson,
        send_bytes: SendBytes,
        invoker: AgentInvoker,
        worker_api: WorkerApi,
        service_api: Optional[ServiceApi],
        live_factory: Optional[Callable[["VoiceSession"], Any]] = None,
        events_factory: Optional[Callable[["VoiceSession"], Any]] = None,
    ) -> None:
        self.settings = settings
        self.user = user
        self.user_id = str(user.get("id"))
        self.token = token
        self._send_json_raw = send_json
        self._send_bytes_raw = send_bytes
        self._send_lock = asyncio.Lock()
        self.invoker = invoker
        self.api = worker_api
        self.service_api = service_api
        self._live_factory = live_factory
        self._events_factory = events_factory

        self.session_id: Optional[str] = None
        self.persisted_session_id: Optional[str] = None
        self.mode: Optional[str] = None
        self.language = "auto"
        self.context: dict[str, Any] = {"selectedAssetId": None, "currentZoneId": None, "viewMode": "overview"}
        self._context_sent: Optional[dict[str, Any]] = None
        self.live: Any = None
        self.events: Any = None
        self.closed = False

        self._seq = itertools.count(1)
        self._turn_counter = itertools.count(1)
        self.turn: Optional[Turn] = None  # the turn new user input belongs to
        self._speaking: Optional[Turn] = None  # the turn the model is answering; differs from `turn` during a barge-in
        self._last_spoken_id: Optional[str] = None
        self._interrupted_open = False  # an interrupted generation still owes us its turn_complete
        self.last_utterance: Optional[Utterance] = None
        self.proposal: Optional[ActiveProposal] = None
        self.generation = 0
        self.tracked: dict[str, dict[str, Any]] = {}  # work order id → last known WorkOrder
        self._seen_events = RecentIds()
        self._live_tasks: dict[str, asyncio.Task] = {}
        self._seen_calls = RecentIds()  # tool call id → tool name; a call id runs at most once
        self._cancelled_calls = RecentIds()
        self._undelivered: list[str] = []  # tool results whose Live connection closed before they could be sent
        self._committing: set[str] = set()  # work orders whose confirm request is in flight
        self._deferred_events: list[dict[str, Any]] = []
        self._offline_lock = asyncio.Lock()
        self._bg: set[asyncio.Task] = set()
        self._last_request: Optional[dict[str, Any]] = None  # {text, phrase, language}
        self._pending_clarification = False
        self._last_query: Optional[dict[str, Any]] = None  # last read-only overview {topic, unresolved}
        self._audio_rejected_notice = False
        self._last_audio_at: Optional[int] = None
        self._audio_pending = False  # audio sent since the last stream end / completed turn
        self._state_name = "idle"
        self._watchdog: Optional[asyncio.Task] = None
        self._last_fragment_at: float = 0.0
        self._last_fragment_ms: Optional[int] = None
        self._commit_turns: dict[str, Turn] = {}  # work order id → turn whose t6_commit is pending
        self.confirm_transcript_wait_s = 1.5  # max wait for lagging input transcription before confirm
        self.metrics: dict[str, Any] = {
            "turns": 0,
            "toolCalls": 0,
            "interruptions": 0,
            "liveReconnects": 0,
            "audioBytesIn": 0,
            "audioBytesOut": 0,
            "latency": [],
            "diagnostics": [],
        }
        self.connect_ms: Optional[int] = None  # Gemini Live connect duration for this session (None if not attempted)

    # ───────────────────────── output ─────────────────────────
    async def send(self, frame: dict[str, Any]) -> None:
        if self.closed:
            return
        async with self._send_lock:
            try:
                await self._send_json_raw(frame)
            except Exception:  # noqa: BLE001 - socket gone
                self.closed = True

    async def send_audio_out(self, data: bytes) -> None:
        if self.closed:
            return
        async with self._send_lock:
            try:
                await self._send_bytes_raw(data)
            except Exception:  # noqa: BLE001
                self.closed = True

    async def set_state(self, state: str) -> None:
        self._state_name = state
        if self._watchdog is not None and not self._watchdog.done():
            self._watchdog.cancel()
        self._watchdog = None
        if state == "processing":
            self._watchdog = asyncio.create_task(self._processing_watchdog())
        await self.send({"type": "state", "state": state})

    async def _processing_watchdog(self) -> None:
        """Never leave the client in 'thinking' forever: if nothing happens for a while, say so and recover."""
        try:
            await asyncio.sleep(self.PROCESSING_TIMEOUT_S)
        except asyncio.CancelledError:
            return
        if self.closed or self._state_name != "processing" or self._live_tasks or self._offline_lock.locked():
            return
        self._audio_pending = False
        await self.send_error("NO_RESPONSE", "The assistant did not answer. Please try again.", True)
        self._state_name = "awaiting_confirmation" if self.proposal else ("listening" if self.mode == "GEMINI_LIVE" else "idle")
        await self.send({"type": "state", "state": self._state_name})

    async def send_error(self, code: str, message: str, retryable: bool) -> None:
        await self.send({"type": "error", "code": code, "message": message, "retryable": retryable})

    async def workflow_update(
        self, stage: str, asset_id: Optional[str], work_order: Optional[dict], evidence: Optional[dict], message: str
    ) -> None:
        await self.send(
            {
                "type": "workflow.update",
                "stage": stage,
                "assetId": asset_id,
                "workOrder": work_order,
                "evidence": evidence,
                "message": message,
            }
        )

    def _spawn(self, coro) -> asyncio.Task:
        task = asyncio.create_task(coro)
        self._bg.add(task)
        task.add_done_callback(self._bg.discard)
        return task

    # ───────────────────────── turns and latency ─────────────────────────
    def new_turn(self, kind: str) -> Turn:
        # The session part keeps ids unique when the browser reconnects and starts a new gateway session.
        self.turn = Turn(id=f"{(self.session_id or 'nosession')[:8]}-t{next(self._turn_counter)}", kind=kind)
        if kind != "system":
            self.metrics["turns"] += 1
        return self.turn

    def ensure_user_turn(self, kind: str = "voice", *, new_speech: bool = False) -> Turn:
        """The turn that user input belongs to now. ``new_speech``: the worker has just started to speak."""
        t = self.turn
        if t is None or t.completed or t.user_final or t.kind != kind:
            return self.new_turn(kind)
        if t.model_started:
            late = time.monotonic() - self._last_fragment_at > TRANSCRIPT_LAG_S
            if new_speech or late or not t.user_text:
                return self.new_turn(kind)
        return t

    def mark(self, key: str, turn: Optional[Turn] = None, value: Optional[int] = None) -> None:
        t = turn or self.turn
        if t is not None and key not in t.marks:
            t.marks[key] = value if value is not None else now_ms()

    async def emit_latency(self, turn: Optional[Turn] = None, force: bool = False) -> None:
        t = turn or self.turn
        if t is None or "t0_endOfSpeech" not in t.marks:
            return
        if t.latency_sent and not force:
            return
        t.latency_sent = True
        marks = {k: v for k, v in t.marks.items()}
        cid = diagnostics.correlation_id(self.session_id, t.id)
        await self.send({"type": "latency", "turnId": t.id, "correlationId": cid, "marks": marks})
        self.metrics["latency"] = [m for m in self.metrics["latency"] if m.get("turnId") != t.id]
        self.metrics["latency"].append({"turnId": t.id, "kind": t.kind, **marks})
        self.metrics["latency"] = self.metrics["latency"][-100:]
        record = diagnostics.build_record(
            session_id=self.session_id, turn_id=t.id, kind=t.kind, mode=self.mode, marks=marks, tools=t.tools,
            interrupted=t.interrupted, connect_ms=self.connect_ms,
        )
        diagnostics.emit(record)
        diag = [d for d in self.metrics["diagnostics"] if d.get("turnId") != t.id]
        diag.append(record)
        self.metrics["diagnostics"] = diag[-50:]

    async def record_user_utterance(self, text: str, turn: Turn) -> Utterance:
        text = text.strip()
        turn.user_text = text
        turn.user_final = True
        self.last_utterance = Utterance(text=text, turn_id=turn.id, seq=next(self._seq))
        await self.send({"type": "transcript", "role": "user", "text": text, "final": True, "turnId": turn.id})
        return self.last_utterance

    async def _finalize_user_transcript(self, turn: Optional[Turn] = None) -> None:
        t = turn or self.turn
        if t is not None and t.user_text and not t.user_final:
            await self.record_user_utterance(t.user_text, t)

    # ───────────────────────── 3D context ─────────────────────────
    def _update_context(self, ctx: Any) -> bool:
        """Take the known keys only, as one short line each: these values end up in a model prompt."""
        if not isinstance(ctx, dict):
            return False
        for key in ("selectedAssetId", "currentZoneId", "viewMode"):
            if key in ctx:
                value = ctx[key]
                self.context[key] = " ".join(value.split())[:MAX_CONTEXT_CHARS] if isinstance(value, str) else None
        return True

    def _context_line(self) -> str:
        c = self.context
        return (
            f"[context] Selected asset in 3D view: {c.get('selectedAssetId') or 'none'}; "
            f"current zone: {c.get('currentZoneId') or 'unknown'}; view: {c.get('viewMode') or 'unknown'}."
        )

    async def _inject_context(self, force: bool = False) -> None:
        if self.live is None:
            return
        snap = dict(self.context)
        if not force and snap == self._context_sent:
            return
        self._context_sent = snap
        await self.live.send_text_turn(self._context_line(), turn_complete=False)
