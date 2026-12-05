"""Deploy the Factory Operations Agent (services/agent) to Agent Runtime.

Agent Runtime (Gemini Enterprise Agent Platform, formerly Vertex AI Agent Engine) via the
google-cloud-aiplatform SDK (verified against 2.11.0 installed in .venv):

    client = vertexai.Client(project=..., location=...)
    remote = client.agent_engines.create(
        agent=vertexai.agent_engines.AdkApp(agent=root_agent),
        config={"requirements": [...], "staging_bucket": "gs://...", "extra_packages": [...],
                "env_vars": {...}, "display_name": ..., "description": ...})
    remote.api_resource.name  # projects/<n>/locations/<l>/reasoningEngines/<id>

Run from the repository root (credentials: `gcloud auth application-default login`):

    .venv/Scripts/python.exe infra/agent-runtime/deploy.py            # create
    .venv/Scripts/python.exe infra/agent-runtime/deploy.py --update   # update AGENT_RUNTIME_RESOURCE_NAME
    .venv/Scripts/python.exe infra/agent-runtime/deploy.py --dry-run  # validate config only, no cloud calls

It refuses to run without GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION, AGENT_RUNTIME_STAGING_BUCKET,
GEMINI_AGENT_MODEL and FACTORYVERSE_PUBLIC_API_URL. Nothing here has been run against Google Cloud
from the development machine (no credentials there).
"""
from __future__ import annotations

import argparse
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
HERE = pathlib.Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

REQUIRED = [
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_LOCATION",
    "AGENT_RUNTIME_STAGING_BUCKET",
    "GEMINI_AGENT_MODEL",
    "FACTORYVERSE_PUBLIC_API_URL",
]


def _requirements() -> list[str]:
    lines = (HERE / "requirements.txt").read_text(encoding="utf-8").splitlines()
    return [ln.strip() for ln in lines if ln.strip() and not ln.strip().startswith("#")]


def build_config(env: dict[str, str]) -> dict:
    env_vars: dict[str, object] = {
        # The deployed agent's tools reach the business API over the public URL.
        "FACTORYVERSE_API_BASE_URL": env["FACTORYVERSE_PUBLIC_API_URL"].rstrip("/"),
        "GEMINI_AGENT_MODEL": env["GEMINI_AGENT_MODEL"],
    }
    secret = env.get("AGENT_RUNTIME_SERVICE_TOKEN_SECRET", "").strip()
    if secret:
        # Preferred: Secret Manager secret holding SERVICE_API_TOKEN (runtime SA needs secretAccessor).
        env_vars["SERVICE_API_TOKEN"] = {"secret": secret, "version": "latest"}
    elif env.get("SERVICE_API_TOKEN"):
        print("WARNING: passing SERVICE_API_TOKEN as a plain env var; set AGENT_RUNTIME_SERVICE_TOKEN_SECRET to use Secret Manager.")
        env_vars["SERVICE_API_TOKEN"] = env["SERVICE_API_TOKEN"]
    else:
        raise SystemExit("SERVICE_API_TOKEN (or AGENT_RUNTIME_SERVICE_TOKEN_SECRET) is required: the agent's tools authenticate with it.")
    bucket = env["AGENT_RUNTIME_STAGING_BUCKET"]
    if not bucket.startswith("gs://"):
        raise SystemExit("AGENT_RUNTIME_STAGING_BUCKET must start with gs://")
    return {
        "display_name": "factoryverse-factory-operations-agent",
        "description": "FactoryVerse Factory Operations Agent (ADK): evidence gathering and maintenance proposals.",
        "requirements": _requirements(),
        # Ship the agent package; cloudpickle references services.agent.* by module path.
        "extra_packages": ["services"],
        "staging_bucket": bucket,
        "env_vars": env_vars,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--update", action="store_true", help="update the existing AGENT_RUNTIME_RESOURCE_NAME instead of creating")
    ap.add_argument("--dry-run", action="store_true", help="validate env + build config, no cloud calls")
    args = ap.parse_args()

    try:
        from dotenv import dotenv_values

        file_env = {k: v for k, v in dotenv_values(ROOT / ".env").items() if v is not None}
    except Exception:  # noqa: BLE001
        file_env = {}
    env = {**file_env, **os.environ}
    missing = [k for k in REQUIRED if not str(env.get(k, "")).strip()]
    if missing:
        print("Refusing to deploy; missing: " + ", ".join(missing), file=sys.stderr)
        print("See docs/AGENT_RUNTIME_DEPLOYMENT.md.", file=sys.stderr)
        return 2
    os.environ["GEMINI_AGENT_MODEL"] = env["GEMINI_AGENT_MODEL"]  # read by services.agent.agent at import
    config = build_config(env)

    os.chdir(ROOT)  # extra_packages paths are relative to the repo root
    from services.agent.agent import build_agent

    agent = build_agent(env["GEMINI_AGENT_MODEL"])
    shown = {**config, "env_vars": {k: ("<secret>" if "TOKEN" in k else v) for k, v in config["env_vars"].items()}}
    print("Agent:", agent.name, "model:", agent.model)
    print("Config:", shown)
    if args.dry_run:
        print("Dry run: no deployment performed.")
        return 0

    import vertexai
    from vertexai import agent_engines

    client = vertexai.Client(project=env["GOOGLE_CLOUD_PROJECT"], location=env["GOOGLE_CLOUD_LOCATION"])
    app = agent_engines.AdkApp(agent=agent)
    if args.update:
        name = str(env.get("AGENT_RUNTIME_RESOURCE_NAME", "")).strip()
        if not name:
            print("--update needs AGENT_RUNTIME_RESOURCE_NAME", file=sys.stderr)
            return 2
        remote = client.agent_engines.update(name=name, agent=app, config=config)
    else:
        remote = client.agent_engines.create(agent=app, config=config)
    name = remote.api_resource.name
    print("\nDeployed. Put this in .env:\n")
    print(f"AGENT_RUNTIME_RESOURCE_NAME={name}")
    print("\nThen verify with: .venv/Scripts/python.exe infra/agent-runtime/smoke_test.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
