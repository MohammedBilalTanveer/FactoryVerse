"""Loaders for the JSON seed files under data/seed (single sources of truth)."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.core.config import SEED_DIR


def _load(name: str) -> Any:
    return json.loads((SEED_DIR / name).read_text(encoding="utf-8"))


@lru_cache
def factory_layout() -> dict:
    return _load("factory_layout.json")


@lru_cache
def asset_registry() -> dict:
    return _load("asset_registry.json")


def approval_rules() -> dict:
    # not cached: the policy file may be edited and is re-read on demo reset / each evaluation
    return _load("approval_rules.json")


@lru_cache
def users_seed() -> list[dict]:
    return _load("users.json")["users"]


def maintenance_history_seed() -> list[dict]:
    return _load("maintenance_history.json")["records"]


def spare_parts_seed() -> dict:
    return _load("spare_parts.json")


def seed_path(name: str) -> Path:
    return SEED_DIR / name
