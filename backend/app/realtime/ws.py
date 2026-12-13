"""`/ws/factory-events?ticket=<single-use ticket>` (preferred) or legacy `?token=<JWT>` (dev only).

Server → client domain events; client may send {"type":"ping"}. Auth failures close with 4401.
Tickets come from `POST /api/auth/ws-ticket` (realtime/tickets.py). Incoming frames are capped at 4 KiB.
"""
from __future__ import annotations

import asyncio
import json
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core.errors import AppError
from app.core.metrics import metrics
from app.core.security import principal_from_user_id, ws_principal
from app.realtime import tickets
from app.db.session import new_session
from app.realtime.manager import bus
from app.services.events import latest_event_id, visible_to

log = logging.getLogger("factoryverse.ws")
router = APIRouter()


MAX_FRAME_CHARS = 4096
MAX_CONNECTIONS = 1000  # each connection holds a bounded queue (see EventBus.subscribe) and two tasks


def _authenticate(token: str | None, ticket: str | None) -> tuple[str | None, str]:
    db = new_session()
    try:
        if ticket:
            principal = principal_from_user_id(db, tickets.consume(ticket, "factory-events"))
        else:
            principal = ws_principal(db, token)
        return latest_event_id(db), principal.role
    finally:
        db.close()


@router.websocket("/ws/factory-events")
async def factory_events(websocket: WebSocket):
    token = websocket.query_params.get("token")
    ticket = websocket.query_params.get("ticket")
    try:
        last_id, role = await asyncio.to_thread(_authenticate, token, ticket)
    except AppError as exc:
        metrics.inc("ws_connections_total", result="rejected", kind="ticket" if ticket else "token")
        await websocket.close(code=4401, reason=exc.message[:120])
        return
    if bus.connection_count >= MAX_CONNECTIONS:
        metrics.inc("ws_connections_total", result="rejected", kind="capacity")
        await websocket.close(code=1013, reason="too many connections")
        return
    metrics.inc("ws_connections_total", result="accepted", kind="ticket" if ticket else "token")
    await websocket.accept()
    if bus.loop is None:
        bus.bind_loop(asyncio.get_running_loop())
    queue = bus.subscribe()
    tasks: list[asyncio.Task] = []

    async def writer():
        while True:
            ev = await queue.get()
            if visible_to(ev, role):
                await websocket.send_json(ev)

    async def reader():
        while True:
            raw = await websocket.receive_text()
            if len(raw) > MAX_FRAME_CHARS:
                await websocket.close(code=1009, reason="frame too large")
                return
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("type") == "ping":
                try:
                    queue.put_nowait({"type": "pong"})  # never block the reader on a full queue
                except asyncio.QueueFull:
                    metrics.inc("ws_events_dropped_total")

    try:
        # inside the try: a client that vanishes during the handshake must still be unsubscribed
        await websocket.send_json({"type": "hello", "lastEventId": last_id})
        tasks.extend([asyncio.create_task(writer()), asyncio.create_task(reader())])
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            exc = t.exception()
            if exc and not isinstance(exc, WebSocketDisconnect):
                log.debug("factory-events socket closed: %r", exc)
    finally:
        metrics.inc("ws_disconnects_total")
        bus.unsubscribe(queue)
        for t in tasks:
            t.cancel()
