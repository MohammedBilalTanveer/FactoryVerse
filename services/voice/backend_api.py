"""HTTP calls the voice gateway makes to the FactoryVerse backend.

* ``worker`` calls use the worker's own JWT (confirm / cancel / supersede / reads), so the
  backend applies exactly the same authorisation and validation as a UI button press.
* ``service`` calls use ``SERVICE_API_TOKEN`` (+ ``X-On-Behalf-Of``) and are limited to the
  internal voice-session endpoints.
The gateway never writes to the database directly.
"""
from __future__ import annotations

from typing import Any, Optional

import httpx

from services.agent.tools import BackendClient


class WorkerApi(BackendClient):
    """Backend client authenticated as the worker (JWT)."""

    def __init__(self, base_url: str, jwt: str, *, transport: Optional[httpx.AsyncBaseTransport] = None, timeout: float = 15.0):
        super().__init__(base_url, service_token="", bearer=jwt, transport=transport, timeout=timeout)

    async def me(self) -> Any:
        return await self.request("GET", "/api/auth/me")

    async def events_ticket(self) -> str:
        """A single-use ticket for ``/ws/factory-events``."""
        res = await self.request("POST", "/api/auth/ws-ticket", json={"purpose": "factory-events"})
        if not isinstance(res, dict) or not res.get("ticket"):
            raise ConnectionError("the backend issued no WebSocket ticket")
        return str(res["ticket"])

    async def resolve(self, q: str) -> Any:
        return await self.find_asset(q)

    async def get_work_order(self, work_order_id: str) -> Any:
        return await self.get_work_order_status(work_order_id)

    async def list_work_orders(self, **params: Any) -> Any:
        return await self.request("GET", "/api/work-orders", params=params)

    async def confirm(self, work_order_id: str, *, confirmation_token: str, expected_asset_id: str, utterance: str) -> Any:
        return await self.request(
            "POST",
            f"/api/work-orders/{work_order_id}/confirm",
            json={
                "confirmationToken": confirmation_token,
                "expectedAssetId": expected_asset_id,
                "method": "VOICE",
                "utterance": utterance,
            },
        )

    async def cancel(self, work_order_id: str, reason: str) -> Any:
        return await self.request("POST", f"/api/work-orders/{work_order_id}/cancel", json={"reason": reason})

    async def supersede(self, work_order_id: str, reason: str) -> Any:
        return await self.request("POST", f"/api/work-orders/{work_order_id}/supersede", json={"reason": reason})

    async def events_since(self, event_id: Optional[str]) -> Any:
        return await self.request("GET", "/api/events", params={"sinceEventId": event_id})


class ServiceApi(BackendClient):
    """Backend client authenticated with the service token (internal endpoints only)."""

    async def create_voice_session(self, body: dict[str, Any]) -> Any:
        return await self.request("POST", "/api/internal/voice-sessions", json=body)

    async def patch_voice_session(self, session_id: str, body: dict[str, Any]) -> Any:
        return await self.request("PATCH", f"/api/internal/voice-sessions/{session_id}", json=body)
