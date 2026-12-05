"""Domain error type and the error-envelope exception handlers (API_CONTRACTS §0.1)."""
from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.request_context import get_request_id

log = logging.getLogger("factoryverse.errors")


class AppError(Exception):
    def __init__(self, status_code: int, code: str, message: str, details: dict[str, Any] | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


def not_found(code: str, message: str, **details: Any) -> AppError:
    return AppError(404, code, message, details)


def forbidden(message: str = "Your role is not allowed to perform this action.", **details: Any) -> AppError:
    return AppError(403, "FORBIDDEN", message, details)


def unauthenticated(message: str = "Authentication required.") -> AppError:
    return AppError(401, "UNAUTHENTICATED", message)


def validation(message: str, **details: Any) -> AppError:
    return AppError(400, "VALIDATION_ERROR", message, details)


def envelope(status_code: int, code: str, message: str, details: dict | None = None) -> JSONResponse:
    rid = get_request_id()
    body = {"error": {"code": code, "message": message, "details": jsonable_encoder(details or {}), "requestId": rid}}
    headers = {"X-Request-Id": rid} if rid else None
    return JSONResponse(status_code=status_code, content=body, headers=headers)


_HTTP_CODES = {400: "VALIDATION_ERROR", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND",
               405: "METHOD_NOT_ALLOWED", 409: "CONFLICT", 422: "VALIDATION_ERROR", 503: "UPSTREAM_UNAVAILABLE"}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        return envelope(exc.status_code, exc.code, exc.message, exc.details)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        errors = []
        for e in exc.errors():
            e = dict(e)
            if isinstance(e.get("ctx"), dict):
                e["ctx"] = {k: str(v) for k, v in e["ctx"].items()}
            e.pop("url", None)
            errors.append(e)
        return envelope(400, "VALIDATION_ERROR", "Request validation failed.", {"errors": errors})

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException):
        code = _HTTP_CODES.get(exc.status_code, "HTTP_ERROR")
        return envelope(exc.status_code, code, str(exc.detail))

    @app.exception_handler(OperationalError)
    async def _db_down(_: Request, exc: OperationalError):
        log.error("database unavailable: %s", exc.__class__.__name__)
        return envelope(503, "UPSTREAM_UNAVAILABLE", "Database unavailable.")

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception):
        log.exception("unhandled error")
        return envelope(500, "INTERNAL_ERROR", "Internal server error.")
