"""Структурированные ошибки API: {"error": {"code", "message", "details"}}."""

from __future__ import annotations

from typing import Any


class BCError(Exception):
    status = 400
    code = "bad_request"

    def __init__(self, message: str, *, code: str | None = None, status: int | None = None,
                 details: Any = None) -> None:
        super().__init__(message)
        self.message = message
        if code:
            self.code = code
        if status:
            self.status = status
        self.details = details

    def to_dict(self) -> dict[str, Any]:
        return {"error": {"code": self.code, "message": self.message, "details": self.details}}


class NotFound(BCError):
    status = 404
    code = "not_found"


class Conflict(BCError):
    status = 409
    code = "conflict"


class ValidationFailed(BCError):
    status = 422
    code = "validation_failed"


class Forbidden(BCError):
    status = 403
    code = "forbidden"


class LimitExceeded(BCError):
    status = 413
    code = "limit_exceeded"
