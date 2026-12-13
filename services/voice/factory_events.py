"""Subscriber to the backend's ``/ws/factory-events`` stream, authenticated with single-use tickets.

Each connection gets its own ticket (``POST /api/auth/ws-ticket`` with the worker's JWT), so the JWT never
appears in a URL. Deployments switch the legacy ``?token=`` form off (``WS_ALLOW_QUERY_TOKEN=false``).

The gateway uses it to learn supervisor decisions (``approval.decided``, ``work_order.created``,
``work_order.rejected`` …) for the work orders of its session, then informs the browser and the
Live session with the backend's real values. After a reconnect it catches up through
``GET /api/events?sinceEventId=`` (handled by the ``on_reconnect`` callback).
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Awaitable, Callable, Optional
from urllib.parse import quote

from services.redact import describe_exception

log = logging.getLogger("factoryverse.voice.events")


def factory_events_url(api_base: str, ticket: str) -> str:
    base = api_base.rstrip("/")
    if base.startswith("https://"):
        base = "wss://" + base[len("https://"):]
    elif base.startswith("http://"):
        base = "ws://" + base[len("http://"):]
    return f"{base}/ws/factory-events?ticket={quote(ticket, safe='')}"


class FactoryEventsSubscriber:
    def __init__(
        self,
        get_url: Callable[[], Awaitable[str]],
        on_event: Callable[[dict[str, Any]], Awaitable[None]],
        *,
        on_reconnect: Optional[Callable[[Optional[str]], Awaitable[None]]] = None,
        connect: Optional[Callable[..., Any]] = None,
    ) -> None:
        self._get_url = get_url  # called per connection: a ticket works once
        self._on_event = on_event
        self._on_reconnect = on_reconnect
        self._connect = connect
        self._task: Optional[asyncio.Task] = None
        self._closing = False
        self.last_event_id: Optional[str] = None
        self.connected = asyncio.Event()

    def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="factory-events")

    async def _run(self) -> None:
        if self._connect is None:
            import websockets

            self._connect = websockets.connect
        attempt = 0
        while not self._closing:
            try:
                async with self._connect(await self._get_url(), open_timeout=10, ping_interval=20) as ws:
                    self.connected.set()
                    if attempt and self._on_reconnect is not None:
                        await self._on_reconnect(self.last_event_id)
                    attempt = 0
                    async for raw in ws:
                        try:
                            data = json.loads(raw)
                        except (TypeError, ValueError):
                            continue
                        if not isinstance(data, dict) or data.get("type") in ("hello", "pong"):
                            if isinstance(data, dict) and data.get("type") == "hello" and data.get("lastEventId") and not self.last_event_id:
                                self.last_event_id = data["lastEventId"]
                            continue
                        if data.get("eventId"):
                            self.last_event_id = data["eventId"]
                        await self._on_event(data)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                log.info("factory-events connection lost: %s", describe_exception(exc))
            self.connected.clear()
            if self._closing:
                break
            attempt += 1
            await asyncio.sleep(min(0.5 * (2 ** attempt), 10.0))

    async def close(self) -> None:
        self._closing = True
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
