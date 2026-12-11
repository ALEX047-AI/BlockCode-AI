"""Маршруты анализа и UPG (CONTRACT §2)."""

from __future__ import annotations

import json
from typing import Any, Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ..config import get_settings
from ..core.analyzer import analyze_project
from ..core.upg import NodeKind, UPGGraph
from ..errors import LimitExceeded, NotFound
from ..storage import projects as store

router = APIRouter()

_OUTLINE_KINDS = (NodeKind.CLASS, NodeKind.FUNCTION, NodeKind.METHOD, NodeKind.VARIABLE, NodeKind.API_ENDPOINT)


class AnalyzeRequest(BaseModel):
    files: dict[str, str] = Field(default_factory=dict)
    project_id: str | None = None


class ReviewRequest(BaseModel):
    decision: Literal["confirm", "reject"]


def _outline(graph: UPGGraph, path: str) -> list[dict[str, Any]]:
    out = []
    for n in graph.nodes:
        if n.file == path and n.range and n.kind in _OUTLINE_KINDS:
            out.append({"id": n.id, "kind": n.kind.value, "name": n.name, "qualname": n.qualname,
                        "line": n.range.line, "end_line": n.range.end_line, "parent": n.parent})
    return sorted(out, key=lambda x: (x["line"], x["name"]))


@router.post("/analyze", summary="Анализ файлов без сохранения (stateless)")
def analyze(body: AnalyzeRequest) -> dict[str, Any]:
    settings = get_settings()
    if len(body.files) > settings.max_import_files:
        raise LimitExceeded("Слишком много файлов для анализа", code="too_many_files")
    for path, content in body.files.items():
        store.validate_path(path)
        store.validate_content(path, content)
    pid = body.project_id if body.project_id and store.PROJECT_ID_RE.match(body.project_id) else "default"
    return analyze_project(body.files, pid).model_dump(mode="json")


@router.post("/projects/{pid}/analyze", summary="Анализ проекта с сохранением UPG")
def analyze_stored(pid: str) -> dict[str, Any]:
    result = store.analyze_and_store(pid)
    out: dict[str, Any] = result.model_dump(mode="json")
    out["stale"] = store.graph_stale(pid, result.graph)
    out["analyzed_revision"] = store.current_revision(pid)
    return out


@router.get("/projects/{pid}/graph", summary="UPG проекта и устаревшие файлы",
            responses={200: {"description": "{graph: UPGGraph, stale: {путь: причина}, analyzed_revision}"}})
def get_graph(pid: str) -> Response:
    # Тело собирается из сохранённого JSON графа без моделей Pydantic и jsonable_encoder: на проекте
    # ≈ 50 тыс. строк это сокращает ответ в разы (docs/QA/PERFORMANCE.md, «Узкие места»). Формат не меняется.
    raw, versions, analyzed = store.get_graph_json(pid)
    stale = store.stale_by_versions(pid, versions)
    body = ('{"graph":' + raw + ',"stale":' + json.dumps(stale, ensure_ascii=False)
            + ',"analyzed_revision":' + json.dumps(analyzed) + "}")
    return Response(content=body.encode("utf-8"), media_type="application/json")


@router.get("/projects/{pid}/graph/outline", summary="Символы файла")
def graph_outline(pid: str, path: str = Query(...)) -> list[dict[str, Any]]:
    store.validate_path(path)
    files, _ = store.analysis_files(pid)
    all_files = store.read_all_files(pid)
    if path not in all_files:
        raise NotFound(f"Файл не найден: {path}", code="file_not_found", details={"path": path})
    graph, _ = store.get_graph_state(pid)
    if graph is not None and path in graph.file_versions and not store.graph_stale(pid, graph).get(path):
        return _outline(graph, path)
    # Граф устарел или файл не анализировался — символы вычисляются по текущему содержимому (без сохранения).
    files[path] = all_files[path]
    return _outline(analyze_project(files, pid).graph, path)


@router.post("/projects/{pid}/graph/edges/{edge_id}/review", summary="Подтвердить/отклонить связь")
def review_edge(pid: str, edge_id: str, body: ReviewRequest) -> dict[str, Any]:
    return store.review_edge(pid, edge_id, body.decision)


@router.get("/projects/{pid}/graph/export", summary="Экспорт UPG (JSON)")
def export_graph(pid: str) -> Response:
    graph, analyzed = store.get_graph_state(pid)
    if graph is None:
        raise NotFound("Граф проекта ещё не построен", code="graph_not_found")
    payload = {"graph": graph.model_dump(mode="json"), "analyzed_revision": analyzed,
               "stale": store.graph_stale(pid, graph)}
    return Response(content=json.dumps(payload, ensure_ascii=False, indent=2), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{pid}.upg.json"'})
