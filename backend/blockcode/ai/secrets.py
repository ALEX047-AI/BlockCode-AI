"""Хранилище API-ключей AI-профилей.

Варианты (AI_CONNECTION_SPEC.md §5):
* ``session`` (по умолчанию) — ключ только в памяти процесса backend, пропадает при перезапуске;
* ``server_secret`` — файл ``ai_secrets.enc`` в каталоге данных, зашифрованный Fernet;
  ключ шифрования — в отдельном файле ``ai_secrets.key`` с правами 0600;
* ``browser_encrypted`` — ключ хранится в браузере (IndexedDB + WebCrypto); backend получает
  его только на время сессии и держит в памяти так же, как ``session``.

``key_ref`` — непрозрачный случайный идентификатор, по нему нельзя восстановить ключ.
В БД профилей хранится только ``key_ref``.
"""

from __future__ import annotations

import json
import os
import re
import secrets as pysecrets
import sys
import threading
import warnings
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from ..config import get_settings

_SECRETS_FILE = "ai_secrets.enc"
_KEY_FILE = "ai_secrets.key"

# Шаблоны, похожие на ключи провайдеров (для redact и детектора секретов)
KEY_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"sk-or-v1-[A-Za-z0-9]{16,}"),
    re.compile(r"sk-(?:proj-|ant-)?[A-Za-z0-9_\-]{16,}"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-~+/=]{8,}"),
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"xox[abprs]-[A-Za-z0-9\-]{10,}"),
    re.compile(r"AIza[0-9A-Za-z_\-]{30,}"),
    re.compile(r"(?i)((?:api[_-]?key|x-api-key|authorization|token|secret)[\"']?\s*[:=]\s*[\"']?)[^\s\"',;]{8,}"),
]


class SecretStore:
    """Хранилище секретов. Экземпляр соответствует «состоянию процесса» backend."""

    def __init__(self) -> None:
        self._session: dict[str, str] = {}
        self._lock = threading.RLock()
        self.warnings: list[str] = []

    # ------------------------------------------------------------------ files
    @staticmethod
    def _dir() -> Path:
        return get_settings().data_dir

    def _fernet(self) -> Fernet:
        key_path = self._dir() / _KEY_FILE
        if key_path.exists():
            key = key_path.read_bytes().strip()
        else:
            key = Fernet.generate_key()
            fd = os.open(str(key_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as fh:
                fh.write(key)
        try:
            os.chmod(key_path, 0o600)
        except OSError:
            pass
        if sys.platform == "win32":
            msg = ("Windows: права 0600 на файл ключа шифрования не гарантируются; "
                   "ограничьте доступ к каталогу данных средствами ОС")
            if msg not in self.warnings:
                self.warnings.append(msg)
                warnings.warn(msg, stacklevel=2)
        return Fernet(key)

    def _load_server(self) -> dict[str, str]:
        path = self._dir() / _SECRETS_FILE
        if not path.exists():
            return {}
        try:
            data = self._fernet().decrypt(path.read_bytes())
        except InvalidToken:
            # Файл повреждён или ключ шифрования заменён — секреты недоступны
            return {}
        loaded = json.loads(data.decode("utf-8"))
        return {str(k): str(v) for k, v in loaded.items()}

    def _save_server(self, data: dict[str, str]) -> None:
        path = self._dir() / _SECRETS_FILE
        token = self._fernet().encrypt(json.dumps(data).encode("utf-8"))
        tmp = path.with_suffix(".tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as fh:
            fh.write(token)
        os.replace(tmp, path)

    # ------------------------------------------------------------------ API
    def put(self, api_key: str, storage: str, key_ref: str | None = None) -> str:
        """Сохраняет ключ и возвращает новый key_ref (старый key_ref при этом удаляется)."""
        api_key = api_key.strip()
        if not api_key or any(c in api_key for c in "\r\n\t\x00 "):
            raise ValueError("Ключ пуст или содержит недопустимые символы")
        with self._lock:
            if key_ref:
                self.delete(key_ref)
            if storage == "server_secret":
                ref = "ks_srv_" + pysecrets.token_hex(12)
                data = self._load_server()
                data[ref] = api_key
                self._save_server(data)
            else:
                prefix = "ks_brw_" if storage == "browser_encrypted" else "ks_ses_"
                ref = prefix + pysecrets.token_hex(12)
                self._session[ref] = api_key
            return ref

    def get(self, key_ref: str | None) -> str | None:
        if not key_ref:
            return None
        with self._lock:
            if key_ref in self._session:
                return self._session[key_ref]
            if key_ref.startswith("ks_srv_"):
                return self._load_server().get(key_ref)
            return None

    def has(self, key_ref: str | None) -> bool:
        return self.get(key_ref) is not None

    def delete(self, key_ref: str | None) -> None:
        if not key_ref:
            return
        with self._lock:
            self._session.pop(key_ref, None)
            if key_ref.startswith("ks_srv_"):
                data = self._load_server()
                if key_ref in data:
                    del data[key_ref]
                    self._save_server(data)

    def known_values(self) -> list[str]:
        with self._lock:
            values = list(self._session.values())
            try:
                values.extend(self._load_server().values())
            except (OSError, ValueError):
                pass
            return values


_store: SecretStore | None = None
_store_lock = threading.Lock()


def get_store() -> SecretStore:
    global _store
    with _store_lock:
        if _store is None:
            _store = SecretStore()
        return _store


def reset_process_state() -> None:
    """Имитация перезапуска backend: все session-ключи теряются (используется тестами)."""
    global _store
    with _store_lock:
        _store = None


def redact_known(text: str) -> str:
    """Заменяет только значения сохранённых ключей (не трогает код в ответах модели)."""
    if _store is None or not text:
        return text
    for value in sorted(set(_store.known_values()), key=len, reverse=True):
        if len(value) >= 8:
            text = text.replace(value, "***")
    return text


def redact(text: str | None, extra: list[str] | None = None) -> str:
    """Убирает ключи из текста сообщений об ошибках и журналов."""
    if not text:
        return ""
    result = str(text)
    values = [v for v in (extra or []) if v]
    if _store is not None:
        values.extend(_store.known_values())
    for value in sorted(set(values), key=len, reverse=True):
        if len(value) >= 4:
            result = result.replace(value, "***")
    for pattern in KEY_PATTERNS:
        if pattern.groups:
            result = pattern.sub(lambda m: m.group(1) + "***", result)
        else:
            result = pattern.sub("***", result)
    return result
