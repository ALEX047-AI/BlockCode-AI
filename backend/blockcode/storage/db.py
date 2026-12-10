"""SQLite-хранилище (ADR-002). Каждая подсистема регистрирует свою схему через register_schema().

Схемы применяются идемпотентно (CREATE TABLE IF NOT EXISTS); версия схемы хранится в
таблице schema_meta. Связанные изменения выполняются в транзакции через ``transaction()``.
"""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from ..config import get_settings

DB_SCHEMA_VERSION = 1
_SCHEMAS: dict[str, str] = {}
_lock = threading.RLock()
_conns: dict[str, sqlite3.Connection] = {}


def register_schema(name: str, ddl: str) -> None:
    """Регистрирует DDL подсистемы (вызывается на уровне модуля)."""
    _SCHEMAS[name] = ddl


def db_path() -> Path:
    return get_settings().data_dir / "blockcode.db"


def _connect(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("CREATE TABLE IF NOT EXISTS schema_meta (name TEXT PRIMARY KEY, version INTEGER NOT NULL)")
    return conn


def get_conn() -> sqlite3.Connection:
    path = db_path()
    key = str(path)
    with _lock:
        conn = _conns.get(key)
        if conn is None:
            conn = _connect(path)
            _conns[key] = conn
        for name, ddl in _SCHEMAS.items():
            row = conn.execute("SELECT version FROM schema_meta WHERE name=?", (name,)).fetchone()
            if row is None:
                conn.executescript(ddl)
                conn.execute("INSERT OR REPLACE INTO schema_meta(name, version) VALUES(?, ?)",
                             (name, DB_SCHEMA_VERSION))
        return conn


@contextmanager
def transaction() -> Iterator[sqlite3.Connection]:
    """Атомарная транзакция: при исключении все изменения откатываются."""
    conn = get_conn()
    with _lock:
        conn.execute("BEGIN IMMEDIATE")
        try:
            yield conn
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        else:
            conn.execute("COMMIT")


@contextmanager
def reading() -> Iterator[sqlite3.Connection]:
    """Согласованное чтение: соединение общее для потоков, поэтому чтение выполняется под той же
    блокировкой, что и транзакции (чтение не увидит незафиксированные изменения другого потока)."""
    conn = get_conn()
    with _lock:
        yield conn


def table_names(conn: sqlite3.Connection) -> set[str]:
    """Имена существующих таблиц (подсистемы могут быть ещё не инициализированы)."""
    return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    """Имена столбцов таблицы (пустое множество, если таблицы нет)."""
    if table not in table_names(conn):
        return set()
    return {r[1] for r in conn.execute(f'PRAGMA table_info("{table}")')}


def reset_connections() -> None:
    """Закрывает соединения (тесты меняют каталог данных)."""
    with _lock:
        for conn in _conns.values():
            try:
                conn.close()
            except sqlite3.Error:
                pass
        _conns.clear()
