"""Agent Runtime deployment script: idempotency, minimal package, secret handling, model location.

UNIT only: no Google Cloud call is made. The real deployment is evidenced in docs/AGENT_RUNTIME_DEPLOYMENT.md.
"""
from __future__ import annotations

import importlib.util
import json
import pathlib
import types

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("deploy_agent_runtime", ROOT / "infra" / "agent-runtime" / "deploy.py")
deploy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(deploy)

ENV = {
    "GOOGLE_CLOUD_PROJECT": "factoryverse",
    "AGENT_RUNTIME_LOCATION": "asia-south1",
    "AGENT_RUNTIME_STAGING_BUCKET": "gs://bucket-x",
    "GEMINI_AGENT_MODEL": "gemini-3.8-flash",
    "GEMINI_MODEL_LOCATION": "global",
    "FACTORYVERSE_PUBLIC_API_URL": "https://api.example.com/",
    "AGENT_RUNTIME_SERVICE_ACCOUNT": "agent@factoryverse.iam.gserviceaccount.com",
    "AGENT_RUNTIME_SERVICE_TOKEN_SECRET": "svc-token",
}


def test_config_references_the_secret_and_never_embeds_it():
    cfg = deploy.build_config({**ENV, "SERVICE_API_TOKEN": "must-not-be-used-xxxxxxxxxxxxxxxxxxxxxxxx"})
    assert cfg["env_vars"]["SERVICE_API_TOKEN"] == {"secret": "svc-token", "version": "latest"}
    assert "must-not-be-used" not in json.dumps(cfg)
    assert cfg["env_vars"]["FACTORYVERSE_API_BASE_URL"] == "https://api.example.com"
    assert cfg["env_vars"]["GEMINI_MODEL_LOCATION"] == "global"
    assert cfg["service_account"].startswith("agent@") and cfg["identity_type"] == "SERVICE_ACCOUNT"
    assert cfg["agent_framework"] == "google-adk" and cfg["max_instances"] <= 10
    shown = json.dumps(deploy.redacted(cfg))
    assert "svc-token" not in shown and "secret-manager ref" in shown


@pytest.mark.parametrize("url", ["http://api.example.com", "https://localhost:8000", "https://127.0.0.1"])
def test_config_refuses_a_backend_url_google_cannot_reach(url):
    with pytest.raises(SystemExit):
        deploy.build_config({**ENV, "FACTORYVERSE_PUBLIC_API_URL": url})


def test_requirements_are_pinned():
    reqs = deploy._requirements()
    assert reqs and all("==" in r for r in reqs)


def test_staged_package_is_minimal(tmp_path, monkeypatch):
    monkeypatch.setattr(deploy, "BUILD", tmp_path / "build")
    staged = deploy.stage_package()
    files = {p.relative_to(tmp_path / "build").as_posix() for p in (tmp_path / "build").rglob("*.py")}
    assert files == set(staged)
    assert not any(part in f for f in files for part in ("voice", "tests", "backend", "frontend", "invoker", "gateway"))


class _Engine:
    def __init__(self, name, display):
        self.api_resource = types.SimpleNamespace(name=name, display_name=display)


class _Engines:
    def __init__(self, items):
        self._items = items

    def list(self):
        return iter(self._items)


def test_existing_runtime_is_found_by_display_name_only():
    other = _Engine("projects/1/locations/l/reasoningEngines/1", "something-else")
    ours = _Engine("projects/1/locations/l/reasoningEngines/2", deploy.DISPLAY_NAME)
    client = types.SimpleNamespace(agent_engines=_Engines([other, ours]))
    assert deploy.find_existing(client) == [ours]
    assert deploy.find_existing(types.SimpleNamespace(agent_engines=_Engines([other]))) == []


def test_agent_carries_its_own_model_location():
    from services.agent.agent import build_agent

    plain = build_agent("gemini-3.8-flash", "")
    assert plain.model == "gemini-3.8-flash"
    located = build_agent("gemini-3.8-flash", "global")
    assert located.model.model == "gemini-3.8-flash"
    assert located.model.client_kwargs == {"enterprise": True, "location": "global"}
    assert len(located.tools) == 13
