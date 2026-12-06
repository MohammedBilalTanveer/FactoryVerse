"""Voice gateway session: protocol state machine for one ``/ws/voice`` connection.

Implements API_CONTRACTS.md §6. Transport-agnostic: the router feeds client frames in and
provides ``send_json`` / ``send_bytes``; tests drive it with fakes.

Safety properties (tested in services/tests):
* confirm_work_order passes only the latest *final user* utterance that arrived *after* the
  proposal was presented and was not used before; otherwise it refuses without calling the backend.
  The backend's validator decides (422 CONFIRMATION_* is surfaced verbatim).
* confirm / cancel / supersede use the worker's own JWT.
* correct_asset supersedes the active proposal first (so it can never be confirmed), bumps the
  workflow generation (results of in-flight runs from older generations are discarded and any
  proposal they created is superseded), then re-runs the workflow for the corrected asset.
* Work-order numbers are only ever read from backend responses / events.
* No audio is stored; only latency marks and counters are persisted.
"""
from __future__ import annotations

import asyncio
import itertools
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Optional

from services.agent.classifier import (
    correction_target,
    detect_language,
    extract_asset_phrase,
    is_affirmative,
    is_negative,
    is_status_query,
    navigation_target,
    normalise,
)
from services.agent.invoker import AgentInvoker
from services.agent.schemas import WorkflowRequest, WorkflowResult
from services.agent.tools import is_error
from services.config import ServiceSettings, resolve_auth
from services.redact import describe_exception, redact_text

from . import diagnostics
from .read_queries import build_fault_report_summary, build_work_order_summary, classify_read_query
from .backend_api import ServiceApi, WorkerApi

log = logging.getLogger("factoryverse.voice.gateway")

OFFLINE_PREFIX = "[offline rules, no LLM] "
OUTPUT_SAMPLE_RATE = 24000
INPUT_SAMPLE_RATE = 16000
SUPPORTED_LANGUAGES = ["auto", "en-IN", "kn-IN", "hi-IN"]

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
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
_NUMBER_RE = re.compile(r"\b(WO-\d{4}-\d+|MR-\d+)\b", re.I)

SendJson = Callable[[dict[str, Any]], Awaitable[None]]
SendBytes = Callable[[bytes], Awaitable[None]]


def now_ms() -> int:
    return int(time.time() * 1000)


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


class VoiceGateway:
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
        live_factory: Optional[Callable[["VoiceGateway"], Any]] = None,
        events_factory: Optional[Callable[["VoiceGateway"], Any]] = None,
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
        self.turn: Optional[Turn] = None
        self.last_utterance: Optional[Utterance] = None
        self.proposal: Optional[ActiveProposal] = None
        self.generation = 0
        self.tracked: dict[str, dict[str, Any]] = {}  # work order id → last known WorkOrder
        self._seen_events: set[str] = set()
        self._live_tasks: dict[str, asyncio.Task] = {}
        self._cancelled_calls: set[str] = set()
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

    # ───────────────────────── output helpers ─────────────────────────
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

    PROCESSING_TIMEOUT_S = 25.0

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

    # ───────────────────────── turns & latency ─────────────────────────
    def new_turn(self, kind: str) -> Turn:
        self.turn = Turn(id=f"t{next(self._turn_counter)}", kind=kind)
        if kind != "system":
            self.metrics["turns"] += 1
        return self.turn

    def ensure_user_turn(self, kind: str = "voice") -> Turn:
        t = self.turn
        if t is None or t.completed or t.user_final or t.kind != kind or (t.model_started and not t.user_text):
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

    # ───────────────────────── lifecycle ─────────────────────────
    def live_available(self) -> bool:
        from services.config import gemini_credentials

        return bool(self.settings.gemini_live_model.strip()) and gemini_credentials(self.settings) is not None and self._live_factory is not None

    async def start(self, msg: dict[str, Any]) -> None:
        if self.session_id is not None:
            await self._teardown_live()
        if msg.get("inputSampleRate", INPUT_SAMPLE_RATE) != INPUT_SAMPLE_RATE:
            await self.send_error(
                "UNSUPPORTED_SAMPLE_RATE", f"inputSampleRate must be {INPUT_SAMPLE_RATE} (resample in the browser)", False
            )
            return
        lang = msg.get("language") or self.settings.voice_default_language or "auto"
        self.language = lang if lang in SUPPORTED_LANGUAGES else "auto"
        if isinstance(msg.get("context"), dict):
            self.context.update(msg["context"])
        self.session_id = str(uuid.uuid4())
        self.proposal = None
        self.generation += 1
        await self.set_state("connecting")

        self.mode = "OFFLINE_TEXT"
        self.connect_ms = None
        live_error: Optional[str] = None
        if self.live_available():
            t_connect = time.perf_counter()
            try:
                self.live = self._live_factory(self)
                await self.live.start()
                self.mode = "GEMINI_LIVE"
            except BaseException as exc:  # noqa: BLE001 - incl. TimeoutError / CancelledError from wait_for
                if isinstance(exc, asyncio.CancelledError) and self.closed:
                    raise
                live_error = describe_exception(exc, self.settings.api_key, self.token)
                if isinstance(exc, asyncio.TimeoutError):
                    live_error = "TimeoutError: Gemini Live did not open within the connect timeout"
                # A half-open bridge must not linger (and keep reconnecting) behind an OFFLINE_TEXT label.
                await self._teardown_live()
            self.connect_ms = int((time.perf_counter() - t_connect) * 1000)
            self.metrics["connectMs"] = self.connect_ms
        await self._persist_start()
        auth = resolve_auth(self.settings)
        await self.send(
            {
                "type": "session.ready",
                "sessionId": self.session_id,
                "mode": self.mode,
                "liveModel": self.settings.gemini_live_model if self.mode == "GEMINI_LIVE" else None,
                "agentBackend": self.invoker.backend,
                "outputSampleRate": OUTPUT_SAMPLE_RATE,
                "languages": SUPPORTED_LANGUAGES,
                # additive: the credential path the process actually resolved (never a key) and connect time
                "authMode": auth.mode or "none",
                "connectMs": self.connect_ms,
            }
        )
        if live_error:
            await self.send_error(
                "LIVE_UNAVAILABLE", f"Gemini Live could not be opened ({live_error}); typed input only (OFFLINE_TEXT).", True
            )
        elif self.mode == "OFFLINE_TEXT":
            reason = []
            if not self.settings.gemini_live_model.strip():
                reason.append("GEMINI_LIVE_MODEL is not set")
            from services.config import gemini_credentials

            if gemini_credentials(self.settings) is None:
                reason.append("no Gemini credentials")
            log.info("voice session %s in OFFLINE_TEXT: %s", self.session_id, ", ".join(reason) or "live disabled")
        if self.events is None and self._events_factory is not None:
            try:
                self.events = self._events_factory(self)
                self.events.start()
            except Exception as exc:  # noqa: BLE001
                log.warning("factory-events subscription failed: %r", exc)
                self.events = None
        if self.mode == "GEMINI_LIVE":
            await self._inject_context(force=True)
        await self.set_state("listening" if self.mode == "GEMINI_LIVE" else "idle")

    async def _persist_start(self) -> None:
        if self.service_api is None:
            return
        body = {
            "id": self.session_id,
            "userId": self.user_id,
            "mode": self.mode,
            "agentBackend": self.invoker.backend,
            "language": self.language,
            "liveModel": self.settings.gemini_live_model if self.mode == "GEMINI_LIVE" else None,
            "startedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "metrics": {},
        }
        res = await self.service_api.create_voice_session(body)
        if is_error(res):
            log.warning("voice session not persisted: %s", res["error"])
            self.persisted_session_id = None
        else:
            self.persisted_session_id = str((res or {}).get("id") or self.session_id)

    async def _persist_end(self) -> None:
        if self.service_api is None or not self.persisted_session_id:
            return
        if self.live is not None:
            self.metrics["liveReconnects"] = getattr(self.live, "reconnects", 0)
        await self.service_api.patch_voice_session(
            self.persisted_session_id,
            {"endedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "metrics": self.metrics},
        )

    async def _teardown_live(self) -> None:
        for t in list(self._live_tasks.values()):
            t.cancel()
        self._live_tasks.clear()
        if self.live is not None:
            try:
                await self.live.close()
            except Exception:  # noqa: BLE001
                pass
            self.live = None

    async def close(self) -> None:
        if getattr(self, "_closed_done", False):
            return
        self._closed_done = True
        await self._teardown_live()
        if self.events is not None:
            await self.events.close()
            self.events = None
        if self._watchdog is not None:
            self._watchdog.cancel()
        for t in list(self._bg):
            t.cancel()
        try:
            await self._persist_end()
        except Exception:  # noqa: BLE001
            pass
        for c in (self.api, self.service_api):
            if c is not None:
                await c.aclose()
        self.closed = True

    # ───────────────────────── client frames ─────────────────────────
    async def handle_message(self, msg: dict[str, Any]) -> None:
        typ = msg.get("type")
        if typ == "session.start":
            await self.start(msg)
            return
        if typ == "session.end":
            await self.close()
            return
        if self.session_id is None:
            await self.send_error("SESSION_NOT_STARTED", "Send session.start first.", False)
            return
        if typ == "text.input":
            text = str(msg.get("text") or "").strip()
            if not text:
                return
            if self.mode == "GEMINI_LIVE" and self.live is not None:
                await self._live_text_turn(text)
            else:
                self._spawn(self._offline_turn_locked(text))
        elif typ == "audio.stream_end":
            self._audio_rejected_notice = False
            if self.mode == "GEMINI_LIVE" and self.live is not None:
                if not self._audio_pending:
                    return  # nothing was spoken since the last turn: do not enter 'processing' for no reason
                self._audio_pending = False
                turn = self.ensure_user_turn("voice")
                self.mark("t0_endOfSpeech", turn)
                await self.live.send_audio_stream_end()
                await self.set_state("processing")
        elif typ == "context.update":
            if isinstance(msg.get("context"), dict):
                self.context.update(msg["context"])
                if self.mode == "GEMINI_LIVE":
                    await self._inject_context()
        elif typ == "ui.event":
            await self._handle_ui_event(str(msg.get("event")), str(msg.get("workOrderId") or ""))
        else:
            await self.send_error("UNKNOWN_FRAME", f"Unknown frame type {typ!r}", False)

    async def handle_audio(self, data: bytes) -> None:
        if self.session_id is None:
            if not self._audio_rejected_notice:
                self._audio_rejected_notice = True
                await self.send_error("SESSION_NOT_STARTED", "Send session.start before audio.", False)
            return
        if self.mode != "GEMINI_LIVE" or self.live is None:
            if not self._audio_rejected_notice:
                self._audio_rejected_notice = True
                await self.send_error(
                    "AUDIO_NOT_AVAILABLE",
                    "This session is OFFLINE_TEXT (Gemini Live is not configured: needs GEMINI_LIVE_MODEL and Gemini "
                    "credentials). Audio was not processed; type your message instead.",
                    False,
                )
            return
        if len(data) % 2:
            await self.send_error("BAD_AUDIO_FRAME", "PCM16 frames must have an even number of bytes.", False)
            return
        self.metrics["audioBytesIn"] += len(data)
        self._last_audio_at = now_ms()
        self._audio_pending = True
        sent = await self.live.send_audio(data)
        if not sent and not self._audio_rejected_notice:
            self._audio_rejected_notice = True
            await self.send_error("LIVE_RECONNECTING", "Voice connection is reconnecting; audio was dropped.", True)

    # ───────────────────────── context ─────────────────────────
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

    # ───────────────────────── Live: text turns & server messages ─────────────────────────
    async def _live_text_turn(self, text: str) -> None:
        turn = self.new_turn("text")
        self.mark("t0_endOfSpeech", turn)
        await self.record_user_utterance(text, turn)
        await self.set_state("processing")
        await self.live.send_text_turn(f"{self._context_line()}\n{text}", turn_complete=True)

    async def _finalize_user_transcript(self) -> None:
        t = self.turn
        if t is not None and t.user_text and not t.user_final:
            await self.record_user_utterance(t.user_text, t)

    async def _model_activity(self) -> Turn:
        """First model output of a turn: finalise the user's words, stamp t0/t1."""
        t = self.turn
        if t is None or t.completed:
            t = self.new_turn("system")
        if "t0_endOfSpeech" not in t.marks and t.kind == "voice":
            # No explicit end-of-speech signal (continuous mic, no VAD event): best estimate is the
            # later of the last audio frame received and the last input-transcription fragment.
            approx = max(self._last_audio_at or 0, self._last_fragment_ms or 0)
            if approx:
                t.marks["t0_endOfSpeech"] = approx
        self.mark("t1_firstResponse", t)
        t.model_started = True
        return t

    async def on_live_message(self, msg: Any) -> None:
        """Translate one google.genai LiveServerMessage into gateway frames."""
        va = getattr(msg, "voice_activity", None)
        if va is not None and getattr(va, "voice_activity_type", None) is not None:
            vtype = str(getattr(va.voice_activity_type, "value", va.voice_activity_type))
            if vtype == "ACTIVITY_START":
                self.ensure_user_turn("voice")
                await self.set_state("listening")
            elif vtype == "ACTIVITY_END":
                self.mark("t0_endOfSpeech", self.ensure_user_turn("voice"))
                await self.set_state("processing")

        sc = getattr(msg, "server_content", None)
        if sc is not None:
            it = getattr(sc, "input_transcription", None)
            if it is not None and getattr(it, "text", None):
                t = self.ensure_user_turn("voice")
                self._last_fragment_at = time.monotonic()
                self._last_fragment_ms = now_ms()
                self.mark("t3_firstTranscript", t)
                t.user_text = (t.user_text + it.text) if t.user_text else it.text.lstrip()
                await self.send({"type": "transcript", "role": "user", "text": t.user_text, "final": False, "turnId": t.id})
                if getattr(it, "finished", None):
                    await self._finalize_user_transcript()
            if getattr(sc, "interrupted", None):
                t = self.turn
                if t is not None:
                    t.interrupted = True
                    self.metrics["interruptions"] += 1
                    if t.assistant_text:
                        await self.send({"type": "transcript", "role": "assistant", "text": t.assistant_text, "final": True, "turnId": t.id})
                    await self.send({"type": "interrupted", "turnId": t.id})
                    await self.emit_latency(t)
                    t.completed = True
                await self.set_state("interrupted")
            mt = getattr(sc, "model_turn", None)
            if mt is not None:
                for part in mt.parts or []:
                    blob = getattr(part, "inline_data", None)
                    if blob is not None and blob.data and str(blob.mime_type or "").startswith("audio/"):
                        t = await self._model_activity()
                        if "t2_firstAudio" not in t.marks:
                            self.mark("t2_firstAudio", t)
                            await self.set_state("speaking")
                        self.metrics["audioBytesOut"] += len(blob.data)
                        await self.send_audio_out(blob.data)
            ot = getattr(sc, "output_transcription", None)
            if ot is not None and getattr(ot, "text", None):
                t = await self._model_activity()
                t.assistant_text += ot.text
                await self.send({"type": "transcript", "role": "assistant", "text": t.assistant_text, "final": False, "turnId": t.id})
            if getattr(sc, "turn_complete", None):
                t = self.turn
                if t is not None and not t.completed:
                    await self._finalize_user_transcript()
                    if t.assistant_text:
                        await self.send({"type": "transcript", "role": "assistant", "text": t.assistant_text, "final": True, "turnId": t.id})
                    t.completed = True
                    await self.emit_latency(t)
                self._audio_pending = False
                await self.set_state("awaiting_confirmation" if self.proposal else "listening")

        tc = getattr(msg, "tool_call", None)
        if tc is not None and tc.function_calls:
            t = await self._model_activity()
            for fc in tc.function_calls:
                call_id = fc.id or str(uuid.uuid4())
                task = asyncio.create_task(self._run_live_tool(call_id, fc.name or "", dict(fc.args or {}), t))
                self._live_tasks[call_id] = task
                task.add_done_callback(lambda _t, cid=call_id: self._live_tasks.pop(cid, None))

        tcc = getattr(msg, "tool_call_cancellation", None)
        if tcc is not None and tcc.ids:
            for cid in tcc.ids:
                self._cancelled_calls.add(cid)
                await self.send({"type": "tool.result", "callId": cid, "name": "cancelled", "ok": False,
                                 "summary": "Cancelled by the model (barge-in); backend calls already made are kept."})

    async def on_live_status(self, status: str, info: dict[str, Any]) -> None:
        if status == "reconnecting":
            self.metrics["liveReconnects"] += 1
            await self.set_state("connecting")
            await self.send_error("LIVE_RECONNECTING", redact_text(f"Gemini Live connection lost; reconnecting ({info})."), True)
        elif status == "reconnected":
            self._audio_rejected_notice = False
            await self._inject_context(force=True)
            await self.set_state("listening")
        elif status == "failed":
            await self.send_error("LIVE_FAILED", "Gemini Live could not be reconnected. Start a new session.", True)
            await self.set_state("error")
        elif status == "go_away":
            log.info("Live go_away %s", info)

    async def _run_live_tool(self, call_id: str, name: str, args: dict[str, Any], turn: Turn) -> None:
        result = await self.execute_tool(name, args, call_id=call_id, turn=turn)
        if call_id in self._cancelled_calls:
            self._cancelled_calls.discard(call_id)
            if result.get("sideEffect") and self.live is not None:
                await self.live.send_text_turn(f"[system] Result of the cancelled {name} call: {result.get('summary')}", turn_complete=False)
            return
        if self.live is not None:
            await self.live.send_tool_response(call_id, name, self._model_view(result))

    @staticmethod
    def _model_view(result: dict[str, Any]) -> dict[str, Any]:
        """What the Live model sees: never the confirmation token."""
        return {k: v for k, v in result.items() if k not in ("confirmationToken", "workOrder", "evidence", "sideEffect")}

    # ───────────────────────── tool execution (shared by Live and offline) ─────────────────────────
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

    # nested agent tool activity → activity feed
    class _Observer:
        def __init__(self, gw: "VoiceGateway", generation: int) -> None:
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
        result = await self.invoker.run(req, user_id=self.user_id, observer=self._Observer(self, generation))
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

    @staticmethod
    def _strip_phrase(text: str, phrase: Optional[str]) -> str:
        if not phrase:
            return text
        out = text
        for tok in sorted(set(phrase.split()), key=len, reverse=True):
            out = re.sub(r"(?<![\w-])" + re.escape(tok) + r"(?![\w-])", " ", out, flags=re.I)
        return re.sub(r"\s+", " ", out).strip(" ,.-")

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

    # ───────────────────────── OFFLINE_TEXT turns ─────────────────────────
    async def _offline_turn_locked(self, text: str) -> None:
        async with self._offline_lock:
            try:
                await self.offline_turn(text)
            except Exception as exc:  # noqa: BLE001
                log.exception("offline turn failed")
                await self.send_error("GATEWAY_ERROR", describe_exception(exc, self.settings.api_key, self.token), True)

    def classify_offline_intent(self, text: str) -> tuple[str, dict[str, Any]]:
        has_context = self.proposal is not None or self._last_request is not None
        corr = correction_target(text)
        if corr and has_context:
            return "correct_asset", {"corrected_asset": corr}
        if self.proposal is not None and is_negative(text):
            return "cancel_work_order", {"reason": f"Worker said: {text}"[:300]}
        if is_affirmative(text) and not is_negative(text) and len(normalise(text).split()) <= 6:
            return "confirm_work_order", {}
        q = classify_read_query(text, self._last_query)
        if q:
            return "show_overview", q
        nav = navigation_target(text)
        if nav:
            return "navigate_to_asset", {"asset": nav}
        if is_status_query(text):
            m = _NUMBER_RE.search(text)
            phrase = extract_asset_phrase(_NUMBER_RE.sub(" ", text))
            return "get_work_order_status", {"work_order": m.group(1) if m else "", "asset": "" if m else phrase}
        if self._pending_clarification and self._last_request:
            phrase = extract_asset_phrase(text) or text
            # answer to "which machine?": keep the original description, resolve with the answer
            return "run_factory_workflow", {"request": f"{phrase}: {self._last_request['text']}", "asset_hint": phrase}
        return "run_factory_workflow", {"request": text}

    async def offline_turn(self, text: str) -> None:
        turn = self.new_turn("text")
        self.mark("t0_endOfSpeech", turn)
        await self.record_user_utterance(text, turn)
        await self.set_state("processing")
        name, args = self.classify_offline_intent(text)
        result = await self.execute_tool(name, args, turn=turn)
        say = str(result.get("say") or result.get("summary") or "")
        if result.get("stale"):
            return
        if say:
            self.mark("t1_firstResponse", turn)
            turn.assistant_text = OFFLINE_PREFIX + say
            await self.send({"type": "transcript", "role": "assistant", "text": turn.assistant_text, "final": True, "turnId": turn.id})
        turn.completed = True
        await self.emit_latency(turn)
        await self.set_state("awaiting_confirmation" if self.proposal else "idle")

    # ───────────────────────── UI events & factory events ─────────────────────────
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
        eid = ev.get("eventId")
        if eid:
            if eid in self._seen_events:
                return
            self._seen_events.add(eid)
        payload = ev.get("payload") or {}
        wo = payload.get("workOrder") if isinstance(payload, dict) else None
        wo_id = (wo or {}).get("id") or (ev.get("entityId") if ev.get("entityType") == "work_order" else None)
        if not wo_id or wo_id not in self.tracked:
            return
        prev_status = (self.tracked.get(wo_id) or {}).get("status")
        full = await self.api.get_work_order(wo_id)
        if not is_error(full) and isinstance(full, dict):
            wo = full
        if not wo:
            return
        self.tracked[wo_id] = wo
        status = str(wo.get("status"))
        if prev_status == status:
            return  # already reported to the browser (e.g. from our own confirm/supersede response)
        stage = STATUS_TO_STAGE.get(status, "PROPOSAL_READY")
        name = f"{wo.get('assetName')} ({wo.get('assetId')})"
        # Message and speech follow the work order's *current* backend status (events may be
        # processed late, e.g. after a reconnect catch-up), never the event name alone.
        speak = False
        if status in ("CREATED", "IN_PROGRESS", "COMPLETED") and wo.get("workOrderNumber"):
            msg = f"Work order {wo.get('workOrderNumber')} has been created for {name}."
            speak = prev_status not in ("CREATED", "IN_PROGRESS", "COMPLETED")
            ct = self._commit_turns.pop(wo_id, None)
            if ct is not None and "t6_commit" not in ct.marks:
                self.mark("t6_commit", ct)
                await self.emit_latency(ct, force=True)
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

    async def catch_up_events(self, since_event_id: Optional[str]) -> None:
        res = await self.api.events_since(since_event_id)
        if isinstance(res, list):
            for ev in res:
                await self.on_factory_event(ev)
