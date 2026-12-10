"""Маршруты App Builder (docs/API/CONTRACT.md §6)."""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter
from fastapi.responses import Response

from ..appbuilder import store
from ..appbuilder.demo import demo_app_model
from ..appbuilder.gen_ui import gen_preview_html
from ..appbuilder.generate import GenerationError, export_checks, export_zip, generate_files
from ..appbuilder.model import AppModel, validate_app_model
from ..appbuilder.openapi import build_openapi
from ..appbuilder.upg_contrib import APP_PREFIX, publish_contribution
from ..errors import BCError, ValidationFailed
from .routes_workflows import check_project

router = APIRouter()


def _generate(model: AppModel) -> list[dict[str, str]]:
    try:
        return generate_files(model)
    except GenerationError as exc:
        raise ValidationFailed("Модель приложения содержит ошибки — генерация невозможна",
                               code="app_model_invalid", details={"issues": exc.issues}) from exc


@router.get("/projects/{pid}/app")
def get_app(pid: str) -> dict[str, Any]:
    check_project(pid)
    return store.get_model_or_empty(pid).model_dump(mode="json")


@router.put("/projects/{pid}/app")
def put_app(pid: str, model: AppModel) -> dict[str, Any]:
    check_project(pid)
    store.save_model(pid, model)
    if not any(i.level == "error" for i in validate_app_model(model)):
        publish_contribution(pid, model)
    return model.model_dump(mode="json")


@router.post("/projects/{pid}/app/demo", summary="Загрузить шаблон calc_web")
def load_demo(pid: str) -> dict[str, Any]:
    check_project(pid)
    model = store.save_model(pid, demo_app_model())
    publish_contribution(pid, model)
    return model.model_dump(mode="json")


@router.post("/projects/{pid}/app/validate")
def validate_app(pid: str) -> dict[str, Any]:
    check_project(pid)
    issues = validate_app_model(store.get_model_or_empty(pid))
    return {"ok": not any(i.level == "error" for i in issues), "issues": [i.model_dump() for i in issues]}


@router.post("/projects/{pid}/app/generate")
def generate_app(pid: str) -> dict[str, Any]:
    check_project(pid)
    model = store.get_model_or_empty(pid)
    files = _generate(model)
    diagnostics = [i.model_dump() for i in validate_app_model(model)]
    return {"files": files, "diagnostics": diagnostics}


@router.get("/projects/{pid}/app/openapi")
def app_openapi(pid: str) -> dict[str, Any]:
    check_project(pid)
    return build_openapi(store.get_model_or_empty(pid))


@router.get("/projects/{pid}/app/preview")
def app_preview(pid: str, page: str | None = None) -> dict[str, Any]:
    check_project(pid)
    model = store.get_model_or_empty(pid)
    return {"html": gen_preview_html(model, page), "sandbox": "allow-scripts",
            "note": "Backend превью не запущен: вызовы API записываются в журнал и не уходят в сеть."}


@router.post("/projects/{pid}/app/export/check")
def app_export_check(pid: str) -> dict[str, Any]:
    check_project(pid)
    return export_checks(store.get_model_or_empty(pid))


@router.post("/projects/{pid}/app/export")
def app_export(pid: str) -> Response:
    check_project(pid)
    model = store.get_model_or_empty(pid)
    result = export_checks(model)
    if not result["ok"]:
        raise ValidationFailed("Проверки перед экспортом не пройдены", code="export_checks_failed",
                               details=result)
    data = export_zip(model)
    name = re.sub(r"[^A-Za-z0-9_-]", "_", model.name) or "app"
    return Response(content=data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{name}.zip"'})


@router.post("/projects/{pid}/app/write")
def app_write(pid: str) -> dict[str, Any]:
    """Генерированные файлы предлагаются changeset'ом (origin app_builder) в каталоге app/."""
    check_project(pid)
    model = store.get_model_or_empty(pid)
    files = _generate(model)
    try:
        from ..storage import changesets
        create = changesets.create_changeset
    except (ImportError, AttributeError) as exc:
        raise BCError("Подсистема changesets недоступна — запись невозможна", code="changesets_unavailable",
                      status=503) from exc
    changes = [{"path": APP_PREFIX + f["path"], "new_content": f["content"]} for f in files]
    cs = create(pid, title=f"App Builder: генерация приложения «{model.name}»",
                explanation=f"Сгенерировано из модели приложения: {len(files)} файлов в каталоге {APP_PREFIX}",
                origin={"kind": "app_builder"}, files=changes)
    publish_contribution(pid, model)
    return cs
