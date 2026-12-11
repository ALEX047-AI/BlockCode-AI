"""Операции с учётными записями: регистрация, вход, выход, профиль, пароль, сессии, удаление, экспорт.

Ошибки — классы ``blockcode.errors`` (JSON ``{"error": {...}}``). Пароли и токены не пишутся
в журналы и не возвращаются в ответах (кроме нового токена сессии, который уходит только в cookie).
"""

from __future__ import annotations

import io
import json
import logging
import re
import sqlite3
import threading
import time
import zipfile
from dataclasses import dataclass
from typing import Any

from ..config import get_settings
from ..errors import BCError, Conflict, Forbidden, NotFound, ValidationFailed
from ..storage.db import table_columns, table_names, transaction
from . import passwords, store
from .context import acting_as
from .quotas import RateLimited

log = logging.getLogger("blockcode.accounts")

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$")
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")


class Unauthorized(BCError):
    status = 401
    code = "auth_required"


class InvalidCredentials(BCError):
    status = 401
    code = "invalid_credentials"


@dataclass
class NewSession:
    user: store.User
    session: store.Session
    token: str
    csrf_token: str


# ------------------------------------------------------------------ проверки ввода

def normalize_email(email: str) -> str:
    value = (email or "").strip().lower()
    if len(value) > 254 or not EMAIL_RE.match(value):
        raise ValidationFailed("Некорректный email", code="invalid_email")
    return value


def validate_name(name: str) -> str:
    value = (name or "").strip()
    if not value or len(value) > 80 or _CTRL_RE.search(value):
        raise ValidationFailed("Имя должно содержать от 1 до 80 символов без управляющих символов",
                               code="invalid_name")
    return value


def _check_password(password: str, email: str | None) -> None:
    problem = passwords.password_problem(password, email=email)
    if problem:
        raise ValidationFailed(problem, code="weak_password")


# ------------------------------------------------------------------ ограничение частоты

def _window_s() -> float:
    return get_settings().auth_window_minutes * 60.0


def _limited(scope: str, key: str) -> RateLimited:
    window = _window_s()
    oldest = store.oldest_attempt(scope, key, window) or time.time()
    retry = max(1, int(oldest + window - time.time()) + 1)
    return RateLimited("Слишком много попыток. Повторите позже", details={"retry_after": retry, "scope": scope})


def _reserve(scopes: list[tuple[str, str, int]]) -> list[int]:
    """Резервирует по попытке в каждом окне до проверки пароля (SEC-01).

    Проверка лимита и запись атомарны, поэтому параллельные запросы не могут проверить пароль больше
    раз, чем разрешает лимит. При отказе уже сделанные резервы снимаются.
    """
    window = _window_s()
    taken: list[int] = []
    for scope, key, limit in scopes:
        if not key:
            continue
        rid = store.reserve_attempt(scope, key, window, limit)
        if rid is None:
            store.release_attempts(taken)
            raise _limited(scope, key)
        taken.append(rid)
    return taken


# ------------------------------------------------------------------ регистрация и вход

def _session_limits() -> tuple[float, float]:
    s = get_settings()
    return s.session_idle_hours * 3600.0, s.session_absolute_days * 86400.0


def register(email: str, password: str, name: str, *, ip: str, user_agent: str,
             replace_session_token: str | None = None) -> NewSession:
    s = get_settings()
    if not s.is_cloud:
        raise Forbidden("Регистрация доступна только в облачном режиме", code="cloud_only")
    if s.registration != "open":
        raise Forbidden("Регистрация закрыта. Обратитесь к администратору", code="registration_closed")
    _reserve([("register_ip", ip, s.register_max_per_ip)])
    email = normalize_email(email)
    name = validate_name(name)
    _check_password(password, email)
    pw_hash = passwords.hash_password(password)
    idle, absolute = _session_limits()
    try:
        with transaction() as conn:
            user = store.insert_user(conn, email=email, name=name, password_hash=pw_hash)
            if replace_session_token:
                _revoke_by_token(conn, replace_session_token)
            sess, token, csrf = store.insert_session(conn, user_id=user.id, idle_s=idle, absolute_s=absolute,
                                                     user_agent=user_agent, ip=ip)
    except sqlite3.IntegrityError:
        raise Conflict("Пользователь с таким email уже зарегистрирован", code="email_taken") from None
    log.info("Зарегистрирован пользователь %s", user.id)
    return NewSession(user, sess, token, csrf)


def _revoke_by_token(conn: sqlite3.Connection, token: str) -> None:
    conn.execute("UPDATE user_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL",
                 (time.time(), store.token_hash(token)))


def login(email: str, password: str, *, ip: str, user_agent: str,
          replace_session_token: str | None = None) -> NewSession:
    """Вход. Всегда создаёт новую сессию (защита от фиксации); прежняя сессия браузера отзывается."""
    s = get_settings()
    if not s.is_cloud:
        raise Forbidden("Вход нужен только в облачном режиме", code="cloud_only")
    key = (email or "").strip().lower()[:254]
    reserved = _reserve([("login_ip", ip, s.login_max_per_ip), ("login_account", key, s.login_max_per_account)])
    user = store.find_user_by_email(key) if key else None
    ok = passwords.verify_password(user.password_hash if user else None, password or "")
    if not ok or user is None:
        raise InvalidCredentials("Неверный email или пароль")  # резерв остаётся неудачной попыткой
    store.release_attempts(reserved)
    store.clear_attempts("login_account", key)
    idle, absolute = _session_limits()
    new_hash = passwords.hash_password(password) if passwords.needs_rehash(user.password_hash) else None
    with transaction() as conn:
        if new_hash:
            conn.execute("UPDATE users SET password_hash=? WHERE id=?", (new_hash, user.id))
        if replace_session_token:
            _revoke_by_token(conn, replace_session_token)
        store.purge_expired_sessions(conn)
        sess, token, csrf = store.insert_session(conn, user_id=user.id, idle_s=idle, absolute_s=absolute,
                                                 user_agent=user_agent, ip=ip)
    return NewSession(user, sess, token, csrf)


def logout(user_id: str, session_id: str) -> None:
    with transaction() as conn:
        store.revoke_session(conn, user_id, session_id)


def authenticate(token: str) -> tuple[store.User, store.Session] | None:
    """Сессия по токену из cookie: не отозвана, не истекла; скользящее продление (не чаще раза в минуту)."""
    if not token or len(token) > 200:
        return None
    sess = store.session_by_token(token)
    now = time.time()
    if sess is None or sess.revoked_at is not None or sess.expires_at <= now or sess.absolute_expires_at <= now:
        return None
    user = store.get_user(sess.user_id)
    if user is None:
        return None
    if now - sess.last_seen_at > 60:
        idle, _ = _session_limits()
        store.touch_session(sess.id, now=now, idle_s=idle)
    return user, sess


def csrf_valid(sess: store.Session, header_value: str | None) -> bool:
    import hmac

    if not header_value:
        return False
    return hmac.compare_digest(sess.csrf_hash, store.token_hash(header_value))


# ------------------------------------------------------------------ профиль и пароль

def get_user(user_id: str) -> store.User:
    user = store.get_user(user_id)
    if user is None:
        raise NotFound("Пользователь не найден", code="user_not_found")
    return user


def update_profile(user_id: str, *, name: str) -> store.User:
    value = validate_name(name)
    with transaction() as conn:
        conn.execute("UPDATE users SET name=?, updated_at=? WHERE id=?", (value, store.now_iso(), user_id))
    return get_user(user_id)


def _verify_current_password(user: store.User, password: str | None, *,
                             message: str = "Текущий пароль указан неверно") -> None:
    """Подтверждение действия текущим паролем с тем же лимитом, что и вход по аккаунту (SEC-04)."""
    s = get_settings()
    reserved = _reserve([("password_check", user.id, s.login_max_per_account)])
    if not passwords.verify_password(user.password_hash, password or ""):
        raise Forbidden(message, code="invalid_password")
    store.release_attempts(reserved)


def change_password(user_id: str, current_password: str, new_password: str, *, keep_session_id: str | None) -> int:
    """Смена пароля; все прочие сессии пользователя отзываются. Возвращает число отозванных сессий."""
    user = get_user(user_id)
    _verify_current_password(user, current_password)
    _check_password(new_password, user.email)
    pw_hash = passwords.hash_password(new_password)
    at = store.now_iso()
    with transaction() as conn:
        conn.execute("UPDATE users SET password_hash=?, password_changed_at=?, updated_at=? WHERE id=?",
                     (pw_hash, at, at, user_id))
        revoked = store.revoke_all_sessions(conn, user_id, except_id=keep_session_id)
        conn.execute("UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL", (time.time(), user_id))
    return revoked


def list_sessions(user_id: str, current_id: str | None) -> list[dict[str, Any]]:
    return [{"id": s.id, "created_at": _iso(s.created_at), "last_seen_at": _iso(s.last_seen_at),
             "expires_at": _iso(s.expires_at), "user_agent": s.user_agent, "ip": s.ip,
             "current": s.id == current_id} for s in store.list_sessions(user_id)]


def revoke_session(user_id: str, session_id: str) -> None:
    with transaction() as conn:
        if not store.revoke_session(conn, user_id, session_id):
            raise NotFound("Сессия не найдена", code="session_not_found")


def _iso(ts: float) -> str:
    from datetime import UTC, datetime

    return datetime.fromtimestamp(ts, UTC).isoformat()


# ------------------------------------------------------------------ сброс пароля

def create_reset_token(email: str, *, created_by: str) -> tuple[str, float, store.User]:
    """Одноразовый токен сброса (admin CLI или письмо). Прежние токены пользователя аннулируются."""
    user = store.find_user_by_email(normalize_email(email))
    if user is None:
        raise NotFound("Пользователь с таким email не найден", code="user_not_found")
    ttl = get_settings().password_reset_ttl_minutes * 60.0
    with transaction() as conn:
        token, expires = store.insert_reset(conn, user_id=user.id, ttl_s=ttl, created_by=created_by)
    return token, expires, user


def reset_link(token: str) -> str | None:
    base = get_settings().public_url
    return f"{base}/reset?token={token}" if base else None


def reset_password(token: str, new_password: str) -> store.User:
    """Новый пароль по одноразовому токену; все сессии пользователя отзываются."""
    now = time.time()
    if not token or len(token) > 200:
        raise ValidationFailed("Ссылка сброса недействительна или устарела", code="invalid_reset_token")
    with transaction() as conn:
        row = store.reset_row(conn, token)
        if row is None or row["used_at"] is not None or row["expires_at"] <= now:
            raise ValidationFailed("Ссылка сброса недействительна или устарела", code="invalid_reset_token")
        user_row = conn.execute("SELECT email FROM users WHERE id=?", (row["user_id"],)).fetchone()
        problem = passwords.password_problem(new_password, email=user_row["email"] if user_row else None)
        if problem:
            raise ValidationFailed(problem, code="weak_password")
        at = store.now_iso()
        conn.execute("UPDATE users SET password_hash=?, password_changed_at=?, updated_at=? WHERE id=?",
                     (passwords.hash_password(new_password), at, at, row["user_id"]))
        conn.execute("UPDATE password_resets SET used_at=? WHERE token_hash=?", (now, row["token_hash"]))
        store.revoke_all_sessions(conn, row["user_id"])
    return get_user(row["user_id"])


def request_reset_by_email(email: str, *, ip: str) -> None:
    """Публичный запрос сброса. Без SMTP — исключение ``email_unavailable`` (никаких «письмо отправлено»).

    С настроенным SMTP ответ одинаков для существующего и несуществующего email.
    """
    from .mail import MailUnavailable, send_password_reset

    s = get_settings()
    if not s.smtp_configured:
        raise BCError("Восстановление по почте недоступно: почтовый сервис не настроен. "
                      "Обратитесь к администратору сервера", code="email_unavailable", status=503)
    _reserve([("reset_ip", ip, s.register_max_per_ip)])
    try:
        token, _, user = create_reset_token(email, created_by="email")
    except (NotFound, ValidationFailed):
        return
    # SEC-05: письмо отправляется в фоне — ответ и время ответа не зависят от того, есть ли аккаунт
    # и доступен ли SMTP; ошибка доставки только журналируется (без адреса и токена).
    ttl = s.password_reset_ttl_minutes
    link = reset_link(token) or token

    def deliver() -> None:
        try:
            send_password_reset(user.email, link, ttl)
        except MailUnavailable:
            log.warning("Не удалось отправить письмо сброса пароля пользователю %s", user.id)

    threading.Thread(target=deliver, name="password-reset-mail", daemon=True).start()


# ------------------------------------------------------------------ удаление и экспорт

def _owned_profile_refs(conn: sqlite3.Connection, user_id: str) -> tuple[list[str], list[str]]:
    if "owner_id" not in table_columns(conn, "ai_profiles"):
        return [], []
    ids, refs = [], []
    for r in conn.execute("SELECT id, data FROM ai_profiles WHERE owner_id=?", (user_id,)):
        ids.append(r["id"])
        ref = json.loads(r["data"]).get("key_ref")
        if ref:
            refs.append(ref)
    return ids, refs


def delete_user_data(conn: sqlite3.Connection, user_id: str) -> list[str]:
    """Удаляет все данные пользователя в открытой транзакции. Возвращает key_ref секретов для удаления."""
    tables = table_names(conn)
    pids = [r[0] for r in conn.execute("SELECT id FROM projects WHERE owner_id=?", (user_id,))] \
        if "owner_id" in table_columns(conn, "projects") else []
    profile_ids, refs = _owned_profile_refs(conn, user_id)
    # Данные проектов во всех подсистемах (несколько проходов — внешние ключи между таблицами)
    project_tables = [t for t in sorted(tables) if t != "projects" and "project_id" in table_columns(conn, t)]
    for pid in pids:
        pending = project_tables
        for _ in range(4):
            failed = []
            for t in pending:
                try:
                    conn.execute(f'DELETE FROM "{t}" WHERE project_id=?', (pid,))
                except sqlite3.IntegrityError:
                    failed.append(t)
            pending = failed
            if not pending:
                break
        if pending:
            raise Conflict("Не удалось удалить данные проекта", code="delete_failed", details={"tables": pending})
    if "ai_model_cache" in tables:
        for prof in profile_ids:
            conn.execute("DELETE FROM ai_model_cache WHERE profile_id=?", (prof,))
    # Всё, что принадлежит пользователю напрямую (projects, ai_profiles, ai_logs, настройки, состояние AI)
    for t in sorted(tables):
        if "owner_id" in table_columns(conn, t):
            conn.execute(f'DELETE FROM "{t}" WHERE owner_id=?', (user_id,))
    conn.execute("DELETE FROM user_sessions WHERE user_id=?", (user_id,))
    conn.execute("DELETE FROM password_resets WHERE user_id=?", (user_id,))
    conn.execute("DELETE FROM users WHERE id=?", (user_id,))
    return refs


def delete_account(user_id: str, password: str) -> None:
    """Удаление аккаунта с подтверждением паролем: все данные — в одной транзакции."""
    user = get_user(user_id)
    _verify_current_password(user, password, message="Пароль указан неверно")
    with transaction() as conn:
        refs = delete_user_data(conn, user_id)
    # Секреты лежат вне SQLite (ai_secrets.enc / память процесса): удаляются после фиксации транзакции
    from ..ai.secrets import get_store

    secret_store = get_store()
    for ref in refs:
        try:
            secret_store.delete(ref)
        except Exception:  # noqa: BLE001 — запись БД уже удалена; осиротевший секрет недоступен по ссылке
            log.warning("Не удалось удалить секрет AI-профиля удалённого пользователя")
    log.info("Удалён пользователь %s", user_id)


def export_user_data(user_id: str) -> bytes:
    """ZIP: профиль, настройки, AI-профили без ключей, проекты в формате .bcproj.zip."""
    from datetime import UTC, datetime

    from ..accounts.access import owned_project_ids
    from ..ai import profiles as ai_profiles
    from ..storage import archive
    from ..storage import settings as settings_store

    user = get_user(user_id)
    buf = io.BytesIO()
    with acting_as(user_id), zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        pids = owned_project_ids(user_id)
        manifest = {"format": "blockcode.account-export", "format_version": 1,
                    "exported_at": datetime.now(UTC).isoformat(),
                    "account": user.public(), "projects": [f"projects/{p}.bcproj.zip" for p in pids],
                    "note": "Ключи API, пароли и токены сессий не экспортируются"}
        zf.writestr("account.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        zf.writestr("settings.json", json.dumps(settings_store.get_global_settings(), ensure_ascii=False, indent=2))
        zf.writestr("ai_profiles.json", json.dumps(ai_profiles.export_profiles(), ensure_ascii=False, indent=2))
        for pid in pids:
            zf.writestr(f"projects/{pid}.bcproj.zip", archive.export_project(pid))
    return buf.getvalue()


def create_user(email: str, password: str, name: str) -> store.User:
    """Создание пользователя администратором (CLI), независимо от режима регистрации."""
    email = normalize_email(email)
    name = validate_name(name)
    _check_password(password, email)
    pw_hash = passwords.hash_password(password)
    try:
        with transaction() as conn:
            return store.insert_user(conn, email=email, name=name, password_hash=pw_hash)
    except sqlite3.IntegrityError:
        raise Conflict("Пользователь с таким email уже зарегистрирован", code="email_taken") from None


def assign_local_data(user_id: str) -> int:
    """Передать пользователю данные локального режима (owner_id='local'). Возвращает число проектов."""
    from .context import LOCAL_USER_ID

    get_user(user_id)
    with transaction() as conn:
        n = 0
        for t in sorted(table_names(conn)):
            if "owner_id" in table_columns(conn, t):
                try:
                    cur = conn.execute(f'UPDATE "{t}" SET owner_id=? WHERE owner_id=?', (user_id, LOCAL_USER_ID))
                except sqlite3.IntegrityError as exc:
                    raise Conflict(f"У пользователя уже есть данные в {t}", code="assign_conflict") from exc
                if t == "projects":
                    n = cur.rowcount
    return n
