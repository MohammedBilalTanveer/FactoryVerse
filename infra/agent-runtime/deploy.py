"""Deploy (or update) the Factory Operations Agent on Agent Runtime. Idempotent.

Procedure (verified against google-cloud-aiplatform 2.11.0 / google-adk 2.16.0 on 2026-12-06):

    client = vertexai.Client(project=..., location=...)          # agentplatform.Client has no agent_engines yet
    client.agent_engines.list()                                  # look for our display name first
    client.agent_engines.create(agent=AdkApp(agent=...), config={...})  # none found
    client.agent_engines.update(name=..., agent=..., config={...})      # exactly one found

* Never creates a second resource: an existing runtime with the same display name is updated in place; more than
  one match aborts so a human can decide.
* Ships only services/__init__.py + services/agent/{agent,schemas,tools}.py (a staged copy under ./.build), never the
  frontend, the FastAPI backend, the voice gateway or the tests. The agent has no database access: every tool is an
  HTTPS call to the FactoryVerse API.
* SERVICE_API_TOKEN is referenced from Secret Manager (never read, printed or stored by this script).
* Runs as a dedicated least-privilege service account (setup_gcloud.ps1 creates it).

Run from the repository root (credentials: `gcloud auth application-default login`):

    .venv/Scripts/python.exe infra/agent-runtime/deploy.py --dry-run   # validate + show config, no cloud calls
    .venv/Scripts/python.exe infra/agent-runtime/deploy.py --status    # list matching runtimes (read-only)
    .venv/Scripts/python.exe infra/agent-runtime/deploy.py             # create, or update the existing one

Settings come from the environment or the repo-root .env (see docs/AGENT_RUNTIME_DEPLOYMENT.md).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import pathlib
import shutil
import sys
import warnings

ROOT = pathlib.Path(__file__).resolve().parents[2]
HERE = pathlib.Path(__file__).resolve().parent
BUILD = HERE / ".build"
RECORD = HERE / "deployment.json"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

DISPLAY_NAME = "factoryverse-factory-operations-agent"
STAGED_FILES = [
    "services/__init__.py",
    "services/agent/__init__.py",
    "services/agent/agent.py",
    "services/agent/schemas.py",
    "services/agent/tools.py",
]
REQUIRED = [
    "GOOGLE_CLOUD_PROJECT",
    "AGENT_RUNTIME_STAGING_BUCKET",
    "GEMINI_AGENT_MODEL",
    "FACTORYVERSE_PUBLIC_API_URL",
    "AGENT_RUNTIME_SERVICE_ACCOUNT",
    "AGENT_RUNTIME_SERVICE_TOKEN_SECRET",
]


def _requirements() -> list[str]:
    lines = (HERE / "requirements.txt").read_text(encoding="utf-8").splitlines()
    return [ln.strip() for ln in lines if ln.strip() and not ln.strip().startswith("#")]


def runtime_location(env: dict[str, str]) -> str:
    return (env.get("AGENT_RUNTIME_LOCATION") or env.get("GOOGLE_CLOUD_LOCATION") or "").strip()


def stage_package() -> list[str]:
    """Copy only the agent package into ./.build (the cwd for ``extra_packages``)."""
    if BUILD.exists():
        shutil.rmtree(BUILD)
    for rel in STAGED_FILES:
        dst = BUILD / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / rel, dst)
    return STAGED_FILES


def build_config(env: dict[str, str]) -> dict:
    api = env["FACTORYVERSE_PUBLIC_API_URL"].rstrip("/")
    if not api.startswith("https://") or "localhost" in api or "127.0.0.1" in api:
        raise SystemExit("FACTORYVERSE_PUBLIC_API_URL must be the public https:// URL of the backend (Google must reach it).")
    bucket = env["AGENT_RUNTIME_STAGING_BUCKET"]
    if not bucket.startswith("gs://"):
        raise SystemExit("AGENT_RUNTIME_STAGING_BUCKET must start with gs://")
    env_vars: dict[str, object] = {
        "FACTORYVERSE_API_BASE_URL": api,
        "GEMINI_AGENT_MODEL": env["GEMINI_AGENT_MODEL"],
        # Secret Manager reference: the platform injects the value at runtime; the dictionary form is required.
        "SERVICE_API_TOKEN": {"secret": env["AGENT_RUNTIME_SERVICE_TOKEN_SECRET"], "version": "latest"},
    }
    model_location = (env.get("GEMINI_MODEL_LOCATION") or "").strip()
    if model_location:
        env_vars["GEMINI_MODEL_LOCATION"] = model_location
    return {
        "display_name": DISPLAY_NAME,
        "description": "FactoryVerse Factory Operations Agent (ADK): evidence gathering and maintenance proposals. "
        "Cannot confirm, approve or commit work orders.",
        "agent_framework": "google-adk",
        "python_version": "3.12",
        "requirements": _requirements(),
        "extra_packages": ["services"],
        "staging_bucket": bucket,
        "env_vars": env_vars,
        "service_account": env["AGENT_RUNTIME_SERVICE_ACCOUNT"],
        "identity_type": "SERVICE_ACCOUNT",
        # Cost and abuse caps: scale to zero when idle (first request pays a cold start), at most 3 instances.
        "min_instances": int(env.get("AGENT_RUNTIME_MIN_INSTANCES", "0") or 0),
        "max_instances": int(env.get("AGENT_RUNTIME_MAX_INSTANCES", "3") or 3),
        "resource_limits": {"cpu": "1", "memory": "2Gi"},
        "container_concurrency": 3,  # recommended 2 * cpu + 1
    }


def redacted(config: dict) -> dict:
    out = dict(config)
    out["env_vars"] = {
        k: ("<secret-manager ref>" if isinstance(v, dict) else v) for k, v in config["env_vars"].items()
    }
    return out


def _load_env() -> dict[str, str]:
    try:
        from dotenv import dotenv_values

        file_env = {k: v for k, v in dotenv_values(ROOT / ".env").items() if v}
    except Exception:  # noqa: BLE001
        file_env = {}
    return {**file_env, **{k: v for k, v in os.environ.items() if v}}


def _resource(engine) -> object:
    return getattr(engine, "api_resource", engine)


def find_existing(client) -> list:
    return [e for e in client.agent_engines.list() if getattr(_resource(e), "display_name", None) == DISPLAY_NAME]


def _versions() -> dict[str, str]:
    from importlib.metadata import version

    return {p: version(p) for p in ("google-cloud-aiplatform", "google-adk", "google-genai", "cloudpickle")}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="validate settings and show the config; no cloud calls")
    ap.add_argument("--status", action="store_true", help="list runtimes with our display name (read-only)")
    args = ap.parse_args()
    warnings.filterwarnings("ignore", category=FutureWarning)  # vertexai.Client deprecation notice (no replacement yet)

    env = _load_env()
    location = runtime_location(env)
    needed = REQUIRED + (["AGENT_RUNTIME_LOCATION or GOOGLE_CLOUD_LOCATION"] if not location else [])
    missing = [k for k in REQUIRED if not env.get(k, "").strip()] + ([needed[-1]] if not location else [])
    if args.status and not missing:
        pass
    elif missing and not args.status:
        print("Refusing to deploy; missing: " + ", ".join(missing), file=sys.stderr)
        print("See docs/AGENT_RUNTIME_DEPLOYMENT.md.", file=sys.stderr)
        return 2
    project = env.get("GOOGLE_CLOUD_PROJECT", "").strip()
    if not project or not location:
        print("GOOGLE_CLOUD_PROJECT and a runtime location are required.", file=sys.stderr)
        return 2

    if args.status:
        import vertexai

        client = vertexai.Client(project=project, location=location)
        found = find_existing(client)
        print(f"{len(found)} runtime(s) named {DISPLAY_NAME!r} in {project}/{location}:")
        for e in found:
            print("  ", _resource(e).name)
        return 0

    config = build_config(env)
    os.environ["GEMINI_AGENT_MODEL"] = env["GEMINI_AGENT_MODEL"]
    os.environ["GEMINI_MODEL_LOCATION"] = env.get("GEMINI_MODEL_LOCATION", "")
    from services.agent.agent import build_agent  # imported from the repo root; shipped from the staged copy

    agent = build_agent(env["GEMINI_AGENT_MODEL"], env.get("GEMINI_MODEL_LOCATION", ""))
    tools = [getattr(t, "name", getattr(t, "__name__", "?")) for t in agent.tools]
    print(f"Agent: {agent.name}  tools: {len(tools)}  model: {env['GEMINI_AGENT_MODEL']}  "
          f"model location: {env.get('GEMINI_MODEL_LOCATION') or '(runtime region)'}")
    print("Runtime:", f"{project}/{location}", "| service account:", config["service_account"])
    print("Config:", json.dumps(redacted(config), indent=2, default=str))
    if args.dry_run:
        print("Dry run: nothing staged, nothing deployed.")
        return 0

    import vertexai
    from vertexai import agent_engines

    client = vertexai.Client(project=project, location=location)
    existing = find_existing(client)
    if len(existing) > 1:
        print("More than one runtime has this display name; refusing to guess:", file=sys.stderr)
        for e in existing:
            print("  ", _resource(e).name, file=sys.stderr)
        return 3

    staged = stage_package()
    print("Staged:", ", ".join(staged))
    os.chdir(BUILD)  # extra_packages paths are relative to the working directory
    app = agent_engines.AdkApp(agent=agent)
    if existing:
        name = _resource(existing[0]).name
        print(f"Updating the existing runtime in place: {name}")
        remote = client.agent_engines.update(name=name, agent=app, config=config)
        action = "updated"
    else:
        print("No existing runtime found: creating one.")
        remote = client.agent_engines.create(agent=app, config=config)
        action = "created"
    name = _resource(remote).name  # taken from Google's response, never assumed
    record = {
        "resourceName": name,
        "action": action,
        "project": project,
        "runtimeLocation": location,
        "modelLocation": env.get("GEMINI_MODEL_LOCATION") or None,
        "model": env["GEMINI_AGENT_MODEL"],
        "displayName": DISPLAY_NAME,
        "serviceAccount": config["service_account"],
        "tokenSecret": env["AGENT_RUNTIME_SERVICE_TOKEN_SECRET"],
        "apiBaseUrl": config["env_vars"]["FACTORYVERSE_API_BASE_URL"],
        "toolCount": len(tools),
        "deployedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "sdkVersions": _versions(),
    }
    RECORD.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(f"\nRuntime {action}. Recorded in {RECORD.relative_to(ROOT)}\n")
    print(f"AGENT_RUNTIME_RESOURCE_NAME={name}")
    print("\nVerify with: .venv/Scripts/python.exe infra/agent-runtime/smoke_test.py --user-id <userId>")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
