"""Lightweight client for a deployed Agent Runtime (Reasoning Engine) over plain HTTPS.

Why not the vertexai SDK: importing it costs ~180 MB (+~40 MB for ``agent_engines.get``), which does not fit next to the
backend on a 512 MB host. This client needs only ``httpx`` and ``google-auth`` (already installed with google-genai).

Protocol (verified against a real deployment, v1 API, 2026-12-06):

* ``POST {base}:query``        ``{"class_method": "async_create_session", "input": {"user_id", "state"}}``
                               -> ``{"output": {"id": "<session id>", ...}}``
* ``POST {base}:streamQuery``  ``{"class_method": "async_stream_query", "input": {"message", "user_id", "session_id"}}``
                               -> a stream of JSON lines, one ADK event per line (snake_case keys).

Credentials: Application Default Credentials (``GOOGLE_APPLICATION_CREDENTIALS`` on a host such as Render). Nothing
here ever logs a token or a request body; error text is clipped.

Failures are raised, never swallowed and never retried silently into another backend: a stream is not retried
(agent tools write to the backend), session creation is retried a couple of times on transient errors.
"""
from __future__ import annotations

import asyncio
import json
import re
from typing import Any, AsyncIterator, Callable, Optional

import httpx

_RESOURCE_RE = re.compile(r"^projects/([^/]+)/locations/([^/]+)/reasoningEngines/([^/]+)$")
_SCOPE = "https://www.googleapis.com/auth/cloud-platform"
_TRANSIENT = {408, 429, 500, 502, 503, 504}


class AgentRuntimeError(RuntimeError):
    """The deployed agent could not be reached or answered with an error."""

    def __init__(self, message: str, *, status: Optional[int] = None, retryable: bool = False) -> None:
        super().__init__(message)
        self.status = status
        self.retryable = retryable


def parse_resource_name(name: str) -> tuple[str, str, str]:
    m = _RESOURCE_RE.match((name or "").strip())
    if not m:
        raise ValueError(f"AGENT_RUNTIME_RESOURCE_NAME is not a reasoningEngines resource name: {name!r}")
    return m.group(1), m.group(2), m.group(3)


def _default_token() -> str:
    import google.auth
    from google.auth.transport.requests import Request

    creds, _ = google.auth.default(scopes=[_SCOPE])
    creds.refresh(Request())
    return str(creds.token)


class AgentRuntimeClient:
    def __init__(
        self,
        resource_name: str,
        *,
        token_provider: Optional[Callable[[], str]] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
        connect_timeout: float = 15.0,
        session_retries: int = 2,
    ) -> None:
        _project, self.location, _id = parse_resource_name(resource_name)
        self.resource_name = resource_name.strip()
        self._base = f"https://{self.location}-aiplatform.googleapis.com/v1/{self.resource_name}"
        self._token_provider = token_provider or _default_token
        self._transport = transport
        self._connect_timeout = connect_timeout
        self._session_retries = session_retries
        self._token: Optional[str] = None
        self._token_at = 0.0
        self._client: Optional[httpx.AsyncClient] = None

    def _http(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            # no overall read timeout: the caller bounds the whole run with asyncio.wait_for
            self._client = httpx.AsyncClient(
                transport=self._transport, timeout=httpx.Timeout(None, connect=self._connect_timeout)
            )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _headers(self) -> dict[str, str]:
        loop = asyncio.get_running_loop()
        now = loop.time()
        if self._token is None or now - self._token_at > 45 * 60:  # tokens last 60 min
            try:
                self._token = await asyncio.to_thread(self._token_provider)
            except Exception as exc:  # noqa: BLE001 - credential problems are the operator's to fix
                raise AgentRuntimeError(
                    f"Google credentials unavailable for Agent Runtime ({type(exc).__name__}). "
                    "Set GOOGLE_APPLICATION_CREDENTIALS on this host.",
                    retryable=False,
                ) from None
            self._token_at = now
        return {"Authorization": f"Bearer {self._token}", "Content-Type": "application/json"}

    @staticmethod
    def _clip(text: str) -> str:
        return text.strip().replace("\n", " ")[:300]

    async def create_session(self, user_id: str, state: Optional[dict[str, Any]] = None) -> str:
        body = {"class_method": "async_create_session", "input": {"user_id": user_id, "state": state or {}}}
        last: Optional[AgentRuntimeError] = None
        for attempt in range(self._session_retries + 1):
            try:
                resp = await self._http().post(self._base + ":query", headers=await self._headers(), json=body, timeout=60)
            except httpx.HTTPError as exc:
                last = AgentRuntimeError(f"Agent Runtime not reachable: {type(exc).__name__}", retryable=True)
            else:
                if resp.status_code == 200:
                    out = (resp.json() or {}).get("output") or {}
                    sid = out.get("id") if isinstance(out, dict) else None
                    if not sid:
                        raise AgentRuntimeError("Agent Runtime returned no session id.", status=200)
                    return str(sid)
                last = AgentRuntimeError(
                    f"Agent Runtime create_session HTTP {resp.status_code}: {self._clip(resp.text)}",
                    status=resp.status_code,
                    retryable=resp.status_code in _TRANSIENT,
                )
                if resp.status_code in (401, 403):
                    self._token = None  # next call refreshes
            if not last.retryable or attempt == self._session_retries:
                break
            await asyncio.sleep(0.5 * (attempt + 1))
        assert last is not None
        raise last

    async def stream_query(self, message: str, user_id: str, session_id: str) -> AsyncIterator[dict]:
        body = {
            "class_method": "async_stream_query",
            "input": {"message": message, "user_id": user_id, "session_id": session_id},
        }
        try:
            async with self._http().stream("POST", self._base + ":streamQuery", headers=await self._headers(), json=body) as resp:
                if resp.status_code != 200:
                    text = (await resp.aread()).decode("utf-8", "replace")
                    if resp.status_code in (401, 403):
                        self._token = None
                    raise AgentRuntimeError(
                        f"Agent Runtime streamQuery HTTP {resp.status_code}: {self._clip(text)}",
                        status=resp.status_code,
                        retryable=resp.status_code in _TRANSIENT,
                    )
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line:
                        continue
                    if line.startswith("data:"):  # tolerate SSE framing
                        line = line[5:].strip()
                    try:
                        event = json.loads(line)
                    except ValueError:
                        raise AgentRuntimeError("Agent Runtime sent a line that is not JSON.", status=200) from None
                    if isinstance(event, dict) and isinstance(event.get("error"), dict) and "content" not in event:
                        err = event["error"]
                        raise AgentRuntimeError(
                            f"Agent Runtime error {err.get('code', '')}: {self._clip(str(err.get('message', '')))}",
                            retryable=False,
                        )
                    if isinstance(event, dict):
                        yield event
        except httpx.HTTPError as exc:
            raise AgentRuntimeError(f"Agent Runtime connection failed: {type(exc).__name__}", retryable=True) from None
