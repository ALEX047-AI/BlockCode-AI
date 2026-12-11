"""Маршруты исполнения (контракт §3): stateless-запуск, запуски проекта, SSE live-режим, отмена, трассы."""

from __future__ import annotations

import asyncio
import json
import logging
import queue
import threading
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from ..accounts.context import spawn_context
from ..core.interpreter import RunResult, new_run_id
from ..errors import BCError
from ..execution import runs

log = logging.getLogger("blockcode.execution")

router = APIRouter()


class ExecuteRequest(BaseModel):
    files: dict[str, str]
    entry: str = "main.py"
    stdin: list[str] = Field(default_factory=list, max_length=10_000)
    limits: runs.LimitsPatch | None = None


class ProjectRunRequest(BaseModel):
    entry: str | None = None
    stdin: list[str] = Field(default_factory=list, max_length=10_000)
    limits: runs.LimitsPatch | None = None
    label: str | None = Field(default=None, max_length=200)


@router.post("/execute", summary="Stateless-исполнение набора файлов")
def execute(req: ExecuteRequest) -> dict[str, Any]:
    result = runs.execute_stateless(req.files, req.entry, stdin=req.stdin, limits=req.limits)
    return result.model_dump(mode="json")


@router.post("/projects/{pid}/runs", summary="Запуск проекта (mode=recorded, сохраняется)")
def run_project(pid: str, req: ProjectRunRequest) -> dict[str, Any]:
    prep = runs.prepare_project_run(pid, entry=req.entry, stdin=req.stdin, limits=req.limits, label=req.label)
    result = runs.execute_prepared(prep, mode="recorded")
    return result.model_dump(mode="json")


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.post("/projects/{pid}/runs/stream", summary="Запуск проекта с потоком событий (SSE, mode=live)")
def run_project_stream(pid: str, req: ProjectRunRequest) -> StreamingResponse:
    # Ошибки подготовки (нет проекта, нет файла запуска) возвращаются обычным JSON до начала потока
    prep = runs.prepare_project_run(pid, entry=req.entry, stdin=req.stdin, limits=req.limits, label=req.label)
    run_id = new_run_id()
    q: queue.Queue[tuple[str, Any]] = queue.Queue()

    def worker() -> None:
        try:
            res = runs.execute_prepared(prep, run_id=run_id, mode="live", on_event=lambda ev: q.put(("event", ev)),
                                        on_control=lambda info: q.put(("control", info)))
            q.put(("end", res))
        except BCError as e:
            q.put(("error", {"code": e.code, "message": e.message}))
        except Exception:
            # Клиент получает обобщённое сообщение, подробности — только в журнал сервера.
            log.exception("Внутренняя ошибка потокового запуска %s", run_id)
            q.put(("error", {"code": "internal_error", "message": "Внутренняя ошибка исполнения"}))

    async def stream() -> AsyncIterator[str]:
        # Копия контекста: поток исполняется от имени пользователя запроса (квоты, владелец запуска)
        thread = threading.Thread(target=spawn_context(worker), name=f"run-stream-{run_id}", daemon=True)
        thread.start()
        yield _sse("start", {"run_id": run_id, "project_id": pid, "mode": "live", "entry": prep.entry,
                             "revision": prep.revision, "file_versions": prep.file_versions,
                             "limits": prep.limits.model_dump()})
        finished = False
        try:
            while True:
                try:
                    kind, payload = q.get_nowait()
                except queue.Empty:
                    await asyncio.sleep(0.02)
                    continue
                if kind == "event":
                    yield _sse("stdout" if payload.get("kind") == "stdout" else "event", payload)
                elif kind == "control":
                    yield _sse("control", payload)
                elif kind == "end":
                    assert isinstance(payload, RunResult)
                    finished = True
                    yield _sse("end", payload.model_dump(mode="json"))
                    break
                else:
                    finished = True
                    yield _sse("error", payload)
                    break
        finally:
            if not finished:  # клиент отключился — останавливаем исполнение
                runs.cancel_run(run_id)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no",
                                      "X-Run-Id": run_id})


@router.post("/runs/{run_id}/cancel", summary="Отмена активного запуска")
def cancel(run_id: str) -> dict[str, bool]:
    return {"cancelled": runs.cancel_run(run_id)}


@router.post("/projects/{pid}/runs/{run_id}/pause", summary="Пауза активного запуска (между шагами)")
def pause(pid: str, run_id: str) -> dict[str, Any]:
    return runs.pause_run(run_id, pid)


@router.post("/projects/{pid}/runs/{run_id}/resume", summary="Продолжение приостановленного запуска")
def resume(pid: str, run_id: str) -> dict[str, Any]:
    return runs.resume_run(run_id, pid)


@router.get("/projects/{pid}/runs/{run_id}/state", summary="Состояние активного запуска")
def run_state(pid: str, run_id: str) -> dict[str, Any]:
    return runs.run_state(run_id, pid)


@router.get("/projects/{pid}/runs", summary="Список запусков проекта")
def list_project_runs(pid: str) -> list[dict[str, Any]]:
    return [s.model_dump() for s in runs.list_runs(pid)]


@router.get("/projects/{pid}/runs/{run_id}", summary="Запуск (RunResult)")
def get_project_run(pid: str, run_id: str) -> dict[str, Any]:
    return runs.get_run(run_id, pid).model_dump(mode="json")


@router.get("/projects/{pid}/runs/{run_id}/export", summary="Экспорт трассы запуска (JSON)")
def export_project_run(pid: str, run_id: str) -> JSONResponse:
    data = runs.export_run(run_id, pid)
    return JSONResponse(content=data, headers={
        "Content-Disposition": f'attachment; filename="{run_id}.trace.json"'})
