"""Хранилище учётных записей: пользователи, сессии, попытки входа, токены сброса пароля.

Таблицы регистрируются через ``register_schema`` (ADR-008). Токены сессий и сброса хранятся
только в виде SHA-256 (сами токены — 256 бит из ``secrets``, перебор хеша бессмысленен).
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from ..storage.db import reading, register_schema, transaction

register_schema("accounts", """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    password_changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    csrf_hash TEXT NOT NULL,
    created_at REAL NOT NULL,
    last_seen_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    absolute_expires_at REAL NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    revoked_at REAL
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
CREATE TABLE IF NOT EXISTS auth_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts ON auth_attempts(scope, key, at);
CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    used_at REAL,
    created_by TEXT NOT NULL
);
""")


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


@dataclass
class User:
    id: str
    email: str
    name: str
    password_hash: str
    created_at: str
    updated_at: str
    password_changed_at: str

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "email": self.email, "name": self.name, "created_at": self.created_at,
                "password_changed_at": self.password_changed_at}


@dataclass
class Session:
    id: str
    user_id: str
    csrf_hash: str
    created_at: float
    last_seen_at: float
    expires_at: float
    absolute_expires_at: float
    user_agent: str
    ip: str
    revoked_at: float | None


def _user(row: sqlite3.Row | None) -> User | None:
    if row is None:
        return None
    return User(id=row["id"], email=row["email"], name=row["name"], password_hash=row["password_hash"],
                created_at=row["created_at"], updated_at=row["updated_at"],
                password_changed_at=row["password_changed_at"])


def _session(row: sqlite3.Row | None) -> Session | None:
    if row is None:
        return None
    return Session(id=row["id"], user_id=row["user_id"], csrf_hash=row["csrf_hash"], created_at=row["created_at"],
                   last_seen_at=row["last_seen_at"], expires_at=row["expires_at"],
                   absolute_expires_at=row["absolute_expires_at"], user_agent=row["user_agent"], ip=row["ip"],
                   revoked_at=row["revoked_at"])


# ------------------------------------------------------------------ пользователи

def get_user(user_id: str) -> User | None:
    with reading() as conn:
        return _user(conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone())


def find_user_by_email(email: str) -> User | None:
    with reading() as conn:
        return _user(conn.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone())


def insert_user(conn: sqlite3.Connection, *, email: str, name: str, password_hash: str) -> User:
    uid = "usr_" + secrets.token_hex(8)
    at = now_iso()
    conn.execute("INSERT INTO users(id, email, name, password_hash, created_at, updated_at, password_changed_at)"
                 " VALUES(?,?,?,?,?,?,?)", (uid, email, name, password_hash, at, at, at))
    return User(id=uid, email=email, name=name, password_hash=password_hash, created_at=at, updated_at=at,
                password_changed_at=at)


def list_users() -> list[User]:
    with reading() as conn:
        return [u for u in (_user(r) for r in conn.execute("SELECT * FROM users ORDER BY created_at")) if u]


# ------------------------------------------------------------------ сессии

def insert_session(conn: sqlite3.Connection, *, user_id: str, idle_s: float, absolute_s: float, user_agent: str,
                   ip: str) -> tuple[Session, str, str]:
    """Новая сессия. Возвращает (сессия, токен сессии, CSRF-токен); токены в БД не хранятся."""
    token, csrf = new_token(), new_token()
    now = time.time()
    absolute = now + absolute_s
    sess = Session(id="ses_" + secrets.token_hex(8), user_id=user_id, csrf_hash=token_hash(csrf), created_at=now,
                   last_seen_at=now, expires_at=min(now + idle_s, absolute), absolute_expires_at=absolute,
                   user_agent=user_agent[:200], ip=ip[:64], revoked_at=None)
    conn.execute("INSERT INTO user_sessions(id, user_id, token_hash, csrf_hash, created_at, last_seen_at, expires_at,"
                 " absolute_expires_at, user_agent, ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
                 (sess.id, user_id, token_hash(token), sess.csrf_hash, now, now, sess.expires_at, absolute,
                  sess.user_agent, sess.ip))
    return sess, token, csrf


def session_by_token(token: str) -> Session | None:
    with reading() as conn:
        return _session(conn.execute("SELECT * FROM user_sessions WHERE token_hash=?", (token_hash(token),))
                        .fetchone())


def touch_session(session_id: str, *, now: float, idle_s: float) -> None:
    """Скользящее продление: новый срок бездействия, но не позже абсолютного срока."""
    with transaction() as conn:
        conn.execute("UPDATE user_sessions SET last_seen_at=?, expires_at=MIN(?, absolute_expires_at)"
                     " WHERE id=? AND revoked_at IS NULL", (now, now + idle_s, session_id))


def list_sessions(user_id: str) -> list[Session]:
    now = time.time()
    with reading() as conn:
        rows = conn.execute("SELECT * FROM user_sessions WHERE user_id=? AND revoked_at IS NULL AND expires_at>?"
                            " ORDER BY last_seen_at DESC", (user_id, now)).fetchall()
    return [s for s in (_session(r) for r in rows) if s]


def revoke_session(conn: sqlite3.Connection, user_id: str, session_id: str) -> bool:
    cur = conn.execute("UPDATE user_sessions SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL",
                       (time.time(), session_id, user_id))
    return cur.rowcount > 0


def revoke_all_sessions(conn: sqlite3.Connection, user_id: str, *, except_id: str | None = None) -> int:
    cur = conn.execute("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL AND id IS NOT ?",
                       (time.time(), user_id, except_id))
    return cur.rowcount


def purge_expired_sessions(conn: sqlite3.Connection, *, older_than_s: float = 30 * 86400) -> None:
    """Удаляет давно истёкшие и отозванные сессии (журнал не нужен дольше месяца)."""
    edge = time.time() - older_than_s
    conn.execute("DELETE FROM user_sessions WHERE expires_at<? OR (revoked_at IS NOT NULL AND revoked_at<?)",
                 (edge, edge))


# ------------------------------------------------------------------ попытки (ограничение частоты)

def count_attempts(scope: str, key: str, window_s: float) -> int:
    with reading() as conn:
        row = conn.execute("SELECT COUNT(*) FROM auth_attempts WHERE scope=? AND key=? AND at>?",
                           (scope, key, time.time() - window_s)).fetchone()
    return int(row[0])


def oldest_attempt(scope: str, key: str, window_s: float) -> float | None:
    with reading() as conn:
        row = conn.execute("SELECT MIN(at) FROM auth_attempts WHERE scope=? AND key=? AND at>?",
                           (scope, key, time.time() - window_s)).fetchone()
    return None if row[0] is None else float(row[0])


def reserve_attempt(scope: str, key: str, window_s: float, limit: int) -> int | None:
    """Атомарно: проверка лимита и запись попытки в одной транзакции (SEC-01, без TOCTOU).

    Возвращает id записанной попытки или None, если лимит окна уже исчерпан (ничего не записано).
    """
    now = time.time()
    with transaction() as conn:
        row = conn.execute("SELECT COUNT(*) FROM auth_attempts WHERE scope=? AND key=? AND at>?",
                           (scope, key, now - window_s)).fetchone()
        if int(row[0]) >= limit:
            return None
        cur = conn.execute("INSERT INTO auth_attempts(scope, key, at) VALUES(?,?,?)", (scope, key, now))
        conn.execute("DELETE FROM auth_attempts WHERE at<?", (now - 2 * window_s,))
        return int(cur.lastrowid or 0)


def release_attempts(ids: list[int]) -> None:
    """Снимает резерв попыток (вход удался — попытка не считается неудачной)."""
    if not ids:
        return
    with transaction() as conn:
        conn.executemany("DELETE FROM auth_attempts WHERE id=?", [(i,) for i in ids])


def clear_attempts(scope: str, key: str) -> None:
    with transaction() as conn:
        conn.execute("DELETE FROM auth_attempts WHERE scope=? AND key=?", (scope, key))


# ------------------------------------------------------------------ сброс пароля

def insert_reset(conn: sqlite3.Connection, *, user_id: str, ttl_s: float, created_by: str) -> tuple[str, float]:
    token = new_token()
    now = time.time()
    # Новый токен отменяет прежние неиспользованные
    conn.execute("UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL", (now, user_id))
    conn.execute("INSERT INTO password_resets(token_hash, user_id, created_at, expires_at, created_by)"
                 " VALUES(?,?,?,?,?)", (token_hash(token), user_id, now, now + ttl_s, created_by))
    return token, now + ttl_s


def reset_row(conn: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    row: sqlite3.Row | None = conn.execute("SELECT * FROM password_resets WHERE token_hash=?",
                                           (token_hash(token),)).fetchone()
    return row
