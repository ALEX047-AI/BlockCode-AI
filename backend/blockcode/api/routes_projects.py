"""Маршруты проектов, файлов, ревизий, блоков, импорта/экспорта и changesets (CONTRACT §1, §4 Changesets)."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from ..errors import ValidationFailed
from ..storage import archive, templates
from ..storage import changesets as cs_store
from ..storage import projects as store

router = APIRouter()


# ------------------------------------------------------------------ модели запросов

class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    template_id: str | None = None
    description: str | None = Field(default=None, max_length=2000)
    id: str | None = Field(default=None, description="Желаемый идентификатор (необязательно)")


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    version: str | None = Field(default=None, max_length=40)
    settings: dict[str, Any] | None = None
    base_revision: int | None = None


class DuplicateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class RestoreRequest(BaseModel):
    revision: int


class FilePut(BaseModel):
    path: str
    content: str
    base_version: str | None = None
    source: Literal["code", "blocks", "ai", "app_builder", "mobile"] = "code"


class FileRename(BaseModel):
    path: str
    new_path: str


class BlockStateIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    workspace: Any = None
    workspace_version: int = 0
    code_version: str | None = None
    generated_hash: str | None = None
    source_map: list[dict[str, Any]] = Field(default_factory=list)
    last_source: Literal["blocks", "code"] | None = None


class ChangesetOrigin(BaseModel):
    kind: Literal["ai", "user", "app_builder"]
    model: str | None = None
    profile_id: str | None = None


class ChangesetFile(BaseModel):
    path: str
    base_version: str | None = None
    new_content: str | None = None


class ChangesetCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    explanation: str | None = None
    origin: ChangesetOrigin
    files: list[ChangesetFile] = Field(min_length=1)


class ApplyRequest(BaseModel):
    hunk_ids: list[str] | None = None


# ------------------------------------------------------------------ шаблоны и проекты

@router.get("/templates", summary="Шаблоны проектов")
def list_templates() -> list[dict[str, Any]]:
    return templates.list_templates()


@router.get("/projects", summary="Список проектов")
def list_projects(query: str | None = None,
                  sort: Literal["updated", "name", "created", "opened"] = "updated") -> list[dict[str, Any]]:
    return store.list_projects(query, sort)


@router.post("/projects", summary="Создать проект")
def create_project(body: ProjectCreate) -> dict[str, Any]:
    return store.create_project(body.name, body.template_id, body.description, body.id)


def _parse_multipart(body: bytes, content_type: str) -> tuple[bytes, str] | None:
    """Минимальный разбор multipart/form-data: возвращает (содержимое, имя файла) поля ``file``."""
    boundary = None
    for part in content_type.split(";"):
        part = part.strip()
        if part.lower().startswith("boundary="):
            boundary = part.split("=", 1)[1].strip().strip('"')
    if not boundary:
        return None
    delim = b"--" + boundary.encode("latin-1")
    for chunk in body.split(delim)[1:]:
        if chunk.startswith(b"--"):
            break
        chunk = chunk[2:] if chunk.startswith(b"\r\n") else chunk
        head, sep, data = chunk.partition(b"\r\n\r\n")
        if not sep:
            continue
        headers = head.decode("utf-8", "replace")
        if 'name="file"' not in headers:
            continue
        filename = ""
        marker = 'filename="'
        if marker in headers:
            filename = headers.split(marker, 1)[1].split('"', 1)[0]
        if data.endswith(b"\r\n"):
            data = data[:-2]
        return data, filename
    return None


@router.post("/projects/import", summary="Импорт проекта (.bcproj.zip или legacy .json)")
async def import_project(request: Request) -> dict[str, Any]:
    body = await request.body()
    ctype = request.headers.get("content-type", "")
    filename = ""
    if ctype.lower().startswith("multipart/form-data"):
        parsed = _parse_multipart(body, ctype)
        if parsed is None:
            raise ValidationFailed("В запросе нет файла (поле file)", code="file_required",
                                   details={"problems": [{"code": "file_required", "message": "Нет поля file"}]})
        body, filename = parsed
    if not body:
        raise ValidationFailed("Пустой файл импорта", code="invalid_archive",
                               details={"problems": [{"code": "empty", "message": "Файл пуст"}]})
    return await run_in_threadpool(archive.import_project, body, filename)


@router.get("/projects/{pid}", summary="Проект")
def get_project(pid: str) -> dict[str, Any]:
    return store.get_project(pid)


@router.patch("/projects/{pid}", summary="Изменить свойства проекта")
def patch_project(pid: str, body: ProjectPatch) -> dict[str, Any]:
    return store.update_project(pid, name=body.name, description=body.description, version=body.version,
                                settings=body.settings, base_revision=body.base_revision)


@router.post("/projects/{pid}/duplicate", summary="Дублировать проект")
def duplicate_project(pid: str, body: DuplicateRequest) -> dict[str, Any]:
    return store.duplicate_project(pid, body.name)


@router.delete("/projects/{pid}", summary="Удалить проект (нужно confirm=<pid>)")
def delete_project(pid: str, confirm: str | None = None) -> dict[str, Any]:
    return store.delete_project(pid, confirm)


@router.post("/projects/{pid}/open", summary="Открыть проект (отметка «недавние»)")
def open_project(pid: str) -> dict[str, Any]:
    return store.open_project(pid)


@router.get("/projects/{pid}/export", summary="Экспорт .bcproj.zip")
def export_project(pid: str) -> Response:
    data = archive.export_project(pid)
    return Response(content=data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{pid}.bcproj.zip"'})


@router.get("/projects/{pid}/integrity", summary="Проверка целостности")
def integrity(pid: str) -> dict[str, Any]:
    return store.integrity(pid)


@router.get("/projects/{pid}/revisions", summary="Журнал ревизий")
def revisions(pid: str) -> list[dict[str, Any]]:
    return store.list_revisions(pid)


@router.post("/projects/{pid}/restore", summary="Восстановить ревизию (как новую ревизию)")
def restore(pid: str, body: RestoreRequest) -> dict[str, Any]:
    return store.restore_revision(pid, body.revision)


# ------------------------------------------------------------------ файлы

@router.get("/projects/{pid}/files", summary="Файлы проекта")
def list_files(pid: str) -> list[dict[str, Any]]:
    return store.list_files(pid)


@router.get("/projects/{pid}/files/content", summary="Содержимое файла")
def get_file(pid: str, path: str = Query(...)) -> dict[str, Any]:
    content, version = store.read_file(pid, path)
    return {"path": path, "content": content, "version": version, "language": store.language_for(path)}


@router.put("/projects/{pid}/files/content", summary="Сохранить файл (409 version_conflict)")
def put_file(pid: str, body: FilePut) -> dict[str, Any]:
    check = "base_version" in body.model_fields_set
    return store.save_file(pid, body.path, body.content, base_version=body.base_version, check_base=check,
                           source=body.source)


@router.post("/projects/{pid}/files/rename", summary="Переименовать файл")
def rename_file(pid: str, body: FileRename) -> dict[str, Any]:
    return store.rename_file(pid, body.path, body.new_path)


@router.delete("/projects/{pid}/files", summary="Удалить файл")
def delete_file(pid: str, path: str = Query(...)) -> dict[str, Any]:
    return store.delete_file(pid, path)


@router.get("/projects/{pid}/files/history", summary="Снимки истории файла")
def file_history(pid: str, path: str = Query(...)) -> list[dict[str, Any]]:
    return store.file_history(pid, path)


@router.get("/projects/{pid}/files/history/{snapshot_id}", summary="Снимок файла")
def file_snapshot(pid: str, snapshot_id: int) -> dict[str, Any]:
    return store.get_snapshot(pid, snapshot_id)


# ------------------------------------------------------------------ блоки

@router.get("/projects/{pid}/blocks", summary="Состояние блоков файла")
def get_blocks(pid: str, path: str = Query(...)) -> dict[str, Any]:
    return store.get_block_state(pid, path)


@router.put("/projects/{pid}/blocks", summary="Сохранить состояние блоков (409 если workspace_version устарел)")
def put_blocks(pid: str, body: BlockStateIn, path: str = Query(...)) -> dict[str, Any]:
    return store.put_block_state(pid, path, body.model_dump())


# ------------------------------------------------------------------ changesets

@router.post("/projects/{pid}/changesets", summary="Создать changeset")
def create_changeset(pid: str, body: ChangesetCreate) -> dict[str, Any]:
    files = []
    for f in body.files:
        item: dict[str, Any] = {"path": f.path, "new_content": f.new_content}
        if "base_version" in f.model_fields_set:
            item["base_version"] = f.base_version
        files.append(item)
    return cs_store.create_changeset(pid, title=body.title, explanation=body.explanation or "",
                                     origin=body.origin.model_dump(), files=files)


@router.get("/projects/{pid}/changesets", summary="История changesets")
def list_changesets(pid: str, status: str | None = None) -> list[dict[str, Any]]:
    return cs_store.list_changesets(pid, status)


@router.get("/projects/{pid}/changesets/{cid}", summary="Changeset")
def get_changeset(pid: str, cid: str) -> dict[str, Any]:
    return cs_store.get_changeset(pid, cid)


@router.post("/projects/{pid}/changesets/{cid}/apply", summary="Применить (все или выбранные ханки)")
def apply_changeset(pid: str, cid: str, body: ApplyRequest | None = None) -> dict[str, Any]:
    return cs_store.apply_changeset(pid, cid, body.hunk_ids if body else None)


@router.post("/projects/{pid}/changesets/{cid}/reject", summary="Отклонить changeset")
def reject_changeset(pid: str, cid: str) -> dict[str, Any]:
    return cs_store.reject_changeset(pid, cid)


@router.post("/projects/{pid}/changesets/{cid}/revert", summary="Откатить применённый changeset")
def revert_changeset(pid: str, cid: str) -> dict[str, Any]:
    return cs_store.revert_changeset(pid, cid)
