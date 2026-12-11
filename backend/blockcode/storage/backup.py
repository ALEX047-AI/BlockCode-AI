"""Резервное копирование и восстановление каталога данных.

Архив ``.zip``::

    manifest.json     {format: "blockcode.backup", format_version: 1, created_at, app_version,
                       files: [{name, sha256, size}], includes_secrets_key, integrity_check: "ok"}
    blockcode.db      консистентная копия SQLite через backup API (без остановки backend)
    ai_secrets.enc    зашифрованные ключи AI (server_secret), если есть
    ai_secrets.key    ключ шифрования — ТОЛЬКО с ``include_secrets_key=True``

Ключ шифрования по умолчанию в архив не входит: копия с ключом раскрывает API-ключи пользователей
любому, кто получит архив. Его копируют отдельно и хранят в другом месте (менеджер секретов, отдельный
носитель). Без ключа после восстановления ключи ``server_secret`` нельзя расшифровать — профили
останутся, пользователи введут ключи заново.

Восстановление: проверка манифеста и SHA-256 каждого файла, ``PRAGMA integrity_check`` и наличие
``schema_meta`` у копии БД — до замены. Текущие файлы переносятся в ``<каталог>/pre-restore-<время>/``,
ничего не удаляется. Восстанавливать нужно при остановленном backend.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import sqlite3
import tempfile
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .. import __version__
from ..config import get_settings
from .db import reading, reset_connections

FORMAT = "blockcode.backup"
FORMAT_VERSION = 1
DB_NAME = "blockcode.db"
SECRETS_FILE = "ai_secrets.enc"
KEY_FILE = "ai_secrets.key"
_ALLOWED = {DB_NAME, SECRETS_FILE, KEY_FILE}


class BackupError(Exception):
    """Архив повреждён, не прошёл проверку или операция невозможна. Сообщение — для пользователя."""


@dataclass
class BackupInfo:
    path: Path
    files: list[dict[str, Any]]
    includes_secrets_key: bool


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _check_db_file(path: Path) -> None:
    try:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            row = conn.execute("PRAGMA integrity_check").fetchone()
            if row is None or row[0] != "ok":
                raise BackupError(f"Копия базы данных повреждена: {row[0] if row else 'нет ответа'}")
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "schema_meta" not in tables:
                raise BackupError("Файл не похож на базу BlockCode: нет таблицы schema_meta")
        finally:
            conn.close()
    except sqlite3.DatabaseError as exc:
        raise BackupError(f"Копия базы данных не читается: {exc}") from exc


def create_backup(out: Path, *, include_secrets_key: bool = False) -> BackupInfo:
    """Создать архив. Копия БД — через ``sqlite3.Connection.backup`` (консистентна при работающем backend)."""
    data_dir = get_settings().data_dir
    out = out.resolve()
    if out.exists():
        raise BackupError(f"Файл уже существует: {out}")
    files: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="bc-backup-") as tmp:
        db_copy = Path(tmp) / DB_NAME
        dst = sqlite3.connect(str(db_copy))
        try:
            with reading() as src:  # под общей блокировкой: копия не увидит незафиксированную транзакцию
                src.backup(dst)
        finally:
            dst.close()
        _check_db_file(db_copy)
        payload: dict[str, bytes] = {DB_NAME: db_copy.read_bytes()}
        if (data_dir / SECRETS_FILE).is_file():
            payload[SECRETS_FILE] = (data_dir / SECRETS_FILE).read_bytes()
        if include_secrets_key and (data_dir / KEY_FILE).is_file():
            payload[KEY_FILE] = (data_dir / KEY_FILE).read_bytes()
        for name, data in payload.items():
            files.append({"name": name, "sha256": _sha256(data), "size": len(data)})
        manifest = {"format": FORMAT, "format_version": FORMAT_VERSION,
                    "created_at": datetime.now(UTC).isoformat(), "app_version": __version__,
                    "mode": get_settings().mode, "files": files,
                    "includes_secrets_key": KEY_FILE in payload, "integrity_check": "ok"}
        out.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(str(out), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as fh, zipfile.ZipFile(fh, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
            for name, data in payload.items():
                zf.writestr(name, data)
    return BackupInfo(out, files, KEY_FILE in payload)


def verify_backup(archive: Path) -> dict[str, Any]:
    """Проверка архива без восстановления. Возвращает манифест; при проблеме — BackupError."""
    try:
        zf = zipfile.ZipFile(archive)
    except (OSError, zipfile.BadZipFile) as exc:
        raise BackupError(f"Не удалось открыть архив: {exc}") from exc
    with zf:
        names = set(zf.namelist())
        if "manifest.json" not in names:
            raise BackupError("В архиве нет manifest.json")
        try:
            manifest = json.loads(zf.read("manifest.json"))
        except (ValueError, KeyError) as exc:
            raise BackupError("manifest.json повреждён") from exc
        if manifest.get("format") != FORMAT or manifest.get("format_version") != FORMAT_VERSION:
            raise BackupError("Неизвестный формат резервной копии")
        listed = {f.get("name") for f in manifest.get("files", [])}
        if DB_NAME not in listed:
            raise BackupError("В архиве нет базы данных")
        if not listed <= _ALLOWED or (names - {"manifest.json"}) != listed:
            raise BackupError("Состав архива не совпадает с манифестом")
        for entry in manifest["files"]:
            data = zf.read(entry["name"])
            if _sha256(data) != entry.get("sha256") or len(data) != entry.get("size"):
                raise BackupError(f"Контрольная сумма не совпадает: {entry['name']}")
        with tempfile.TemporaryDirectory(prefix="bc-verify-") as tmp:
            db_copy = Path(tmp) / DB_NAME
            db_copy.write_bytes(zf.read(DB_NAME))
            _check_db_file(db_copy)
    result: dict[str, Any] = manifest
    return result


def restore_backup(archive: Path, *, force: bool = False) -> Path | None:
    """Восстановить каталог данных из архива (backend должен быть остановлен).

    Без ``force`` отказ, если в каталоге уже есть база. Прежние файлы переносятся в подкаталог
    ``pre-restore-<время>`` (возвращается путь к нему, None — переносить было нечего).
    """
    manifest = verify_backup(archive)
    data_dir = get_settings().data_dir
    data_dir.mkdir(parents=True, exist_ok=True)
    reset_connections()  # закрытие соединения сбрасывает WAL в основной файл базы
    existing = [n for n in (DB_NAME, f"{DB_NAME}-wal", f"{DB_NAME}-shm", SECRETS_FILE, KEY_FILE)
                if (data_dir / n).exists()]
    if (data_dir / DB_NAME).exists() and not force:
        raise BackupError("В каталоге данных уже есть база. Остановите backend и повторите с --force "
                          "(текущие файлы будут сохранены в pre-restore-*)")
    moved_to: Path | None = None
    names = [f["name"] for f in manifest["files"]]
    if existing:
        moved_to = data_dir / ("pre-restore-" + datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"))
        moved_to.mkdir(mode=0o700)
        for n in existing:
            # Ключ шифрования остаётся на месте, если в архиве его нет: иначе нечем расшифровать секреты
            if n == KEY_FILE and KEY_FILE not in names:
                shutil.copy2(data_dir / n, moved_to / n)
                continue
            shutil.move(str(data_dir / n), str(moved_to / n))
    with zipfile.ZipFile(archive) as zf:
        for name in names:
            target = data_dir / name
            with zf.open(name) as src, io.BytesIO() as buf:
                shutil.copyfileobj(src, buf)
                tmp = target.with_suffix(target.suffix + ".restoring")
                tmp.write_bytes(buf.getvalue())
                os.replace(tmp, target)
            if name in (SECRETS_FILE, KEY_FILE):
                try:
                    os.chmod(target, 0o600)
                except OSError:
                    pass
    return moved_to
