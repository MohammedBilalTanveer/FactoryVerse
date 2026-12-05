"""Shared fixtures for services tests.

Test type labels (docs/TESTING_STRATEGY.md) are attached as pytest markers in each module:
UNIT, MOCKED-AI (Gemini/ADK/Agent Runtime replaced by fakes) and OFFLINE-RULES (deterministic
orchestrator end-to-end against the canned fake backend). No test here calls Google services.
"""
from __future__ import annotations

from typing import Any, Callable

import pytest

from services.agent.invoker import AgentInvoker
from services.config import ServiceSettings
from services.voice.backend_api import ServiceApi, WorkerApi
from services.voice.gateway import VoiceGateway
from services.voice.live_bridge import GeminiLiveBridge

from .fakes import SERVICE_TOKEN, USERS, WORKER_TOKEN, FakeBackend, FakeGenaiClient

API = "http://fv.test"


def pytest_configure(config: pytest.Config) -> None:
    # Run every ``async def`` test with pytest-asyncio without touching root pytest config.
    config.option.asyncio_mode = "auto"
    for label in ("unit", "mocked_ai", "offline_rules"):
        config.addinivalue_line("markers", f"{label}: test type label")


def make_settings(**kw: Any) -> ServiceSettings:
    base = dict(
        factoryverse_api_base_url=API,
        service_api_token=SERVICE_TOKEN,
        gemini_api_key="",
        google_api_key="",
        google_genai_use_vertexai=False,
        google_cloud_project="",
        gemini_live_model="",
        gemini_agent_model="",
        agent_backend_mode="offline",
        agent_runtime_resource_name="",
        voice_agent_timeout_seconds=10.0,
    )
    base.update(kw)
    return ServiceSettings(_env_file=None, **base)


@pytest.fixture
def backend() -> FakeBackend:
    return FakeBackend()


class Frames:
    def __init__(self) -> None:
        self.json: list[dict] = []
        self.audio: list[bytes] = []

    async def send_json(self, f: dict) -> None:
        self.json.append(f)

    async def send_bytes(self, b: bytes) -> None:
        self.audio.append(b)

    def of(self, typ: str) -> list[dict]:
        return [f for f in self.json if f.get("type") == typ]

    def last(self, typ: str) -> dict:
        items = self.of(typ)
        assert items, f"no {typ} frame; got {[f.get('type') for f in self.json]}"
        return items[-1]

    def stages(self) -> list[str]:
        return [f["stage"] for f in self.of("workflow.update")]


def build_gateway(
    backend: FakeBackend,
    *,
    live: bool = False,
    genai: FakeGenaiClient | None = None,
    invoker: AgentInvoker | None = None,
    settings: ServiceSettings | None = None,
) -> tuple[VoiceGateway, Frames, FakeGenaiClient | None]:
    s = settings or (make_settings(gemini_api_key="fake-key-for-tests", gemini_live_model="fake-live-model") if live else make_settings())
    frames = Frames()
    t = backend.transport()
    user = USERS[WORKER_TOKEN]
    genai = genai or (FakeGenaiClient() if live else None)
    live_factory: Callable | None = None
    if live:
        def live_factory(gw: VoiceGateway) -> GeminiLiveBridge:
            return GeminiLiveBridge(client=genai, model=s.gemini_live_model, on_message=gw.on_live_message,
                                    on_status=gw.on_live_status, max_reconnects=2)
    gw = VoiceGateway(
        settings=s,
        user=user,
        token=WORKER_TOKEN,
        send_json=frames.send_json,
        send_bytes=frames.send_bytes,
        invoker=invoker or AgentInvoker(s, transport=t),
        worker_api=WorkerApi(s.api_base, WORKER_TOKEN, transport=t),
        service_api=ServiceApi(s.api_base, s.service_api_token, on_behalf_of=user["id"], transport=t),
        live_factory=live_factory,
        events_factory=None,
    )
    gw.confirm_transcript_wait_s = 0.05
    return gw, frames, genai
