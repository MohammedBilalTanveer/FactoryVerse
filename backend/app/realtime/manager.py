"""In-process event bus + WebSocket fan-out for `/ws/factory-events`.

`publish()` is called only from the SQLAlchemy `after_commit` hook (app.db.session) or for
broadcast-only telemetry ticks, from any thread. Each WebSocket has its own asyncio queue and
writer task, so messages to one client are never interleaved.
"""
from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Callable
from typing import Any

from app.core.metrics import metrics

log = logging.getLogger("factoryverse.realtime")

Listener = Callable[[dict[str, Any]], None]


class EventBus:
    def __init__(self) -> None:
        self.loop: asyncio.AbstractEventLoop | None = None
        self._queues: set[asyncio.Queue] = set()
        self._listeners: list[Listener] = []
        self._lock = threading.Lock()

    # lifecycle -----------------------------------------------------------
    def bind_loop(self, loop: asyncio.AbstractEventLoop | None) -> None:
        self.loop = loop

    # in-process listeners (tests, voice gateway hooks) --------------------
    def add_listener(self, fn: Listener) -> None:
        with self._lock:
            self._listeners.append(fn)

    def remove_listener(self, fn: Listener) -> None:
        with self._lock:
            if fn in self._listeners:
                self._listeners.remove(fn)

    # websocket subscribers --------------------------------------------------
    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=1000)
        self._queues.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self._queues.discard(q)

    @property
    def connection_count(self) -> int:
        return len(self._queues)

    # publishing ---------------------------------------------------------------
    def publish(self, events: list[dict[str, Any]]) -> None:
        with self._lock:
            listeners = list(self._listeners)
        for ev in events:
            metrics.inc("domain_events_published_total", type=str(ev.get("type")))
            for fn in listeners:
                try:
                    fn(ev)
                except Exception:  # noqa: BLE001
                    log.exception("event listener failed")
        loop = self.loop
        if loop is None or loop.is_closed() or not self._queues:
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is loop:
            self._fan_out(events)
        else:
            loop.call_soon_threadsafe(self._fan_out, events)

    def _fan_out(self, events: list[dict[str, Any]]) -> None:
        for q in list(self._queues):
            for ev in events:
                try:
                    q.put_nowait(ev)
                except asyncio.QueueFull:
                    metrics.inc("ws_events_dropped_total")
                    log.warning("websocket client too slow; dropping event %s", ev.get("type"))


bus = EventBus()
