"""Gemini Live conversation: server messages to browser frames, barge-in, tool calls and reconnects."""
from __future__ import annotations

import asyncio
import logging
import time
import uuid
from typing import Any, Optional

from services.redact import redact_text

from .session import Turn, now_ms
from .tools import VoiceTools

log = logging.getLogger("factoryverse.voice.gateway")


class LiveTurns(VoiceTools):
    async def _live_text_turn(self, text: str) -> None:
        # Typing while the assistant speaks is a barge-in: a new turn makes the server drop the old answer, so stop
        # its audio here as well. Its late `interrupted` / `turn_complete` must not touch the new turn.
        if self._speaking is not None:
            await self._interrupt_speech()
        turn = self.new_turn("text")
        self.mark("t0_endOfSpeech", turn)
        await self.record_user_utterance(text, turn)
        await self.set_state("processing")
        if not await self.live.send_text_turn(f"{self._context_line()}\n{text}", turn_complete=True):
            await self.send_error("LIVE_RECONNECTING", "The voice connection is reconnecting; please send that again.", True)
            await self.set_state("connecting")

    # ───────────────────────── server messages ─────────────────────────
    async def on_live_message(self, msg: Any) -> None:
        """Translate one google.genai LiveServerMessage into gateway frames."""
        va = getattr(msg, "voice_activity", None)
        if va is not None and getattr(va, "voice_activity_type", None) is not None:
            await self._on_voice_activity(str(getattr(va.voice_activity_type, "value", va.voice_activity_type)))
        sc = getattr(msg, "server_content", None)
        if sc is not None:
            await self._on_server_content(sc)
        tc = getattr(msg, "tool_call", None)
        if tc is not None and tc.function_calls:
            await self._on_tool_calls(tc.function_calls)
        tcc = getattr(msg, "tool_call_cancellation", None)
        if tcc is not None and tcc.ids:
            await self._on_tool_cancellation(tcc.ids)

    async def _on_voice_activity(self, activity: str) -> None:
        if activity == "ACTIVITY_START":
            self.ensure_user_turn("voice", new_speech=True)
            await self.set_state("listening")
        elif activity == "ACTIVITY_END":
            self.mark("t0_endOfSpeech", self.ensure_user_turn("voice"))
            await self.set_state("processing")

    async def _on_server_content(self, sc: Any) -> None:
        it = getattr(sc, "input_transcription", None)
        if it is not None and getattr(it, "text", None):
            await self._on_user_fragment(it)
        if getattr(sc, "interrupted", None):
            await self._interrupt_speech()
            await self.set_state("interrupted")
        mt = getattr(sc, "model_turn", None)
        for part in (mt.parts or []) if mt is not None else []:
            blob = getattr(part, "inline_data", None)
            if blob is not None and blob.data and str(blob.mime_type or "").startswith("audio/"):
                await self._on_model_audio(blob.data)
        ot = getattr(sc, "output_transcription", None)
        if ot is not None and getattr(ot, "text", None):
            t = await self._model_activity()
            t.assistant_text += ot.text
            await self.send({"type": "transcript", "role": "assistant", "text": t.assistant_text, "final": False, "turnId": t.id})
        if getattr(sc, "turn_complete", None):
            await self._on_turn_complete()

    async def _on_user_fragment(self, fragment: Any) -> None:
        t = self.ensure_user_turn("voice")
        self._last_fragment_at = time.monotonic()
        self._last_fragment_ms = now_ms()
        self.mark("t3_firstTranscript", t)
        t.user_text = (t.user_text + fragment.text) if t.user_text else fragment.text.lstrip()
        await self.send({"type": "transcript", "role": "user", "text": t.user_text, "final": False, "turnId": t.id})
        if getattr(fragment, "finished", None):
            await self._finalize_user_transcript()

    async def _on_model_audio(self, data: bytes) -> None:
        t = await self._model_activity()
        if "t2_firstAudio" not in t.marks:
            self.mark("t2_firstAudio", t)
            await self.set_state("speaking")
        self.metrics["audioBytesOut"] += len(data)
        await self.send_audio_out(data)

    async def _on_tool_calls(self, function_calls: list[Any]) -> None:
        t = await self._model_activity()
        calls: list[tuple[str, str, dict[str, Any]]] = []
        for fc in function_calls:
            call_id = fc.id or str(uuid.uuid4())
            if not self._seen_calls.add(call_id, fc.name or ""):
                log.info("ignored repeated tool call %s (%s)", call_id, fc.name)
                continue
            calls.append((call_id, fc.name or "", dict(fc.args or {})))
        if calls:
            key = calls[0][0]
            task = asyncio.create_task(self._run_live_tools(calls, t, getattr(self.live, "epoch", 0)))
            self._live_tasks[key] = task
            task.add_done_callback(lambda _t, k=key: self._live_tasks.pop(k, None))

    async def _on_tool_cancellation(self, call_ids: list[str]) -> None:
        for cid in call_ids:
            name = self._seen_calls.get(cid)
            if name is None:
                continue  # nothing to cancel
            self._cancelled_calls.add(cid)
            await self.send({"type": "tool.result", "callId": cid, "name": name, "ok": False,
                             "summary": "Cancelled by the model (barge-in); backend calls already made are kept."})

    async def on_live_status(self, status: str, info: dict[str, Any]) -> None:
        if status == "reconnecting":
            self.metrics["liveReconnects"] += 1
            await self._close_spoken_turn()  # whatever comes after the reconnect is a new answer
            self._interrupted_open = False
            await self.set_state("connecting")
            await self.send_error("LIVE_RECONNECTING", redact_text(f"Gemini Live connection lost; reconnecting ({info})."), True)
        elif status == "reconnected":
            self._audio_rejected_notice = False
            await self._inject_context(force=True)
            await self.set_state("listening")
            await self._deliver_pending_results()
        elif status == "failed":
            await self.send_error("LIVE_FAILED", "Gemini Live could not be reconnected. Start a new session.", True)
            await self.set_state("error")
        elif status == "go_away":
            log.info("Live go_away %s", info)

    # ───────────────────────── the spoken turn ─────────────────────────
    async def _model_activity(self) -> Turn:
        """The turn this model output belongs to (stamps t0/t1 on the first output)."""
        t = self._speaking
        if t is None or t.completed:
            t = self.turn
            if t is None or t.completed:
                t = self.new_turn("system")
            self._speaking = t
            self._last_spoken_id = t.id
            self._interrupted_open = False
        if "t0_endOfSpeech" not in t.marks and t.kind == "voice":
            # No explicit end-of-speech signal (continuous mic, no VAD event): best estimate is the
            # later of the last audio frame received and the last input-transcription fragment.
            approx = max(self._last_audio_at or 0, self._last_fragment_ms or 0)
            if approx:
                t.marks["t0_endOfSpeech"] = approx
        self.mark("t1_firstResponse", t)
        t.model_started = True
        return t

    async def _on_turn_complete(self) -> None:
        """The model's turn is over (``generation_complete`` alone is not: audio may still be on its way)."""
        t = await self._close_spoken_turn()
        if t is None:
            if self._interrupted_open:
                # Only closes the answer that was interrupted; the worker may already be in a new turn.
                self._interrupted_open = False
                if self.turn is None or self.turn.completed:
                    await self.set_state("awaiting_confirmation" if self.proposal else "listening")
                return
            t = self.turn  # the model had nothing to say
            if t is not None and not t.completed:
                await self._finalize_user_transcript(t)
                t.completed = True
        self._interrupted_open = False
        if t is not None:
            await self.emit_latency(t)
        if self.turn is None or self.turn.completed:
            self._audio_pending = False
            await self.set_state("awaiting_confirmation" if self.proposal else "listening")

    async def _interrupt_speech(self) -> None:
        closed = await self._close_spoken_turn(interrupted=True)
        self._interrupted_open = True
        turn_id = closed.id if closed is not None else self._last_spoken_id
        if turn_id is not None:  # always sent: audio of an already completed turn can still be playing
            await self.send({"type": "interrupted", "turnId": turn_id})
        if closed is not None:
            self.metrics["interruptions"] += 1
            await self.emit_latency(closed)

    async def _close_spoken_turn(self, *, interrupted: bool = False) -> Optional[Turn]:
        """End the turn the model was answering, exactly once. A newer user turn is left alone."""
        t, self._speaking = self._speaking, None
        if t is None or t.completed:
            return None
        await self._finalize_user_transcript(t)
        if t.assistant_text:
            await self.send({"type": "transcript", "role": "assistant", "text": t.assistant_text, "final": True, "turnId": t.id})
        t.interrupted = interrupted
        t.completed = True
        return t

    # ───────────────────────── tool calls ─────────────────────────
    async def _run_live_tools(self, calls: list[tuple[str, str, dict[str, Any]]], turn: Turn, epoch: int) -> None:
        """Run the calls of one model message in order and answer them together: separate answers would each make
        the model speak."""
        answers: list[tuple[str, str, dict[str, Any]]] = []
        for call_id, name, args in calls:
            if call_id in self._cancelled_calls:  # cancelled before it started: no side effects
                self._cancelled_calls.discard(call_id)
                continue
            result = await self.execute_tool(name, args, call_id=call_id, turn=turn)
            if call_id in self._cancelled_calls:
                self._cancelled_calls.discard(call_id)
                if result.get("sideEffect") and self.live is not None:
                    await self.live.send_text_turn(f"[system] Result of the cancelled {name} call: {result.get('summary')}", turn_complete=False)
                continue
            answers.append((call_id, name, self._model_view(result)))
        if not answers or self.live is None:
            return
        if not await self.live.send_tool_responses(answers, epoch=epoch):
            self._undelivered.extend(f"{name}: {view.get('say') or view.get('readbackText') or view.get('summary') or ''}"
                                     for _, name, view in answers)
            if self.live.connected and self.live.epoch != epoch:
                await self._deliver_pending_results()  # already reconnected; otherwise sent on "reconnected"

    async def _deliver_pending_results(self) -> None:
        """The connection that asked for these results is gone: pass them on once, as one message."""
        if not self._undelivered or self.live is None:
            return
        pending, self._undelivered = self._undelivered, []
        text = "[system] The connection dropped while you were working. Results: " + " | ".join(pending) + " Tell the worker briefly."
        if not await self.live.send_text_turn(text, turn_complete=True):
            self._undelivered = pending + self._undelivered

    @staticmethod
    def _model_view(result: dict[str, Any]) -> dict[str, Any]:
        """What the Live model sees: never the confirmation token, and each sentence once (the same text under
        several keys invites the model to read it out more than once)."""
        view = {k: v for k, v in result.items() if k not in ("confirmationToken", "workOrder", "evidence", "sideEffect")}
        say, readback, summary = view.get("say"), view.get("readbackText"), view.get("summary")
        if summary and summary in (say, readback):
            del view["summary"]
        if say and readback and readback in say:
            del view["readbackText" if say != readback else "say"]
        return view
