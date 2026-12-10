"""История состояний блоков (схема «blocks»): предыдущий BlockState сохраняется перед импортом из кода."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from ..storage import projects as store
from ..storage.db import reading, register_schema, transaction

register_schema("blocks", """
CREATE TABLE IF NOT EXISTS block_state_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    workspace_version INTEGER NOT NULL,
    state TEXT NOT NULL,
    reason TEXT NOT NULL,
    saved_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS block_state_history_path ON block_state_history(project_id, path, id);
""")

HISTORY_LIMIT = 50


def push_history(pid: str, path: str, state: dict[str, Any], reason: str) -> None:
    with transaction() as conn:
        conn.execute("INSERT INTO block_state_history(project_id, path, workspace_version, state, reason, saved_at)"
                     " VALUES(?,?,?,?,?,?)", (pid, path, int(state.get("workspace_version", 0)),
                                              json.dumps(state, ensure_ascii=False), reason,
                                              datetime.now(UTC).isoformat()))
        conn.execute("DELETE FROM block_state_history WHERE project_id=? AND path=? AND id NOT IN ("
                     "SELECT id FROM block_state_history WHERE project_id=? AND path=? ORDER BY id DESC LIMIT ?)",
                     (pid, path, pid, path, HISTORY_LIMIT))


def list_history(pid: str, path: str) -> list[dict[str, Any]]:
    store.validate_path(path)
    store.get_project(pid)
    with reading() as conn:
        rows = conn.execute("SELECT id, workspace_version, reason, saved_at, state FROM block_state_history"
                            " WHERE project_id=? AND path=? ORDER BY id DESC", (pid, path)).fetchall()
    out = []
    for r in rows:
        state = json.loads(r["state"])
        out.append({"id": r["id"], "workspace_version": r["workspace_version"], "reason": r["reason"],
                    "saved_at": r["saved_at"], "code_version": state.get("code_version"),
                    "last_source": state.get("last_source"), "workspace": state.get("workspace")})
    return out
