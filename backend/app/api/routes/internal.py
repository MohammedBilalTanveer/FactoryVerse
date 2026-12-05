"""Service-token-only endpoints used by the voice gateway (INTEGRATION_GUIDE §3.3)."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app import schemas as S
from app.core.errors import not_found, validation
from app.core.security import Principal, require_service
from app.core.timeutil import iso_z, utcnow
from app.db.session import get_db
from app.models import ConversationSession, User

router = APIRouter(prefix="/api/internal", tags=["internal"])


def _out(s: ConversationSession) -> dict:
    return {"id": str(s.id), "userId": str(s.user_id) if s.user_id else None, "mode": s.mode,
            "agentBackend": s.agent_backend, "language": s.language, "startedAt": iso_z(s.started_at),
            "endedAt": iso_z(s.ended_at), "metrics": s.metrics or {}}


@router.post("/voice-sessions", status_code=201)
def create_voice_session(body: S.VoiceSessionIn, p: Principal = Depends(require_service), db: Session = Depends(get_db)):
    user_id = p.user_id
    if user_id is None and body.user_id:
        try:
            u = db.get(User, uuid.UUID(body.user_id))
        except ValueError:
            u = None
        if u is None:
            raise validation("userId does not name an existing user.", userId=body.user_id)
        user_id = u.id
    s = ConversationSession(id=uuid.uuid4(), user_id=user_id, mode=body.mode, agent_backend=body.agent_backend,
                            language=body.language, started_at=body.started_at or utcnow(), metrics=body.metrics or {})
    db.add(s)
    db.commit()
    return _out(s)


@router.patch("/voice-sessions/{session_id}")
def update_voice_session(session_id: str, body: S.VoiceSessionPatch, p: Principal = Depends(require_service),
                         db: Session = Depends(get_db)):
    try:
        s = db.get(ConversationSession, uuid.UUID(session_id), with_for_update=True)
    except ValueError:
        s = None
    if s is None:
        raise not_found("NOT_FOUND", f"Voice session {session_id} does not exist.", sessionId=session_id)
    if body.mode is not None:
        s.mode = body.mode
    if body.agent_backend is not None:
        s.agent_backend = body.agent_backend
    if body.language is not None:
        s.language = body.language
    if body.metrics is not None:
        s.metrics = {**(s.metrics or {}), **body.metrics}  # shallow merge, no audio is ever stored
    if body.ended_at is not None:
        s.ended_at = body.ended_at
    elif body.ended:
        s.ended_at = utcnow()
    db.commit()
    return _out(s)
