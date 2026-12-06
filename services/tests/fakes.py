"""Test doubles: an in-memory FactoryVerse backend (httpx.MockTransport) and a fake Gemini Live client.

The fake backend implements just enough of API_CONTRACTS.md §4 with canned registry data that
mirrors data/seed (asset tags/names) so gateway and orchestrator behaviour can be tested without
PostgreSQL. It is NOT a substitute for the API-INTEGRATION tests owned by Session 2.
"""
from __future__ import annotations

import asyncio
import itertools
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx

SERVICE_TOKEN = "svc-test-token"
WORKER_TOKEN = "worker-jwt"
SUPERVISOR_TOKEN = "supervisor-jwt"

USERS = {
    WORKER_TOKEN: {"id": "11111111-1111-4111-8111-111111111111", "username": "operator.ravi", "displayName": "Ravi", "role": "OPERATOR"},
    SUPERVISOR_TOKEN: {"id": "22222222-2222-4222-8222-222222222222", "username": "supervisor.meera", "displayName": "Meera", "role": "SUPERVISOR"},
}

ASSETS = {
    "CNC-A01": {"assetId": "CNC-A01", "name": "CNC Milling Centre A", "equipmentType": "CNC_MILLING", "zoneId": "MACHINING_HALL",
                "aliases": ["cnc a", "milling centre a", "cnc milling a", "milling machine"]},
    "CNC-B02": {"assetId": "CNC-B02", "name": "CNC Turning Centre B", "equipmentType": "CNC_TURNING", "zoneId": "MACHINING_HALL",
                "aliases": ["cnc b", "turning centre", "lathe"]},
    "HYD-P01": {"assetId": "HYD-P01", "name": "Hydraulic Press Station", "equipmentType": "HYDRAULIC_PRESS", "zoneId": "ASSEMBLY_HALL",
                "aliases": ["hydraulic press", "press", "press station"]},
    "UTIL-C01": {"assetId": "UTIL-C01", "name": "Air Compressor Unit", "equipmentType": "AIR_COMPRESSOR", "zoneId": "UTILITIES_BUILDING",
                 "aliases": ["compressor", "air compressor"]},
}

TELEMETRY = {
    "CNC-A01": [
        {"metricKey": "spindle_vibration", "label": "Spindle vibration", "value": 6.2, "unit": "mm/s", "status": "WARNING",
         "direction": "HIGH", "warn": 4.5, "crit": 7.1, "recordedAt": "2026-12-04T10:00:00Z", "source": "SIMULATED"},
        {"metricKey": "spindle_temp", "label": "Spindle temperature", "value": 61, "unit": "°C", "status": "NORMAL",
         "direction": "HIGH", "warn": 70, "crit": 80, "recordedAt": "2026-12-04T10:00:00Z", "source": "SIMULATED"},
    ],
    "HYD-P01": [
        {"metricKey": "pump_vibration", "label": "Pump vibration", "value": 3.6, "unit": "mm/s", "status": "NORMAL",
         "direction": "HIGH", "warn": 4.5, "crit": 7.1, "recordedAt": "2026-12-04T10:00:00Z", "source": "SIMULATED"},
    ],
}

SOPS = {
    ("CNC-A01", "VIBRATION"): [
        {"chunkId": "c-cnc-4", "sopCode": "SOP-CNC-014", "title": "CNC Spindle Vibration Inspection", "version": "3.2",
         "section": "4. Bearing inspection", "page": 2,
         "excerpt": "If vibration exceeds the warning limit, inspect and replace the spindle bearing set.", "score": 0.9,
         "keywordScore": 0.9, "semanticScore": None},
        {"chunkId": "c-loto-1", "sopCode": "SOP-GEN-001", "title": "Lockout/Tagout (LOTO) for Machine Maintenance", "version": "5.0",
         "section": "2. Isolation", "page": 1, "excerpt": "Isolate all energy sources before opening guards.", "score": 0.5,
         "keywordScore": 0.5, "semanticScore": None},
    ],
    ("HYD-P01", "NOISE"): [
        {"chunkId": "c-hyd-3", "sopCode": "SOP-HYD-003", "title": "Hydraulic Press Noise, Leak and Pressure Diagnosis", "version": "2.1",
         "section": "3. Noise diagnosis", "page": 2, "excerpt": "Check pump inlet for cavitation and listen at the relief valve.",
         "score": 0.8, "keywordScore": 0.8, "semanticScore": None},
    ],
    ("HYD-P01", "VIBRATION"): [
        {"chunkId": "c-hyd-5", "sopCode": "SOP-HYD-003", "title": "Hydraulic Press Noise, Leak and Pressure Diagnosis", "version": "2.1",
         "section": "5. Vibration", "page": 3, "excerpt": "Check pump mounting bolts and coupling alignment.",
         "score": 0.7, "keywordScore": 0.7, "semanticScore": None},
    ],
}

PARTS = {
    ("CNC-A01", "VIBRATION"): [{"part": {"partNumber": "CNC-SPB-7014", "name": "Spindle bearing set", "quantityAvailable": 2,
                                         "stockStatus": "IN_STOCK", "unitCost": 18500, "approvedAlternatives": []},
                                "recommendedQuantity": 1, "sufficient": True, "alternatives": []}],
    ("HYD-P01", "NOISE"): [{"part": {"partNumber": "HYD-SEAL-K2", "name": "Hydraulic seal kit", "quantityAvailable": 4,
                                     "stockStatus": "IN_STOCK", "unitCost": 3200, "approvedAlternatives": []},
                            "recommendedQuantity": 1, "sufficient": True, "alternatives": []}],
}

AFFIRM = {"yes", "yeah", "confirm", "submit", "haan", "haanji", "houdu", "sari", "maadi", "ok"}
NEG = {"no", "cancel", "nahi", "illa", "beda", "stop"}
TERMINAL = {"COMPLETED", "REJECTED", "CANCELLED", "SUPERSEDED"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class FakeBackend:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.work_orders: dict[str, dict[str, Any]] = {}
        self.tokens: dict[str, str] = {}
        self.fault_reports: list[dict] = []
        self.events: list[dict] = []
        self.voice_sessions: dict[str, dict] = {}
        self._mr = itertools.count(1)
        self._fr = itertools.count(1)
        self._wo = itertools.count(1)
        self.fail_paths: dict[str, tuple[int, dict]] = {}  # regex → (status, body) forced failures
        self.event_listeners: list[asyncio.Queue] = []

    # ── helpers ──
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def calls(self, method: str, pattern: str) -> list[dict]:
        return [r for r in self.requests if r["method"] == method and re.search(pattern, r["path"])]

    @staticmethod
    def _err(status: int, code: str, message: str, details: Optional[dict] = None) -> httpx.Response:
        return httpx.Response(status, json={"error": {"code": code, "message": message, "details": details or {}, "requestId": "req-test"}})

    def _actor(self, request: httpx.Request) -> Optional[dict]:
        auth = request.headers.get("authorization", "")
        tok = auth.removeprefix("Bearer ").strip()
        if tok == SERVICE_TOKEN:
            obo = request.headers.get("x-on-behalf-of")
            return {"id": obo, "role": "AGENT", "service": True}
        return USERS.get(tok)

    def _emit(self, typ: str, wo: dict) -> dict:
        ev = {"eventId": str(uuid.uuid4()), "type": typ, "occurredAt": _now(), "entityType": "work_order",
              "entityId": wo["id"], "assetId": wo["assetId"], "payload": {"workOrder": self._public(wo)}}
        self.events.append(ev)
        for q in self.event_listeners:
            q.put_nowait(ev)
        return ev

    @staticmethod
    def _public(wo: dict) -> dict:
        return {k: v for k, v in wo.items() if k != "confirmationToken"}

    def resolve(self, q: str) -> dict:
        n = re.sub(r"[^a-z0-9 ]", " ", q.lower().replace("-", " "))
        n = re.sub(r"\s+", " ", n).strip()
        for a in ASSETS.values():
            if n in (a["assetId"].lower().replace("-", " "), a["name"].lower(), *a["aliases"]):
                return {"status": "RESOLVED", "asset": a, "candidates": [{"asset": a, "score": 1.0, "matchedOn": "exact"}]}
        scored = []
        toks = set(n.split())
        for a in ASSETS.values():
            name_toks = set(a["name"].lower().split()) | {t for al in a["aliases"] for t in al.split()}
            ov = len(toks & name_toks) / max(len(toks), 1)
            if ov:
                scored.append((ov, a))
        scored.sort(key=lambda x: -x[0])
        if len(scored) >= 2 and scored[0][0] == scored[1][0] and scored[0][0] >= 0.45:
            return {"status": "AMBIGUOUS", "asset": None,
                    "candidates": [{"asset": a, "score": s, "matchedOn": "token"} for s, a in scored if s >= 0.45]}
        if scored and scored[0][0] >= 0.6:
            return {"status": "RESOLVED", "asset": scored[0][1], "candidates": [{"asset": scored[0][1], "score": scored[0][0], "matchedOn": "token"}]}
        return {"status": "NOT_FOUND", "asset": None, "candidates": []}

    # ── router ──
    def handle(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        path = request.url.path
        rec = {"method": request.method, "path": path, "params": dict(request.url.params), "json": body,
               "auth": request.headers.get("authorization"), "obo": request.headers.get("x-on-behalf-of"),
               "idem": request.headers.get("idempotency-key"), "corr": request.headers.get("x-correlation-id")}
        self.requests.append(rec)
        for pat, (status, resp) in self.fail_paths.items():
            if re.search(pat, f"{request.method} {path}"):
                return httpx.Response(status, json=resp)
        actor = self._actor(request)
        if actor is None:
            return self._err(401, "UNAUTHENTICATED", "Invalid token")
        m = request.method
        p = params = dict(request.url.params)

        if m == "GET" and path == "/api/fault-reports/summary":
            unres = params.get("unresolved") == "true"
            return httpx.Response(200, json={"total": 7, "unresolved": 3, "open": 2, "linkedActive": 1, "linkedClosedOut": 1, "closed": 1, "duplicate": 1, "cancelled": 1,
                "topAssets": [{"assetId": "CNC-A01", "name": "CNC Milling Centre A", "unresolved": 2}], "oldestUnresolved": {"reportNumber": "FR-000001", "assetId": "CNC-A01", "assetName": "CNC Milling Centre A", "createdAt": "2026-01-01T00:00:00Z", "symptom": "vibration"},
                "appliedFilters": {"assetId": None, "status": None, "unresolved": unres or None}, "generatedAt": "2026-01-01T00:00:00Z", "source": "DATABASE"})
        if m == "GET" and path == "/api/auth/me":
            return httpx.Response(200, json=actor)
        if m == "GET" and path == "/api/assets/resolve":
            return httpx.Response(200, json=self.resolve(params.get("q", "")))
        mo = re.fullmatch(r"/api/assets/([^/]+)/telemetry", path)
        if m == "GET" and mo:
            return httpx.Response(200, json={"assetId": mo.group(1), "source": "SIMULATED", "scenario": "demo-default",
                                             "latest": TELEMETRY.get(mo.group(1), []), "series": []})
        mo = re.fullmatch(r"/api/assets/([^/]+)/maintenance-history", path)
        if m == "GET" and mo:
            if mo.group(1) == "CNC-A01":
                when = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat().replace("+00:00", "Z")
                return httpx.Response(200, json=[{"id": "mr1", "recordNumber": "MH-000041", "assetId": "CNC-A01", "faultCategory": "VIBRATION",
                                                  "symptom": "spindle chatter", "actionTaken": "rebalanced", "resolutionNotes": "",
                                                  "technicianName": "Anita", "workOrderNumber": "WO-2026-000007",
                                                  "occurredAt": when, "closedAt": when}])
            return httpx.Response(200, json=[])
        if m == "POST" and path == "/api/knowledge/search":
            res = SOPS.get((body.get("assetId"), body.get("faultCategory")), [])
            return httpx.Response(200, json={"query": body["query"], "mode": "KEYWORD_ONLY", "found": bool(res), "results": res, "filtersApplied": {}})
        if m == "GET" and path == "/api/inventory/check":
            return httpx.Response(200, json={"assetId": p.get("assetId"), "faultCategory": p.get("faultCategory"),
                                             "parts": PARTS.get((p.get("assetId"), p.get("faultCategory")), [])})
        if m == "POST" and path == "/api/fault-reports":
            if actor.get("service") and not actor.get("id"):
                return self._err(400, "VALIDATION_ERROR", "X-On-Behalf-Of required")
            fr = {"id": str(uuid.uuid4()), "reportNumber": f"FR-{next(self._fr):06d}", "assetId": body["assetId"],
                  "symptom": body["symptom"], "faultCategory": body.get("faultCategory"), "status": "OPEN", "channel": body.get("channel")}
            self.fault_reports.append(fr)
            return httpx.Response(201, json={"faultReport": fr, "duplicateOf": None, "openWorkOrders": []})
        if m == "POST" and path == "/api/work-orders/proposals":
            old_id = body.get("supersedesWorkOrderId")
            old = self.work_orders.get(old_id) if old_id else None
            if old_id and old is None:
                return self._err(404, "WORK_ORDER_NOT_FOUND", "Work order to supersede not found")
            if old is not None and old["status"] not in ("AWAITING_WORKER_CONFIRMATION", "SUPERSEDED"):
                return self._err(409, "STALE_PROPOSAL", f"{old['requestNumber']} is {old['status']}; it cannot be superseded")
            for wo in self.work_orders.values():
                # the old proposal is superseded in the same transaction, so it does not count as a duplicate
                if wo is old:
                    continue
                if wo["assetId"] == body["assetId"] and wo["faultCategory"] == body["faultCategory"] and wo["status"] not in TERMINAL:
                    return self._err(409, "DUPLICATE_OPEN_WORK_ORDER", "An open work order exists", {"existingWorkOrder": self._public(wo)})
            asset = ASSETS[body["assetId"]]
            warn = any(t["status"] == "WARNING" for t in TELEMETRY.get(body["assetId"], []))
            priority = "HIGH" if warn and body["faultCategory"] in ("VIBRATION", "OVERHEATING", "PRESSURE", "LEAK") else "MEDIUM"
            reasons = []
            if priority == "HIGH":
                reasons.append("Priority HIGH")
            if body["actionType"] == "PART_REPLACEMENT":
                reasons.append("Part replacement")
            parts = []
            for rp in body.get("requiredParts") or []:
                src = next((l["part"] for ls in PARTS.values() for l in ls if l["part"]["partNumber"] == rp["partNumber"]), None)
                if src is None:
                    return self._err(400, "VALIDATION_ERROR", f"Unknown part {rp['partNumber']}")
                parts.append({"partNumber": src["partNumber"], "name": src["name"], "quantity": rp["quantity"],
                              "quantityAvailable": src["quantityAvailable"], "stockStatus": src["stockStatus"], "unitCost": src["unitCost"]})
            wid = str(uuid.uuid4())
            token = f"tok-{uuid.uuid4().hex[:8]}"
            user = USERS.get(WORKER_TOKEN) if actor.get("service") else actor
            wo = {"id": wid, "requestNumber": f"MR-{next(self._mr):06d}", "workOrderNumber": None, "status": "AWAITING_WORKER_CONFIRMATION",
                  "assetId": body["assetId"], "assetName": asset["name"], "zoneId": asset["zoneId"], "faultReportId": body.get("faultReportId"),
                  "faultCategory": body["faultCategory"], "symptom": body["symptom"], "diagnosisNote": body["diagnosisNote"],
                  "proposedAction": body["proposedAction"], "actionType": body["actionType"], "priority": priority,
                  "priorityReasons": ["WARNING telemetry"] if priority == "HIGH" else [], "requiresSupervisorApproval": bool(reasons),
                  "approvalReasons": reasons, "sopReferences": body.get("sopReferences") or [], "requiredParts": parts,
                  "evidence": body.get("evidence") or {}, "createdBy": user, "confirmationToken": token,
                  "createdAt": _now(), "updatedAt": _now(), "committedAt": None, "version": 1, "rejectionReason": None,
                  "supersedesId": body.get("supersedesWorkOrderId"), "supersededById": None, "sessionId": body.get("sessionId")}
            if old is not None and old["status"] == "AWAITING_WORKER_CONFIRMATION":
                old["status"] = "SUPERSEDED"
                old["supersededById"] = wid
                old["updatedAt"] = _now()
                old["version"] += 1
                self._emit("work_order.superseded", old)
            self.work_orders[wid] = wo
            self.tokens[wid] = token
            self._emit("work_order.proposed", wo)
            return httpx.Response(201, json=wo)
        mo = re.fullmatch(r"/api/work-orders/([^/]+)", path)
        if m == "GET" and mo:
            wo = self.work_orders.get(mo.group(1))
            if not wo:
                return self._err(404, "WORK_ORDER_NOT_FOUND", "Not found")
            return httpx.Response(200, json={**self._public(wo), "approvals": [], "audit": []})
        if m == "GET" and path == "/api/work-orders":
            out = [self._public(w) for w in self.work_orders.values() if not p.get("assetId") or w["assetId"] == p["assetId"]]
            return httpx.Response(200, json=out)
        mo = re.fullmatch(r"/api/work-orders/([^/]+)/(confirm|cancel|supersede|approve|reject)", path)
        if m == "POST" and mo:
            wo = self.work_orders.get(mo.group(1))
            if not wo:
                return self._err(404, "WORK_ORDER_NOT_FOUND", "Not found")
            action = mo.group(2)
            if action == "confirm":
                if wo["status"] != "AWAITING_WORKER_CONFIRMATION":
                    return self._err(409, "WORK_ORDER_INVALID_TRANSITION", f"Work order {wo['requestNumber']} is {wo['status']} and cannot be confirmed.",
                                     {"currentStatus": wo["status"], "attempted": "confirm"})
                if body.get("confirmationToken") != self.tokens.get(wo["id"]):
                    return self._err(409, "CONFIRMATION_TOKEN_INVALID", "Confirmation token invalid")
                if body.get("expectedAssetId") != wo["assetId"]:
                    return self._err(409, "ASSET_MISMATCH", "Asset mismatch")
                words = set(re.findall(r"[a-z]+", (body.get("utterance") or "").lower()))
                if words & NEG:
                    return self._err(422, "CONFIRMATION_NEGATIVE", "The worker's reply was negative; nothing was submitted.")
                if not words & AFFIRM:
                    return self._err(422, "CONFIRMATION_AMBIGUOUS", "The worker's reply was not a clear yes.")
                if wo["requiresSupervisorApproval"]:
                    wo["status"] = "PENDING_SUPERVISOR_APPROVAL"
                    self._emit("approval.requested", wo)
                else:
                    wo["status"] = "CREATED"
                    wo["workOrderNumber"] = f"WO-2026-{next(self._wo):06d}"
                    self._emit("work_order.created", wo)
            elif action == "cancel":
                wo["status"] = "CANCELLED"
                wo["cancelledReason"] = body.get("reason")
                self._emit("work_order.cancelled", wo)
            elif action == "supersede":
                if wo["status"] != "AWAITING_WORKER_CONFIRMATION":
                    return self._err(409, "WORK_ORDER_INVALID_TRANSITION", f"{wo['requestNumber']} is {wo['status']}")
                wo["status"] = "SUPERSEDED"
                self._emit("work_order.superseded", wo)
            elif action == "approve":
                if actor.get("role") not in ("SUPERVISOR", "MANAGER"):
                    return self._err(403, "FORBIDDEN", "Supervisor only")
                wo["status"] = "CREATED"
                wo["workOrderNumber"] = f"WO-2026-{next(self._wo):06d}"
                self._emit("approval.decided", wo)
                self._emit("work_order.created", wo)
            elif action == "reject":
                wo["status"] = "REJECTED"
                wo["rejectionReason"] = body.get("reason")
                self._emit("work_order.rejected", wo)
            wo["updatedAt"] = _now()
            wo["version"] += 1
            return httpx.Response(200, json=self._public(wo))
        if m == "GET" and path == "/api/events":
            return httpx.Response(200, json=self.events[-200:])
        if m == "POST" and path == "/api/internal/voice-sessions":
            if not actor.get("service"):
                return self._err(403, "FORBIDDEN", "service only")
            self.voice_sessions[body["id"]] = dict(body)
            return httpx.Response(201, json=body)
        mo = re.fullmatch(r"/api/internal/voice-sessions/([^/]+)", path)
        if m == "PATCH" and mo:
            self.voice_sessions.setdefault(mo.group(1), {}).update(body)
            return httpx.Response(200, json=self.voice_sessions[mo.group(1)])
        return self._err(404, "NOT_FOUND", f"{m} {path} not in fake backend")


# ───────────────────────── fake Gemini Live ─────────────────────────

class FakeLiveSession:
    def __init__(self) -> None:
        self.inbox: asyncio.Queue = asyncio.Queue()
        self.sent_audio: list[bytes] = []
        self.audio_stream_end = 0
        self.client_content: list[tuple[str, bool]] = []
        self.tool_responses: list[Any] = []
        self.session_id = "fake-live-session"

    async def receive(self):
        while True:
            msg = await self.inbox.get()
            if isinstance(msg, Exception):
                raise msg
            yield msg
            sc = getattr(msg, "server_content", None)
            if sc is not None and sc.turn_complete:
                return

    async def send_realtime_input(self, *, audio=None, audio_stream_end=None, **kw):
        if audio is not None:
            assert audio.mime_type == "audio/pcm;rate=16000"
            self.sent_audio.append(audio.data)
        if audio_stream_end:
            self.audio_stream_end += 1

    async def send_client_content(self, *, turns=None, turn_complete=True):
        text = "".join(p.text or "" for p in (turns.parts or []))
        self.client_content.append((text, turn_complete))

    async def send_tool_response(self, *, function_responses):
        self.tool_responses.extend(function_responses)


class _Connect:
    def __init__(self, owner: "FakeGenaiClient", model: str, config: Any) -> None:
        self.owner = owner
        self.model = model
        self.config = config

    async def __aenter__(self) -> FakeLiveSession:
        if self.owner.hang_connect:
            await asyncio.sleep(3600)
        if self.owner.fail_connect:
            raise self.owner.connect_error or RuntimeError("fake connect failure")
        if self.owner.fail_after_first and self.owner.sessions:
            raise RuntimeError("fake reconnect failure")
        s = FakeLiveSession()
        self.owner.sessions.append(s)
        self.owner.configs.append(self.config)
        return s

    async def __aexit__(self, *exc) -> None:
        return None


class FakeGenaiClient:
    """Mimics ``google.genai.Client().aio.live.connect`` (async context manager)."""

    def __init__(self) -> None:
        self.sessions: list[FakeLiveSession] = []
        self.configs: list[Any] = []
        self.fail_connect = False
        self.connect_error: Exception | None = None
        self.hang_connect = False
        self.fail_after_first = False  # first connect works, every reconnect fails
        outer = self

        class _Live:
            def connect(self, *, model: str, config: Any = None):
                return _Connect(outer, model, config)

        class _Aio:
            live = _Live()

        self.aio = _Aio()

    @property
    def session(self) -> FakeLiveSession:
        return self.sessions[-1]


async def wait_until(cond, timeout: float = 3.0, step: float = 0.01) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while not cond():
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("condition not met in time")
        await asyncio.sleep(step)
