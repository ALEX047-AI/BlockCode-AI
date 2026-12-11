"""Режим работы, вход и учётные записи (CONTRACT §9).

* ``GET /system`` — режим (local/cloud) и включённые возможности; публичный.
* ``/auth/*`` — регистрация, вход, выход, текущая сессия, сброс пароля; публичные.
* ``/account*`` — профиль, пароль, сессии, экспорт, удаление; только облачный режим и только с сессией.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .. import __version__
from ..accounts import service
from ..accounts.context import current_session_id, current_user_or_none
from ..accounts.middleware import CSRF_COOKIE, SESSION_COOKIE, read_cookie
from ..config import get_settings
from ..errors import Forbidden

router = APIRouter()


class RegisterRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=1024)
    name: str = Field(max_length=200)


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=1024)


class ResetRequest(BaseModel):
    email: str = Field(max_length=254)


class ResetConfirm(BaseModel):
    token: str = Field(max_length=200)
    new_password: str = Field(max_length=1024)


class ProfilePatch(BaseModel):
    name: str = Field(max_length=200)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=1024)
    new_password: str = Field(max_length=1024)


class DeleteAccount(BaseModel):
    password: str = Field(max_length=1024)


# ------------------------------------------------------------------ утилиты

def _client_ip(request: Request) -> str:
    # За обратным прокси адрес клиента подставляет uvicorn --proxy-headers --forwarded-allow-ips=<прокси>
    return request.client.host if request.client else ""


def _secure(request: Request) -> bool:
    mode = get_settings().cookie_secure
    if mode in ("1", "true", "yes", "on"):
        return True
    if mode in ("0", "false", "no", "off"):
        return False
    return request.url.scheme == "https"


def _set_session_cookies(response: Response, request: Request, new: service.NewSession) -> None:
    max_age = get_settings().session_absolute_days * 86400
    secure = _secure(request)
    response.set_cookie(SESSION_COOKIE, new.token, max_age=max_age, path="/", httponly=True, secure=secure,
                        samesite="lax")
    # CSRF-токен читается интерфейсом и отправляется в заголовке X-CSRF-Token (double-submit)
    response.set_cookie(CSRF_COOKIE, new.csrf_token, max_age=max_age, path="/", httponly=False, secure=secure,
                        samesite="lax")


def _clear_cookies(response: Response, request: Request) -> None:
    secure = _secure(request)
    response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, secure=secure, samesite="lax")
    response.delete_cookie(CSRF_COOKIE, path="/", httponly=False, secure=secure, samesite="lax")


def _require_cloud_user() -> str:
    if not get_settings().is_cloud:
        raise Forbidden("Учётные записи есть только в облачном режиме", code="cloud_only")
    uid = current_user_or_none()
    if uid is None:
        raise service.Unauthorized("Нужно войти в систему")
    return uid


def _no_store(payload: Any, status: int = 200) -> JSONResponse:
    return JSONResponse(content=payload, status_code=status, headers={"Cache-Control": "no-store"})


# ------------------------------------------------------------------ режим

@router.get("/system", summary="Режим работы и включённые возможности")
def system_info() -> dict[str, Any]:
    s = get_settings()
    cloud = s.is_cloud
    user = None
    uid = current_user_or_none() if cloud else None
    if uid:
        u = service.store.get_user(uid)
        user = u.public() if u else None
    return {
        "mode": s.mode,
        "version": __version__,
        "auth_required": cloud,
        "user": user,
        "features": {
            "accounts": cloud,
            "registration": cloud and s.registration == "open",
            # Восстановление по почте — только при настроенном SMTP. Иначе — через администратора.
            "password_reset_email": cloud and s.smtp_configured,
            "password_reset_admin": cloud,
            "email_verification": False,
            "test_provider": s.enable_test_provider,
            "ai_loopback": s.allow_loopback_ai,
            "ai_private_networks": s.allow_private_ai,
        },
        "quotas": ({"projects": s.quota_projects, "project_bytes": s.quota_project_bytes,
                    "file_bytes": s.max_file_bytes, "runs_per_minute": s.quota_runs_per_minute,
                    "concurrent_runs": s.quota_concurrent_runs} if cloud else None),
        "ignored_settings": list(s.ignored_in_cloud),
    }


# ------------------------------------------------------------------ вход

@router.get("/auth/session", summary="Текущая сессия")
def auth_session() -> JSONResponse:
    s = get_settings()
    uid = current_user_or_none() if s.is_cloud else None
    user = service.store.get_user(uid) if uid else None
    return _no_store({"mode": s.mode, "authenticated": user is not None or not s.is_cloud,
                      "user": user.public() if user else None, "session_id": current_session_id()})


@router.post("/auth/register", summary="Регистрация (облачный режим)")
async def register(body: RegisterRequest, request: Request) -> JSONResponse:
    new = await run_in_threadpool(service.register, body.email, body.password, body.name, ip=_client_ip(request),
                                  user_agent=request.headers.get("user-agent", ""),
                                  replace_session_token=read_cookie(dict(request.headers), SESSION_COOKIE))
    response = _no_store({"user": new.user.public()}, status=201)
    _set_session_cookies(response, request, new)
    return response


@router.post("/auth/login", summary="Вход (облачный режим)")
async def login(body: LoginRequest, request: Request) -> JSONResponse:
    new = await run_in_threadpool(service.login, body.email, body.password, ip=_client_ip(request),
                                  user_agent=request.headers.get("user-agent", ""),
                                  replace_session_token=read_cookie(dict(request.headers), SESSION_COOKIE))
    response = _no_store({"user": new.user.public()})
    _set_session_cookies(response, request, new)
    return response


@router.post("/auth/logout", summary="Выход: сессия отзывается")
def logout(request: Request) -> JSONResponse:
    uid = current_user_or_none() if get_settings().is_cloud else None
    sid = current_session_id()
    if uid and sid:
        service.logout(uid, sid)
    response = _no_store({"logged_out": True})
    _clear_cookies(response, request)
    return response


@router.post("/auth/password-reset/request", summary="Запрос сброса пароля по почте (только при настроенном SMTP)")
def password_reset_request(body: ResetRequest, request: Request) -> dict[str, Any]:
    if not get_settings().is_cloud:
        raise Forbidden("Учётные записи есть только в облачном режиме", code="cloud_only")
    service.request_reset_by_email(body.email, ip=_client_ip(request))
    return {"requested": True}


@router.post("/auth/password-reset/confirm", summary="Новый пароль по одноразовому токену")
def password_reset_confirm(body: ResetConfirm, request: Request) -> JSONResponse:
    if not get_settings().is_cloud:
        raise Forbidden("Учётные записи есть только в облачном режиме", code="cloud_only")
    service.reset_password(body.token, body.new_password)
    response = _no_store({"reset": True})
    _clear_cookies(response, request)
    return response


# ------------------------------------------------------------------ аккаунт

@router.get("/account", summary="Профиль текущего пользователя")
def account() -> JSONResponse:
    return _no_store(service.get_user(_require_cloud_user()).public())


@router.patch("/account", summary="Изменить имя")
def account_patch(body: ProfilePatch) -> dict[str, Any]:
    return service.update_profile(_require_cloud_user(), name=body.name).public()


@router.post("/account/password", summary="Сменить пароль (прочие сессии отзываются)")
def account_password(body: PasswordChange) -> dict[str, Any]:
    uid = _require_cloud_user()
    revoked = service.change_password(uid, body.current_password, body.new_password,
                                      keep_session_id=current_session_id())
    return {"changed": True, "revoked_sessions": revoked}


@router.get("/account/sessions", summary="Активные сессии")
def account_sessions() -> list[dict[str, Any]]:
    return service.list_sessions(_require_cloud_user(), current_session_id())


@router.delete("/account/sessions/{session_id}", summary="Отозвать сессию")
def account_revoke(session_id: str) -> dict[str, Any]:
    service.revoke_session(_require_cloud_user(), session_id)
    return {"revoked": True, "current": session_id == current_session_id()}


@router.get("/account/export", summary="Экспорт данных пользователя (zip)")
def account_export() -> Response:
    uid = _require_cloud_user()
    data = service.export_user_data(uid)
    return Response(content=data, media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="blockcode-account-export.zip"',
                             "Cache-Control": "no-store"})


@router.post("/account/delete", summary="Удалить аккаунт и все данные (подтверждение паролем)")
def account_delete(body: DeleteAccount, request: Request) -> JSONResponse:
    service.delete_account(_require_cloud_user(), body.password)
    response = _no_store({"deleted": True})
    _clear_cookies(response, request)
    return response
