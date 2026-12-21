"""Хранилище проектов BlockCode в SQLite.

Проект = метаданные + текстовые файлы с версиями (``sha256:<16 hex>``) + снимки истории каждого
файла + журнал ревизий проекта + состояние блоков (BlockState) на файл + UPG графа проекта.

Все связанные изменения выполняются в одной транзакции (``transaction()``). Оптимистическая
блокировка: ``base_version`` файла и ``base_revision`` проекта; при расхождении — ``Conflict`` (409).
Все запросы содержат ``project_id`` — файлы одного проекта недоступны через другой проект.

Публичные функции из docs/API/CONTRACT.md §8 используются другими подсистемами — их сигнатуры
менять нельзя.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import threading
from collections import OrderedDict
from collections.abc import Iterable
from datetime import UTC, datetime
from difflib import SequenceMatcher
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..config import get_settings
from ..core.upg import (
    UPG_SCHEMA_VERSION,
    Confidence,
    Origin,
    UPGEdge,
    UPGGraph,
    file_version,
    merge_contribution,
    migrate_graph,
    stale_files,
)
from ..errors import Conflict, NotFound, ValidationFailed
from .db import reading, register_schema, table_columns, table_names, transaction

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '0.1.0',
    template TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    opened_at TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    demo INTEGER NOT NULL DEFAULT 0,
    settings TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS project_files (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    content TEXT NOT NULL,
    version TEXT NOT NULL,
    size INTEGER NOT NULL,
    language TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    origin TEXT NOT NULL,
    ai_lines TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (project_id, path)
);
CREATE TABLE IF NOT EXISTS file_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    revision INTEGER NOT NULL,
    content TEXT,
    version TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_path ON file_snapshots(project_id, path, revision);
CREATE TABLE IF NOT EXISTS project_revisions (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    at TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    changeset_id TEXT,
    changes TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (project_id, revision)
);
CREATE TABLE IF NOT EXISTS block_states (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    workspace TEXT,
    workspace_version INTEGER NOT NULL DEFAULT 0,
    code_version TEXT,
    generated_hash TEXT,
    source_map TEXT NOT NULL DEFAULT '[]',
    last_source TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, path)
);
CREATE TABLE IF NOT EXISTS project_graphs (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    graph TEXT NOT NULL,
    analyzed_revision INTEGER,
    updated_at TEXT NOT NULL
);
"""
register_schema("projects", SCHEMA)
# OPE-005 (облачный режим): владелец проекта. Существующие проекты получают локального пользователя
# ('local' = accounts.LOCAL_USER_ID), данные не удаляются (ADR-016).
register_schema("projects_owner", """
ALTER TABLE projects ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);
""")

PROJECT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MAX_PATH_LEN = 240
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")
_DRIVE_RE = re.compile(r"^[A-Za-z]:")
FILE_SOURCES = ("code", "blocks", "ai", "app_builder", "mobile")

_LANGUAGES = {
    ".py": "python", ".md": "markdown", ".json": "json", ".toml": "toml", ".html": "html",
    ".css": "css", ".js": "javascript", ".ts": "typescript", ".tsx": "typescript", ".jsx": "javascript",
    ".txt": "text", ".yml": "yaml", ".yaml": "yaml", ".cfg": "ini", ".ini": "ini", ".sql": "sql",
}


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds")


# ------------------------------------------------------------------ настройки проекта

class _Lenient(BaseModel):
    model_config = ConfigDict(extra="ignore")


class GenerationSettings(_Lenient):
    indent: int = Field(default=4, ge=1, le=8)
    debounce_ms: int = Field(default=300, ge=0, le=10_000)


class AnalysisSettings(_Lenient):
    include: list[str] = Field(default_factory=lambda: ["**/*.py"])
    exclude: list[str] = Field(default_factory=list)


class ExecutionSettings(_Lenient):
    timeout_s: float = Field(default=5, gt=0, le=600)
    max_steps: int = Field(default=200_000, ge=1)
    max_events: int = Field(default=5000, ge=0)
    max_output_chars: int = Field(default=65536, ge=0)
    entry: str = "main.py"


class AutosaveSettings(_Lenient):
    enabled: bool = True
    interval_ms: int = Field(default=1500, ge=200, le=600_000)


class ProjectSettings(_Lenient):
    language: Literal["ru", "en"] = "ru"
    generation: GenerationSettings = Field(default_factory=lambda: GenerationSettings())
    analysis: AnalysisSettings = Field(default_factory=lambda: AnalysisSettings())
    execution: ExecutionSettings = Field(default_factory=lambda: ExecutionSettings())
    autosave: AutosaveSettings = Field(default_factory=lambda: AutosaveSettings())


def default_project_settings() -> dict[str, Any]:
    return ProjectSettings().model_dump()


def deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def normalize_settings(raw: dict[str, Any] | None, *, strict: bool = False) -> dict[str, Any]:
    """Дополняет настройки дефолтами контракта и проверяет типы."""
    merged = deep_merge(default_project_settings(), raw or {})
    try:
        return ProjectSettings.model_validate(merged).model_dump()
    except ValidationError as exc:
        if strict:
            raise ValidationFailed("Недопустимые настройки проекта", code="invalid_settings",
                                   details=json.loads(exc.json(include_url=False))) from exc
        return default_project_settings()


# ------------------------------------------------------------------ валидация

def validate_project_id(pid: str) -> str:
    if not isinstance(pid, str) or not PROJECT_ID_RE.match(pid):
        raise NotFound("Проект не найден", code="project_not_found", details={"project_id": pid})
    return pid


def path_problem(path: Any) -> str | None:
    """Причина, по которой путь недопустим, или None."""
    if not isinstance(path, str) or not path:
        return "пустой путь"
    if len(path) > MAX_PATH_LEN:
        return f"путь длиннее {MAX_PATH_LEN} символов"
    if _CTRL_RE.search(path):
        return "управляющие символы в пути"
    if "\\" in path:
        return "обратная косая черта в пути (нужен POSIX-путь)"
    if path.startswith("/") or _DRIVE_RE.match(path):
        return "абсолютный путь"
    parts = path.split("/")
    if any(p in ("", ".", "..") for p in parts):
        return "сегменты '..', '.' или пустые сегменты в пути"
    return None


def validate_path(path: Any) -> str:
    problem = path_problem(path)
    if problem:
        raise ValidationFailed(f"Недопустимый путь файла: {problem}", code="invalid_path",
                               details={"path": path, "reason": problem})
    return str(path)


def validate_content(path: str, content: Any) -> str:
    if not isinstance(content, str):
        raise ValidationFailed("Содержимое файла должно быть текстом", code="invalid_content",
                               details={"path": path})
    limit = get_settings().max_file_bytes
    size = len(content.encode("utf-8"))
    if size > limit:
        raise ValidationFailed(f"Файл {path} превышает допустимый размер ({size} > {limit} байт)",
                               code="file_too_large", details={"path": path, "size": size, "limit": limit})
    return content


def language_for(path: str) -> str:
    name = path.rsplit("/", 1)[-1].lower()
    if name in ("dockerfile",):
        return "dockerfile"
    dot = name.rfind(".")
    if dot <= 0:
        return "text"
    return _LANGUAGES.get(name[dot:], "text")


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    """Глоб с поддержкой ``**`` (любое число каталогов) для POSIX-путей."""
    i, out = 0, ""
    while i < len(pattern):
        c = pattern[i]
        if pattern.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
            continue
        if pattern.startswith("**", i):
            out += ".*"
            i += 2
            continue
        if c == "*":
            out += "[^/]*"
        elif c == "?":
            out += "[^/]"
        else:
            out += re.escape(c)
        i += 1
    return re.compile("^" + out + "$")


def path_matches(path: str, include: Iterable[str], exclude: Iterable[str]) -> bool:
    if not any(glob_to_regex(p).match(path) for p in include):
        return False
    return not any(glob_to_regex(p).match(path) for p in exclude)


# ------------------------------------------------------------------ строки AI (ai_lines)

def ranges_to_lines(ranges: Iterable[Iterable[int]]) -> set[int]:
    out: set[int] = set()
    for r in ranges:
        a, b = list(r)[:2]
        out.update(range(int(a), int(b) + 1))
    return out


def lines_to_ranges(lines: Iterable[int]) -> list[list[int]]:
    out: list[list[int]] = []
    for ln in sorted(set(lines)):
        if out and out[-1][1] == ln - 1:
            out[-1][1] = ln
        else:
            out.append([ln, ln])
    return out


def remap_lines(old: str, new: str, lines: set[int]) -> set[int]:
    """Переносит номера строк (1-based) из old в new; изменённые строки выпадают."""
    if not lines:
        return set()
    a, b = old.splitlines(), new.splitlines()
    out: set[int] = set()
    for tag, i1, i2, j1, _j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag != "equal":
            continue
        for ln in lines:
            if i1 < ln <= i2:
                out.add(j1 + (ln - i1))
    return out


# ------------------------------------------------------------------ сериализация

def _summary(row: sqlite3.Row, file_count: int) -> dict[str, Any]:
    return {"id": row["id"], "name": row["name"], "description": row["description"], "version": row["version"],
            "template": row["template"], "created_at": row["created_at"], "updated_at": row["updated_at"],
            "opened_at": row["opened_at"], "revision": row["revision"], "file_count": file_count,
            "demo": bool(row["demo"])}


def _file_meta(row: sqlite3.Row) -> dict[str, Any]:
    return {"path": row["path"], "version": row["version"], "size": row["size"], "language": row["language"],
            "updated_at": row["updated_at"], "origin": row["origin"], "ai_lines": json.loads(row["ai_lines"])}


def _project_row(conn: sqlite3.Connection, pid: str) -> sqlite3.Row:
    validate_project_id(pid)
    row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
    if row is None:
        raise NotFound("Проект не найден", code="project_not_found", details={"project_id": pid})
    return row


def _project_dict(conn: sqlite3.Connection, pid: str) -> dict[str, Any]:
    row = _project_row(conn, pid)
    files = [_file_meta(r) for r in conn.execute(
        "SELECT path, version, size, language, updated_at, origin, ai_lines FROM project_files "
        "WHERE project_id=? ORDER BY path", (pid,))]
    out = _summary(row, len(files))
    out["settings"] = normalize_settings(json.loads(row["settings"]))
    out["files"] = files
    return out


# ------------------------------------------------------------------ публичный API §8

def project_exists(pid: str) -> bool:
    if not isinstance(pid, str) or not PROJECT_ID_RE.match(pid):
        return False
    with reading() as conn:
        return conn.execute("SELECT 1 FROM projects WHERE id=?", (pid,)).fetchone() is not None


def get_project(pid: str) -> dict[str, Any]:
    with reading() as conn:
        return _project_dict(conn, pid)


def read_all_files(pid: str) -> dict[str, str]:
    with reading() as conn:
        _project_row(conn, pid)
        return {r["path"]: r["content"] for r in conn.execute(
            "SELECT path, content FROM project_files WHERE project_id=? ORDER BY path", (pid,))}


def read_file(pid: str, path: str) -> tuple[str, str]:
    validate_path(path)
    with reading() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT content, version FROM project_files WHERE project_id=? AND path=?",
                           (pid, path)).fetchone()
    if row is None:
        raise NotFound(f"Файл не найден: {path}", code="file_not_found", details={"path": path})
    return row["content"], row["version"]


def current_revision(pid: str) -> int:
    with reading() as conn:
        return int(_project_row(conn, pid)["revision"])


def file_versions(pid: str) -> dict[str, str]:
    with reading() as conn:
        _project_row(conn, pid)
        return {r["path"]: r["version"] for r in conn.execute(
            "SELECT path, version FROM project_files WHERE project_id=?", (pid,))}


def get_project_settings(pid: str) -> dict[str, Any]:
    with reading() as conn:
        return normalize_settings(json.loads(_project_row(conn, pid)["settings"]))


def write_files(pid: str, changes: list[tuple[str, str | None]], *, source: str, message: str,
                changeset_id: str | None = None, base_versions: dict[str, str | None] | None = None) -> int:
    """Атомарно записывает/удаляет файлы (content=None — удаление), возвращает новую ревизию.

    ``base_versions``: {path: ожидаемая версия или None, если файла быть не должно}. При расхождении —
    ``Conflict(code="revision_conflict")``, ничего не записывается.
    """
    with transaction() as conn:
        return apply_changes(conn, pid, changes, source=source, message=message, changeset_id=changeset_id,
                             base_versions=base_versions)


def apply_changes(conn: sqlite3.Connection, pid: str, changes: list[tuple[str, str | None]], *, source: str,
                  message: str, changeset_id: str | None = None,
                  base_versions: dict[str, str | None] | None = None,
                  conflict_code: str = "revision_conflict",
                  ai_lines: dict[str, set[int]] | None = None,
                  allow_empty: bool = False) -> int:
    """Внутренняя версия write_files: работает в уже открытой транзакции ``conn``."""
    proj = _project_row(conn, pid)
    revision = int(proj["revision"])
    wanted: dict[str, str | None] = {}
    for path, content in changes:
        validate_path(path)
        if path in wanted:
            raise ValidationFailed(f"Файл указан в изменении дважды: {path}", code="duplicate_path",
                                   details={"path": path})
        wanted[path] = None if content is None else validate_content(path, content)
    paths = set(wanted) | set(base_versions or {})
    current: dict[str, sqlite3.Row] = {}
    for path in paths:
        row = conn.execute("SELECT * FROM project_files WHERE project_id=? AND path=?", (pid, path)).fetchone()
        if row is not None:
            current[path] = row
    if base_versions:
        conflicts: list[dict[str, Any]] = []
        for path, base in base_versions.items():
            cur = current[path]["version"] if path in current else None
            if cur != base:
                conflicts.append({"path": path, "base_version": base, "current_version": cur})
        if conflicts:
            raise Conflict("Файл изменился после того, как была получена его версия: "
                           + ", ".join(str(c["path"]) for c in conflicts), code=conflict_code,
                           details={"conflicts": conflicts, "path": conflicts[0]["path"],
                                    "current_version": conflicts[0]["current_version"],
                                    "revision": revision})
    effective: list[tuple[str, str | None]] = []
    for path, content in wanted.items():
        row = current.get(path)
        if content is None:
            if row is not None:
                effective.append((path, None))
        elif row is None or row["content"] != content or (ai_lines and ai_lines.get(path)):
            effective.append((path, content))
    new_files = sum(1 for p, c in effective if c is not None and p not in current)
    if new_files:
        count = conn.execute("SELECT COUNT(*) FROM project_files WHERE project_id=?", (pid,)).fetchone()[0]
        limit = get_settings().max_import_files
        if count + new_files > limit:
            raise ValidationFailed(f"Превышено число файлов в проекте ({limit})", code="too_many_files",
                                   details={"limit": limit})
    if not effective and not allow_empty:
        return revision
    new_rev = revision + 1
    at = now_iso()
    log: list[dict[str, Any]] = []
    for path, content in effective:
        row = current.get(path)
        if content is None:
            conn.execute("DELETE FROM project_files WHERE project_id=? AND path=?", (pid, path))
            conn.execute("DELETE FROM block_states WHERE project_id=? AND path=?", (pid, path))
            conn.execute("INSERT INTO file_snapshots(project_id, path, revision, content, version, size, source, at)"
                         " VALUES(?,?,?,?,?,?,?,?)", (pid, path, new_rev, None, None, 0, source, at))
            log.append({"path": path, "action": "deleted", "version": None})
            continue
        ver = file_version(content)
        size = len(content.encode("utf-8"))
        old_ai = ranges_to_lines(json.loads(row["ai_lines"])) if row is not None else set()
        kept = remap_lines(row["content"], content, old_ai) if row is not None else set()
        n_lines = len(content.splitlines())
        kept |= {ln for ln in (ai_lines or {}).get(path, set()) if 1 <= ln <= n_lines}
        conn.execute(
            "INSERT INTO project_files(project_id, path, content, version, size, language, updated_at, origin,"
            " ai_lines) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id, path) DO UPDATE SET content=excluded.content,"
            " version=excluded.version, size=excluded.size, language=excluded.language,"
            " updated_at=excluded.updated_at, origin=excluded.origin, ai_lines=excluded.ai_lines",
            (pid, path, content, ver, size, language_for(path), at, source, json.dumps(lines_to_ranges(kept))))
        conn.execute("INSERT INTO file_snapshots(project_id, path, revision, content, version, size, source, at)"
                     " VALUES(?,?,?,?,?,?,?,?)", (pid, path, new_rev, content, ver, size, source, at))
        log.append({"path": path, "action": "added" if row is None else "modified", "version": ver})
    if get_settings().is_cloud:
        from ..accounts.quotas import check_project_size

        total = conn.execute("SELECT COALESCE(SUM(size), 0) FROM project_files WHERE project_id=?",
                             (pid,)).fetchone()[0]
        check_project_size(int(total))
    _record_revision(conn, pid, new_rev, at, source, message, changeset_id, log)
    return new_rev


def _record_revision(conn: sqlite3.Connection, pid: str, rev: int, at: str, source: str, message: str,
                     changeset_id: str | None, log: list[dict[str, Any]]) -> None:
    conn.execute("INSERT INTO project_revisions(project_id, revision, at, source, message, changeset_id, changes)"
                 " VALUES(?,?,?,?,?,?,?)", (pid, rev, at, source, message, changeset_id, json.dumps(log)))
    conn.execute("UPDATE projects SET revision=?, updated_at=? WHERE id=?", (rev, at, pid))


# ------------------------------------------------------------------ граф (UPG)

def _load_graph(conn: sqlite3.Connection, pid: str) -> tuple[UPGGraph | None, int | None]:
    row = conn.execute("SELECT graph, analyzed_revision FROM project_graphs WHERE project_id=?",
                       (pid,)).fetchone()
    if row is None:
        return None, None
    return migrate_graph(json.loads(row["graph"])), row["analyzed_revision"]


def _store_graph(conn: sqlite3.Connection, pid: str, graph: UPGGraph, analyzed_revision: int | None) -> None:
    if graph.project_id != pid:
        raise ValidationFailed("Граф принадлежит другому проекту", code="foreign_graph",
                               details={"project_id": graph.project_id})
    conn.execute("INSERT INTO project_graphs(project_id, graph, analyzed_revision, updated_at) VALUES(?,?,?,?)"
                 " ON CONFLICT(project_id) DO UPDATE SET graph=excluded.graph,"
                 " analyzed_revision=excluded.analyzed_revision, updated_at=excluded.updated_at",
                 (pid, graph.model_dump_json(), analyzed_revision, now_iso()))


def get_graph(pid: str) -> UPGGraph | None:
    with reading() as conn:
        _project_row(conn, pid)
        return _load_graph(conn, pid)[0]


def get_graph_state(pid: str) -> tuple[UPGGraph | None, int | None]:
    """Граф и ревизия проекта, на которой выполнен статический анализ."""
    with reading() as conn:
        _project_row(conn, pid)
        return _load_graph(conn, pid)


def get_graph_json(pid: str) -> tuple[str, dict[str, str], int | None]:
    """UPG проекта как JSON-текст для ``GET graph`` без построения моделей Pydantic.

    Граф текущей схемы хранится в виде ``UPGGraph.model_dump_json()`` и отдаётся как есть: разбор в модели и
    повторная сериализация занимали основную часть времени ответа на больших проектах (OPE-005,
    docs/QA/PERFORMANCE.md). Граф прежней схемы проходит ``migrate_graph``. Возвращает (JSON графа,
    file_versions, analyzed_revision); для проекта без графа — пустой граф.
    """
    with reading() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT graph, analyzed_revision FROM project_graphs WHERE project_id=?",
                           (pid,)).fetchone()
    if row is None:
        empty = UPGGraph(project_id=pid)
        return empty.model_dump_json(), {}, None
    raw: str = row["graph"]
    data = json.loads(raw)
    if data.get("schema_version") != UPG_SCHEMA_VERSION:
        graph = migrate_graph(data)
        return graph.model_dump_json(), dict(graph.file_versions), row["analyzed_revision"]
    return raw, dict(data.get("file_versions") or {}), row["analyzed_revision"]


def stale_by_versions(pid: str, file_versions: dict[str, str]) -> dict[str, str]:
    """Как :func:`graph_stale`, но по одним ``file_versions`` графа."""
    return graph_stale(pid, UPGGraph(project_id=pid, file_versions=file_versions))


def save_graph(pid: str, graph: UPGGraph) -> None:
    with transaction() as conn:
        _project_row(conn, pid)
        _, analyzed = _load_graph(conn, pid)
        _store_graph(conn, pid, graph, analyzed)


def merge_static(graph: UPGGraph | None, contribution: UPGGraph) -> UPGGraph:
    """Заменяет все вклады статического анализа, сохраняя вклады других origin и решения ревью рёбер."""
    if graph is None:
        graph = UPGGraph(project_id=contribution.project_id)
    old_edges = {e.id: e for e in graph.edges}
    nodes = [n for n in graph.nodes if n.origin != Origin.STATIC_ANALYSIS]
    ids = {n.id for n in nodes}
    for n in contribution.nodes:
        if n.id not in ids:
            nodes.append(n)
            ids.add(n.id)
    edges = []
    eids: set[str] = set()
    for e in contribution.edges:
        prev = old_edges.get(e.id)
        if prev is not None and "review" in prev.attrs:
            e = e.model_copy(deep=True)
            e.attrs["review"] = prev.attrs["review"]
            if prev.attrs["review"] == "confirmed":
                e.confidence = Confidence.CONFIRMED
        if e.id not in eids:
            edges.append(e)
            eids.add(e.id)
    new_versions = contribution.file_versions
    for e in graph.edges:
        if e.origin != Origin.STATIC_ANALYSIS and e.id not in eids and e.source in ids and e.target in ids:
            if _stale_dynamic(e, new_versions):
                continue
            edges.append(e)
            eids.add(e.id)
    return UPGGraph(project_id=graph.project_id, file_versions=dict(contribution.file_versions),
                    nodes=nodes, edges=edges)


def _stale_dynamic(edge: UPGEdge, versions: dict[str, str]) -> bool:
    """Динамическая связь устарела, если файл её концов изменился после запуска (attrs.file_versions)."""
    recorded = edge.attrs.get("file_versions") if edge.dynamic else None
    if not isinstance(recorded, dict):
        return False
    return any(versions.get(path) != ver for path, ver in recorded.items())


def drop_orphans(graph: UPGGraph, existing_files: set[str]) -> UPGGraph:
    """Убирает нестатические узлы, привязанные к удалённым файлам (например, блоки удалённого файла),
    и связи с отсутствующими концами."""
    nodes = [n for n in graph.nodes
             if n.origin == Origin.STATIC_ANALYSIS or n.file is None or n.file in existing_files]
    ids = {n.id for n in nodes}
    edges = [e for e in graph.edges if e.source in ids and e.target in ids]
    if len(nodes) == len(graph.nodes) and len(edges) == len(graph.edges):
        return graph
    return UPGGraph(project_id=graph.project_id, generated_at=graph.generated_at,
                    file_versions=dict(graph.file_versions), nodes=nodes, edges=edges)


def merge_graph_contribution(pid: str, contribution: UPGGraph, origin: Origin) -> UPGGraph:
    """Вливает вклад подсистемы в граф проекта; вклады других origin сохраняются."""
    origin = Origin(origin)
    if contribution.project_id != pid:
        raise ValidationFailed("Вклад в граф принадлежит другому проекту", code="foreign_graph",
                               details={"project_id": contribution.project_id})
    with transaction() as conn:
        _project_row(conn, pid)
        graph, analyzed = _load_graph(conn, pid)
        if origin == Origin.STATIC_ANALYSIS:
            merged = merge_static(graph, contribution)
        else:
            merged = merge_contribution(graph or UPGGraph(project_id=pid), contribution, origin)
        _store_graph(conn, pid, merged, analyzed)
        return merged


def analysis_files(pid: str) -> tuple[dict[str, str], int]:
    """Файлы, подлежащие анализу по настройкам проекта, и ревизия, которой они соответствуют."""
    with reading() as conn:
        row = _project_row(conn, pid)
        settings = normalize_settings(json.loads(row["settings"]))
        inc, exc = settings["analysis"]["include"], settings["analysis"]["exclude"]
        files = {r["path"]: r["content"] for r in conn.execute(
            "SELECT path, content FROM project_files WHERE project_id=? ORDER BY path", (pid,))
            if r["path"].endswith(".py") and path_matches(r["path"], inc, exc)}
        return files, int(row["revision"])


# Результат analyze_project — чистая функция (файлы, project_id). Последние результаты хранятся в памяти
# процесса, чтобы повторный анализ неизменённого проекта (например, при каждом открытии Code Studio) не
# повторял разбор: на проекте ≈ 50 тыс. строк это ≈ 3 с из ≈ 4 с ответа (docs/QA/PERFORMANCE.md).
# Хранится JSON-текст, а не модели: миллионы живых объектов Pydantic замедляли сборщик мусора и все
# остальные операции процесса (замер в docs/QA/PERFORMANCE.md, «Кэш анализа»).
_ANALYSIS_CACHE_SIZE = 2
_analysis_cache: OrderedDict[tuple[str, str], str] = OrderedDict()
_analysis_cache_lock = threading.Lock()


def _analysis_key(pid: str, files: dict[str, str]) -> tuple[str, str]:
    h = hashlib.sha256()
    for path in sorted(files):
        h.update(path.encode("utf-8") + b"\0" + files[path].encode("utf-8") + b"\0")
    return pid, h.hexdigest()


def cached_analysis(pid: str, files: dict[str, str]) -> Any:
    """``analyze_project(files, pid)`` с памятью последних результатов (каждый вызов — новый объект)."""
    from ..core.analyzer import AnalysisResult, analyze_project

    key = _analysis_key(pid, files)
    with _analysis_cache_lock:
        hit = _analysis_cache.get(key)
        if hit is not None:
            _analysis_cache.move_to_end(key)
    if hit is not None:
        return AnalysisResult.model_validate_json(hit)
    result = analyze_project(files, pid)
    dumped = result.model_dump_json()
    with _analysis_cache_lock:
        _analysis_cache[key] = dumped
        while len(_analysis_cache) > _ANALYSIS_CACHE_SIZE:
            _analysis_cache.popitem(last=False)
    return result


def clear_analysis_cache() -> None:
    with _analysis_cache_lock:
        _analysis_cache.clear()


def analyze_and_store(pid: str) -> Any:
    """Анализирует все .py проекта и сохраняет UPG (вклады других origin сохраняются)."""
    files, revision = analysis_files(pid)
    result = cached_analysis(pid, files)
    with transaction() as conn:
        _project_row(conn, pid)
        graph, _ = _load_graph(conn, pid)
        existing = {r["path"] for r in conn.execute("SELECT path FROM project_files WHERE project_id=?", (pid,))}
        merged = drop_orphans(merge_static(graph, result.graph), existing)
        _store_graph(conn, pid, merged, revision)
    result.graph = merged
    return result


def graph_stale(pid: str, graph: UPGGraph) -> dict[str, str]:
    files, _ = analysis_files(pid)
    return stale_files(graph, {p: file_version(c) for p, c in files.items()})


def review_edge(pid: str, edge_id: str, decision: str) -> dict[str, Any]:
    if decision not in ("confirm", "reject"):
        raise ValidationFailed("Решение должно быть confirm или reject", code="invalid_decision")
    with transaction() as conn:
        _project_row(conn, pid)
        graph, analyzed = _load_graph(conn, pid)
        edge = next((e for e in graph.edges if e.id == edge_id), None) if graph else None
        if graph is None or edge is None:
            raise NotFound("Связь не найдена в графе проекта", code="edge_not_found", details={"edge_id": edge_id})
        if decision == "confirm":
            edge.confidence = Confidence.CONFIRMED
            edge.attrs["review"] = "confirmed"
        else:
            edge.attrs["review"] = "rejected"
        edge.attrs["reviewed_at"] = now_iso()
        _store_graph(conn, pid, graph, analyzed)
        return edge.model_dump(mode="json")


# ------------------------------------------------------------------ проекты: CRUD

_TRANSLIT = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
                     ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r",
                      "s", "t", "u", "f", "h", "ts", "ch", "sh", "sch", "", "y", "", "e", "yu", "ya"], strict=True))


def slugify(name: str) -> str:
    text = "".join(_TRANSLIT.get(ch, ch) for ch in name.lower())
    slug = re.sub(r"[^a-z0-9_]+", "-", text).strip("-_")[:48]
    return slug or "project"


def _unique_id(conn: sqlite3.Connection, base: str) -> str:
    base = base[:56] or "project"
    if not PROJECT_ID_RE.match(base):
        base = "p-" + base
    candidate, n = base, 2
    while conn.execute("SELECT 1 FROM projects WHERE id=?", (candidate,)).fetchone():
        candidate = f"{base}-{n}"
        n += 1
    return candidate


def _validate_name(name: Any) -> str:
    if not isinstance(name, str) or not name.strip():
        raise ValidationFailed("Название проекта не может быть пустым", code="invalid_name")
    name = name.strip()
    if len(name) > 120 or _CTRL_RE.search(name):
        raise ValidationFailed("Название проекта слишком длинное или содержит управляющие символы",
                               code="invalid_name")
    return name


def insert_project(conn: sqlite3.Connection, *, name: str, files: dict[str, str], template: str | None,
                   description: str = "", version: str = "0.1.0", settings: dict[str, Any] | None = None,
                   demo: bool = False, project_id: str | None = None, base_id: str | None = None,
                   source: str = "template", message: str = "Проект создан",
                   initial_revision: bool = True) -> str:
    """Создаёт проект с первой ревизией (в открытой транзакции).

    ``initial_revision=False`` — только запись проекта (ревизия 0, без файлов): используется импортом
    архива, который переносит собственный журнал ревизий и снимки (storage/archive.py)."""
    from ..accounts.context import current_user_id

    name = _validate_name(name)
    owner = current_user_id()
    if get_settings().is_cloud:
        from ..accounts.quotas import check_project_count

        check_project_count(conn.execute("SELECT COUNT(*) FROM projects WHERE owner_id=?", (owner,)).fetchone()[0])
    if project_id is not None:
        if not PROJECT_ID_RE.match(project_id):
            raise ValidationFailed("Недопустимый идентификатор проекта", code="invalid_project_id")
        if conn.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
            raise Conflict("Проект с таким идентификатором уже существует", code="project_exists",
                           details={"project_id": project_id})
        pid = project_id
    else:
        pid = _unique_id(conn, base_id or slugify(name))
    at = now_iso()
    conn.execute("INSERT INTO projects(id, name, description, version, template, created_at, updated_at, opened_at,"
                 " revision, demo, settings, owner_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                 (pid, name, (description or "")[:2000], (version or "0.1.0")[:40], template, at, at, None, 0,
                  int(demo), json.dumps(normalize_settings(settings)), owner))
    if initial_revision:
        apply_changes(conn, pid, sorted(files.items()), source=source, message=message, allow_empty=True)
    return pid


def create_project(name: str, template_id: str | None = None, description: str | None = None,
                   project_id: str | None = None) -> dict[str, Any]:
    from .templates import get_template

    tpl = get_template(template_id or "empty_python")
    with transaction() as conn:
        pid = insert_project(conn, name=name, files=dict(tpl["files"]), template=tpl["id"],
                             description=description if description is not None else tpl["description"],
                             settings=tpl.get("settings"), demo=bool(tpl.get("demo")), project_id=project_id,
                             base_id=tpl.get("slug") or None,
                             message=f"Проект создан из шаблона «{tpl['name']}»")
    _try_analyze(pid)
    apply_template_extras(pid, tpl)
    return get_project(pid)


def apply_template_extras(pid: str, tpl: dict[str, Any]) -> list[str]:
    """Загружает в Agent Studio workflows шаблона (``.blockcode/workflows/*.json``) и модель App Builder
    (``app_sample``). Возвращает список проблем; ошибка дополнения не отменяет создание проекта."""
    import logging

    from .templates import WORKFLOWS_DIR

    problems: list[str] = []
    wf_files = {p: c for p, c in tpl["files"].items() if p.startswith(WORKFLOWS_DIR) and p.endswith(".json")}
    if wf_files:
        try:
            from ..workflows import store as wf_store
            from ..workflows.model import Workflow
            from ..workflows.upg_contrib import publish_contribution as publish_wf

            for _path, content in sorted(wf_files.items()):
                wf_store.save_workflow(pid, Workflow.model_validate_json(content))
            publish_wf(pid)
        except Exception as exc:  # noqa: BLE001 — шаблон создаётся и без workflows, проблема записывается в лог
            problems.append(f"workflows: {exc}")
    if tpl.get("app_sample"):
        try:
            from ..appbuilder import store as app_store
            from ..appbuilder.samples import sample_app
            from ..appbuilder.upg_contrib import publish_contribution as publish_app

            model = app_store.save_model(pid, sample_app(str(tpl["app_sample"])))
            publish_app(pid, model)
        except Exception as exc:  # noqa: BLE001
            problems.append(f"app_model: {exc}")
    for problem in problems:
        logging.getLogger(__name__).warning("Шаблон %s, проект %s: %s", tpl.get("id"), pid, problem)
    return problems


def _try_analyze(pid: str) -> None:
    try:
        analyze_and_store(pid)
    except Exception:  # noqa: BLE001 — анализ при создании необязателен, граф будет помечен как устаревший
        pass


def list_projects(query: str | None = None, sort: str = "updated") -> list[dict[str, Any]]:
    if sort not in ("updated", "name", "created", "opened"):
        raise ValidationFailed("Недопустимый порядок сортировки", code="invalid_sort", details={"sort": sort})
    from ..accounts.context import current_user_id

    owner = current_user_id()
    with reading() as conn:
        rows = conn.execute("SELECT p.*, (SELECT COUNT(*) FROM project_files f WHERE f.project_id=p.id) AS fc"
                            " FROM projects p WHERE p.owner_id=?", (owner,)).fetchall()
    items = [_summary(r, r["fc"]) for r in rows]
    if query:
        q = query.strip().casefold()
        items = [p for p in items if q in p["name"].casefold() or q in p["description"].casefold()
                 or q in p["id"]]
    if sort == "name":
        items.sort(key=lambda p: (p["name"].casefold(), p["id"]))
    elif sort == "created":
        items.sort(key=lambda p: p["created_at"], reverse=True)
    elif sort == "opened":
        items.sort(key=lambda p: (p["opened_at"] is not None, p["opened_at"] or "", p["updated_at"]), reverse=True)
    else:
        items.sort(key=lambda p: p["updated_at"], reverse=True)
    return items


def update_project(pid: str, *, name: str | None = None, description: str | None = None,
                   version: str | None = None, settings: dict[str, Any] | None = None,
                   base_revision: int | None = None) -> dict[str, Any]:
    with transaction() as conn:
        row = _project_row(conn, pid)
        if base_revision is not None and int(row["revision"]) != base_revision:
            raise Conflict("Проект изменился после получения ревизии", code="revision_conflict",
                           details={"current_revision": row["revision"], "base_revision": base_revision})
        updates: dict[str, Any] = {}
        changed: list[str] = []
        if name is not None:
            updates["name"] = _validate_name(name)
        if description is not None:
            updates["description"] = description[:2000]
        if version is not None:
            if not version.strip() or len(version) > 40:
                raise ValidationFailed("Недопустимая версия проекта", code="invalid_version")
            updates["version"] = version.strip()
        if settings is not None:
            current = json.loads(row["settings"])
            updates["settings"] = json.dumps(normalize_settings(deep_merge(current, settings), strict=True))
        for key, value in updates.items():
            if row[key] != value:
                changed.append(key)
        if changed:
            sets = ", ".join(f"{k}=?" for k in changed)
            conn.execute(f"UPDATE projects SET {sets} WHERE id=?", [updates[k] for k in changed] + [pid])
            rev = int(row["revision"]) + 1
            _record_revision(conn, pid, rev, now_iso(), "project",
                             "Изменены свойства проекта: " + ", ".join(changed), None, [])
        return _project_dict(conn, pid)


def open_project(pid: str) -> dict[str, Any]:
    with transaction() as conn:
        _project_row(conn, pid)
        conn.execute("UPDATE projects SET opened_at=? WHERE id=?", (now_iso(), pid))
        return _project_dict(conn, pid)


def duplicate_project(pid: str, name: str) -> dict[str, Any]:
    with transaction() as conn:
        row = _project_row(conn, pid)
        files = {r["path"]: r["content"] for r in conn.execute(
            "SELECT path, content FROM project_files WHERE project_id=?", (pid,))}
        new_id = insert_project(conn, name=name, files=files, template=row["template"],
                                description=row["description"], version=row["version"],
                                settings=json.loads(row["settings"]), demo=False, source="duplicate",
                                message=f"Копия проекта {pid}")
        for b in conn.execute("SELECT * FROM block_states WHERE project_id=?", (pid,)).fetchall():
            conn.execute("INSERT INTO block_states(project_id, path, workspace, workspace_version, code_version,"
                         " generated_hash, source_map, last_source, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                         (new_id, b["path"], b["workspace"], b["workspace_version"], b["code_version"],
                          b["generated_hash"], b["source_map"], b["last_source"], now_iso()))
    _try_analyze(new_id)
    return get_project(new_id)


def delete_project(pid: str, confirm: str | None) -> dict[str, Any]:
    validate_project_id(pid)
    if confirm != pid:
        raise ValidationFailed("Для удаления передайте confirm=<идентификатор проекта>",
                               code="confirmation_required", details={"project_id": pid})
    with transaction() as conn:
        _project_row(conn, pid)
        # Данные других подсистем с project_id удаляются вместе с проектом (несколько проходов —
        # на случай внешних ключей между их таблицами).
        tables = [t for t in sorted(table_names(conn))
                  if t != "projects" and "project_id" in table_columns(conn, t)]
        for _ in range(4):
            pending = []
            for t in tables:
                try:
                    conn.execute(f'DELETE FROM "{t}" WHERE project_id=?', (pid,))
                except sqlite3.IntegrityError:
                    pending.append(t)
            tables = pending
            if not tables:
                break
        conn.execute("DELETE FROM projects WHERE id=?", (pid,))
    return {"deleted": True}


# ------------------------------------------------------------------ файлы

def list_files(pid: str) -> list[dict[str, Any]]:
    with reading() as conn:
        _project_row(conn, pid)
        return [_file_meta(r) for r in conn.execute(
            "SELECT * FROM project_files WHERE project_id=? ORDER BY path", (pid,))]


def file_meta(pid: str, path: str) -> dict[str, Any]:
    with reading() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT * FROM project_files WHERE project_id=? AND path=?", (pid, path)).fetchone()
    if row is None:
        raise NotFound(f"Файл не найден: {path}", code="file_not_found", details={"path": path})
    return _file_meta(row)


def save_file(pid: str, path: str, content: str, *, base_version: str | None = None,
              check_base: bool = False, source: str = "code") -> dict[str, Any]:
    """Сохраняет один файл; при check_base сверяет base_version (None — файл должен отсутствовать)."""
    validate_path(path)
    if source not in FILE_SOURCES:
        raise ValidationFailed("Недопустимый источник изменения", code="invalid_source", details={"source": source})
    with transaction() as conn:
        apply_changes(conn, pid, [(path, content)], source=source, message=f"Сохранён файл {path}",
                      base_versions={path: base_version} if check_base else None,
                      conflict_code="version_conflict")
    return file_meta(pid, path)


def rename_file(pid: str, path: str, new_path: str) -> dict[str, Any]:
    validate_path(path)
    validate_path(new_path)
    if path == new_path:
        return file_meta(pid, path)
    with transaction() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT * FROM project_files WHERE project_id=? AND path=?", (pid, path)).fetchone()
        if row is None:
            raise NotFound(f"Файл не найден: {path}", code="file_not_found", details={"path": path})
        if conn.execute("SELECT 1 FROM project_files WHERE project_id=? AND path=?", (pid, new_path)).fetchone():
            raise Conflict(f"Файл уже существует: {new_path}", code="file_exists", details={"path": new_path})
        block = conn.execute("SELECT * FROM block_states WHERE project_id=? AND path=?", (pid, path)).fetchone()
        apply_changes(conn, pid, [(path, None), (new_path, row["content"])], source="code",
                      message=f"Переименование {path} → {new_path}",
                      ai_lines={new_path: ranges_to_lines(json.loads(row["ai_lines"]))})
        if block is not None:
            conn.execute("INSERT INTO block_states(project_id, path, workspace, workspace_version, code_version,"
                         " generated_hash, source_map, last_source, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                         (pid, new_path, block["workspace"], block["workspace_version"], block["code_version"],
                          block["generated_hash"], block["source_map"], block["last_source"], now_iso()))
    return file_meta(pid, new_path)


def delete_file(pid: str, path: str) -> dict[str, Any]:
    validate_path(path)
    with transaction() as conn:
        _project_row(conn, pid)
        if not conn.execute("SELECT 1 FROM project_files WHERE project_id=? AND path=?", (pid, path)).fetchone():
            raise NotFound(f"Файл не найден: {path}", code="file_not_found", details={"path": path})
        apply_changes(conn, pid, [(path, None)], source="code", message=f"Удалён файл {path}")
    return {"deleted": True}


def file_history(pid: str, path: str) -> list[dict[str, Any]]:
    validate_path(path)
    with reading() as conn:
        _project_row(conn, pid)
        rows = conn.execute("SELECT id, path, version, at, source, size, revision FROM file_snapshots"
                            " WHERE project_id=? AND path=? AND content IS NOT NULL ORDER BY id DESC",
                            (pid, path)).fetchall()
    return [dict(r) for r in rows]


def get_snapshot(pid: str, snapshot_id: int) -> dict[str, Any]:
    with reading() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT path, content, version, at, source, revision FROM file_snapshots"
                           " WHERE project_id=? AND id=? AND content IS NOT NULL", (pid, snapshot_id)).fetchone()
    if row is None:
        raise NotFound("Снимок не найден", code="snapshot_not_found", details={"snapshot_id": snapshot_id})
    return dict(row)


def find_content_by_version(pid: str, path: str, version: str) -> str | None:
    """Содержимое файла указанной версии из истории снимков (или None)."""
    with reading() as conn:
        row = conn.execute("SELECT content FROM file_snapshots WHERE project_id=? AND path=? AND version=?"
                           " AND content IS NOT NULL ORDER BY id DESC LIMIT 1", (pid, path, version)).fetchone()
    return row["content"] if row else None


# ------------------------------------------------------------------ ревизии

def list_revisions(pid: str) -> list[dict[str, Any]]:
    with reading() as conn:
        _project_row(conn, pid)
        rows = conn.execute("SELECT * FROM project_revisions WHERE project_id=? ORDER BY revision DESC",
                            (pid,)).fetchall()
    out = []
    for r in rows:
        changes = json.loads(r["changes"])
        out.append({"revision": r["revision"], "at": r["at"], "source": r["source"], "message": r["message"],
                    "changeset_id": r["changeset_id"], "files": [c["path"] for c in changes],
                    "changes": changes})
    return out


def files_at_revision(conn: sqlite3.Connection, pid: str, revision: int) -> dict[str, str]:
    rows = conn.execute(
        "SELECT s.path, s.content FROM file_snapshots s WHERE s.project_id=? AND s.id = ("
        " SELECT s2.id FROM file_snapshots s2 WHERE s2.project_id=s.project_id AND s2.path=s.path"
        " AND s2.revision<=? ORDER BY s2.revision DESC, s2.id DESC LIMIT 1)", (pid, revision)).fetchall()
    return {r["path"]: r["content"] for r in rows if r["content"] is not None}


def restore_revision(pid: str, revision: int) -> dict[str, Any]:
    """Восстанавливает файлы проекта на состояние ревизии — как новую ревизию."""
    with transaction() as conn:
        row = _project_row(conn, pid)
        if not isinstance(revision, int) or revision < 1 or revision > int(row["revision"]):
            raise ValidationFailed("Ревизия не найдена", code="invalid_revision",
                                   details={"revision": revision, "current_revision": row["revision"]})
        if not conn.execute("SELECT 1 FROM project_revisions WHERE project_id=? AND revision=?",
                            (pid, revision)).fetchone():
            raise NotFound("Ревизия отсутствует в журнале", code="revision_not_found",
                           details={"revision": revision})
        target = files_at_revision(conn, pid, revision)
        current = {r["path"]: r["content"] for r in conn.execute(
            "SELECT path, content FROM project_files WHERE project_id=?", (pid,))}
        changes: list[tuple[str, str | None]] = [(p, c) for p, c in target.items() if current.get(p) != c]
        changes += [(p, None) for p in current if p not in target]
        apply_changes(conn, pid, sorted(changes, key=lambda x: x[0]), source="restore",
                      message=f"Восстановление ревизии {revision}", allow_empty=True)
        return _project_dict(conn, pid)


# ------------------------------------------------------------------ блоки

def _block_dict(path: str, row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        return {"path": path, "workspace": None, "workspace_version": 0, "code_version": None,
                "generated_hash": None, "source_map": [], "last_source": None}
    return {"path": path, "workspace": json.loads(row["workspace"]) if row["workspace"] else None,
            "workspace_version": row["workspace_version"], "code_version": row["code_version"],
            "generated_hash": row["generated_hash"], "source_map": json.loads(row["source_map"]),
            "last_source": row["last_source"]}


def get_block_state(pid: str, path: str) -> dict[str, Any]:
    validate_path(path)
    with reading() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT * FROM block_states WHERE project_id=? AND path=?", (pid, path)).fetchone()
    return _block_dict(path, row)


def put_block_state(pid: str, path: str, state: dict[str, Any]) -> dict[str, Any]:
    """Сохраняет BlockState. ``workspace_version`` в теле — версия, от которой выполнено изменение;
    при несовпадении с сохранённой — 409 ``workspace_conflict``. Возвращает состояние с версией +1."""
    validate_path(path)
    last_source = state.get("last_source")
    if last_source not in (None, "blocks", "code"):
        raise ValidationFailed("last_source должен быть blocks, code или null", code="invalid_block_state")
    workspace = state.get("workspace")
    encoded = json.dumps(workspace) if workspace is not None else None
    if encoded is not None and len(encoded) > get_settings().max_file_bytes * 2:
        raise ValidationFailed("Слишком большое рабочее пространство блоков", code="workspace_too_large")
    with transaction() as conn:
        _project_row(conn, pid)
        row = conn.execute("SELECT workspace_version FROM block_states WHERE project_id=? AND path=?",
                           (pid, path)).fetchone()
        stored = row["workspace_version"] if row else 0
        if int(state.get("workspace_version", 0)) != stored:
            raise Conflict("Рабочее пространство блоков изменилось", code="workspace_conflict",
                           details={"current_workspace_version": stored})
        conn.execute("INSERT INTO block_states(project_id, path, workspace, workspace_version, code_version,"
                     " generated_hash, source_map, last_source, updated_at) VALUES(?,?,?,?,?,?,?,?,?)"
                     " ON CONFLICT(project_id, path) DO UPDATE SET workspace=excluded.workspace,"
                     " workspace_version=excluded.workspace_version, code_version=excluded.code_version,"
                     " generated_hash=excluded.generated_hash, source_map=excluded.source_map,"
                     " last_source=excluded.last_source, updated_at=excluded.updated_at",
                     (pid, path, encoded, stored + 1, state.get("code_version"), state.get("generated_hash"),
                      json.dumps(state.get("source_map") or []), last_source, now_iso()))
        new = conn.execute("SELECT * FROM block_states WHERE project_id=? AND path=?", (pid, path)).fetchone()
    return _block_dict(path, new)


def all_block_states(pid: str) -> list[dict[str, Any]]:
    with reading() as conn:
        _project_row(conn, pid)
        rows = conn.execute("SELECT * FROM block_states WHERE project_id=? ORDER BY path", (pid,)).fetchall()
    return [_block_dict(r["path"], r) for r in rows]


# ------------------------------------------------------------------ целостность

def integrity(pid: str) -> dict[str, Any]:
    """Проверка: версии = хеши содержимого, размеры, журнал ревизий, ссылки графа на существующие файлы."""
    problems: list[dict[str, Any]] = []
    with reading() as conn:
        row = _project_row(conn, pid)
        files = conn.execute("SELECT * FROM project_files WHERE project_id=?", (pid,)).fetchall()
        graph_row = conn.execute("SELECT graph FROM project_graphs WHERE project_id=?", (pid,)).fetchone()
        has_rev = conn.execute("SELECT 1 FROM project_revisions WHERE project_id=? AND revision=?",
                               (pid, row["revision"])).fetchone()
        blocks = [r["path"] for r in conn.execute("SELECT path FROM block_states WHERE project_id=?", (pid,))]
    paths = set()
    for f in files:
        paths.add(f["path"])
        if path_problem(f["path"]):
            problems.append({"level": "error", "code": "invalid_path", "path": f["path"],
                             "message": "Недопустимый путь файла"})
        if file_version(f["content"]) != f["version"]:
            problems.append({"level": "error", "code": "version_mismatch", "path": f["path"],
                             "message": "Версия файла не совпадает с хешем содержимого"})
        if len(f["content"].encode("utf-8")) != f["size"]:
            problems.append({"level": "error", "code": "size_mismatch", "path": f["path"],
                             "message": "Размер файла не совпадает с содержимым"})
    if row["revision"] and not has_rev:
        problems.append({"level": "error", "code": "revision_missing",
                         "message": "Текущая ревизия отсутствует в журнале"})
    for p in blocks:
        if p not in paths:
            problems.append({"level": "warning", "code": "orphan_blocks", "path": p,
                             "message": "Состояние блоков для отсутствующего файла"})
    if graph_row is not None:
        try:
            graph = migrate_graph(json.loads(graph_row["graph"]))
        except (ValueError, ValidationError) as exc:
            problems.append({"level": "error", "code": "graph_invalid", "message": f"Граф повреждён: {exc}"})
        else:
            for p in graph.file_versions:
                if p not in paths:
                    problems.append({"level": "warning", "code": "graph_file_missing", "path": p,
                                     "message": "Граф ссылается на отсутствующий файл (нужен повторный анализ)"})
            for n in graph.nodes:
                if n.file and n.file not in paths and n.file not in graph.file_versions:
                    problems.append({"level": "warning", "code": "graph_node_file_missing", "path": n.file,
                                     "message": f"Узел {n.id} ссылается на отсутствующий файл"})
            ids = {n.id for n in graph.nodes}
            for e in graph.edges:
                if e.source not in ids or e.target not in ids:
                    problems.append({"level": "error", "code": "graph_dangling_edge",
                                     "message": f"Связь {e.id} ссылается на отсутствующий узел"})
    return {"ok": not any(p["level"] == "error" for p in problems), "problems": problems,
            "checked_files": len(files)}
