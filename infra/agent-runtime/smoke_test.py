"""Invoke a deployed Factory Operations Agent once (CLOUD-RUNTIME test) and print id + timing.

    .venv/Scripts/python.exe infra/agent-runtime/smoke_test.py --user-id <worker userId> \
        --message "CNC Milling Centre A alli vibration jaasti ide"

Needs AGENT_RUNTIME_RESOURCE_NAME and Application Default Credentials. The deployed agent calls the
backend at FACTORYVERSE_PUBLIC_API_URL with the service token, so that backend must be reachable and
the user id must be an active user (the agent writes on the worker's behalf). Prints every event's
tool calls/responses so you can see that values come from the backend.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import pathlib
import re
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


async def run(resource: str, user_id: str, message: str) -> int:
    m = re.match(r"projects/([^/]+)/locations/([^/]+)/reasoningEngines/[^/]+$", resource)
    if not m:
        print(f"Not a reasoningEngines resource name: {resource!r}", file=sys.stderr)
        return 2
    import vertexai

    t0 = time.perf_counter()
    client = vertexai.Client(project=m.group(1), location=m.group(2))
    remote = client.agent_engines.get(name=resource)
    t_get = time.perf_counter()
    session = await remote.async_create_session(user_id=user_id)
    session_id = session.get("id") if isinstance(session, dict) else getattr(session, "id", None)
    first_event = None
    invocation_id = None
    n = 0
    timeline: list[tuple[float, str]] = []
    async for ev in remote.async_stream_query(message=message, user_id=user_id, session_id=session_id):
        n += 1
        first_event = first_event or time.perf_counter()
        for part in (ev.get("content") or {}).get("parts") or []:
            for key, label in (("function_call", "call"), ("functionCall", "call"), ("function_response", "result"),
                               ("functionResponse", "result"), ("text", "final answer")):
                if key in part:
                    detail = part[key].get("name", "") if isinstance(part[key], dict) else ""
                    timeline.append((time.perf_counter() - t_get, f"{label} {detail}".strip()))
        invocation_id = invocation_id or ev.get("invocation_id") or ev.get("invocationId")
        for part in (ev.get("content") or {}).get("parts") or []:
            for key in ("function_call", "functionCall", "function_response", "functionResponse", "text"):
                if key in part:
                    print(f"[{ev.get('author')}] {key}: {json.dumps(part[key], default=str)[:400]}")
    t_end = time.perf_counter()
    print("\n--- CLOUD-RUNTIME smoke test ---")
    print(f"resource:       {resource}")
    print(f"session id:     {session_id}")
    print(f"invocation id:  {invocation_id}")
    print(f"events:         {n}")
    print(f"get():          {(t_get - t0) * 1000:.0f} ms")
    if first_event:
        print(f"first event:    {(first_event - t_get) * 1000:.0f} ms after get()")
    print(f"total:          {(t_end - t0) * 1000:.0f} ms (stream {(t_end - t_get) * 1000:.0f} ms)")
    print("timeline (seconds after the query started):")
    for at, what in timeline:
        print(f"  +{at:6.1f}s  {what}")
    return 0 if n else 1


def main() -> int:
    try:
        from dotenv import dotenv_values

        file_env = {k: v for k, v in dotenv_values(ROOT / ".env").items() if v}
    except Exception:  # noqa: BLE001
        file_env = {}
    ap = argparse.ArgumentParser()
    ap.add_argument("--resource", default=os.environ.get("AGENT_RUNTIME_RESOURCE_NAME") or file_env.get("AGENT_RUNTIME_RESOURCE_NAME", ""))
    ap.add_argument("--user-id", required=True, help="userId of an active FactoryVerse user (X-On-Behalf-Of)")
    ap.add_argument("--message", default="Hydraulic press alli tumba shabda barta ide")
    a = ap.parse_args()
    if not a.resource:
        print("AGENT_RUNTIME_RESOURCE_NAME is not set; deploy first (infra/agent-runtime/deploy.py).", file=sys.stderr)
        return 2
    return asyncio.run(run(a.resource, a.user_id, a.message))


if __name__ == "__main__":
    raise SystemExit(main())
