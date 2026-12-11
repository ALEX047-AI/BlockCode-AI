"""Хеширование паролей: Argon2id (argon2-cffi, параметры библиотеки по умолчанию, RFC 9106).

Собственной криптографии нет: хеш, соль и проверка — из argon2-cffi. Хеш хранится в формате
PHC-строки (``$argon2id$v=19$m=...,t=...,p=...$соль$хеш``), поэтому параметры можно повышать:
при входе устаревший хеш пересчитывается (``needs_rehash``).
"""

from __future__ import annotations

import threading
from typing import Any

# argon2 загружается при первом использовании: локальный режим (и настольная сборка) его не требует,
# а вычисление фиктивного хеша не задерживает запуск backend.
_lock = threading.Lock()
_state: dict[str, Any] = {}

MIN_PASSWORD_LEN = 10
MAX_PASSWORD_LEN = 256


def _hasher() -> Any:
    with _lock:
        if "hasher" not in _state:
            from argon2 import PasswordHasher

            hasher = PasswordHasher()  # type по умолчанию — Argon2id
            _state["hasher"] = hasher
            # Хеш для выравнивания времени ответа, когда пользователя с таким email нет
            _state["dummy"] = hasher.hash("blockcode-dummy-password-for-timing")
        return _state["hasher"]


def hash_password(password: str) -> str:
    return str(_hasher().hash(password))


def verify_password(password_hash: str | None, password: str) -> bool:
    """Проверка пароля. Без хеша (нет пользователя) всё равно тратит время на проверку."""
    from argon2.exceptions import InvalidHashError, VerificationError

    hasher = _hasher()
    try:
        ok = bool(hasher.verify(password_hash or _state["dummy"], password))
    except (VerificationError, InvalidHashError):  # VerifyMismatchError — подкласс VerificationError
        return False
    return ok and password_hash is not None


def needs_rehash(password_hash: str) -> bool:
    from argon2.exceptions import InvalidHashError

    try:
        return bool(_hasher().check_needs_rehash(password_hash))
    except InvalidHashError:
        return True


def password_problem(password: str, *, email: str | None = None) -> str | None:
    """Политика пароля (NIST SP 800-63B: длина важнее состава). None — пароль подходит."""
    if len(password) < MIN_PASSWORD_LEN:
        return f"Пароль должен быть не короче {MIN_PASSWORD_LEN} символов"
    if len(password) > MAX_PASSWORD_LEN:
        return f"Пароль должен быть не длиннее {MAX_PASSWORD_LEN} символов"
    if not password.strip():
        return "Пароль не может состоять из пробелов"
    if email and password.strip().lower() == email.strip().lower():
        return "Пароль не должен совпадать с email"
    return None
