"""Глобальные настройки приложения и агрегированные «входящие» (inbox)."""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..config import get_settings
from ..errors import ValidationFailed
from .db import reading, register_schema, table_columns, table_names, transaction

SCHEMA = """
CREATE TABLE IF NOT EXISTS global_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""
register_schema("global_settings", SCHEMA)
# OPE-005: настройки стали пользовательскими. Прежняя глобальная запись переносится локальному
# пользователю ('local'); таблица global_settings сохраняется (данные не удаляются).
register_schema("user_settings", """
CREATE TABLE IF NOT EXISTS user_settings (
    owner_id TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO user_settings(owner_id, value, updated_at)
    SELECT 'local', value, updated_at FROM global_settings WHERE id = 1;
""")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EditorSettings(_Strict):
    # 13 — ближайшее целое к tokens.json › type.code (12.5 px); межстрочный 1.68 задаёт frontend.
    font_size: int = Field(default=13, ge=8, le=40)
    tab_size: int = Field(default=4, ge=1, le=8)
    word_wrap: bool = False
    minimap: bool = True


class PrivacySettings(_Strict):
    telemetry: bool = False


class GlobalSettings(_Strict):
    theme: Literal["dark", "light", "system"] = "dark"
    language: Literal["ru", "en"] = "ru"
    density: Literal["compact", "standard", "comfortable"] = "standard"
    editor: EditorSettings = Field(default_factory=lambda: EditorSettings())
    keymap: dict[str, Any] = Field(default_factory=dict)
    layout: dict[str, Any] = Field(default_factory=dict)
    privacy: PrivacySettings = Field(default_factory=lambda: PrivacySettings())
    onboarding_done: bool = False


def _merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict) and k not in ("keymap", "layout"):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def get_global_settings() -> dict[str, Any]:
    """Настройки интерфейса текущего пользователя (имя функции сохранено ради совместимости)."""
    from ..accounts.context import current_user_id

    with reading() as conn:
        row = conn.execute("SELECT value FROM user_settings WHERE owner_id=?", (current_user_id(),)).fetchone()
    stored = json.loads(row["value"]) if row else {}
    try:
        return GlobalSettings.model_validate(_merge(GlobalSettings().model_dump(), stored)).model_dump()
    except ValidationError:
        return GlobalSettings().model_dump()


def update_global_settings(patch: dict[str, Any]) -> dict[str, Any]:
    """Частичное обновление (глубокое слияние; keymap и layout заменяются целиком)."""
    if not isinstance(patch, dict):
        raise ValidationFailed("Ожидался объект настроек", code="invalid_settings")
    merged = _merge(get_global_settings(), patch)
    try:
        value = GlobalSettings.model_validate(merged).model_dump()
    except ValidationError as exc:
        raise ValidationFailed("Недопустимые настройки", code="invalid_settings",
                               details=json.loads(exc.json(include_url=False))) from exc
    from ..accounts.context import current_user_id
    from .projects import now_iso

    with transaction() as conn:
        conn.execute("INSERT INTO user_settings(owner_id, value, updated_at) VALUES(?, ?, ?) ON CONFLICT(owner_id)"
                     " DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                     (current_user_id(), json.dumps(value), now_iso()))
    return value


# ------------------------------------------------------------------ inbox

FAILED_RUN_STATUSES = ("error", "timeout", "limit", "syntax_error", "unsupported")
_TIME_COLUMNS = ("started_at", "created_at", "finished_at", "at", "updated_at")
_TITLE_COLUMNS = ("label", "entry", "title", "name")


def _first(cols: set[str], candidates: tuple[str, ...]) -> str | None:
    return next((c for c in candidates if c in cols), None)


def _safe_rows(conn: sqlite3.Connection, sql: str, params: tuple[Any, ...]) -> list[sqlite3.Row]:
    try:
        return conn.execute(sql, params).fetchall()
    except sqlite3.Error:
        return []


def inbox(limit: int = 50) -> list[dict[str, Any]]:
    """Агрегирует: pending changesets, неудачные последние запуски и workflow runs, ждущие одобрения.

    Таблицы других подсистем читаются, только если существуют; их схема определяется по столбцам.
    """
    from ..accounts.context import current_user_id

    owner = current_user_id()
    # Только проекты текущего пользователя (изоляция, ADR-016)
    mine = "project_id IN (SELECT id FROM projects WHERE owner_id=?)"
    # Локальный режим: запуски без проекта (проект удалён) показываются, как в rc.1; в облаке — нет.
    orphans = "" if get_settings().is_cloud else " OR w.project_id IS NULL"
    items: list[dict[str, Any]] = []
    with reading() as conn:
        tables = table_names(conn)
        if "changesets" in tables:
            for r in _safe_rows(conn, "SELECT id, project_id, title, created_at, origin FROM changesets"
                                      f" WHERE status IN ('pending', 'conflict') AND {mine}"
                                      " ORDER BY created_at DESC LIMIT ?", (owner, limit)):
                items.append({"id": f"changeset:{r['id']}", "kind": "changeset", "project_id": r["project_id"],
                              "title": r["title"], "at": r["created_at"], "ref": r["id"]})
        for table in ("runs", "exec_runs", "project_runs"):
            cols = table_columns(conn, table)
            if not {"id", "project_id", "status"} <= cols:
                continue
            tcol = _first(cols, _TIME_COLUMNS)
            title_col = _first(cols, _TITLE_COLUMNS)
            order = f'ORDER BY "{tcol}" DESC' if tcol else "ORDER BY rowid DESC"
            marks = ",".join("?" for _ in FAILED_RUN_STATUSES)
            # Последние 50 запусков, из них — неудачные
            rows = _safe_rows(conn, f'SELECT * FROM (SELECT * FROM "{table}" WHERE {mine} {order} LIMIT 50)'
                                    f" WHERE status IN ({marks})", (owner, *FAILED_RUN_STATUSES))
            for r in rows:
                title = f"Запуск завершился с ошибкой ({r['status']})"
                if title_col and r[title_col]:
                    title += f": {r[title_col]}"
                items.append({"id": f"run:{r['id']}", "kind": "run_failed", "project_id": r["project_id"],
                              "title": title, "at": r[tcol] if tcol else None, "ref": r["id"]})
            break
        cols = table_columns(conn, "workflow_runs")
        if {"id", "status"} <= cols:
            tcol = _first(cols, _TIME_COLUMNS)
            if "project_id" in cols:
                rows = _safe_rows(conn, "SELECT r.*, r.project_id AS pid FROM workflow_runs r"
                                        f" WHERE r.status='awaiting_approval' AND r.{mine}", (owner,))
            elif "workflow_id" in cols and "project_id" in table_columns(conn, "workflows"):
                rows = _safe_rows(conn, "SELECT r.*, w.project_id AS pid FROM workflow_runs r"
                                        " LEFT JOIN workflows w ON w.id = r.workflow_id"
                                        f" WHERE r.status='awaiting_approval' AND (w.{mine}{orphans})", (owner,))
            else:
                rows = []
            for r in rows:
                wf = r["workflow_id"] if "workflow_id" in cols else None
                items.append({"id": f"approval:{r['id']}", "kind": "approval", "project_id": r["pid"],
                              "title": "Workflow ждёт одобрения" + (f": {wf}" if wf else ""),
                              "at": r[tcol] if tcol else None, "ref": r["id"]})
    items.sort(key=lambda x: str(x["at"] or ""), reverse=True)
    return items[:limit]
