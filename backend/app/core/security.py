"""Password hashing (PBKDF2-SHA256 via hashlib), JWT (pyjwt HS256), principals and role dependencies.

Service-to-service: `Authorization: Bearer <SERVICE_API_TOKEN>` → role AGENT. Writes by the
service token must carry `X-On-Behalf-Of: <userId>` naming an active user; audit rows then record
actor=<that user>, actorRole=AGENT.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import uuid
from dataclasses import dataclass
from datetime import timedelta

import jwt
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, forbidden, unauthenticated
from app.core.timeutil import utcnow
from app.db.session import get_db
from app.models import User

PBKDF2_ITERATIONS = 200_000
AGENT_PSEUDO_USER = {
    "id": "00000000-0000-0000-0000-00000000a6e7",
    "username": "factory-operations-agent",
    "displayName": "Factory Operations Agent (service)",
    "role": "AGENT",
}


# ───────────── passwords ─────────────
def hash_password(password: str, *, iterations: int = PBKDF2_ITERATIONS) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return "pbkdf2_sha256${}${}${}".format(
        iterations, base64.b64encode(salt).decode(), base64.b64encode(dk).decode()
    )


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters, salt_b64, dk_b64 = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), base64.b64decode(salt_b64), int(iters))
        return hmac.compare_digest(dk, base64.b64decode(dk_b64))
    except (ValueError, TypeError):
        return False


# ───────────── JWT ─────────────
def create_access_token(user: User) -> str:
    s = get_settings()
    now = utcnow()
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "role": user.role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=s.jwt_expire_minutes)).timestamp()),
        "typ": "access",
    }
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


def decode_access_token(token: str) -> dict:
    try:
        claims = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"],
                            options={"require": ["exp", "iat", "sub"]})
    except jwt.ExpiredSignatureError as exc:
        raise unauthenticated("Access token expired.") from exc
    except jwt.PyJWTError as exc:
        raise unauthenticated("Invalid access token.") from exc
    if claims.get("typ") != "access":  # reject tokens minted for another purpose
        raise unauthenticated("Invalid access token.")
    return claims


# ───────────── principal ─────────────
@dataclass
class Principal:
    role: str                       # effective role (AGENT for the service token)
    user: User | None               # the human user (JWT user, or X-On-Behalf-Of user for the service token)
    is_service: bool = False

    @property
    def user_id(self) -> uuid.UUID | None:
        return self.user.id if self.user else None

    @property
    def actor_key(self) -> str:
        """Key used to scope idempotency records."""
        base = str(self.user.id) if self.user else "service"
        return f"agent:{base}" if self.is_service else base

    def require_user(self) -> User:
        """Writes need a concrete human user (service token must send X-On-Behalf-Of)."""
        if self.user is None:
            raise forbidden("The service token must send X-On-Behalf-Of: <userId> for write operations.")
        return self.user

    def has_role(self, *roles: str) -> bool:
        return self.role in roles


def _is_service_token(token: str) -> bool:
    svc = get_settings().service_api_token
    return bool(svc) and hmac.compare_digest(token.encode(), svc.encode())


def _load_user(db: Session, user_id: str) -> User | None:
    try:
        uid = uuid.UUID(str(user_id))
    except ValueError:
        return None
    user = db.get(User, uid)
    return user if user and user.is_active else None


def principal_from_token(db: Session, token: str, on_behalf_of: str | None = None) -> Principal:
    if _is_service_token(token):
        user = None
        if on_behalf_of:
            user = _load_user(db, on_behalf_of)
            if user is None:
                raise forbidden("X-On-Behalf-Of does not name an active user.", onBehalfOf=on_behalf_of)
        return Principal(role="AGENT", user=user, is_service=True)
    claims = decode_access_token(token)
    user = _load_user(db, claims.get("sub", ""))
    if user is None:
        raise unauthenticated("User for this token no longer exists or is inactive.")
    return Principal(role=user.role, user=user)


def _bearer(request: Request) -> str | None:
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        return header[7:].strip() or None
    return None


def get_principal(request: Request, db: Session = Depends(get_db)) -> Principal:
    token = _bearer(request)
    if not token:
        raise unauthenticated()
    p = principal_from_token(db, token, request.headers.get("x-on-behalf-of"))
    request.state.principal = p
    return p


def require_roles(*roles: str):
    def _dep(p: Principal = Depends(get_principal)) -> Principal:
        if not p.has_role(*roles):
            raise forbidden(f"Role {p.role} is not allowed; requires one of {', '.join(roles)}.",
                            role=p.role, allowed=list(roles))
        return p

    return _dep


def require_service(p: Principal = Depends(get_principal)) -> Principal:
    if not p.is_service:
        raise forbidden("This endpoint is restricted to the service token.")
    return p


def ws_principal(db: Session, token: str | None) -> Principal:
    """Legacy handshake: JWT in `?token=`. Disabled in production (use a ticket, see realtime/tickets.py)."""
    if not get_settings().ws_query_token_enabled:
        raise AppError(401, "UNAUTHENTICATED", "Query-string tokens are disabled; request a WebSocket ticket.")
    if not token:
        raise AppError(401, "UNAUTHENTICATED", "token query parameter required")
    return principal_from_token(db, token)


def principal_from_user_id(db: Session, user_id: str) -> Principal:
    user = _load_user(db, user_id)
    if user is None:
        raise unauthenticated("User for this ticket no longer exists or is inactive.")
    return Principal(role=user.role, user=user)
