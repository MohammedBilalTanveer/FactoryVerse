"""Manual smoke checks against real Google services (TYPED-LIVE). Never run by the test suite.

    python -m services.smoke auth            # resolved credential path, no network
    python -m services.smoke typed           # one typed generate_content call with GEMINI_AGENT_MODEL
    python -m services.smoke live            # open one Gemini Live session, send one typed turn, close
    python -m services.smoke adk "<report>"  # one real local ADK run (needs the backend at FACTORYVERSE_API_BASE_URL)

Each command prints ONE JSON object: model id, auth mode, outcome, latency, redacted error. No key, token
or transcript text is printed (only lengths). Add ``--auth-mode api_key|vertex`` to override GEMINI_AUTH_MODE
for this process only.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from datetime import datetime, timezone
from typing import Any

from services.config import export_genai_env, load_settings, make_genai_client, resolve_auth
from services.redact import describe_exception


def _base(kind: str, settings) -> dict[str, Any]:
    auth = resolve_auth(settings)
    return {"check": kind, "date": datetime.now(timezone.utc).isoformat(timespec="seconds"), "auth": auth.public(), "outcome": "NOT RUN"}


async def typed(settings) -> dict[str, Any]:
    out = _base("TYPED-LIVE generate_content", settings)
    out["model"] = settings.gemini_agent_model
    if not settings.gemini_agent_model:
        out.update(outcome="BLOCKED", error="GEMINI_AGENT_MODEL is empty")
        return out
    t = time.perf_counter()
    try:
        client = make_genai_client(settings)
        resp = await client.aio.models.generate_content(model=settings.gemini_agent_model, contents="Reply with the single word: ready")
        out.update(outcome="PASS", latencyMs=round((time.perf_counter() - t) * 1000), replyChars=len(resp.text or ""))
    except Exception as exc:  # noqa: BLE001
        out.update(outcome="BLOCKED", latencyMs=round((time.perf_counter() - t) * 1000), error=describe_exception(exc, settings.api_key))
    return out


async def live(settings) -> dict[str, Any]:
    from google.genai import types

    from services.voice.live_bridge import build_live_config

    out = _base("TYPED-LIVE gemini-live (typed turn)", settings)
    out["model"] = settings.gemini_live_model
    if not settings.gemini_live_model:
        out.update(outcome="BLOCKED", error="GEMINI_LIVE_MODEL is empty")
        return out
    t0 = time.perf_counter()
    try:
        client = make_genai_client(settings)
        async with client.aio.live.connect(model=settings.gemini_live_model, config=build_live_config(voice_name=settings.gemini_live_voice)) as s:
            out["connectMs"] = round((time.perf_counter() - t0) * 1000)
            t1 = time.perf_counter()
            await s.send_client_content(turns=types.Content(role="user", parts=[types.Part(text="Say hello in one short sentence.")]), turn_complete=True)
            audio_bytes, first_audio, transcript_chars = 0, None, 0
            async for msg in s.receive():
                sc = msg.server_content
                if sc is None:
                    continue
                for p in (sc.model_turn.parts if sc.model_turn else []) or []:
                    if p.inline_data and p.inline_data.data:
                        first_audio = first_audio or round((time.perf_counter() - t1) * 1000)
                        audio_bytes += len(p.inline_data.data)
                if sc.output_transcription and sc.output_transcription.text:
                    transcript_chars += len(sc.output_transcription.text)
                if sc.turn_complete:
                    break
            out.update(outcome="PASS" if audio_bytes else "FAIL", firstAudioMs=first_audio, audioBytes=audio_bytes,
                       transcriptChars=transcript_chars, totalMs=round((time.perf_counter() - t0) * 1000))
    except Exception as exc:  # noqa: BLE001
        out.update(outcome="BLOCKED", totalMs=round((time.perf_counter() - t0) * 1000), error=describe_exception(exc, settings.api_key))
    return out


async def adk(settings, report: str) -> dict[str, Any]:
    from services.agent.invoker import AgentInvoker
    from services.agent.schemas import WorkflowRequest

    out = _base("TYPED-LIVE local ADK run", settings)
    out["model"] = settings.gemini_agent_model
    export_genai_env(settings)
    settings.agent_backend_mode = "local_adk"
    inv = AgentInvoker(settings)
    out["backend"] = inv.backend
    if inv.backend != "LOCAL_ADK":
        out.update(outcome="BLOCKED", error=inv.selection.reason)
        return out
    import httpx

    try:
        async with httpx.AsyncClient(base_url=settings.api_base, timeout=10) as h:
            me = await h.get("/api/users", headers={"Authorization": f"Bearer {settings.service_api_token}"})
            user_id = "00000000-0000-0000-0000-000000000000"
            if me.status_code == 200 and me.json():
                user_id = str(me.json()[0].get("id", user_id))
    except Exception:  # noqa: BLE001
        user_id = "00000000-0000-0000-0000-000000000000"
    r = await inv.run(WorkflowRequest(request_text=report, source_language="en-IN"), user_id=user_id)
    out.update(
        outcome="PASS" if r.stage in ("AWAITING_WORKER_CONFIRMATION", "NEEDS_CLARIFICATION", "DUPLICATE_FOUND") else ("BLOCKED" if (r.error or {}).get("code") == "UPSTREAM_UNAVAILABLE" else "FAIL"),
        stage=r.stage, assetId=r.asset_id, requestNumber=r.request_number, durationMs=r.duration_ms,
        toolTrace=[{"tool": t["tool"], "ok": t["ok"], "ms": t["ms"]} for t in r.tool_trace],
        error=(r.error or {}).get("message") and describe_exception(Exception(r.error["message"]), settings.api_key),
    )
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="services.smoke")
    ap.add_argument("check", choices=["auth", "typed", "live", "adk"])
    ap.add_argument("report", nargs="?", default="CNC Milling Centre A has high spindle vibration")
    ap.add_argument("--auth-mode", choices=["api_key", "vertex"], default=None)
    args = ap.parse_args(argv)
    overrides = {"gemini_auth_mode": args.auth_mode} if args.auth_mode else {}
    settings = load_settings(**overrides)
    if args.check == "auth":
        print(json.dumps(_base("auth", settings) | {"outcome": "INFO"}, indent=2))
        return 0
    fn = {"typed": lambda: typed(settings), "live": lambda: live(settings), "adk": lambda: adk(settings, args.report)}[args.check]
    result = asyncio.run(fn())
    print(json.dumps(result, indent=2, default=str))
    return 0 if result["outcome"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
