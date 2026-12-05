"""Pure-ASGI protections applied to every HTTP request:

* `BodyLimitMiddleware`   – rejects bodies over a per-route limit with 413 (checks Content-Length up front and
                            counts streamed/chunked bytes), before FastAPI parses JSON or multipart.
* `RateLimitMiddleware`   – in-process sliding-window limits for the expensive / brute-forceable endpoints.
                            Per client address (X-Forwarded-For only when TRUST_PROXY_HEADERS is on).
                            NOTE: state is per process; behind several workers/replicas enforce the same limits
                            at the reverse proxy as well (see docs/security/DEPLOYMENT_SECURITY.md).
* `SecurityHeadersMiddleware` – nosniff, frame deny, referrer policy, no-store for API JSON, HSTS in production.
* `AccessLogMiddleware`   – one structured line per request (method, route template, status, duration, request
                            id). The query string is NEVER logged. Also feeds request metrics.
"""
from __future__ import annotations

import json
import logging
import threading
import time
from collections import defaultdict, deque

from app.core.metrics import metrics
from app.core.request_context import get_request_id

log = logging.getLogger("factoryverse.http")


def _client_ip(scope, trust_proxy: bool) -> str:
    if trust_proxy:
        for k, v in scope.get("headers", []):
            if k == b"x-forwarded-for":
                first = v.decode("latin-1").split(",")[0].strip()
                if first:
                    return first[:64]
    client = scope.get("client")
    return client[0] if client else "unknown"


async def _json_response(send, status: int, code: str, message: str, headers: list[tuple[bytes, bytes]] | None = None,
                         details: dict | None = None) -> None:
    rid = get_request_id()
    body = json.dumps({"error": {"code": code, "message": message, "details": details or {}, "requestId": rid}}).encode()
    hdrs = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()),
            (b"connection", b"close"), *(headers or [])]
    if rid:
        hdrs.append((b"x-request-id", rid.encode("latin-1")))
    await send({"type": "http.response.start", "status": status, "headers": hdrs})
    await send({"type": "http.response.body", "body": body})


# ───────────────────────── body size ─────────────────────────
class BodyLimitMiddleware:
    def __init__(self, app, *, default_limit: int, route_limits: dict[tuple[str, str], int] | None = None):
        self.app = app
        self.default_limit = default_limit
        self.route_limits = route_limits or {}

    def _limit_for(self, method: str, path: str) -> int:
        for (m, prefix), limit in self.route_limits.items():
            if method == m and path.startswith(prefix):
                return limit
        return self.default_limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS"):
            return await self.app(scope, receive, send)
        limit = self._limit_for(scope["method"], scope["path"])
        declared = None
        for k, v in scope.get("headers", []):
            if k == b"content-length":
                try:
                    declared = int(v)
                except ValueError:
                    declared = -1
                break
        if declared is not None and (declared < 0 or declared > limit):
            metrics.inc("request_rejected_total", reason="body_too_large")
            return await _json_response(send, 413, "PAYLOAD_TOO_LARGE",
                                        f"Request body exceeds the {limit // 1024} KiB limit for this endpoint.",
                                        details={"limitBytes": limit})
        seen = 0
        state = {"over": False, "started": False}

        async def _reject():
            metrics.inc("request_rejected_total", reason="body_too_large")
            state["over"] = True
            if not state["started"]:
                await _json_response(send, 413, "PAYLOAD_TOO_LARGE",
                                     f"Request body exceeds the {limit // 1024} KiB limit for this endpoint.",
                                     details={"limitBytes": limit})

        async def _receive():
            nonlocal seen
            if state["over"]:
                return {"type": "http.request", "body": b"", "more_body": False}
            msg = await receive()
            if msg["type"] == "http.request":
                seen += len(msg.get("body", b""))
                if seen > limit:
                    await _reject()  # answer 413 now; the app sees an empty, finished body (its reply is dropped)
                    return {"type": "http.request", "body": b"", "more_body": False}
            return msg

        async def _send(message):
            if state["over"]:
                return
            if message["type"] == "http.response.start":
                state["started"] = True
            await send(message)

        try:
            await self.app(scope, _receive, _send)
        except Exception:  # noqa: BLE001
            if not state["over"]:
                raise


# ───────────────────────── rate limits ─────────────────────────
class RateLimitMiddleware:
    """rules: {(METHOD, path): (max_requests, window_seconds)}; `path` matches exactly or as a prefix when it
    ends with '/'."""

    MAX_KEYS = 20_000
    instances: list["RateLimitMiddleware"] = []

    @classmethod
    def reset_all(cls) -> None:
        for i in cls.instances:
            i.reset()

    def __init__(self, app, *, rules: dict[tuple[str, str], tuple[int, float]], enabled: bool = True,
                 trust_proxy: bool = False):
        self.app = app
        self.rules = rules
        self.enabled = enabled
        self.trust_proxy = trust_proxy
        self._hits: dict[tuple, deque] = defaultdict(deque)
        self._lock = threading.Lock()
        RateLimitMiddleware.instances.append(self)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def _match(self, method: str, path: str):
        for (m, p), rule in self.rules.items():
            if m == method and (path == p or (p.endswith("/") and path.startswith(p))):
                return (m, p), rule
        return None, None

    def _check(self, key: tuple, limit: int, window: float) -> float | None:
        """Return seconds to wait if over the limit, else None (and record the hit)."""
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > self.MAX_KEYS:
                for k in [k for k, q in self._hits.items() if not q or now - q[-1] > 3600]:
                    self._hits.pop(k, None)
            q = self._hits[key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                return max(1.0, window - (now - q[0]))
            q.append(now)
            return None

    async def __call__(self, scope, receive, send):
        if not self.enabled or scope["type"] != "http":
            return await self.app(scope, receive, send)
        rule_key, rule = self._match(scope["method"], scope["path"])
        if rule is None:
            return await self.app(scope, receive, send)
        wait = self._check((rule_key, _client_ip(scope, self.trust_proxy)), *rule)
        if wait is None:
            return await self.app(scope, receive, send)
        metrics.inc("rate_limited_total", route=rule_key[1])
        retry = str(int(wait) + 1).encode()
        await _json_response(send, 429, "RATE_LIMITED", "Too many requests; slow down and retry later.",
                             headers=[(b"retry-after", retry)], details={"retryAfterSeconds": int(wait) + 1})


# ───────────────────────── routes that must not exist in production ─────────────────────────
class BlockedRoutesMiddleware:
    """Answers 404 for development-only endpoints (demo reset wipes workflow data) when `enabled` is true."""

    def __init__(self, app, *, blocked: set[tuple[str, str]], enabled: bool):
        self.app, self.blocked, self.enabled = app, blocked, enabled

    async def __call__(self, scope, receive, send):
        if self.enabled and scope["type"] == "http" and (scope["method"], scope["path"]) in self.blocked:
            metrics.inc("request_rejected_total", reason="blocked_in_production")
            return await _json_response(send, 404, "NOT_FOUND", "Not found.")
        return await self.app(scope, receive, send)


# ───────────────────────── headers ─────────────────────────
class SecurityHeadersMiddleware:
    def __init__(self, app, *, hsts: bool = False):
        self.app = app
        self.hsts = hsts

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        is_api = scope["path"].startswith("/api/")

        async def _send(message):
            if message["type"] == "http.response.start":
                present = {k.lower() for k, _ in message.get("headers", [])}
                extra = [(b"x-content-type-options", b"nosniff"), (b"x-frame-options", b"DENY"),
                         (b"referrer-policy", b"no-referrer"),
                         (b"permissions-policy", b"camera=(), geolocation=(), payment=()")]
                if is_api:
                    extra.append((b"cache-control", b"no-store"))
                    extra.append((b"content-security-policy", b"default-src 'none'; frame-ancestors 'none'"))
                if self.hsts:
                    extra.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
                message = {**message, "headers": [*message.get("headers", []),
                                                  *[(k, v) for k, v in extra if k not in present]]}
            await send(message)

        await self.app(scope, receive, _send)


# ───────────────────────── access log + metrics ─────────────────────────
class AccessLogMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        t0 = time.perf_counter()
        status = 500

        async def _send(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, _send)
        finally:
            dur = time.perf_counter() - t0
            route = scope.get("route")
            template = getattr(route, "path", None) or ("unmatched" if status == 404 else scope["path"])
            metrics.inc("http_requests_total", method=scope["method"], route=template, status=status)
            metrics.observe("http_request_duration", dur, route=template)
            if status >= 500 or status in (401, 403, 413, 429):
                lvl = logging.WARNING
            else:
                lvl = logging.DEBUG
            log.log(lvl, "%s %s -> %s in %.0fms", scope["method"], template, status, dur * 1000,
                    extra={"method": scope["method"], "route": template, "status": status,
                           "durationMs": round(dur * 1000, 1)})
