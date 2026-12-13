"""Typed turns without a language model (OFFLINE_TEXT): rules pick the tool."""
from __future__ import annotations

import logging
import re
from typing import Any

from services.agent.classifier import (
    correction_target,
    extract_asset_phrase,
    is_affirmative,
    is_negative,
    is_status_query,
    navigation_target,
    normalise,
)
from services.redact import describe_exception

from .read_queries import classify_read_query
from .session import OFFLINE_PREFIX
from .tools import VoiceTools

log = logging.getLogger("factoryverse.voice.gateway")

_NUMBER_RE = re.compile(r"\b(WO-\d{4}-\d+|MR-\d+)\b", re.I)


class OfflineTurns(VoiceTools):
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
