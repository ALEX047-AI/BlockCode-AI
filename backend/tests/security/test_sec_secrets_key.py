"""SEC-08 (QA D-O5): ключ шифрования server_secret лежал рядом с зашифрованными секретами.

Копия каталога данных (или доступ к нему) раскрывала все API-ключи: ``ai_secrets.key`` +
``ai_secrets.enc``. Теперь ключ можно хранить вне каталога данных: ``BLOCKCODE_SECRETS_KEY_FILE``
(файл, например смонтированный секрет) или ``BLOCKCODE_SECRETS_KEY`` (значение из менеджера секретов).
Существующие секреты автоматически перешифровываются внешним ключом, локальный ключ удаляется.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from cryptography.fernet import Fernet, InvalidToken

FAKE = "sk-or-v1-QAFAKEKEY0000000000000000000000"


@pytest.fixture
def ext_key(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> bytes:
    key = Fernet.generate_key()
    path = tmp_path / "outside" / "bc-secrets.key"
    path.parent.mkdir()
    path.write_bytes(key)
    path.chmod(0o600)
    monkeypatch.setenv("BLOCKCODE_SECRETS_KEY_FILE", str(path))
    return key


def _fresh_store() -> object:
    from blockcode.ai import secrets

    secrets.reset_process_state()
    return secrets.get_store()


def test_external_key_keeps_key_out_of_data_dir(data_dir: Path, ext_key: bytes) -> None:
    from blockcode.ai.secrets import SecretStore

    store = _fresh_store()
    assert isinstance(store, SecretStore)
    ref = store.put(FAKE, "server_secret")
    assert not (data_dir / "ai_secrets.key").exists()
    blob = (data_dir / "ai_secrets.enc").read_bytes()
    assert FAKE.encode() in Fernet(ext_key).decrypt(blob)
    assert _fresh_store().get(ref) == FAKE  # type: ignore[attr-defined]


def test_existing_local_key_is_migrated(data_dir: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BLOCKCODE_SECRETS_KEY_FILE", raising=False)
    monkeypatch.delenv("BLOCKCODE_SECRETS_KEY", raising=False)
    ref = _fresh_store().put(FAKE, "server_secret")  # type: ignore[attr-defined]
    local_key = (data_dir / "ai_secrets.key").read_bytes()
    new_key = Fernet.generate_key()
    monkeypatch.setenv("BLOCKCODE_SECRETS_KEY", new_key.decode())
    assert _fresh_store().get(ref) == FAKE  # type: ignore[attr-defined]
    assert not (data_dir / "ai_secrets.key").exists()
    blob = (data_dir / "ai_secrets.enc").read_bytes()
    assert FAKE.encode() in Fernet(new_key).decrypt(blob)
    with pytest.raises(InvalidToken):
        Fernet(local_key).decrypt(blob)


def test_invalid_external_key_fails_closed(data_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from blockcode.ai.secrets import SecretKeyError

    monkeypatch.setenv("BLOCKCODE_SECRETS_KEY", "not-a-fernet-key")
    with pytest.raises(SecretKeyError):
        _fresh_store().put(FAKE, "server_secret")  # type: ignore[attr-defined]
    assert not (data_dir / "ai_secrets.key").exists()
    assert "not-a-fernet-key" not in str(SecretKeyError("x"))


def test_external_key_file_missing_fails_closed(data_dir: Path, tmp_path: Path,
                                                monkeypatch: pytest.MonkeyPatch) -> None:
    from blockcode.ai.secrets import SecretKeyError

    monkeypatch.setenv("BLOCKCODE_SECRETS_KEY_FILE", str(tmp_path / "missing.key"))
    with pytest.raises(SecretKeyError):
        _fresh_store().put(FAKE, "server_secret")  # type: ignore[attr-defined]
    assert not (data_dir / "ai_secrets.key").exists()


def test_new_data_dir_is_private(tmp_path: Path) -> None:
    """Проверка (не находка): каталог данных создаётся с правами 0700 (БД с хешами паролей, журналы AI,
    секреты недоступны другим локальным пользователям)."""
    import os
    import stat
    import sys

    if sys.platform == "win32":
        pytest.skip("POSIX-права")
    from blockcode.config import Settings, set_settings
    from blockcode.storage import db

    target = tmp_path / "fresh-data"
    db.reset_connections()
    set_settings(Settings(data_dir=target))
    db.get_conn()
    assert stat.S_IMODE(os.stat(target).st_mode) == 0o700
    db.reset_connections()
