"""Маршруты Block Studio (CONTRACT §1 «Блоки»): импорт Python → блоки, эталонная генерация, словарь,
проверка расхождения и импорт с сохранением BlockState. Подробности — docs/OPE/BLOCK_CODE_SYNC.md."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from ..blocks import store as history
from ..blocks.blocks2py import blocks_to_python
from ..blocks.py2blocks import python_to_blocks
from ..blocks.sync import contribute_blocks, detect_divergence, sync_marks
from ..blocks.vocabulary import BLOCKS, SUPPORTED_CONSTRUCTS, VOCABULARY_VERSION, vocabulary_document
from ..errors import Conflict, ValidationFailed
from ..storage import projects as store

router = APIRouter()

MAX_CODE = 2_000_000


class FromPythonRequest(BaseModel):
    code: str = Field(max_length=MAX_CODE)
    path: str = "main.py"
    project_id: str | None = None


class ToPythonRequest(BaseModel):
    workspace: dict[str, Any] | None = None


class ImportRequest(BaseModel):
    workspace_version: int | None = None


def _python_path(path: str) -> None:
    store.validate_path(path)
    if not path.endswith(".py"):
        raise ValidationFailed("Блоки доступны только для файлов Python (.py)", code="not_python",
                               details={"path": path})


@router.post("/blocks/from-python", summary="Python → блоки Blockly (без сохранения)")
def from_python(body: FromPythonRequest) -> dict[str, Any]:
    store.validate_path(body.path)
    pid = body.project_id if body.project_id and store.PROJECT_ID_RE.match(body.project_id) else None
    return python_to_blocks(body.code, body.path, pid).to_dict()


@router.post("/blocks/to-python", summary="Блоки Blockly → Python (эталонный генератор)")
def to_python(body: ToPythonRequest) -> dict[str, Any]:
    return blocks_to_python(body.workspace).to_dict()


@router.get("/blocks/supported", summary="Таблица поддерживаемых конструкций Python")
def supported() -> dict[str, Any]:
    return {"version": VOCABULARY_VERSION, "constructs": SUPPORTED_CONSTRUCTS,
            "block_types": len(BLOCKS),
            "executable_block_types": sorted(b["type"] for b in BLOCKS if b["executable"]),
            "not_executable_block_types": sorted(b["type"] for b in BLOCKS if not b["executable"])}


@router.get("/blocks/vocabulary", summary="Словарь блоков (типы, поля, входы, шаблоны Python)")
def vocabulary() -> dict[str, Any]:
    return vocabulary_document()


@router.post("/projects/{pid}/blocks/check", summary="Проверить расхождение блоков и кода файла")
def check(pid: str, path: str = Query(...)) -> dict[str, Any]:
    _python_path(path)
    content, version = store.read_file(pid, path)
    state = store.get_block_state(pid, path)
    base = None
    if state.get("code_version") and state["code_version"] != version:
        base = store.find_content_by_version(pid, path, state["code_version"])
    result = detect_divergence(content, state, base_code=base, path=path)
    return {"path": path, "workspace_version": state["workspace_version"], **result}


@router.post("/projects/{pid}/blocks/import", summary="Импортировать текущий код файла в блоки и сохранить")
def import_blocks(pid: str, path: str = Query(...), body: ImportRequest | None = None,
                  analyze: bool = Query(True, description="Обновить UPG, если файл не проанализирован")
                  ) -> dict[str, Any]:
    _python_path(path)
    content, _version = store.read_file(pid, path)
    current = store.get_block_state(pid, path)
    expected = body.workspace_version if body is not None else None
    if expected is not None and expected != current["workspace_version"]:
        raise Conflict("Рабочее пространство блоков изменилось", code="workspace_conflict",
                       details={"current_workspace_version": current["workspace_version"]})
    graph = store.get_graph(pid)
    if analyze and (graph is None or store.graph_stale(pid, graph).get(path)):
        store.analyze_and_store(pid)
        graph = store.get_graph(pid)
    result = python_to_blocks(content, path, pid, graph=graph)
    marks = sync_marks(content, result.workspace)
    saved = store.put_block_state(pid, path, {
        "workspace": result.workspace, "workspace_version": current["workspace_version"],
        "code_version": marks["code_version"], "generated_hash": marks["generated_hash"],
        "source_map": result.source_map, "last_source": "code"})
    if current.get("workspace") is not None:
        history.push_history(pid, path, current, "import_from_code")
    upg = contribute_blocks(pid, path, result.workspace, result.source_map, content)
    return {"block_state": saved, "previous_workspace_version": current["workspace_version"],
            "unsupported": result.unsupported, "coverage": result.coverage, "upg": upg}


@router.get("/projects/{pid}/blocks/history", summary="История состояний блоков файла")
def block_history(pid: str, path: str = Query(...)) -> list[dict[str, Any]]:
    return history.list_history(pid, path)
