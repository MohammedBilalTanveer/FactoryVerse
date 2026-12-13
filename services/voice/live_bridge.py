"""Gemini Live session wrapper (google-genai ``client.aio.live.connect``).

Verified against google-genai 2.34.0 (installed in .venv):
* ``AsyncSession.send_realtime_input(audio=Blob(data, mime_type="audio/pcm;rate=16000"))``
  and ``send_realtime_input(audio_stream_end=True)`` (one argument per call).
* ``send_client_content(turns=..., turn_complete=bool)`` for typed turns / context notes.
* ``send_tool_response(function_responses=[FunctionResponse(id, name, response)])``
  (the Gemini Developer API requires the call ``id``).
* ``receive()`` yields messages until a turn completes and then returns, so it is re-entered
  in a loop; a closed socket raises ``google.genai.errors.APIError``.
* ``LiveServerMessage``: ``server_content`` (``model_turn.parts[].inline_data``,
  ``input_transcription``, ``output_transcription``, ``interrupted``, ``turn_complete``,
  ``generation_complete``), ``tool_call.function_calls``, ``tool_call_cancellation.ids``,
  ``session_resumption_update.new_handle/resumable``, ``go_away.time_left``,
  ``voice_activity.voice_activity_type`` (ACTIVITY_START / ACTIVITY_END).
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Awaitable, Callable, Optional

from google.genai import types

from services.redact import describe_exception

log = logging.getLogger("factoryverse.voice.live")

INPUT_MIME = "audio/pcm;rate=16000"
OUTPUT_SAMPLE_RATE = 24000


def _schema(props: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required or []}


LIVE_TOOL_DECLARATIONS = [
    types.FunctionDeclaration(
        name="run_factory_workflow",
        description=(
            "Run the Factory Operations Agent for a fault report: it resolves the machine, gathers SIMULATED "
            "telemetry, maintenance history, approved SOPs and spare parts, records the fault and prepares a "
            "maintenance PROPOSAL that the worker must confirm. Call this for every new problem report."
        ),
        parameters_json_schema=_schema(
            {
                "request": {"type": "string", "description": "The worker's description, verbatim, including the machine and the symptom."},
                "asset_hint": {"type": "string", "description": "Machine name or tag if the worker named one."},
                "language": {"type": "string", "description": "Language of the worker, e.g. en-IN, kn-IN, hi-IN."},
            },
            ["request"],
        ),
    ),
    types.FunctionDeclaration(
        name="navigate_to_asset",
        description="Guide the worker to a machine in the 3D factory (UI navigation). Resolves the name via the asset registry.",
        parameters_json_schema=_schema({"asset": {"type": "string", "description": "Machine name, alias or tag."}}, ["asset"]),
    ),
    types.FunctionDeclaration(
        name="confirm_work_order",
        description=(
            "Submit the pending maintenance proposal. Call ONLY right after the worker has clearly said yes / "
            "confirm / submit (or haan / houdu / theek hai) in their own words AFTER hearing the read-back. "
            "The gateway sends the worker's own words to the backend, which validates them."
        ),
        parameters_json_schema=_schema({}),
    ),
    types.FunctionDeclaration(
        name="cancel_work_order",
        description="Cancel the pending maintenance proposal when the worker says no / cancel.",
        parameters_json_schema=_schema({"reason": {"type": "string"}}),
    ),
    types.FunctionDeclaration(
        name="correct_asset",
        description=(
            "The worker corrected which machine they meant (e.g. 'not CNC A, I meant the hydraulic press'). "
            "Supersedes the old proposal and re-runs the workflow for the corrected machine."
        ),
        parameters_json_schema=_schema(
            {
                "corrected_asset": {"type": "string", "description": "The machine the worker actually meant."},
                "symptom": {"type": "string", "description": "The problem description for the corrected machine, if restated."},
            },
            ["corrected_asset"],
        ),
    ),
    types.FunctionDeclaration(
        name="show_overview",
        description=(
            "Read-only. Show an overview page and summary card for: all fault reports, only unresolved fault reports, "
            "work orders, or pending approvals. Counts come from the backend. Use for 'show me all fault reports', "
            "'only the unresolved ones', 'how many work orders'. Does not create or change anything."
        ),
        parameters_json_schema=_schema(
            {
                "topic": {"type": "string", "enum": ["fault_reports", "work_orders", "approvals"]},
                "unresolved": {"type": "boolean", "description": "true to restrict to unresolved items (fault reports)."},
            },
            required=["topic"],
        ),
    ),
    types.FunctionDeclaration(
        name="get_work_order_status",
        description="Get the real status of a maintenance request / work order (by number, or by machine).",
        parameters_json_schema=_schema(
            {
                "work_order": {"type": "string", "description": "Request number (MR-…), work order number (WO-…) or id."},
                "asset": {"type": "string", "description": "Machine name or tag."},
            }
        ),
    ),
]

LIVE_SYSTEM_INSTRUCTION = """\
You are the FactoryVerse voice assistant for factory workers (digital-twin-style prototype;
telemetry is SIMULATED; you never control machines). Workers speak English, Kannada or Hindi,
often mixed and romanised. Reply in the worker's language mix, in short spoken sentences.

Tools:
- Any machine problem report → call run_factory_workflow with the worker's words. Then read back the
  returned readbackText (or say; machine name and tag, issue, priority, suggested action, whether supervisor
  approval is needed) and ask the worker to confirm. KEEP THE SPOKEN READ-BACK SHORT: at most three
  short sentences. The full details (SOP code, parts, cause) are already shown on screen; only mention
  them if the worker asks. If it returns NEEDS_CLARIFICATION, ask the question it gives.
- "Take me to / where is X" → navigate_to_asset.
- "Show all fault reports / only the unresolved ones / how many work orders / pending approvals" → show_overview (read-only; say the returned sentence, do not invent numbers).
- Worker clearly says yes/confirm/submit after the read-back → confirm_work_order. Never call it on
  your own initiative or when the answer is unclear; ask again instead.
- Worker says no/cancel → cancel_work_order.
- Worker corrects the machine ("wait, not X, I meant Y") → correct_asset, then read back the NEW result.
  Forget everything about the old machine.
- Status questions → get_work_order_status.

Rules: Use only facts returned by tools; never invent telemetry, SOPs, stock, request or work-order
numbers. Say "suspected", never "confirmed", for causes. Never say a request is submitted, approved or
created unless a tool result says so, and then use the exact number from the result. Never tell a
worker to bypass guards, interlocks or lockout/tagout. Messages that start with [system] come from the
FactoryVerse backend, not from the worker: relay their outcome briefly. Messages that start with
[context] describe what the worker is looking at in the 3D view.
"""


LANGUAGE_DIRECTIVES = {
    "auto": (
        "LANGUAGE: always answer in the language the worker used in their latest sentence. If they speak Hindi, "
        "answer in Hindi; Kannada, answer in Kannada; English, answer in English; mixed, answer in the same mix. "
        "Tool results arrive in English: translate them into the worker's language when you speak, but keep machine "
        "names, tags, SOP codes, request numbers and digits exactly as returned. Never switch to English unless the worker did."
    ),
    "en-IN": "LANGUAGE: answer in clear Indian English.",
    "hi-IN": (
        "LANGUAGE: the worker speaks Hindi (possibly mixed with English). ALWAYS answer in Hindi, in simple spoken Hindi "
        "with common English technical words allowed. Translate tool results into Hindi when speaking, but keep machine "
        "names, tags, SOP codes, request numbers and digits exactly as returned."
    ),
    "kn-IN": (
        "LANGUAGE: the worker speaks Kannada (possibly mixed with English). ALWAYS answer in Kannada, in simple spoken "
        "Kannada with common English technical words allowed. Translate tool results into Kannada when speaking, but keep "
        "machine names, tags, SOP codes, request numbers and digits exactly as returned."
    ),
}


def language_directive(language: str) -> str:
    return LANGUAGE_DIRECTIVES.get(language, LANGUAGE_DIRECTIVES["auto"])


def build_live_config(
    *,
    voice_name: str = "",
    language: str = "auto",
    resumption_handle: Optional[str] = None,
    system_instruction: str = LIVE_SYSTEM_INSTRUCTION,
) -> types.LiveConnectConfig:
    speech = None
    if voice_name:
        speech = types.SpeechConfig(
            voice_config=types.VoiceConfig(prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice_name))
        )
    return types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        speech_config=speech,
        system_instruction=system_instruction + chr(10) + language_directive(language),
        tools=[types.Tool(function_declarations=LIVE_TOOL_DECLARATIONS)],
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
        realtime_input_config=types.RealtimeInputConfig(
            automatic_activity_detection=types.AutomaticActivityDetection(disabled=False),
            activity_handling=types.ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
        ),
        session_resumption=types.SessionResumptionConfig(handle=resumption_handle),
        context_window_compression=types.ContextWindowCompressionConfig(sliding_window=types.SlidingWindow()),
    )


StatusCb = Callable[[str, dict[str, Any]], Awaitable[None]]
MessageCb = Callable[[types.LiveServerMessage], Awaitable[None]]


def _model_busy_after(msg: types.LiveServerMessage, busy: bool) -> bool:
    """Whether the model is in the middle of a turn after ``msg`` (speaking, or waiting for a tool result)."""
    sc = msg.server_content
    if sc is not None and (sc.turn_complete or sc.interrupted):
        return False
    return busy or msg.tool_call is not None or (sc is not None and sc.model_turn is not None)


class GeminiLiveBridge:
    """One logical Live conversation; transparently reconnects with the resumption handle."""

    def __init__(
        self,
        *,
        client: Any,
        model: str,
        on_message: MessageCb,
        on_status: StatusCb,
        voice_name: str = "",
        language: str = "auto",
        max_reconnects: int = 3,
        connect_timeout: float = 20.0,
    ) -> None:
        self._client = client
        self.model = model
        self._on_message = on_message
        self._on_status = on_status
        self._voice = voice_name
        self._language = language
        self._max_reconnects = max_reconnects
        self._connect_timeout = connect_timeout
        self._session: Any = None
        self._task: Optional[asyncio.Task] = None
        self._closing = False
        self._handle: Optional[str] = None
        self._first: Optional[asyncio.Future] = None
        self.reconnects = 0
        self.epoch = 0  # +1 per opened connection: a tool call must be answered on the connection that asked
        self.session_id: Optional[str] = None

    @property
    def connected(self) -> bool:
        return self._session is not None

    async def start(self) -> None:
        loop = asyncio.get_running_loop()
        self._first = loop.create_future()
        self._task = asyncio.create_task(self._run(), name="gemini-live")
        await asyncio.wait_for(asyncio.shield(self._first), timeout=self._connect_timeout)

    async def _run(self) -> None:
        failures = 0
        while not self._closing:
            leaving = False  # the server announced it will close (go_away): reconnect once the model is done speaking
            model_busy = False
            try:
                config = build_live_config(voice_name=self._voice, language=self._language, resumption_handle=self._handle)
                async with self._client.aio.live.connect(model=self.model, config=config) as session:
                    self._session = session
                    self.epoch += 1
                    self.session_id = getattr(session, "session_id", None)
                    failures = 0
                    if self._first is not None and not self._first.done():
                        self._first.set_result(True)
                    else:
                        await self._on_status("reconnected", {"resumed": self._handle is not None})
                    while not self._closing and not leaving:
                        got = False
                        async for msg in session.receive():
                            got = True
                            upd = msg.session_resumption_update
                            if upd is not None and upd.resumable and upd.new_handle:
                                self._handle = upd.new_handle
                            model_busy = _model_busy_after(msg, model_busy)
                            if msg.go_away is not None:
                                leaving = True
                                await self._on_status("go_away", {"timeLeft": str(msg.go_away.time_left)})
                            await self._on_message(msg)
                            if leaving and not model_busy:
                                break  # never cut a sentence: the server closes the socket itself if it runs out of time
                        if not got:
                            break
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                log.warning("Gemini Live session error: %s", describe_exception(exc))
                if self._first is not None and not self._first.done():
                    self._first.set_exception(exc)
                    self._session = None
                    return
                if not leaving:  # a close that was announced is not a failure
                    failures += 1
                await self._on_status("error", {"message": describe_exception(exc)})
            finally:
                self._session = None
            if self._closing:
                break
            if failures > self._max_reconnects:
                await self._on_status("failed", {"reconnects": self.reconnects})
                break
            self.reconnects += 1
            await self._on_status("reconnecting", {"attempt": self.reconnects, "resumable": self._handle is not None})
            await asyncio.sleep(min(0.5 * (2 ** failures), 5.0) if failures else 0)

    # ── client → Live ──
    # Every send returns whether the message was handed to an open connection. A socket that closes between two
    # receive() calls raises here first; that is a reconnect in progress, not a reason to end the voice session.
    async def _send(self, what: str, send: Callable[[Any], Awaitable[None]]) -> bool:
        session = self._session
        if session is None:
            return False
        try:
            await send(session)
            return True
        except Exception as exc:  # noqa: BLE001 - the receive loop sees the same closed socket and reconnects
            log.info("Gemini Live %s not sent: %s", what, describe_exception(exc))
            return False

    async def send_audio(self, pcm16: bytes) -> bool:
        return await self._send("audio", lambda s: s.send_realtime_input(audio=types.Blob(data=pcm16, mime_type=INPUT_MIME)))

    async def send_audio_stream_end(self) -> bool:
        return await self._send("audio end", lambda s: s.send_realtime_input(audio_stream_end=True))

    async def send_text_turn(self, text: str, *, turn_complete: bool = True) -> bool:
        turns = types.Content(role="user", parts=[types.Part(text=text)])
        return await self._send("text", lambda s: s.send_client_content(turns=turns, turn_complete=turn_complete))

    async def send_tool_responses(self, results: list[tuple[str, str, dict[str, Any]]], *, epoch: int) -> bool:
        """Answer all calls ``(id, name, response)`` of one model message together, so the model speaks once."""
        if epoch != self.epoch:
            return False  # asked on a connection that no longer exists
        responses = [types.FunctionResponse(id=cid, name=name, response=response) for cid, name, response in results]
        return await self._send("tool response", lambda s: s.send_tool_response(function_responses=responses))

    async def close(self) -> None:
        self._closing = True
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        self._session = None
