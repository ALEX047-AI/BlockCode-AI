"""ASGI-слой аутентификации: пользователь запроса, обязательная сессия в облаке, CSRF.

* ``local`` — каждый запрос выполняется от имени :data:`LOCAL_USER_ID`, вход не нужен.
* ``cloud`` — сессия из cookie ``bc_session``; без неё все ``/api/*`` кроме публичных
  (health, readiness, system, auth) → 401 ``auth_required``. Изменяющий запрос с cookie-сессией
  должен нести заголовок ``X-CSRF-Token`` (double-submit, токен привязан к сессии; хранится хеш) →
  иначе 403 ``csrf_failed``. Origin guard (ADR-015) работает до этого слоя.

Пользователь устанавливается в ``contextvars`` на время запроса (см. ``context.py``).
"""

from __future__ import annotations

import json
from http.cookies import SimpleCookie
from typing import Any

from starlette.concurrency import run_in_threadpool

from ..config import get_settings
from .context import LOCAL_USER_ID, reset_current, set_current

SESSION_COOKIE = "bc_session"
CSRF_COOKIE = "bc_csrf"
CSRF_HEADER = "x-csrf-token"

# Публичные пути облачного режима (точное совпадение или префикс с «/»)
PUBLIC_EXACT = frozenset({
    "/api/health", "/api/v2/health", "/api/ready", "/api/v2/ready", "/api/v2/system",
    "/api/v2/auth/login", "/api/v2/auth/register", "/api/v2/auth/logout", "/api/v2/auth/session",
    "/api/v2/auth/password-reset/request", "/api/v2/auth/password-reset/confirm",
})
# Пути, для которых CSRF-заголовок не требуется (входа ещё нет или сессия только проверяется)
CSRF_EXEMPT = frozenset({
    "/api/v2/auth/login", "/api/v2/auth/register",
    "/api/v2/auth/password-reset/request", "/api/v2/auth/password-reset/confirm",
})
_UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}


def is_public_path(path: str) -> bool:
    if not path.startswith("/api/"):
        return True  # статика SPA, /docs — без пользовательских данных
    return path in PUBLIC_EXACT


def read_cookie(headers: dict[str, str], name: str) -> str | None:
    raw = headers.get("cookie")
    if not raw:
        return None
    jar: SimpleCookie = SimpleCookie()
    try:
        jar.load(raw)
    except Exception:  # noqa: BLE001 — повреждённый заголовок Cookie = нет cookie
        return None
    morsel = jar.get(name)
    return morsel.value if morsel else None


class AuthMiddleware:
    def __init__(self, app: Any) -> None:
        self.app = app

    @staticmethod
    async def _reply(send: Any, status: int, code: str, message: str, *, clear: bool = False) -> None:
        body = json.dumps({"error": {"code": code, "message": message, "details": None}},
                          ensure_ascii=False).encode()
        headers = [(b"content-type", b"application/json; charset=utf-8"), (b"content-length", str(len(body)).encode()),
                   (b"cache-control", b"no-store")]
        if clear:
            headers.append((b"set-cookie", f"{SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax".encode()))
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        settings = get_settings()
        if not settings.is_cloud:
            tokens = set_current(LOCAL_USER_ID, None)
            try:
                await self.app(scope, receive, send)
            finally:
                reset_current(tokens)
            return

        from . import service

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        path = scope.get("path", "")
        method = scope.get("method", "GET").upper()
        token = read_cookie(headers, SESSION_COOKIE)
        auth = await run_in_threadpool(service.authenticate, token) if token else None
        public = is_public_path(path)
        if auth is None:
            if not public:
                await self._reply(send, 401, "auth_required", "Нужно войти в систему", clear=token is not None)
                return
            tokens = set_current(None, None)
        else:
            user, sess = auth
            if (method in _UNSAFE and path.startswith("/api/") and path not in CSRF_EXEMPT
                    and not service.csrf_valid(sess, headers.get(CSRF_HEADER))):
                await self._reply(send, 403, "csrf_failed",
                                  "Запрос отклонён: нет или неверный CSRF-токен. Обновите страницу")
                return
            tokens = set_current(user.id, sess.id)
        try:
            await self.app(scope, receive, send)
        finally:
            reset_current(tokens)
