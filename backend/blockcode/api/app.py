"""FastAPI-приложение BlockCode AI 2.0.

* ``/api/v2/...`` — основной версионированный API (см. docs/API/CONTRACT.md);
* ``/api/health``, ``/api/analyze``, ``/api/execute`` — совместимость с Backend Increment 03.
"""

from __future__ import annotations

import json
import os
import platform
import uuid
from typing import Any

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .. import API_VERSION, __version__
from ..accounts.access import enforce_ownership
from ..accounts.middleware import AuthMiddleware
from ..config import get_settings
from ..errors import BCError
from . import (
    routes_ai,
    routes_analysis,
    routes_app,
    routes_auth,
    routes_blocks,
    routes_exec,
    routes_projects,
    routes_settings,
    routes_workflows,
)
from .security_headers import SecurityHeadersMiddleware

V2 = "/api/v2"


class LegacyAnalyzeRequest(BaseModel):
    """Запрос совместимого анализа (Increment 03)."""

    code: str = Field(max_length=500_000)
    filename: str = "main.py"


class LegacyExecuteRequest(BaseModel):
    """Запрос совместимого исполнения (Increment 03)."""

    code: str = Field(max_length=200_000)
    stdin: list[str] = Field(default_factory=list)


_LOOPBACK_BIND = {"127.0.0.1", "localhost", "::1"}


def _host_allowed(host_header: str, settings: Any) -> bool:
    """Проверка заголовка Host (DNS rebinding). Порт не учитывается, IPv6 — в скобках или без."""
    allowed = settings.allowed_hosts
    if "*" in allowed:
        return True
    if "BLOCKCODE_ALLOWED_HOSTS" not in os.environ and settings.host not in _LOOPBACK_BIND:
        return True  # backend сознательно открыт в сеть (BLOCKCODE_HOST=0.0.0.0) — имя хоста заранее неизвестно
    host = host_header.strip().lower()
    if host.startswith("["):
        host = host[1:host.find("]")] if "]" in host else host[1:]
    elif host.count(":") == 1:
        host = host.split(":", 1)[0]
    return host in allowed


_UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def _origin_host(origin: str) -> str | None:
    """Имя хоста из заголовка Origin (``scheme://host[:port]``) без порта; None — не разобрать."""
    if "://" not in origin:
        return None
    rest = origin.split("://", 1)[1].strip().lower()
    if rest.startswith("["):
        return rest[1:rest.find("]")] if "]" in rest else None
    return rest.split(":", 1)[0].split("/", 1)[0] or None


def _origin_allowed(origin: str | None, host_header: str, settings: Any) -> bool:
    """Защита от CSRF для изменяющих запросов (POST/PUT/PATCH/DELETE).

    Браузер отправляет «простые» запросы (form/multipart/text/plain, POST без тела) с чужих страниц
    без предварительного CORS-запроса: ответ странице недоступен, но действие (импорт проекта,
    применение changeset, включение AI) было бы выполнено. Поэтому при наличии заголовка Origin
    запрос принимается, только если источник — сам backend (то же имя хоста), разрешённый CORS-источник
    или локальный адрес из списка allowed_hosts (dev-сервер Vite на любом порту). Запросы без Origin
    (CLI, тесты, настольная оболочка) не затрагиваются. Origin «null» (sandbox-iframe, file://) отклоняется.
    """
    if origin is None:
        return True
    origin = origin.strip()
    if origin in settings.cors_origins:
        return True
    oh = _origin_host(origin)
    if oh is None:
        return False
    host = host_header.strip().lower()
    if host.startswith("["):
        host = host[1:host.find("]")] if "]" in host else host[1:]
    elif host.count(":") == 1:
        host = host.split(":", 1)[0]
    if oh == host:
        return True
    return oh in settings.allowed_hosts and oh != "testserver"


class GuardMiddleware:
    """ASGI-защита на входе: заголовок Host, Origin изменяющих запросов (CSRF) и лимит размера тела.

    Лимит действует и для запросов без Content-Length (chunked): тело считается по мере чтения,
    при превышении — 413 ``limit_exceeded``. Импорт архивов (``…/import``) — до ``max_import_bytes``,
    остальные запросы — до ``max_request_bytes``.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    @staticmethod
    async def _reply(send: Any, status: int, code: str, message: str) -> None:
        body = json.dumps({"error": {"code": code, "message": message, "details": None}}, ensure_ascii=False).encode()
        await send({"type": "http.response.start", "status": status,
                    "headers": [(b"content-type", b"application/json; charset=utf-8"),
                                (b"content-length", str(len(body)).encode())]})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        settings = get_settings()
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        if not _host_allowed(headers.get("host", ""), settings):
            await self._reply(send, 403, "forbidden_host",
                              "Недопустимый заголовок Host: backend BlockCode принимает только локальные адреса")
            return
        if scope.get("method", "GET").upper() in _UNSAFE_METHODS and not _origin_allowed(
                headers.get("origin"), headers.get("host", ""), settings):
            await self._reply(send, 403, "forbidden_origin",
                              "Запрос с чужой страницы отклонён: изменять данные BlockCode может только его интерфейс")
            return
        path = scope.get("path", "")
        limit = settings.max_import_bytes if path.endswith("/import") else settings.max_request_bytes
        length = headers.get("content-length", "")
        if length.isdigit() and int(length) > limit:
            await self._reply(send, 413, "limit_exceeded", "Тело запроса превышает допустимый размер")
            return
        received = 0
        exceeded = False
        replied = False

        async def counted_receive() -> Any:
            # При превышении тело дальше не читается: приложение получает пустой конец тела,
            # а его ответ (ошибка разбора) подменяется на 413 в guarded_send.
            nonlocal received, exceeded
            if exceeded:
                return {"type": "http.request", "body": b"", "more_body": False}
            message = await receive()
            if message.get("type") == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    exceeded = True
                    return {"type": "http.request", "body": b"", "more_body": False}
            return message

        async def guarded_send(message: Any) -> None:
            nonlocal replied
            if exceeded:
                if not replied:
                    replied = True
                    await self._reply(send, 413, "limit_exceeded", "Тело запроса превышает допустимый размер")
                return
            await send(message)

        await self.app(scope, counted_receive, guarded_send)
        if exceeded and not replied:
            await self._reply(send, 413, "limit_exceeded", "Тело запроса превышает допустимый размер")


def readiness_checks() -> dict[str, str]:
    """Проверки готовности: каталог данных, база данных, собранная статика (если задана).

    Значение каждой проверки — ``"ok"`` или ``"failed: <причина>"``. Проверка базы — дешёвый запрос
    к ``schema_meta`` через общее соединение (оно же применяет зарегистрированные схемы при первом
    обращении), без полного сканирования: проба выполняется каждые несколько секунд.
    """
    import sqlite3
    from pathlib import Path

    from ..storage.db import reading

    settings = get_settings()
    checks: dict[str, str] = {}
    try:
        probe = settings.data_dir / f".ready-{os.getpid()}"
        probe.write_text("ok")
        probe.unlink()
        checks["data_dir"] = "ok"
    except OSError as exc:
        checks["data_dir"] = f"failed: каталог данных недоступен для записи ({exc.strerror or exc})"
    try:
        with reading() as conn:
            conn.execute("SELECT count(*) FROM schema_meta").fetchone()
        checks["database"] = "ok"
    except (sqlite3.Error, OSError) as exc:
        checks["database"] = f"failed: {exc}"
    static_failures = [
        var for var in ("BLOCKCODE_STATIC_DIR", "BLOCKCODE_SITE_DIR")
        if os.environ.get(var) and not (Path(os.environ[var]) / "index.html").is_file()
    ]
    if any(os.environ.get(v) for v in ("BLOCKCODE_STATIC_DIR", "BLOCKCODE_SITE_DIR")):
        checks["static"] = ("ok" if not static_failures
                            else "failed: нет index.html в " + ", ".join(static_failures))
    return checks


def readiness_response() -> JSONResponse:
    """200 ``{status: ready, …}`` или 503 ``{status: not_ready, …}`` (CONTRACT §0)."""
    checks = readiness_checks()
    ok = all(v == "ok" for v in checks.values())
    body = {"status": "ready" if ok else "not_ready", "mode": get_settings().mode,
            "version": __version__, "checks": checks}
    return JSONResponse(status_code=200 if ok else 503, content=body)


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="BlockCode AI 2.0 API", version=__version__,
                  description="Backend BlockCode AI 2.0: проекты, UPG, анализ, исполнение, AI Gateway, "
                              "workflows, App Builder.")
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=False,
                       allow_methods=["*"], allow_headers=["*"])

    @app.middleware("http")
    async def tag_request(request: Request, call_next: Any) -> Any:
        request.state.request_id = uuid.uuid4().hex[:12]
        response = await call_next(request)
        response.headers["X-Request-Id"] = request.state.request_id
        return response

    @app.exception_handler(BCError)
    async def bc_error(request: Request, exc: BCError) -> JSONResponse:
        body = exc.to_dict()
        body["error"]["request_id"] = getattr(request.state, "request_id", None)
        return JSONResponse(status_code=exc.status, content=body)

    # ---------------------------------------------------------------- health
    def health_payload() -> dict[str, Any]:
        data_ok = True
        try:
            probe = settings.data_dir / ".probe"
            probe.write_text("ok")
            probe.unlink()
        except OSError:
            data_ok = False
        return {"status": "ok", "service": "blockcode-backend", "version": __version__,
                "api_version": API_VERSION, "python": platform.python_version(),
                "data_dir_writable": data_ok}

    @app.get("/api/health", tags=["Health"], summary="Совместимый health-check (Increment 03)")
    def legacy_health() -> dict[str, Any]:
        return health_payload()

    @app.get(f"{V2}/health", tags=["Health"])
    def health() -> dict[str, Any]:
        return health_payload()

    # Готовность (readiness): оркестратор (Docker healthcheck, балансировщик) направляет запросы только
    # готовому экземпляру. Живость (health) отвечает, пока процесс жив; готовность проверяет зависимости.
    @app.get("/api/ready", tags=["Health"], summary="Готовность принимать запросы")
    def legacy_ready() -> JSONResponse:
        return readiness_response()

    @app.get(f"{V2}/ready", tags=["Health"], summary="Готовность принимать запросы")
    def ready() -> JSONResponse:
        return readiness_response()

    # ---------------------------------------------------------------- legacy
    @app.post("/api/analyze", tags=["Analysis"], summary="Совместимый анализ одного файла")
    def legacy_analyze(req: LegacyAnalyzeRequest) -> dict[str, Any]:
        from ..core.analyzer import analyze_code, outline

        res = analyze_code(req.code, req.filename)
        return {"ok": not any(d.severity == "error" for d in res.diagnostics),
                "diagnostics": [d.model_dump() for d in res.diagnostics],
                "symbols": outline(res, req.filename), "metrics": res.metrics,
                "graph": res.graph.model_dump(mode="json")}

    @app.post("/api/execute", tags=["Execution"], summary="Совместимое ограниченное исполнение")
    def legacy_execute(req: LegacyExecuteRequest) -> dict[str, Any]:
        from ..accounts.quotas import run_slot
        from ..core import sandbox

        with run_slot():
            return sandbox.run_isolated({"main.py": req.code}, "main.py", stdin=req.stdin).model_dump(mode="json")

    for module, tag in ((routes_projects, "Projects"), (routes_analysis, "Analysis"), (routes_exec, "Execution"),
                        (routes_ai, "AI"), (routes_workflows, "Workflows"), (routes_app, "App Builder"),
                        (routes_settings, "Settings"), (routes_blocks, "Blocks"), (routes_auth, "Accounts")):
        # Проверка владельца ресурса по параметрам пути — для всех маршрутов (accounts/access.py)
        app.include_router(module.router, prefix=V2, tags=[tag], dependencies=[Depends(enforce_ownership)])
    _mount_static(app)
    if settings.ignored_in_cloud:
        import logging

        logging.getLogger("blockcode").warning(
            "Облачный режим: проигнорированы параметры %s", ", ".join(settings.ignored_in_cloud))
    # Пользователь запроса и обязательная сессия в облачном режиме (после проверки Host/Origin).
    app.add_middleware(AuthMiddleware)
    # Внешний слой (добавляется последним): Host и лимит тела проверяются до CORS и маршрутов.
    app.add_middleware(GuardMiddleware)
    # Самый внешний слой: заголовки безопасности получают все ответы, включая отказы Guard (SEC-03).
    app.add_middleware(SecurityHeadersMiddleware)
    return app


def normalize_mount_base(raw: str | None, default: str) -> str:
    """Префикс раздачи статики: «/», «/app/», «/site/». Пусто — значение по умолчанию.

    Префикс под ``/api`` запрещён: API не должен перекрываться статикой.
    """
    value = (raw or "").strip() or default
    value = "/" + value.strip("/") + "/" if value.strip("/") else "/"
    if value.startswith("/api/"):
        raise ValueError(f"Префикс статики не может быть под /api/: {value}")
    if ".." in value.split("/"):
        raise ValueError(f"Недопустимый префикс статики: {value}")
    return value


def _mount_static(app: FastAPI) -> None:
    """Раздача собранного frontend (IDE) и публичного сайта (production-режим и настольная сборка).

    * ``BLOCKCODE_STATIC_DIR`` — сборка IDE (``frontend/dist``) по префиксу ``BLOCKCODE_APP_BASE``
      (по умолчанию ``/``). Неизвестные пути внутри префикса отдают ``index.html`` (SPA-фолбэк).
    * ``BLOCKCODE_SITE_DIR`` — сборка сайта (``website/dist``) по префиксу ``BLOCKCODE_SITE_BASE``
      (по умолчанию ``/site/``). Каталог отдаёт свой ``index.html``; путь каталога без «/» перенаправляется
      на путь со «/» (относительные ссылки сайта); неизвестный путь — 404, без SPA-фолбэка.
    * Пути ``/api/*`` статикой не обслуживаются никогда (404 в формате ошибок API).
    Префиксы сопоставляются от самого длинного, поэтому IDE в ``/`` и сайт в ``/site/`` не мешают друг другу
    (как и сайт в ``/`` и IDE в ``/app/``).
    """
    from pathlib import Path

    from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response

    mounts: list[tuple[str, Path, bool]] = []
    for dir_var, base_var, default_base, spa in (
        ("BLOCKCODE_STATIC_DIR", "BLOCKCODE_APP_BASE", "/", True),
        ("BLOCKCODE_SITE_DIR", "BLOCKCODE_SITE_BASE", "/site/", False),
    ):
        raw = os.environ.get(dir_var)
        if not raw:
            continue
        root = Path(raw).resolve()
        if not (root / "index.html").is_file():
            continue
        mounts.append((normalize_mount_base(os.environ.get(base_var), default_base), root, spa))
    if not mounts:
        return
    if len({m[0] for m in mounts}) != len(mounts):
        raise ValueError("BLOCKCODE_APP_BASE и BLOCKCODE_SITE_BASE совпадают")
    mounts.sort(key=lambda m: len(m[0]), reverse=True)

    def not_found_page(prefix: str) -> HTMLResponse:
        body = ("<!doctype html><html lang=\"ru\"><meta charset=\"utf-8\"><title>404</title>"
                f"<p>Страница не найдена. <a href=\"{prefix}\">На главную</a></p>"
                "<p lang=\"en\">Page not found.</p></html>")
        return HTMLResponse(body, status_code=404)

    @app.get("/{full_path:path}", include_in_schema=False)
    def static_files(full_path: str, request: Request) -> Response:
        if full_path == "api" or full_path.startswith("api/"):
            from ..errors import NotFound

            raise NotFound("Маршрут API не найден")
        url_path = "/" + full_path
        query = f"?{request.url.query}" if request.url.query else ""
        for prefix, root, spa in mounts:
            if prefix != "/" and url_path == prefix.rstrip("/"):
                return RedirectResponse(prefix + query, status_code=308)
            if not url_path.startswith(prefix):
                continue
            rel = url_path[len(prefix):]
            candidate = (root / rel).resolve()
            inside = candidate == root or candidate.is_relative_to(root)
            if inside and rel and candidate.is_file():
                return FileResponse(candidate)
            if inside and candidate.is_dir() and (candidate / "index.html").is_file():
                if rel and not url_path.endswith("/"):
                    return RedirectResponse(url_path + "/" + query, status_code=308)
                if spa and candidate != root:
                    return FileResponse(root / "index.html")
                return FileResponse(candidate / "index.html")
            if spa:
                return FileResponse(root / "index.html")
            return not_found_page(prefix)
        from ..errors import NotFound

        raise NotFound("Страница не найдена")


app = create_app()
