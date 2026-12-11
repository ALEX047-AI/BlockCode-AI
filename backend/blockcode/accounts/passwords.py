"""Хеширование паролей: Argon2id (argon2-cffi, параметры библиотеки по умолчанию, RFC 9106).

Собственной криптографии нет: хеш, соль и проверка — из argon2-cffi. Хеш хранится в формате
PHC-строки (``$argon2id$v=19$m=...,t=...,p=...$соль$хеш``), поэтому параметры можно повышать:
при входе устаревший хеш пересчитывается (``needs_rehash``).
"""

from __future__ import annotations

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_hasher = PasswordHasher()  # type по умолчанию — Argon2id
# Хеш для выравнивания времени ответа, когда пользователя с таким email нет
_DUMMY_HASH = _hasher.hash("blockcode-dummy-password-for-timing")

MIN_PASSWORD_LEN = 10
MAX_PASSWORD_LEN = 256


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    """Проверка пароля. Без хеша (нет пользователя) всё равно тратит время на проверку."""
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(password_hash)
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
