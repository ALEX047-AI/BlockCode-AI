"""FastAPI-приложение BlockCode AI 2.0.

* ``/api/v2/...`` — основной версионированный API (см. docs/API/CONTRACT.md);
* ``/api/health``, ``/api/analyze``, ``/api/execute`` — совместимость с Backend Increment 03.
"""

from __future__ import annotations

import platform
import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .. import API_VERSION, __version__
from ..config import get_settings
from ..errors import BCError
from . import (
    routes_ai,
    routes_analysis,
    routes_app,
    routes_blocks,
    routes_exec,
    routes_projects,
    routes_settings,
    routes_workflows,
)

V2 = "/api/v2"


class LegacyAnalyzeRequest(BaseModel):
    """Запрос совместимого анализа (Increment 03)."""

    code: str = Field(max_length=500_000)
    filename: str = "main.py"


class LegacyExecuteRequest(BaseModel):
    """Запрос совместимого исполнения (Increment 03)."""

    code: str = Field(max_length=200_000)
    stdin: list[str] = Field(default_factory=list)


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="BlockCode AI 2.0 API", version=__version__,
                  description="Backend BlockCode AI 2.0: проекты, UPG, анализ, исполнение, AI Gateway, "
                              "workflows, App Builder.")
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=False,
                       allow_methods=["*"], allow_headers=["*"])

    @app.middleware("http")
    async def limit_and_tag(request: Request, call_next: Any) -> Any:
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > settings.max_import_bytes:
            return JSONResponse(status_code=413, content={"error": {
                "code": "limit_exceeded", "message": "Тело запроса превышает допустимый размер", "details": None}})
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
        from ..core import sandbox

        return sandbox.run_isolated({"main.py": req.code}, "main.py", stdin=req.stdin).model_dump(mode="json")

    for module, tag in ((routes_projects, "Projects"), (routes_analysis, "Analysis"), (routes_exec, "Execution"),
                        (routes_ai, "AI"), (routes_workflows, "Workflows"), (routes_app, "App Builder"),
                        (routes_settings, "Settings"), (routes_blocks, "Blocks")):
        app.include_router(module.router, prefix=V2, tags=[tag])
    _mount_static(app)
    return app


def _mount_static(app: FastAPI) -> None:
    """Раздача собранного frontend (production-режим и настольная сборка).

    Каталог задаётся BLOCKCODE_STATIC_DIR; неизвестные пути вне /api отдают index.html (SPA).
    """
    import os
    from pathlib import Path

    from fastapi.responses import FileResponse

    raw = os.environ.get("BLOCKCODE_STATIC_DIR")
    if not raw:
        return
    root = Path(raw).resolve()
    index = root / "index.html"
    if not index.is_file():
        return

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            from ..errors import NotFound

            raise NotFound("Маршрут API не найден")
        candidate = (root / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(root):
            return FileResponse(candidate)
        return FileResponse(index)


app = create_app()
