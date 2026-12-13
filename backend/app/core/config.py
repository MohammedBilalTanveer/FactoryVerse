"""Application settings loaded from the repo-root `.env` (pydantic-settings).

Environment variables override the file. Secret values are never logged.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
DATA_DIR = REPO_ROOT / "data"
SEED_DIR = DATA_DIR / "seed"
SOP_DIR = DATA_DIR / "sops"


LOCAL_ENVS = frozenset({"development", "dev", "local", "test"})
MIN_SECRET_LEN = 32
DEV_JWT_SECRET = "dev-only-change-me-32-chars-minimum-xx"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: str = "development"
    log_level: str = "INFO"
    app_version: str = "0.1.0"

    database_url: str = "postgresql+psycopg2://factoryverse@127.0.0.1:55432/factoryverse"
    test_database_url: str = "postgresql+psycopg2://factoryverse@127.0.0.1:55432/factoryverse_test"

    backend_host: str = "127.0.0.1"
    backend_port: int = 8130
    cors_origins: str = "http://localhost:5180,http://127.0.0.1:5180"
    jwt_secret: str = "dev-only-change-me-32-chars-minimum-xx"
    jwt_expire_minutes: int = 720
    demo_user_password: str = ""
    service_api_token: str = ""

    telemetry_simulator_enabled: bool = True
    telemetry_interval_seconds: float = 5.0
    demo_scenario: str = "demo-default"

    gemini_api_key: str = ""
    # auto | api_key | vertex, same meaning as in services/config.py: an explicit value wins and never falls back
    # to the other path; auto follows GOOGLE_GENAI_USE_VERTEXAI.
    gemini_auth_mode: str = "auto"
    google_genai_use_vertexai: bool = False
    google_cloud_project: str = ""
    google_cloud_location: str = "us-central1"
    gemini_embedding_model: str = ""
    gemini_embedding_location: str = ""  # Vertex location for embeddings; empty = GOOGLE_CLOUD_LOCATION

    agent_backend_mode: str = "auto"
    agent_runtime_resource_name: str = ""

    # Seed on startup when the database has no assets.
    auto_seed: bool = True

    # --- hardening (Session F) ---
    json_logs: bool = False
    rate_limit_enabled: bool = True
    trust_proxy_headers: bool = False          # honour X-Forwarded-For (only behind a proxy you control)
    max_request_bytes: int = 2 * 1024 * 1024   # JSON bodies
    max_upload_request_bytes: int = 21 * 1024 * 1024  # knowledge upload (20 MB file + multipart overhead)
    ws_allow_query_token: bool | None = None   # legacy ?token=<JWT>; None = on in local envs, off otherwise
    ws_ticket_ttl_seconds: int = 60
    metrics_enabled: bool = True
    # In-process cache for the factory layout and asset list (app/db/read_cache.py); 0 disables it.
    read_cache_ttl_seconds: float = 120

    @field_validator("*", mode="before")
    @classmethod
    def _strip(cls, v):  # tolerate trailing whitespace from .env files
        return v.strip() if isinstance(v, str) else v

    @field_validator("database_url", "test_database_url", mode="after")
    @classmethod
    def _psycopg2_driver(cls, v: str) -> str:
        """Hosts (Render, Heroku) hand out `postgres://` / `postgresql://`; SQLAlchemy 2.1 would pick the psycopg3
        driver for those, but this app ships psycopg2. Pin the driver so the host's URL works unedited."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg2://" + v[len(prefix):]
        return v

    @property
    def is_production(self) -> bool:
        """Fail closed: anything that is not an explicit local/test environment (staging, prod, typos) is
        treated as production for demo-login, demo reset and legacy-WS-token decisions."""
        return self.app_env.lower() not in LOCAL_ENVS

    @property
    def ws_query_token_enabled(self) -> bool:
        if self.ws_allow_query_token is not None:
            return self.ws_allow_query_token
        return not self.is_production

    @property
    def is_development(self) -> bool:
        return self.app_env.lower() == "development"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def gemini_credential_path(self) -> str:
        """"vertex_adc" | "developer_api_key" | "none"."""
        requested = self.gemini_auth_mode.lower()
        if requested == "vertex":
            return "vertex_adc" if self.google_cloud_project else "none"
        if requested != "api_key" and self.google_genai_use_vertexai and self.google_cloud_project:
            return "vertex_adc"
        return "developer_api_key" if self.gemini_api_key else "none"

    @property
    def gemini_configured(self) -> bool:
        return self.gemini_credential_path != "none"

    @property
    def embeddings_enabled(self) -> bool:
        return self.gemini_configured and bool(self.gemini_embedding_model)

    @property
    def agent_backend(self) -> str:
        mode = self.agent_backend_mode.lower()
        if mode == "agent_runtime":
            return "AGENT_RUNTIME"
        if mode == "local_adk":
            return "LOCAL_ADK"
        if mode == "offline":
            return "OFFLINE_RULES"
        if self.agent_runtime_resource_name:
            return "AGENT_RUNTIME"
        if self.gemini_configured:
            return "LOCAL_ADK"
        return "OFFLINE_RULES"


def production_config_problems(s: Settings) -> list[str]:
    """Startup checks for non-local environments. Returns human-readable problems (never secret values)."""
    if not s.is_production:
        return []
    problems: list[str] = []
    if s.jwt_secret == DEV_JWT_SECRET or len(s.jwt_secret) < MIN_SECRET_LEN:
        problems.append(f"JWT_SECRET must be set to a unique value of at least {MIN_SECRET_LEN} characters")
    if len(s.service_api_token) < MIN_SECRET_LEN:
        problems.append(f"SERVICE_API_TOKEN must be set to at least {MIN_SECRET_LEN} characters")
    if s.service_api_token and s.service_api_token == s.jwt_secret:
        problems.append("SERVICE_API_TOKEN must differ from JWT_SECRET")
    origins = s.cors_origin_list
    if not origins or "*" in origins:
        problems.append("CORS_ORIGINS must list explicit origins (no wildcard)")
    if any(o.startswith("http://") and "localhost" not in o and "127.0.0.1" not in o for o in origins):
        problems.append("CORS_ORIGINS contains a non-local http:// origin (use https://)")
    if s.telemetry_simulator_enabled:
        problems.append("TELEMETRY_SIMULATOR_ENABLED must be false (simulated data)")
    if s.ws_query_token_enabled:
        problems.append("WS_ALLOW_QUERY_TOKEN must not be enabled (tokens in URLs end up in logs); use WebSocket tickets")
    return problems


@lru_cache
def get_settings() -> Settings:
    return Settings()
