from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.core.config import get_settings
from app.core.errors import AppError, not_found, unauthenticated
from app.core.security import Principal, create_access_token, get_principal, verify_password
from app.db.session import get_db
from app.models import User
from app.services import serializers as ser
from app.services.seed_data import users_seed

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _login_response(user: User) -> dict:
    return {"accessToken": create_access_token(user), "user": ser.user_dict(user)}


@router.post("/login")
def login(body: S.LoginIn, db: Session = Depends(get_db)):
    user = db.execute(select(User).where(User.username == body.username)).scalar_one_or_none()
    if user is None or not user.is_active or not verify_password(body.password, user.password_hash):
        raise unauthenticated("Invalid username or password.")
    return _login_response(user)


@router.get("/me")
def me(p: Principal = Depends(get_principal)):
    if p.is_service and p.user is None:
        return ser.agent_user_dict()
    return ser.user_dict(p.user)


def _demo_allowed() -> None:
    if get_settings().is_production:
        raise not_found("NOT_FOUND", "Not found.")


@router.get("/demo-users")
def demo_users():
    _demo_allowed()
    return [{"username": u["username"], "displayName": u["displayName"], "role": u["role"]} for u in users_seed()]


@router.post("/demo-login")
def demo_login(body: S.DemoLoginIn, db: Session = Depends(get_db)):
    _demo_allowed()
    if body.username not in {u["username"] for u in users_seed()}:
        raise AppError(401, "UNAUTHENTICATED", f"{body.username} is not a demo user.")
    user = db.execute(select(User).where(User.username == body.username)).scalar_one_or_none()
    if user is None or not user.is_active:
        raise AppError(401, "UNAUTHENTICATED", f"Demo user {body.username} is not seeded.")
    return _login_response(user)
