"""Knowledge request models (extend the shared search body with the spec §3 filters)."""
from __future__ import annotations

from typing import Optional

from pydantic import Field

from app import schemas as S


class KnowledgeSearchRequest(S.KnowledgeSearchIn):
    manufacturer: Optional[str] = None
    model: Optional[str] = None
    site_id: Optional[str] = None
    language: Optional[str] = None
    document_types: Optional[list[str]] = Field(default=None, max_length=10)
