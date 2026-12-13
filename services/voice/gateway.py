"""Voice gateway session: protocol state machine for one ``/ws/voice`` connection.

Implements API_CONTRACTS.md §6: the session lifecycle and the client frames live here, the conversation in the layers
it inherits (see session.py). Transport-agnostic: the router feeds client frames in and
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
import logging
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from services.agent.tools import is_error
from services.config import gemini_credentials, resolve_auth
from services.redact import describe_exception

from .live_turns import LiveTurns
from .offline_turns import OfflineTurns
from .session import now_ms

log = logging.getLogger("factoryverse.voice.gateway")

OUTPUT_SAMPLE_RATE = 24000
INPUT_SAMPLE_RATE = 16000
SUPPORTED_LANGUAGES = ["auto", "en-IN", "kn-IN", "hi-IN"]

MAX_TEXT_CHARS = 2000  # one typed report
MAX_AUDIO_FRAME_BYTES = INPUT_SAMPLE_RATE * 2  # 1 s of PCM16; the browser sends 20 ms frames


class VoiceGateway(LiveTurns, OfflineTurns):
    # ───────────────────────── lifecycle ─────────────────────────
    def live_available(self) -> bool:
        return bool(self.settings.gemini_live_model.strip()) and gemini_credentials(self.settings) is not None and self._live_factory is not None

    async def start(self, msg: dict[str, Any]) -> None:
        if self.session_id is not None:
            await self._teardown_live()
            self._speaking = None
            self._interrupted_open = False
            self._undelivered.clear()
        if msg.get("inputSampleRate", INPUT_SAMPLE_RATE) != INPUT_SAMPLE_RATE:
            await self.send_error(
                "UNSUPPORTED_SAMPLE_RATE", f"inputSampleRate must be {INPUT_SAMPLE_RATE} (resample in the browser)", False
            )
            return
        lang = msg.get("language") or self.settings.voice_default_language or "auto"
        self.language = lang if lang in SUPPORTED_LANGUAGES else "auto"
        self._update_context(msg.get("context"))
        self.session_id = str(uuid.uuid4())
        self.proposal = None
        self.generation += 1
        await self.set_state("connecting")

        self.mode = "OFFLINE_TEXT"
        self.connect_ms = None
        live_error = await self._open_live() if self.live_available() else None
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
            self._log_offline_reason()
        self._start_events()
        if self.mode == "GEMINI_LIVE":
            await self._inject_context(force=True)
        await self.set_state("listening" if self.mode == "GEMINI_LIVE" else "idle")

    async def _open_live(self) -> Optional[str]:
        """Try to open Gemini Live; returns the (redacted) reason when that failed."""
        live_error: Optional[str] = None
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
        return live_error

    def _log_offline_reason(self) -> None:
        reason = []
        if not self.settings.gemini_live_model.strip():
            reason.append("GEMINI_LIVE_MODEL is not set")
        if gemini_credentials(self.settings) is None:
            reason.append("no Gemini credentials")
        log.info("voice session %s in OFFLINE_TEXT: %s", self.session_id, ", ".join(reason) or "live disabled")

    def _start_events(self) -> None:
        if self.events is not None or self._events_factory is None:
            return
        try:
            self.events = self._events_factory(self)
            self.events.start()
        except Exception as exc:  # noqa: BLE001
            log.warning("factory-events subscription failed: %r", exc)
            self.events = None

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
            if len(text) > MAX_TEXT_CHARS:
                await self.send_error("TEXT_TOO_LONG", f"Please keep a message under {MAX_TEXT_CHARS} characters.", False)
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
            if self._update_context(msg.get("context")):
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
        if len(data) > MAX_AUDIO_FRAME_BYTES:
            await self.send_error("BAD_AUDIO_FRAME", f"Audio frames must not exceed {MAX_AUDIO_FRAME_BYTES} bytes.", False)
            return
        self.metrics["audioBytesIn"] += len(data)
        self._last_audio_at = now_ms()
        self._audio_pending = True
        sent = await self.live.send_audio(data)
        if not sent and not self._audio_rejected_notice:
            self._audio_rejected_notice = True
            await self.send_error("LIVE_RECONNECTING", "Voice connection is reconnecting; audio was dropped.", True)
