"""Settings shared by the voice gateway and the Factory Operations Agent.

Values come from the process environment first, then the repo-root ``.env``
(see ``.env.example``). No model IDs are defaulted here: when
``GEMINI_LIVE_MODEL`` / ``GEMINI_AGENT_MODEL`` are empty the corresponding mode
is reported as unavailable instead of guessing a model.

Gemini authentication is resolved in exactly one place, ``resolve_auth``; every consumer
(voice gateway, ADK invoker, diagnostics) goes through it so the reported mode is the mode used.
"""
from __future__ import annotations

import functools
import os
import pathlib
from dataclasses import dataclass
from typing import Any, Literal, Optional

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]

AgentBackend = Literal["AGENT_RUNTIME", "LOCAL_ADK", "OFFLINE_RULES"]


class ServiceSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: str = "development"
    factoryverse_api_base_url: str = "http://127.0.0.1:8130"
    factoryverse_public_api_url: str = ""
    service_api_token: str = ""

    gemini_api_key: str = ""
    google_api_key: str = ""
    # auto | api_key | vertex. Explicit override of the legacy GOOGLE_GENAI_USE_VERTEXAI flag.
    gemini_auth_mode: str = "auto"
    google_genai_use_vertexai: bool = False
    google_cloud_project: str = ""
    google_cloud_location: str = "us-central1"

    gemini_live_model: str = ""
    gemini_live_voice: str = ""
    gemini_agent_model: str = ""
    # Vertex location the agent model is called from (e.g. "global"); empty = the runtime/process region.
    gemini_model_location: str = ""
    gemini_embedding_model: str = ""
    voice_default_language: str = "auto"

    agent_backend_mode: str = "auto"
    # Try the deterministic rules orchestrator first (about 1-2 s, same backend guards) and use the cloud agent
    # only when the rules cannot identify the machine. Off by default; set VOICE_FAST_PROPOSALS=true.
    voice_fast_proposals: bool = False
    agent_runtime_resource_name: str = ""
    agent_runtime_staging_bucket: str = ""

    # Gateway tuning (optional; sensible defaults, not secrets)
    voice_agent_timeout_seconds: float = 60.0
    # Deployed agent: ~50 s measured per workflow (several model turns + REST tool calls), so a longer budget.
    voice_agent_runtime_timeout_seconds: float = 150.0
    voice_http_timeout_seconds: float = 15.0
    voice_live_max_reconnects: int = 3
    voice_live_connect_timeout_seconds: float = 30.0

    @property
    def api_base(self) -> str:
        return self.factoryverse_api_base_url.rstrip("/")

    @property
    def api_key(self) -> str:
        return (self.google_api_key or self.gemini_api_key).strip()


def load_settings(**overrides) -> ServiceSettings:
    """Fresh settings object (not cached, so tests and reloads see env changes)."""
    return ServiceSettings(**overrides)


@functools.lru_cache(maxsize=4)
def _adc_available(project: str) -> bool:
    try:
        import google.auth  # type: ignore

        creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
        return creds is not None
    except Exception:  # noqa: BLE001 - any failure means "no usable ADC"
        return False


_WATCHED_KEYS = {
    "GOOGLE_GENAI_USE_VERTEXAI",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_LOCATION",
    "GEMINI_AUTH_MODE",
}


def duplicate_env_keys(path: Optional[pathlib.Path] = None) -> dict[str, list[str]]:
    """Authentication keys defined more than once in the .env file → their values in file order.

    python-dotenv (and therefore pydantic-settings) keeps the LAST definition, which silently
    hides the earlier one. Only keys that influence Gemini authentication are reported and key
    values are masked, so the result is safe to log.
    """
    path = path or (REPO_ROOT / ".env")
    seen: dict[str, list[str]] = {}
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return {}
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if key not in _WATCHED_KEYS:
            continue
        value = value.split(" #", 1)[0].strip().strip("\"'")
        seen.setdefault(key, []).append("<set>" if key.endswith("KEY") and value else value)
    return {k: v for k, v in seen.items() if len(v) > 1}


@dataclass(frozen=True)
class AuthResolution:
    """How Gemini calls will authenticate, and why. Safe to log and serialise (no secrets)."""

    mode: Optional[str]  # "api_key" | "vertex_adc" | None (nothing usable → offline)
    requested: str  # auto | api_key | vertex (GEMINI_AUTH_MODE)
    source: str  # which setting decided it
    reason: str
    use_vertexai: bool  # the effective GOOGLE_GENAI_USE_VERTEXAI the SDK must see
    project: str = ""
    location: str = ""
    api_key_present: bool = False
    adc_available: Optional[bool] = None
    warnings: tuple[str, ...] = ()

    def public(self) -> dict[str, Any]:
        return {
            "authMode": self.mode or "none",
            "requestedMode": self.requested,
            "decidedBy": self.source,
            "reason": self.reason,
            "useVertexAi": self.use_vertexai,
            "project": self.project or None,
            "location": self.location or None,
            "apiKeyPresent": self.api_key_present,
            "adcAvailable": self.adc_available,
            "warnings": list(self.warnings),
        }


def resolve_auth(
    settings: ServiceSettings, *, env_path: Optional[pathlib.Path] = None, check_adc: bool = True
) -> AuthResolution:
    """Single source of truth for the Gemini credential path.

    ``GEMINI_AUTH_MODE`` (api_key | vertex | auto) wins when set to api_key/vertex. In ``auto`` the
    legacy ``GOOGLE_GENAI_USE_VERTEXAI`` flag decides. There is NO silent fallback from one path to
    the other: a selected-but-unusable path yields ``mode=None`` with the reason, so the runtime
    is reported as offline instead of as a provider other than the one that was requested.
    """
    warnings: list[str] = []
    for key, values in duplicate_env_keys(env_path).items():
        warnings.append(f"{key} is defined {len(values)} times in .env ({', '.join(values)}); the last one wins")
    requested = (settings.gemini_auth_mode or "auto").strip().lower()
    if requested not in {"auto", "api_key", "vertex"}:
        warnings.append(f"GEMINI_AUTH_MODE={requested!r} is not one of auto/api_key/vertex; treated as auto")
        requested = "auto"
    if requested == "vertex":
        use_vertex, source = True, "GEMINI_AUTH_MODE=vertex"
    elif requested == "api_key":
        use_vertex, source = False, "GEMINI_AUTH_MODE=api_key"
    else:
        use_vertex, source = settings.google_genai_use_vertexai, "GOOGLE_GENAI_USE_VERTEXAI"
        if use_vertex and settings.api_key:
            warnings.append("a Gemini API key is also set but Vertex AI is selected; the key is not used")
    base: dict[str, Any] = dict(
        requested=requested, source=source, use_vertexai=use_vertex, api_key_present=bool(settings.api_key)
    )
    if use_vertex:
        project, location = settings.google_cloud_project, settings.google_cloud_location
        if not project:
            return AuthResolution(None, reason="Vertex AI selected but GOOGLE_CLOUD_PROJECT is empty",
                                  warnings=tuple(warnings), project=project, location=location, **base)
        adc = _adc_available(project) if check_adc else None
        if check_adc and not adc:
            return AuthResolution(None, reason="Vertex AI selected but no usable Application Default Credentials",
                                  warnings=tuple(warnings), project=project, location=location, adc_available=False, **base)
        return AuthResolution("vertex_adc", reason="Vertex AI with Application Default Credentials",
                              warnings=tuple(warnings), project=project, location=location, adc_available=adc, **base)
    if settings.api_key:
        return AuthResolution("api_key", reason="Gemini Developer API key", warnings=tuple(warnings), **base)
    return AuthResolution(None, reason="Gemini Developer API selected but no GEMINI_API_KEY / GOOGLE_API_KEY",
                          warnings=tuple(warnings), **base)


def gemini_credentials(settings: ServiceSettings) -> Optional[str]:
    """How Gemini would be reached ("api_key" | "vertex_adc") or None (see ``resolve_auth``)."""
    return resolve_auth(settings).mode


def make_genai_client(settings: ServiceSettings):
    """google.genai.Client for the configured credential path (raises if none)."""
    from google import genai

    auth = resolve_auth(settings)
    if auth.mode == "vertex_adc":
        return genai.Client(vertexai=True, project=auth.project, location=auth.location)
    if auth.mode == "api_key":
        return genai.Client(api_key=settings.api_key)
    raise RuntimeError(f"No usable Gemini credentials: {auth.reason}.")


def export_genai_env(settings: ServiceSettings) -> AuthResolution:
    """Force the process environment to the resolved auth mode (ADK / SDK read these variables).

    ``setdefault`` would let a stale ambient value contradict the resolved mode, so the vendor
    variables are overwritten in both directions.
    """
    auth = resolve_auth(settings)
    os.environ["GOOGLE_GENAI_USE_VERTEXAI"] = "true" if auth.use_vertexai else "false"
    if auth.use_vertexai:
        if auth.project:
            os.environ["GOOGLE_CLOUD_PROJECT"] = auth.project
        if auth.location:
            os.environ["GOOGLE_CLOUD_LOCATION"] = auth.location
        os.environ.pop("GOOGLE_API_KEY", None)
    elif settings.api_key:
        os.environ["GOOGLE_API_KEY"] = settings.api_key
    return auth


def env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}
