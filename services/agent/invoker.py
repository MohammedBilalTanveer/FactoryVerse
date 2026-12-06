"""Selects and runs the Factory Operations Agent backend.

``AGENT_BACKEND_MODE``:
* ``auto``          → AGENT_RUNTIME if ``AGENT_RUNTIME_RESOURCE_NAME`` is set, else LOCAL_ADK if Gemini
                      credentials and ``GEMINI_AGENT_MODEL`` exist, else OFFLINE_RULES.
* ``agent_runtime`` / ``local_adk`` → that backend if configured, otherwise OFFLINE_RULES with the
                      reason recorded (never silently mislabelled).
* ``offline``       → OFFLINE_RULES.

Whatever backend runs, the returned ``WorkflowResult.agent_backend`` names it. Authoritative fields
(work order id, request number, confirmation token, approval requirement, priority) are always
taken from the backend's ``create_maintenance_proposal`` tool response captured from the event
stream, never from model-written text.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Callable, Optional

from services.config import ServiceSettings, export_genai_env, gemini_credentials, resolve_auth
from services.redact import describe_exception

from .remote_runtime import AgentRuntimeClient
from .offline_orchestrator import WorkflowObserver, _NullObserver, build_readback, run_offline_workflow
from .schemas import ClarificationCandidate, WorkflowRequest, WorkflowResult
from .tools import BackendClient, is_error

log = logging.getLogger("factoryverse.agent.invoker")

APP_NAME = "factoryverse"


@dataclass
class BackendSelection:
    backend: str  # AGENT_RUNTIME | LOCAL_ADK | OFFLINE_RULES
    reason: str
    requested_mode: str
    checks: dict[str, Any] = field(default_factory=dict)


def select_backend(settings: ServiceSettings) -> BackendSelection:
    mode = (settings.agent_backend_mode or "auto").strip().lower()
    has_runtime = bool(settings.agent_runtime_resource_name.strip())
    creds = gemini_credentials(settings)
    has_model = bool(settings.gemini_agent_model.strip())
    checks = {"agentRuntimeResource": has_runtime, "geminiCredentials": creds, "geminiAgentModel": has_model,
              "auth": resolve_auth(settings).public()}
    local_ok = bool(creds) and has_model

    if mode == "offline":
        return BackendSelection("OFFLINE_RULES", "AGENT_BACKEND_MODE=offline", mode, checks)
    if mode == "agent_runtime":
        if has_runtime:
            return BackendSelection("AGENT_RUNTIME", "AGENT_BACKEND_MODE=agent_runtime", mode, checks)
        return BackendSelection("OFFLINE_RULES", "agent_runtime requested but AGENT_RUNTIME_RESOURCE_NAME is empty", mode, checks)
    if mode == "local_adk":
        if local_ok:
            return BackendSelection("LOCAL_ADK", "AGENT_BACKEND_MODE=local_adk", mode, checks)
        return BackendSelection(
            "OFFLINE_RULES", "local_adk requested but Gemini credentials or GEMINI_AGENT_MODEL missing", mode, checks
        )
    # auto (and unknown values)
    if has_runtime:
        return BackendSelection("AGENT_RUNTIME", "auto: AGENT_RUNTIME_RESOURCE_NAME is set", mode, checks)
    if local_ok:
        return BackendSelection("LOCAL_ADK", "auto: Gemini credentials and GEMINI_AGENT_MODEL are set", mode, checks)
    return BackendSelection("OFFLINE_RULES", "auto: no Agent Runtime resource and no Gemini agent credentials/model", mode, checks)


def build_agent_prompt(req: WorkflowRequest) -> str:
    lines = [f"Worker report: {req.request_text}"]
    if req.asset_hint:
        lines.append(f"Asset hint from the conversation: {req.asset_hint}")
    if req.selected_asset_id:
        lines.append(f"Asset currently selected in the 3D view: {req.selected_asset_id}")
    if req.current_zone_id:
        lines.append(f"Worker's current zone: {req.current_zone_id}")
    if req.source_language:
        lines.append(f"Language: {req.source_language}")
    if req.correction_of_work_order_id:
        lines.append(
            "This is a CORRECTION: the previous proposal was superseded. Ignore everything about the previously "
            "named machine and start again from asset resolution."
        )
    return "\n".join(lines)


# ───────────────────────── event-stream parsing (local + remote) ─────────────────────────

def _g(d: Any, *keys: str) -> Any:
    if not isinstance(d, dict):
        return None
    for k in keys:
        if k in d and d[k] is not None:
            return d[k]
    return None


def _unwrap_response(resp: Any) -> Any:
    # ADK wraps non-dict tool returns as {"result": ...}
    if isinstance(resp, dict) and set(resp.keys()) == {"result"}:
        return resp["result"]
    return resp


@dataclass
class _Capture:
    tool_calls: dict[str, dict] = field(default_factory=dict)
    responses: list[tuple[str, Any]] = field(default_factory=list)
    final_text: str = ""
    invocation_id: Optional[str] = None
    trace: list[dict] = field(default_factory=list)


async def _consume_events(events: AsyncIterator[dict], obs: WorkflowObserver, cap: _Capture) -> None:
    pending: dict[str, tuple[str, float]] = {}
    async for ev in events:
        if not isinstance(ev, dict):
            continue
        cap.invocation_id = cap.invocation_id or _g(ev, "invocation_id", "invocationId")
        content = _g(ev, "content") or {}
        for part in _g(content, "parts") or []:
            fc = _g(part, "function_call", "functionCall")
            fr = _g(part, "function_response", "functionResponse")
            text = _g(part, "text")
            if fc:
                name = _g(fc, "name") or "?"
                fid = _g(fc, "id") or str(uuid.uuid4())
                args = _g(fc, "args") or {}
                if name == "set_model_response":
                    continue
                call_id = await obs.on_tool_start(name, args)
                pending[fid] = (call_id, time.perf_counter())
                cap.tool_calls[fid] = {"name": name, "args": args}
            elif fr:
                name = _g(fr, "name") or "?"
                fid = _g(fr, "id")
                resp = _unwrap_response(_g(fr, "response"))
                if name == "set_model_response":
                    if isinstance(resp, (dict, str)):
                        cap.final_text = resp if isinstance(resp, str) else json.dumps(resp)
                    continue
                cap.responses.append((name, resp))
                ok = not is_error(resp)
                summary = "ok" if ok else f"error {resp['error'].get('code')}"
                call_id, t0 = pending.pop(fid, (str(uuid.uuid4()), time.perf_counter()))
                cap.trace.append({"tool": name, "ok": ok, "summary": summary, "ms": round((time.perf_counter() - t0) * 1000, 1)})
                await obs.on_tool_end(call_id, name, ok, summary)
            elif isinstance(text, str) and text.strip() and not _g(part, "thought"):
                cap.final_text = text


def _parse_final(text: str) -> dict:
    if not text:
        return {}
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return {"readbackText": text.strip()}
    try:
        return json.loads(m.group(0))
    except ValueError:
        return {"readbackText": text.strip()}


def merge_agent_result(final: dict, cap: _Capture, backend: str) -> WorkflowResult:
    """Combine the model's structured answer with authoritative tool responses."""
    by_name: dict[str, list[Any]] = {}
    for name, resp in cap.responses:
        by_name.setdefault(name, []).append(resp)

    def last_ok(name: str) -> Any:
        for r in reversed(by_name.get(name, [])):
            if not is_error(r):
                return r
        return None

    proposal = last_ok("create_maintenance_proposal")
    proposal_err = next((r for r in reversed(by_name.get("create_maintenance_proposal", [])) if is_error(r)), None)
    telemetry = last_ok("get_machine_telemetry")
    history = last_ok("get_maintenance_history")
    sop = last_ok("search_maintenance_sop")
    parts = last_ok("check_spare_parts")
    fr = last_ok("report_fault")
    resolved = last_ok("find_asset")

    evidence = {
        "telemetry": (telemetry or {}).get("latest") if isinstance(telemetry, dict) else None,
        "history": (history or {}).get("records") if isinstance(history, dict) else None,
        "citations": (sop or {}).get("results") if isinstance(sop, dict) and sop.get("found") else None,
        "parts": (parts or {}).get("parts") if isinstance(parts, dict) else None,
    }
    if not any(evidence.values()):
        evidence = None

    base = dict(
        agent_backend=backend,
        invocation_id=cap.invocation_id,
        tool_trace=cap.trace,
        evidence=evidence,
        evidence_summary=str(final.get("evidenceSummary") or ""),
        fault_report_id=((fr or {}).get("faultReport") or {}).get("id") if isinstance(fr, dict) else None,
        duplicate_of=(fr or {}).get("duplicateOf") if isinstance(fr, dict) else None,
    )
    if isinstance(proposal, dict) and proposal.get("id"):
        no_sop = not (isinstance(sop, dict) and sop.get("found"))
        stage = "AWAITING_WORKER_CONFIRMATION" if proposal.get("status") == "AWAITING_WORKER_CONFIRMATION" else "PROPOSAL_READY"
        return WorkflowResult(
            stage=stage,
            asset_id=proposal.get("assetId"),
            asset_name=proposal.get("assetName"),
            fault_category=proposal.get("faultCategory"),
            work_order_id=proposal.get("id"),
            request_number=proposal.get("requestNumber"),
            confirmation_token=proposal.get("confirmationToken"),
            requires_supervisor_approval=proposal.get("requiresSupervisorApproval"),
            priority=proposal.get("priority"),
            work_order=proposal,
            readback_text=build_readback(proposal, no_sop=no_sop),
            **base,
        )
    # No proposal from the backend → nothing authoritative to confirm.
    stage = final.get("stage") or "FAILED_RETRYABLE"
    if stage in ("AWAITING_WORKER_CONFIRMATION", "PROPOSAL_READY", "AWAITING_SUPERVISOR_APPROVAL", "COMMITTED"):
        stage = "FAILED_RETRYABLE"  # the model claimed a proposal the backend never returned
    candidates: list[ClarificationCandidate] = []
    if isinstance(resolved, dict) and resolved.get("status") == "AMBIGUOUS":
        stage = "NEEDS_CLARIFICATION"
        for c in resolved.get("candidates") or []:
            a = c.get("asset") or {}
            if a.get("assetId"):
                candidates.append(ClarificationCandidate(asset_id=a["assetId"], name=a.get("name", a["assetId"]),
                                                         score=c.get("score"), matched_on=c.get("matchedOn")))
    error = proposal_err["error"] if proposal_err else None
    if error and error.get("code") == "DUPLICATE_OPEN_WORK_ORDER":
        stage = "DUPLICATE_FOUND"
    asset_id = final.get("assetId") if isinstance(resolved, dict) and resolved.get("status") == "RESOLVED" else None
    if isinstance(resolved, dict) and resolved.get("status") == "RESOLVED":
        asset_id = (resolved.get("asset") or {}).get("assetId")
    return WorkflowResult(
        stage=stage,
        asset_id=asset_id,
        clarification_candidates=candidates,
        error=error,
        readback_text=str(final.get("readbackText") or ""),
        **base,
    )


# ───────────────────────────────── invoker ─────────────────────────────────

class AgentInvoker:
    def __init__(
        self,
        settings: ServiceSettings,
        *,
        transport: Any = None,
        local_event_source: Optional[Callable[..., AsyncIterator[dict]]] = None,
        remote_event_source: Optional[Callable[..., AsyncIterator[dict]]] = None,
    ) -> None:
        self.settings = settings
        self.selection = select_backend(settings)
        self._transport = transport  # httpx transport for tests
        self._local_source = local_event_source
        self._remote_source = remote_event_source
        self._runner = None
        self._session_service = None
        self._remote = None
        self._remote_token_provider = None  # tests inject a fake token source

    @property
    def backend(self) -> str:
        return self.selection.backend

    def _timeout_for(self, backend: str) -> float:
        """A deployed agent makes several model turns and REST tool calls: measured ~50 s per workflow, so it gets its
        own, longer budget (never shorter than the general one)."""
        if backend == "AGENT_RUNTIME":
            return max(self.settings.voice_agent_runtime_timeout_seconds, self.settings.voice_agent_timeout_seconds)
        return self.settings.voice_agent_timeout_seconds

    def _client(self, user_id: str, session_id: Optional[str], correlation_id: Optional[str] = None) -> BackendClient:
        client = BackendClient(
            self.settings.api_base,
            self.settings.service_api_token,
            on_behalf_of=user_id,
            session_id=session_id,
            transport=self._transport,
            timeout=self.settings.voice_http_timeout_seconds,
        )
        client.correlation_id = correlation_id
        return client

    async def run(
        self, request: WorkflowRequest, *, user_id: str, observer: Optional[WorkflowObserver] = None
    ) -> WorkflowResult:
        obs = observer or _NullObserver()
        backend = self.selection.backend
        t0 = time.perf_counter()
        try:
            if backend != "OFFLINE_RULES" and getattr(self.settings, "voice_fast_proposals", False):
                # Fast path: rules first. It only writes after the machine is resolved, so falling back to the
                # cloud agent on NEEDS_CLARIFICATION cannot create a duplicate report.
                async with self._client(user_id, request.session_id, request.correlation_id) as c:
                    fast = await asyncio.wait_for(
                        run_offline_workflow(c, request, obs), timeout=self.settings.voice_agent_timeout_seconds
                    )
                if fast.stage != "NEEDS_CLARIFICATION":
                    fast.agent_backend = "OFFLINE_RULES"
                    fast.duration_ms = round((time.perf_counter() - t0) * 1000, 1)
                    return fast
            if backend == "OFFLINE_RULES":
                async with self._client(user_id, request.session_id, request.correlation_id) as c:
                    result = await asyncio.wait_for(
                        run_offline_workflow(c, request, obs), timeout=self.settings.voice_agent_timeout_seconds
                    )
            else:
                cap = _Capture()
                source = self._remote_events if backend == "AGENT_RUNTIME" else self._local_events
                await asyncio.wait_for(
                    _consume_events(source(request, user_id), obs, cap), timeout=self._timeout_for(backend)
                )
                result = merge_agent_result(_parse_final(cap.final_text), cap, backend)
        except asyncio.TimeoutError:
            result = WorkflowResult(
                stage="FAILED_RETRYABLE",
                agent_backend=backend,
                error={"code": "UPSTREAM_UNAVAILABLE", "message": f"{backend} did not finish within {self._timeout_for(backend):g}s"},
                readback_text="The maintenance agent timed out. Nothing was submitted; please try again.",
            )
        except Exception as exc:  # noqa: BLE001 - surfaced honestly to the caller
            log.exception("agent backend %s failed", backend)
            result = WorkflowResult(
                stage="FAILED_RETRYABLE",
                agent_backend=backend,
                error={"code": "UPSTREAM_UNAVAILABLE", "message": f"{backend} failed: {describe_exception(exc, self.settings.api_key)}"},
                readback_text="The maintenance agent is unavailable right now. Nothing was submitted.",
            )
        result.agent_backend = backend
        result.duration_ms = round((time.perf_counter() - t0) * 1000, 1)
        return result

    # ── LOCAL_ADK ──
    def _export_genai_env(self) -> None:
        s = self.settings
        os.environ.setdefault("FACTORYVERSE_API_BASE_URL", s.api_base)
        if s.service_api_token:
            os.environ.setdefault("SERVICE_API_TOKEN", s.service_api_token)
        export_genai_env(s)  # explicit: overwrites ambient GOOGLE_GENAI_USE_VERTEXAI so ADK uses the resolved mode

    def _session_state(self, request: WorkflowRequest) -> dict[str, Any]:
        """ADK/Agent Runtime session state. ``supersedes_work_order_id`` is set here (from the gateway's
        own record of the active proposal), never by the model, and read by the proposal tool."""
        state: dict[str, Any] = {"voice_session_id": request.session_id}
        if request.correction_of_work_order_id:
            state["supersedes_work_order_id"] = request.correction_of_work_order_id
        if request.correlation_id:
            state["correlation_id"] = request.correlation_id
        return state

    async def _local_events(self, request: WorkflowRequest, user_id: str) -> AsyncIterator[dict]:
        if self._local_source is not None:
            async for ev in self._local_source(request, user_id):
                yield ev
            return
        from google.adk.runners import Runner
        from google.adk.sessions import InMemorySessionService
        from google.genai import types

        from .agent import build_agent

        if self._runner is None:
            self._export_genai_env()
            self._session_service = InMemorySessionService()
            self._runner = Runner(
                app_name=APP_NAME, agent=build_agent(self.settings.gemini_agent_model, self.settings.gemini_model_location), session_service=self._session_service
            )
        # A fresh ADK session per workflow run: corrections never inherit stale evidence.
        session = await self._session_service.create_session(
            app_name=APP_NAME, user_id=user_id, state=self._session_state(request)
        )
        msg = types.Content(role="user", parts=[types.Part(text=build_agent_prompt(request))])
        async for event in self._runner.run_async(user_id=user_id, session_id=session.id, new_message=msg):
            yield event.model_dump(mode="json", exclude_none=True)

    # ── AGENT_RUNTIME ──
    async def _remote_events(self, request: WorkflowRequest, user_id: str) -> AsyncIterator[dict]:
        if self._remote_source is not None:
            async for ev in self._remote_source(request, user_id):
                yield ev
            return
        if self._remote is None:
            # Plain HTTPS client (no vertexai SDK: ~220 MB of memory). Raises ValueError for a malformed name.
            self._remote = AgentRuntimeClient(
                self.settings.agent_runtime_resource_name.strip(), token_provider=self._remote_token_provider
            )
        # One session per workflow run and per worker: corrections never inherit another worker's or run's evidence.
        session_id = await self._remote.create_session(user_id, self._session_state(request))
        async for ev in self._remote.stream_query(build_agent_prompt(request), user_id, session_id):
            yield ev
