"""Хранение AppModel проекта в SQLite (схема «appbuilder»)."""

from __future__ import annotations

from datetime import UTC, datetime

from ..storage.db import get_conn, register_schema, transaction
from .model import AppModel

register_schema("appbuilder", """
CREATE TABLE IF NOT EXISTS app_models (
    project_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
""")


def get_model(pid: str) -> AppModel | None:
    row = get_conn().execute("SELECT data FROM app_models WHERE project_id=?", (pid,)).fetchone()
    return AppModel.model_validate_json(row["data"]) if row else None


def get_model_or_empty(pid: str) -> AppModel:
    return get_model(pid) or AppModel(name=pid)


def save_model(pid: str, model: AppModel) -> AppModel:
    with transaction() as conn:
        conn.execute("INSERT INTO app_models(project_id, data, updated_at) VALUES(?,?,?) "
                     "ON CONFLICT(project_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
                     (pid, model.model_dump_json(), datetime.now(UTC).isoformat()))
    return model


def ensure_demo_app(pid: str) -> AppModel:
    """Если у проекта нет модели приложения — сохраняет шаблон calc_web."""
    from .demo import demo_app_model
    from .upg_contrib import publish_contribution

    current = get_model(pid)
    if current is not None:
        return current
    model = save_model(pid, demo_app_model())
    publish_contribution(pid, model)
    return model
