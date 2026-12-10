"""Хранение workflows, истории запусков и workflow-памяти в SQLite (схема «workflows»)."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from ..errors import NotFound
from ..storage.db import get_conn, register_schema, transaction
from .model import Workflow, WorkflowRun

register_schema("workflows", """
CREATE TABLE IF NOT EXISTS wf_workflows (
    project_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, id)
);
CREATE TABLE IF NOT EXISTS wf_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    workflow_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data TEXT NOT NULL,
    context TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT
);
CREATE INDEX IF NOT EXISTS wf_runs_by_wf ON wf_runs(project_id, workflow_id, started_at);
CREATE TABLE IF NOT EXISTS wf_memory (
    project_id TEXT NOT NULL,
    workflow_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, workflow_id, key)
);
""")

MAX_RUNS_PER_WORKFLOW = 200


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


# ------------------------------------------------------------------ workflows

def list_workflows(pid: str) -> list[Workflow]:
    rows = get_conn().execute("SELECT data FROM wf_workflows WHERE project_id=? ORDER BY created_at, id",
                              (pid,)).fetchall()
    return [Workflow.model_validate_json(r["data"]) for r in rows]


def get_workflow(pid: str, wid: str) -> Workflow:
    row = get_conn().execute("SELECT data FROM wf_workflows WHERE project_id=? AND id=?", (pid, wid)).fetchone()
    if row is None:
        raise NotFound(f"Workflow {wid} не найден", code="workflow_not_found")
    return Workflow.model_validate_json(row["data"])


def workflow_exists(pid: str, wid: str) -> bool:
    return get_conn().execute("SELECT 1 FROM wf_workflows WHERE project_id=? AND id=?",
                              (pid, wid)).fetchone() is not None


def save_workflow(pid: str, wf: Workflow) -> Workflow:
    ts = now_iso()
    with transaction() as conn:
        conn.execute(
            "INSERT INTO wf_workflows(project_id, id, name, data, created_at, updated_at) VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(project_id, id) DO UPDATE SET name=excluded.name, data=excluded.data, "
            "updated_at=excluded.updated_at",
            (pid, wf.id, wf.name, wf.model_dump_json(), ts, ts))
    return wf


def delete_workflow(pid: str, wid: str) -> None:
    with transaction() as conn:
        cur = conn.execute("DELETE FROM wf_workflows WHERE project_id=? AND id=?", (pid, wid))
        if cur.rowcount == 0:
            raise NotFound(f"Workflow {wid} не найден", code="workflow_not_found")
        conn.execute("DELETE FROM wf_runs WHERE project_id=? AND workflow_id=?", (pid, wid))
        conn.execute("DELETE FROM wf_memory WHERE project_id=? AND workflow_id=?", (pid, wid))


# ----------------------------------------------------------------------- runs

def save_run(run: WorkflowRun, context: dict[str, Any] | None) -> None:
    with transaction() as conn:
        conn.execute(
            "INSERT INTO wf_runs(id, project_id, workflow_id, status, data, context, started_at, finished_at) "
            "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data, "
            "context=excluded.context, finished_at=excluded.finished_at",
            (run.id, run.project_id or "", run.workflow_id, run.status, run.model_dump_json(),
             json.dumps(context, ensure_ascii=False, default=str) if context is not None else None,
             run.started_at, run.finished_at))
        # ограничение истории: старые запуски удаляются
        conn.execute(
            "DELETE FROM wf_runs WHERE project_id=? AND workflow_id=? AND id NOT IN ("
            "SELECT id FROM wf_runs WHERE project_id=? AND workflow_id=? ORDER BY started_at DESC LIMIT ?)",
            (run.project_id or "", run.workflow_id, run.project_id or "", run.workflow_id, MAX_RUNS_PER_WORKFLOW))


def get_run(rid: str) -> tuple[WorkflowRun, dict[str, Any] | None]:
    row = get_conn().execute("SELECT data, context FROM wf_runs WHERE id=?", (rid,)).fetchone()
    if row is None:
        raise NotFound(f"Запуск {rid} не найден", code="run_not_found")
    ctx = json.loads(row["context"]) if row["context"] else None
    return WorkflowRun.model_validate_json(row["data"]), ctx


def list_runs(pid: str, wid: str) -> list[WorkflowRun]:
    rows = get_conn().execute("SELECT data FROM wf_runs WHERE project_id=? AND workflow_id=? "
                              "ORDER BY started_at DESC", (pid, wid)).fetchall()
    return [WorkflowRun.model_validate_json(r["data"]) for r in rows]


def awaiting_runs(pid: str | None = None) -> list[WorkflowRun]:
    """Запуски, ожидающие подтверждения (для «Входящих»)."""
    sql = "SELECT data FROM wf_runs WHERE status='awaiting_approval'"
    args: tuple[Any, ...] = ()
    if pid:
        sql += " AND project_id=?"
        args = (pid,)
    return [WorkflowRun.model_validate_json(r["data"]) for r in get_conn().execute(sql, args).fetchall()]


# --------------------------------------------------------------------- memory

def memory_get(pid: str, wid: str, key: str) -> tuple[bool, Any]:
    row = get_conn().execute("SELECT value FROM wf_memory WHERE project_id=? AND workflow_id=? AND key=?",
                             (pid, wid, key)).fetchone()
    if row is None:
        return False, None
    return True, json.loads(row["value"])


def memory_set(pid: str, wid: str, key: str, value: Any) -> None:
    data = json.dumps(value, ensure_ascii=False, default=str)
    if len(data) > 256 * 1024:
        raise ValueError("Значение памяти больше 256 КБ")
    with transaction() as conn:
        conn.execute("INSERT INTO wf_memory(project_id, workflow_id, key, value, updated_at) VALUES(?,?,?,?,?) "
                     "ON CONFLICT(project_id, workflow_id, key) DO UPDATE SET value=excluded.value, "
                     "updated_at=excluded.updated_at", (pid, wid, key, data, now_iso()))
