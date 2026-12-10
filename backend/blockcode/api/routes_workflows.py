"""Маршруты Agent Studio (docs/API/CONTRACT.md §5)."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Body
from fastapi.responses import Response
from pydantic import BaseModel, ValidationError

from ..errors import Conflict, NotFound, ValidationFailed
from ..workflows import engine, store
from ..workflows.demos import ensure_demo_workflows
from ..workflows.model import Workflow, WorkflowRun, new_workflow_id
from ..workflows.nodes import list_node_types
from ..workflows.upg_contrib import publish_contribution
from ..workflows.validate import validate_workflow

router = APIRouter()

_PID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def check_project(pid: str) -> None:
    """Проверка slug и существования проекта (если хранилище проектов доступно)."""
    if not _PID_RE.match(pid):
        raise ValidationFailed("Некорректный идентификатор проекта", code="invalid_project_id")
    try:
        from ..storage import projects
        exists = projects.project_exists
    except (ImportError, AttributeError):
        return
    if not exists(pid):
        raise NotFound(f"Проект {pid} не найден", code="project_not_found")


def _dump(wf: Workflow) -> dict[str, Any]:
    return wf.model_dump(mode="json")


def _run(run: WorkflowRun) -> dict[str, Any]:
    return run.model_dump(mode="json")


@router.get("/workflows/node-types", summary="Типы узлов Agent Studio")
def node_types() -> list[dict[str, Any]]:
    return list_node_types()


@router.post("/workflows/validate", summary="Валидация workflow без сохранения (на лету)")
def validate_draft(wf: Workflow) -> dict[str, Any]:
    issues = validate_workflow(wf)
    return {"ok": not any(i.level == "error" for i in issues), "issues": [i.model_dump() for i in issues]}


@router.get("/projects/{pid}/workflows")
def list_workflows(pid: str) -> list[dict[str, Any]]:
    check_project(pid)
    return [_dump(w) for w in store.list_workflows(pid)]


@router.post("/projects/{pid}/workflows")
def create_workflow(pid: str, wf: Workflow) -> dict[str, Any]:
    check_project(pid)
    if store.workflow_exists(pid, wf.id):
        raise Conflict(f"Workflow {wf.id} уже существует", code="workflow_exists")
    store.save_workflow(pid, wf)
    publish_contribution(pid)
    return _dump(wf)


@router.post("/projects/{pid}/workflows/demos", summary="Создать демо-workflows проекта")
def create_demos(pid: str) -> list[dict[str, Any]]:
    check_project(pid)
    return [_dump(w) for w in ensure_demo_workflows(pid)]


@router.post("/projects/{pid}/workflows/import")
def import_workflow(pid: str, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    check_project(pid)
    data = payload.get("workflow", payload) if isinstance(payload, dict) else payload
    try:
        wf = Workflow.model_validate(data)
    except ValidationError as exc:
        raise ValidationFailed("Файл не является корректным workflow", code="invalid_workflow",
                               details={"problems": json.loads(exc.json(include_url=False))}) from exc
    if store.workflow_exists(pid, wf.id):
        wf.id = new_workflow_id()
    store.save_workflow(pid, wf)
    publish_contribution(pid)
    return _dump(wf)


@router.get("/projects/{pid}/workflows/{wid}")
def get_workflow(pid: str, wid: str) -> dict[str, Any]:
    check_project(pid)
    return _dump(store.get_workflow(pid, wid))


@router.put("/projects/{pid}/workflows/{wid}")
def update_workflow(pid: str, wid: str, wf: Workflow) -> dict[str, Any]:
    check_project(pid)
    current = store.get_workflow(pid, wid)
    wf.id = wid
    wf.version = max(wf.version, current.version + 1)
    store.save_workflow(pid, wf)
    publish_contribution(pid)
    return _dump(wf)


@router.delete("/projects/{pid}/workflows/{wid}")
def delete_workflow(pid: str, wid: str) -> dict[str, Any]:
    check_project(pid)
    store.delete_workflow(pid, wid)
    publish_contribution(pid)
    return {"deleted": True}


@router.get("/projects/{pid}/workflows/{wid}/export")
def export_workflow(pid: str, wid: str) -> Response:
    check_project(pid)
    wf = store.get_workflow(pid, wid)
    body = json.dumps({"format": "blockcode.workflow/1", "workflow": _dump(wf)}, ensure_ascii=False, indent=2)
    return Response(content=body, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{wid}.workflow.json"'})


@router.post("/projects/{pid}/workflows/{wid}/validate")
def validate_stored(pid: str, wid: str) -> dict[str, Any]:
    check_project(pid)
    issues = validate_workflow(store.get_workflow(pid, wid))
    return {"ok": not any(i.level == "error" for i in issues), "issues": [i.model_dump() for i in issues]}


class RunRequest(BaseModel):
    input: Any = None
    # False — запуск в фоне (состояние опрашивается через GET /workflow-runs/{rid})
    wait: bool = True


@router.post("/projects/{pid}/workflows/{wid}/runs")
def start_run(pid: str, wid: str, req: RunRequest) -> dict[str, Any]:
    check_project(pid)
    wf = store.get_workflow(pid, wid)
    return _run(engine.start_run(pid, wf, req.input, wait=req.wait))


@router.get("/projects/{pid}/workflows/{wid}/runs")
def list_runs(pid: str, wid: str) -> list[dict[str, Any]]:
    check_project(pid)
    return [_run(r) for r in store.list_runs(pid, wid)]


@router.get("/workflow-runs/{rid}")
def get_run(rid: str) -> dict[str, Any]:
    return _run(store.get_run(rid)[0])


class ApproveRequest(BaseModel):
    approved: bool
    comment: str | None = None


@router.post("/workflow-runs/{rid}/approve")
def approve(rid: str, req: ApproveRequest) -> dict[str, Any]:
    return _run(engine.approve_run(rid, req.approved, req.comment))


@router.post("/workflow-runs/{rid}/cancel")
def cancel(rid: str) -> dict[str, Any]:
    return _run(engine.cancel_run(rid))
