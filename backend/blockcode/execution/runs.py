"""Запуски программ: хранение в SQLite, сервисы запуска проектов, отмена, вклад в UPG.

Таблица ``exec_runs`` регистрируется через :func:`blockcode.storage.db.register_schema`.
Каждый сохранённый запуск привязан к ревизии проекта и версиям файлов (``file_versions``),
поэтому трасса всегда относится к конкретному состоянию кода.

Данные проекта читаются через ``blockcode.storage.projects`` (контракт §8):
``project_exists``, ``read_all_files``, ``current_revision``, ``get_project_settings``,
а для динамических рёбер — ``get_graph`` и ``merge_graph_contribution`` (если доступны).
"""

from __future__ import annotations

import importlib
import json
import logging
import threading
from collections.abc import Callable
from datetime import UTC, datetime
from types import ModuleType
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..core.interpreter import Limits, RunResult, new_run_id
from ..core.sandbox import RunControl
from ..core.upg import EdgeKind, NodeKind, Origin, UPGEdge, UPGGraph, edge_id, file_version, node_id
from ..errors import BCError, Conflict, NotFound, ValidationFailed
from ..storage.db import get_conn, register_schema, transaction

log = logging.getLogger("blockcode.execution")

SCHEMA = """
CREATE TABLE IF NOT EXISTS exec_runs (
    run_id       TEXT PRIMARY KEY,
    project_id   TEXT,
    status       TEXT NOT NULL,
    mode         TEXT NOT NULL,
    entry        TEXT NOT NULL,
    label        TEXT,
    revision     INTEGER,
    started_at   TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    duration_ms  REAL NOT NULL DEFAULT 0,
    steps        INTEGER NOT NULL DEFAULT 0,
    events_count INTEGER NOT NULL DEFAULT 0,
    error_type   TEXT,
    result_json  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exec_runs_project ON exec_runs(project_id, created_at);
"""
register_schema("execution", SCHEMA)

# Верхние границы лимитов, которые может запросить клиент
MAX_LIMITS = Limits(timeout_s=60, max_steps=5_000_000, max_events=50_000, max_output_chars=1_000_000,
                    max_depth=200, max_collection=1_000_000, memory_mb=2048, max_pause_s=600)
MAX_FILES = 500
MAX_TOTAL_BYTES = 8 * 1024 * 1024
KEEP_RUNS_PER_PROJECT = 200


# ============================================================================ модели


class LimitsPatch(BaseModel):
    """Частичное переопределение лимитов (поля без значения берутся из настроек/умолчаний)."""

    timeout_s: float | None = Field(default=None, gt=0)
    max_steps: int | None = Field(default=None, ge=1)
    max_events: int | None = Field(default=None, ge=10)
    max_output_chars: int | None = Field(default=None, ge=1)
    max_depth: int | None = Field(default=None, ge=1)
    max_collection: int | None = Field(default=None, ge=1)
    memory_mb: int | None = Field(default=None, ge=64)
    max_pause_s: float | None = Field(default=None, gt=0)


class RunSummary(BaseModel):
    run_id: str
    project_id: str | None = None
    status: str
    mode: str
    entry: str
    label: str | None = None
    revision: int | None = None
    started_at: str
    duration_ms: float
    steps: int
    events_count: int
    error_type: str | None = None


class PreparedRun(BaseModel):
    """Всё, что нужно для запуска проекта: файлы, точка входа, лимиты, ревизия."""

    project_id: str
    files: dict[str, str]
    entry: str
    stdin: list[str] = Field(default_factory=list)
    limits: Limits
    revision: int | None = None
    file_versions: dict[str, str] = Field(default_factory=dict)
    label: str | None = None


# ============================================================================ лимиты и проверка входа


def merge_limits(*layers: dict[str, Any] | BaseModel | None) -> Limits:
    """Умолчания ← настройки проекта ← запрос; результат ограничен :data:`MAX_LIMITS`."""
    data = Limits().model_dump()
    allowed = set(data)
    for layer in layers:
        if layer is None:
            continue
        raw = layer.model_dump(exclude_none=True) if isinstance(layer, BaseModel) else layer
        for k, v in raw.items():
            if k in allowed and v is not None:
                data[k] = v
    cap = MAX_LIMITS.model_dump()
    for k, v in data.items():
        if isinstance(v, int | float) and v > cap[k]:
            data[k] = cap[k]
    try:
        return Limits.model_validate(data)
    except ValueError as e:
        raise ValidationFailed("Недопустимые лимиты исполнения", code="invalid_limits", details=str(e)) from e


def validate_files(files: dict[str, str], entry: str) -> None:
    """Проверка путей и размеров для stateless-запуска."""
    if len(files) > MAX_FILES:
        raise ValidationFailed(f"Слишком много файлов (> {MAX_FILES})", code="too_many_files")
    total = 0
    for path, content in files.items():
        p = path.replace("\\", "/")
        if (not p or len(p) > 240 or p.startswith("/") or ".." in p.split("/")
                or any(ord(c) < 32 for c in p) or (len(p) > 1 and p[1] == ":")):
            raise ValidationFailed(f"Недопустимый путь файла: {path!r}", code="invalid_path")
        total += len(content.encode("utf-8", errors="replace"))
    if total > MAX_TOTAL_BYTES:
        raise ValidationFailed("Суммарный размер файлов превышает допустимый", code="limit_exceeded")
    if entry not in files:
        raise ValidationFailed(f"Файл запуска «{entry}» не найден", code="entry_not_found",
                               details={"entry": entry})


# ============================================================================ активные запуски (отмена)

_active: dict[str, threading.Event] = {}
_active_owner: dict[str, str] = {}
_controls: dict[str, tuple[str | None, RunControl]] = {}
_active_lock = threading.Lock()


def register_active(run_id: str, project_id: str | None = None,
                    control: RunControl | None = None) -> threading.Event:
    from ..accounts.context import current_user_or_none

    ev = threading.Event()
    with _active_lock:
        _active[run_id] = ev
        owner = current_user_or_none()
        if owner is not None:
            _active_owner[run_id] = owner
        if control is not None:
            _controls[run_id] = (project_id, control)
    return ev


def unregister_active(run_id: str) -> None:
    with _active_lock:
        _active.pop(run_id, None)
        _active_owner.pop(run_id, None)
        _controls.pop(run_id, None)


def active_owner(run_id: str) -> str | None:
    """Владелец активного запуска (для проверки доступа к отмене); None — запуск не активен."""
    with _active_lock:
        return _active_owner.get(run_id)


def _control_for(run_id: str, project_id: str) -> RunControl:
    with _active_lock:
        item = _controls.get(run_id)
    if item is None or item[0] != project_id:
        raise Conflict("Запуск не выполняется (уже завершён или не найден)", code="run_not_active",
                       details={"run_id": run_id})
    return item[1]


def pause_run(run_id: str, project_id: str) -> dict[str, Any]:
    """Запрашивает паузу активного запуска проекта. Фактическая пауза наступает между шагами
    интерпретатора; подтверждение приходит событием ``control`` (SSE)."""
    ctl = _control_for(run_id, project_id)
    return {"run_id": run_id, "state": ctl.pause(), "paused_ms": ctl.paused_ms}


def resume_run(run_id: str, project_id: str) -> dict[str, Any]:
    ctl = _control_for(run_id, project_id)
    return {"run_id": run_id, "state": ctl.resume(), "paused_ms": ctl.paused_ms}


def run_state(run_id: str, project_id: str) -> dict[str, Any]:
    ctl = _control_for(run_id, project_id)
    return {"run_id": run_id, "state": ctl.state, "paused_ms": ctl.paused_ms}


def is_active(run_id: str) -> bool:
    with _active_lock:
        return run_id in _active


def cancel_run(run_id: str) -> bool:
    """Запрашивает отмену активного запуска. ``False`` — запуск не найден или уже завершён."""
    with _active_lock:
        ev = _active.get(run_id)
    if ev is None:
        return False
    ev.set()
    return True


# ============================================================================ хранилище запусков


def save_run(result: RunResult, label: str | None = None) -> None:
    now = datetime.now(UTC).isoformat()
    payload = result.model_dump_json()
    with transaction() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO exec_runs(run_id, project_id, status, mode, entry, label, revision, "
            "started_at, created_at, duration_ms, steps, events_count, error_type, result_json) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (result.run_id, result.project_id, result.status, result.mode, result.entry, label, result.revision,
             result.started_at, now, result.duration_ms, result.steps, len(result.events),
             result.error.type if result.error else None, payload))
        if result.project_id:
            conn.execute(
                "DELETE FROM exec_runs WHERE project_id=? AND run_id NOT IN (SELECT run_id FROM exec_runs "
                "WHERE project_id=? ORDER BY created_at DESC LIMIT ?)",
                (result.project_id, result.project_id, KEEP_RUNS_PER_PROJECT))


def get_run(run_id: str, project_id: str | None = None) -> RunResult:
    row = get_conn().execute("SELECT project_id, result_json FROM exec_runs WHERE run_id=?", (run_id,)).fetchone()
    if row is None or (project_id is not None and row["project_id"] != project_id):
        raise NotFound("Запуск не найден", code="run_not_found", details={"run_id": run_id})
    return RunResult.model_validate_json(row["result_json"])


def list_runs(project_id: str, limit: int = 100) -> list[RunSummary]:
    rows = get_conn().execute(
        "SELECT run_id, project_id, status, mode, entry, label, revision, started_at, duration_ms, steps, "
        "events_count, error_type FROM exec_runs WHERE project_id=? ORDER BY created_at DESC LIMIT ?",
        (project_id, limit)).fetchall()
    return [RunSummary(**dict(r)) for r in rows]


def export_run(run_id: str, project_id: str) -> dict[str, Any]:
    """JSON трассы для экспорта (формат: RunResult + метаданные формата)."""
    result = get_run(run_id, project_id)
    data = result.model_dump(mode="json")
    return {"format": "blockcode-trace/1", "exported_at": datetime.now(UTC).isoformat(), **data}


# ============================================================================ доступ к хранилищу проектов


def projects_store() -> ModuleType:
    try:
        return importlib.import_module("blockcode.storage.projects")
    except ModuleNotFoundError as e:
        raise BCError("Хранилище проектов недоступно", code="storage_unavailable", status=503) from e


def _settings_dict(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if isinstance(value, BaseModel):
        return value.model_dump()
    return dict(value)


def prepare_project_run(project_id: str, *, entry: str | None = None, stdin: list[str] | None = None,
                        limits: LimitsPatch | dict[str, Any] | None = None,
                        label: str | None = None) -> PreparedRun:
    """Читает файлы, ревизию и настройки проекта; объединяет лимиты; проверяет точку входа."""
    store = projects_store()
    if not store.project_exists(project_id):
        raise NotFound("Проект не найден", code="project_not_found", details={"project_id": project_id})
    settings = _settings_dict(store.get_project_settings(project_id))
    exec_settings = _settings_dict(settings.get("execution"))
    # Файлы и ревизия читаются согласованно: если ревизия изменилась во время чтения — повторяем
    files: dict[str, str] = {}
    revision: int | None = None
    for _attempt in range(3):
        rev_before = store.current_revision(project_id)
        files = dict(store.read_all_files(project_id))
        revision = store.current_revision(project_id)
        if rev_before == revision:
            break
    run_entry = entry or exec_settings.get("entry") or "main.py"
    if run_entry not in files:
        raise ValidationFailed(f"Файл запуска «{run_entry}» не найден в проекте", code="entry_not_found",
                               details={"entry": run_entry})
    return PreparedRun(
        project_id=project_id, files=files, entry=run_entry, stdin=list(stdin or []),
        limits=merge_limits(exec_settings, limits), revision=revision,
        file_versions={p: file_version(c) for p, c in files.items()}, label=label)


Runner = Callable[..., RunResult]


def _default_runner() -> Runner:
    from ..core import sandbox

    return sandbox.run_isolated


def execute_prepared(prep: PreparedRun, *, run_id: str | None = None, mode: Literal["live", "recorded"] = "recorded",
                     on_event: Callable[[dict[str, Any]], None] | None = None,
                     on_control: Callable[[dict[str, Any]], None] | None = None,
                     runner: Runner | None = None) -> RunResult:
    """Запускает подготовленный проект в песочнице, сохраняет результат и вклад в UPG.

    Активный запуск можно приостановить (:func:`pause_run`) и продолжить (:func:`resume_run`)."""
    from ..accounts.quotas import run_slot

    run_id = run_id or new_run_id()
    control = RunControl()
    with run_slot():
        cancel = register_active(run_id, prep.project_id, control)
        try:
            result = (runner or _default_runner())(
                prep.files, prep.entry, stdin=prep.stdin, limits=prep.limits, on_event=on_event, cancel=cancel,
                run_id=run_id, project_id=prep.project_id, mode=mode, control=control, on_control=on_control)
        finally:
            unregister_active(run_id)
    result.project_id = prep.project_id
    result.revision = prep.revision
    result.file_versions = dict(prep.file_versions)
    result.mode = mode
    save_run(result, prep.label)
    try:
        contribute_dynamic_edges(prep.project_id, result)
    except Exception:  # вклад в граф не должен ломать запуск
        log.warning("Не удалось добавить динамические рёбра запуска %s в UPG", run_id, exc_info=True)
    return result


def execute_stateless(files: dict[str, str], entry: str, *, stdin: list[str] | None = None,
                      limits: LimitsPatch | dict[str, Any] | None = None, run_id: str | None = None,
                      runner: Runner | None = None) -> RunResult:
    """Stateless-исполнение (POST /execute): без проекта и без сохранения."""
    from ..accounts.quotas import run_slot

    validate_files(files, entry)
    run_id = run_id or new_run_id()
    with run_slot():
        cancel = register_active(run_id)
        try:
            return (runner or _default_runner())(files, entry, stdin=list(stdin or []),
                                                 limits=merge_limits(limits), cancel=cancel, run_id=run_id,
                                                 mode="recorded")
        finally:
            unregister_active(run_id)


# ============================================================================ динамические рёбра UPG


def _resolve_qualname(qual: str, project_id: str, ids: set[str], allow_module: bool) -> str | None:
    """qualname интерпретатора (``mod.func`` / ``mod.Class.method``) → id узла анализатора."""
    parts = qual.split(".")
    for i in range(len(parts), 0, -1):
        mod = ".".join(parts[:i])
        rest = ".".join(parts[i:])
        if not rest:
            cands = [node_id(NodeKind.MODULE, project_id, mod)] if allow_module else []
        else:
            cands = [node_id(NodeKind.FUNCTION, project_id, mod, rest), node_id(NodeKind.METHOD, project_id, mod, rest),
                     node_id(NodeKind.CLASS, project_id, mod, rest)]
        for c in cands:
            if c in ids:
                return c
    return None


def build_dynamic_contribution(project_id: str, result: RunResult, graph: UPGGraph) -> UPGGraph | None:
    """Вклад Origin.EXECUTION: CALLS(dynamic) caller→callee и EXECUTES модуль-точка-входа→вызванное.

    Только между узлами, существующими в графе, и только если граф построен для тех же версий
    файлов, что и запуск (иначе связи могли бы указывать на устаревшие сущности).
    """
    for path, ver in result.file_versions.items():
        gv = graph.file_versions.get(path)
        if gv is not None and gv != ver:
            return None
    ids = {n.id for n in graph.nodes}
    node_file = {n.id: n.file for n in graph.nodes if n.file}
    from ..core.analyzer import module_name_for

    def versions_of(*nids: str) -> dict[str, str]:
        """Версии файлов концов связи: связь устаревает, когда любой из них меняется (merge_static)."""
        out: dict[str, str] = {}
        for nid in nids:
            f = node_file.get(nid)
            if f and f in result.file_versions:
                out[f] = result.file_versions[f]
        return out


    entry_module = node_id(NodeKind.MODULE, project_id, module_name_for(result.entry))
    attrs_base = {"run_id": result.run_id, "revision": result.revision}
    edges: dict[str, UPGEdge] = {}
    executed: dict[str, int] = {}
    for caller, callee, count in result.calls:
        src = _resolve_qualname(caller, project_id, ids, allow_module=True)
        dst = _resolve_qualname(callee, project_id, ids, allow_module=False)
        if dst is None:
            continue
        executed[dst] = executed.get(dst, 0) + count
        if src is None:
            continue
        eid = edge_id(EdgeKind.CALLS, src, dst, "dynamic")
        if eid in edges:
            edges[eid].attrs["count"] += count
        else:
            edges[eid] = UPGEdge(id=eid, kind=EdgeKind.CALLS, source=src, target=dst, origin=Origin.EXECUTION,
                                 dynamic=True, attrs={"count": count, **attrs_base,
                                                      "file_versions": versions_of(src, dst)})
    if entry_module in ids:
        for dst, count in executed.items():
            eid = edge_id(EdgeKind.EXECUTES, entry_module, dst, "dynamic")
            edges[eid] = UPGEdge(id=eid, kind=EdgeKind.EXECUTES, source=entry_module, target=dst,
                                 origin=Origin.EXECUTION, dynamic=True,
                                 attrs={"count": count, **attrs_base, "file_versions": versions_of(entry_module, dst)})
    if not edges:
        return None
    return UPGGraph(project_id=project_id, file_versions=dict(result.file_versions), nodes=[],
                    edges=list(edges.values()))


def contribute_dynamic_edges(project_id: str, result: RunResult) -> int:
    """Передаёт динамические рёбра в UPG проекта, если хранилище это поддерживает. Возвращает число рёбер."""
    if not result.calls or result.status in ("unsupported", "syntax_error"):
        return 0
    try:
        store = importlib.import_module("blockcode.storage.projects")
    except ModuleNotFoundError:
        return 0
    get_graph = getattr(store, "get_graph", None)
    merge = getattr(store, "merge_graph_contribution", None)
    if get_graph is None or merge is None:
        return 0
    graph = get_graph(project_id)
    if graph is None:
        return 0
    contribution = build_dynamic_contribution(project_id, result, graph)
    if contribution is None:
        return 0
    merge(project_id, contribution, Origin.EXECUTION)
    return len(contribution.edges)


def result_to_json(result: RunResult) -> str:
    return json.dumps(result.model_dump(mode="json"), ensure_ascii=False)
