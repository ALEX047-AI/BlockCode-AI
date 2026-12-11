"""Облачный режим: квоты, сетевая политика AI, миграция данных rc.1, резервное копирование (OPE-005)."""

from __future__ import annotations

import ipaddress
import json
import zipfile
from pathlib import Path

import pytest

from blockcode.accounts import quotas
from blockcode.accounts.context import LOCAL_USER_ID, NoUserContext, acting_as, current_user_id
from blockcode.ai import netpolicy
from blockcode.config import Settings, set_settings
from blockcode.storage import backup
from blockcode.storage.db import _SCHEMAS, get_conn, reset_connections

V2 = "/api/v2"


# ------------------------------------------------------------------ контекст пользователя

def test_cloud_without_user_context_fails_closed(cloud_settings):
    with pytest.raises(NoUserContext):
        current_user_id()
    with acting_as("usr_x"):
        assert current_user_id() == "usr_x"


def test_local_user_is_implicit(data_dir):
    assert current_user_id() == LOCAL_USER_ID


# ------------------------------------------------------------------ квоты

def test_project_count_quota(cloud_user, cloud_settings):
    cloud_settings.quota_projects = 2
    alice = cloud_user("alice@example.org")
    bob = cloud_user("bob@example.org")
    for i in range(2):
        assert alice.post(f"{V2}/projects", json={"name": f"P{i}"}).status_code == 200
    r = alice.post(f"{V2}/projects", json={"name": "P3"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "quota_exceeded"
    assert r.json()["error"]["details"]["quota"] == "projects"
    pid = alice.get(f"{V2}/projects").json()[0]["id"]
    assert alice.post(f"{V2}/projects/{pid}/duplicate", json={"name": "Копия"}).status_code == 403
    assert len(alice.get(f"{V2}/projects").json()) == 2
    # квота — на пользователя
    assert bob.post(f"{V2}/projects", json={"name": "B"}).status_code == 200


def test_project_and_file_size_quota(cloud_user, cloud_settings):
    cloud_settings.quota_project_bytes = 6000
    alice = cloud_user("alice@example.org")
    pid = alice.post(f"{V2}/projects", json={"name": "Размер"}).json()["id"]
    assert alice.put(f"{V2}/projects/{pid}/files/content", json={"path": "a.py", "content": "x" * 3000}).status_code == 200
    r = alice.put(f"{V2}/projects/{pid}/files/content", json={"path": "b.py", "content": "y" * 4000})
    assert r.status_code == 403 and r.json()["error"]["details"]["quota"] == "project_bytes"
    files = [f["path"] for f in alice.get(f"{V2}/projects/{pid}/files").json()]
    assert "b.py" not in files  # транзакция откатилась
    # размер файла в облаке ограничен BLOCKCODE_QUOTA_FILE_BYTES (по умолчанию 1 МиБ)
    assert cloud_settings.max_file_bytes == 1024 * 1024
    assert alice.get(f"{V2}/system").json()["quotas"]["file_bytes"] == 1024 * 1024


def test_file_quota_from_env(data_dir, monkeypatch):
    monkeypatch.setenv("BLOCKCODE_MODE", "cloud")
    monkeypatch.setenv("BLOCKCODE_QUOTA_FILE_BYTES", "1000")
    assert Settings(data_dir=data_dir).max_file_bytes == 1000
    monkeypatch.setenv("BLOCKCODE_MODE", "local")
    assert Settings(data_dir=data_dir).max_file_bytes == 2 * 1024 * 1024  # local — без квот


def test_run_rate_and_concurrency_quota(cloud_user, cloud_settings):
    cloud_settings.quota_runs_per_minute = 2
    alice = cloud_user("alice@example.org")
    bob = cloud_user("bob@example.org")
    body = {"files": {"main.py": "print(1)\n"}, "entry": "main.py"}
    assert alice.post(f"{V2}/execute", json=body).json()["status"] == "ok"
    assert alice.post("/api/execute", json={"code": "print(2)"}).status_code == 200
    r = alice.post(f"{V2}/execute", json=body)
    assert r.status_code == 429 and r.json()["error"]["details"]["quota"] == "runs_per_minute"
    assert bob.post(f"{V2}/execute", json=body).status_code == 200  # счётчик на пользователя
    # одновременные запуски
    quotas.reset()
    cloud_settings.quota_runs_per_minute, cloud_settings.quota_concurrent_runs = 100, 1
    with acting_as(alice.user["id"]), quotas.run_slot():
        with pytest.raises(quotas.RateLimited) as exc:
            with quotas.run_slot():
                pass
        assert exc.value.details["quota"] == "concurrent_runs"
        with acting_as(bob.user["id"]), quotas.run_slot():
            pass
    with acting_as(alice.user["id"]), quotas.run_slot():
        pass  # слот освобождён


def test_quotas_not_applied_locally(client):
    for _ in range(3):
        assert client.post(f"{V2}/execute", json={"files": {"main.py": "print(1)\n"}}).status_code == 200


# ------------------------------------------------------------------ сетевая политика AI в облаке

def test_cloud_ignores_loopback_private_and_test_provider_flags(data_dir, monkeypatch):
    monkeypatch.setenv("BLOCKCODE_MODE", "cloud")
    monkeypatch.setenv("BLOCKCODE_ALLOW_LOOPBACK_AI", "1")
    monkeypatch.setenv("BLOCKCODE_ALLOW_PRIVATE_AI", "1")
    monkeypatch.setenv("BLOCKCODE_ENABLE_TEST_PROVIDER", "1")
    s = Settings(data_dir=data_dir)
    assert not s.allow_loopback_ai and not s.allow_private_ai and not s.enable_test_provider
    assert set(s.ignored_in_cloud) == {"BLOCKCODE_ALLOW_LOOPBACK_AI", "BLOCKCODE_ALLOW_PRIVATE_AI",
                                       "BLOCKCODE_ENABLE_TEST_PROVIDER"}
    # явные значения в конструкторе тоже не обходят запрет
    s2 = Settings(data_dir=data_dir, allow_loopback_ai=True, allow_private_ai=True, enable_test_provider=True)
    assert not (s2.allow_loopback_ai or s2.allow_private_ai or s2.enable_test_provider)


@pytest.mark.parametrize("ip", ["127.0.0.1", "::1", "10.1.2.3", "192.168.0.10", "172.16.5.5", "100.64.0.1",
                                "fd12::1", "169.254.169.254"])
def test_cloud_netpolicy_blocks_server_networks(cloud_settings, ip):
    for kind in ("local", "custom_server", "external"):
        with pytest.raises(netpolicy.NetPolicyError):
            netpolicy.check_ip(ipaddress.ip_address(ip), kind)


def test_local_netpolicy_still_allows_local_ollama(data_dir):
    netpolicy.check_ip(ipaddress.ip_address("127.0.0.1"), "local")  # rc.1: loopback для local разрешён


def test_cloud_ai_profiles_reject_loopback_and_test_provider(cloud_user):
    alice = cloud_user("alice@example.org")
    r = alice.post(f"{V2}/ai/profiles", json={"name": "Ollama", "provider": "ollama",
                                              "base_url": "http://127.0.0.1:11434"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "url_forbidden"
    assert "облачном режиме" in r.json()["error"]["message"]
    r = alice.post(f"{V2}/ai/profiles", json={"name": "LAN", "provider": "openai_compatible",
                                              "base_url": "http://10.0.0.5:8000/v1"})
    assert r.status_code == 422
    r = alice.post(f"{V2}/ai/profiles", json={"name": "T", "provider": "test"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_provider"
    assert "test" not in [p["provider"] for p in alice.get(f"{V2}/ai/providers").json()]


def test_cloud_dns_to_private_address_blocked(cloud_settings):
    import asyncio

    async def resolver(host: str) -> list[str]:
        return ["10.0.0.7"]

    netpolicy.set_resolver_override(resolver)
    try:
        with pytest.raises(netpolicy.NetPolicyError):
            asyncio.run(netpolicy.check_url("https://looks-public.example.org/v1", "external"))
    finally:
        netpolicy.set_resolver_override(None)


# ------------------------------------------------------------------ миграция данных rc.1

def test_rc1_database_migrates_to_local_user(data_dir):
    """База rc.1 без владельцев: после обновления все данные принадлежат локальному пользователю."""
    import sqlite3

    from blockcode.ai import profiles
    from blockcode.storage import projects
    from blockcode.storage import settings as settings_store

    reset_connections()
    data_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(data_dir / "blockcode.db"))
    conn.execute("CREATE TABLE schema_meta (name TEXT PRIMARY KEY, version INTEGER NOT NULL)")
    for name in ("projects", "global_settings", "ai"):
        conn.executescript(_SCHEMAS[name])
        conn.execute("INSERT INTO schema_meta VALUES (?, 1)", (name,))
    conn.execute("INSERT INTO projects(id, name, created_at, updated_at, revision) "
                 "VALUES ('old-project', 'Старый проект', '2026-12-01', '2026-12-01', 1)")
    conn.execute("INSERT INTO project_files VALUES ('old-project', 'main.py', 'print(1)\n', 'sha256:x', 9, "
                 "'python', '2026-12-01', 'code', '[]')")
    conn.execute("INSERT INTO global_settings VALUES (1, ?, '2026-12-01')", (json.dumps({"theme": "light"}),))
    conn.execute("INSERT INTO ai_profiles(id, data, position, created_at, updated_at) VALUES "
                 "('aip_old', ?, 1, '2026-12-01', '2026-12-01')",
                 (json.dumps({"id": "aip_old", "name": "Старый", "provider": "openrouter", "kind": "external",
                              "base_url": "https://openrouter.ai/api/v1", "key_storage": "session"}),))
    conn.execute("INSERT INTO ai_state VALUES ('active_profile_id', 'aip_old')")
    conn.execute("INSERT INTO ai_logs(at, operation, status) VALUES ('2026-12-01', 'models', 'ok')")
    conn.commit()
    conn.close()

    c = get_conn()
    owners = {r[0] for r in c.execute("SELECT owner_id FROM projects")}
    assert owners == {LOCAL_USER_ID}
    assert [p["id"] for p in projects.list_projects()] == ["old-project"]
    assert projects.read_file("old-project", "main.py")[0] == "print(1)\n"
    assert settings_store.get_global_settings()["theme"] == "light"
    assert [p.id for p in profiles.list_profiles()] == ["aip_old"]
    assert profiles.get_active_id() == "aip_old"
    assert len(profiles.list_logs()) == 1
    # прежние таблицы не удалены
    assert c.execute("SELECT COUNT(*) FROM global_settings").fetchone()[0] == 1
    assert c.execute("SELECT COUNT(*) FROM ai_state").fetchone()[0] == 1
    # миграции зарегистрированы как схемы и не повторяются
    names = {r[0] for r in c.execute("SELECT name FROM schema_meta")}
    assert {"projects_owner", "user_settings", "ai_owner", "accounts"} <= names
    reset_connections()
    assert [p["id"] for p in projects.list_projects()] == ["old-project"]


# ------------------------------------------------------------------ резервное копирование

def _fill(make_project) -> str:
    from blockcode.ai.secrets import get_store

    pid: str = make_project(name="Для бэкапа")["id"]
    get_store().put("sk-or-v1-QAFAKEKEY0000000000000000", "server_secret")
    return pid


def test_backup_and_restore_roundtrip(data_dir, make_project, tmp_path):
    from blockcode.storage import projects

    pid = _fill(make_project)
    archive = tmp_path / "backup.zip"
    info = backup.create_backup(archive)
    names = {f["name"] for f in info.files}
    assert names == {"blockcode.db", "ai_secrets.enc"} and not info.includes_secrets_key
    zf = zipfile.ZipFile(archive)
    assert "ai_secrets.key" not in zf.namelist()
    assert b"QAFAKEKEY" not in b"".join(zf.read(n) for n in zf.namelist())
    manifest = backup.verify_backup(archive)
    assert manifest["integrity_check"] == "ok"
    with pytest.raises(backup.BackupError):
        backup.create_backup(archive)  # не перезаписывает

    # восстановление в новый каталог данных
    reset_connections()
    target = (tmp_path / "restored").resolve()
    set_settings(Settings(data_dir=target))
    assert backup.restore_backup(archive) is None
    assert projects.get_project(pid)["name"] == "Для бэкапа"
    # повторно без --force — отказ; с --force — прежние файлы сохраняются в pre-restore-*
    with pytest.raises(backup.BackupError):
        backup.restore_backup(archive)
    moved = backup.restore_backup(archive, force=True)
    assert moved is not None and (moved / "blockcode.db").is_file()
    assert projects.get_project(pid)["name"] == "Для бэкапа"


def test_backup_with_key_and_cli(data_dir, make_project, tmp_path, capsys):
    from blockcode import admin

    _fill(make_project)
    out = tmp_path / "with-key.zip"
    assert admin.main(["backup", "--out", str(out), "--include-secrets-key"]) == 0
    assert "ai_secrets.key" in zipfile.ZipFile(out).namelist()
    assert admin.main(["verify-backup", str(out)]) == 0
    assert "в порядке" in capsys.readouterr().out


def _rewrite(src: Path, dst: Path, mutate) -> None:
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w") as zout:
        for name in zin.namelist():
            data = mutate(name, zin.read(name))
            if data is not None:
                zout.writestr(name, data)


def test_restore_rejects_damaged_archives(data_dir, make_project, tmp_path):
    from blockcode import admin

    _fill(make_project)
    good = tmp_path / "good.zip"
    backup.create_backup(good)
    bad_sum = tmp_path / "sum.zip"
    _rewrite(good, bad_sum, lambda n, d: d + b"x" if n == "blockcode.db" else d)
    extra = tmp_path / "extra.zip"
    _rewrite(good, extra, lambda n, d: d)
    with zipfile.ZipFile(extra, "a") as zf:
        zf.writestr("../evil.txt", "x")
    no_db = tmp_path / "nodb.zip"
    _rewrite(good, no_db, lambda n, d: None if n == "blockcode.db" else d)
    garbage = tmp_path / "garbage.zip"
    garbage.write_bytes(b"not a zip")
    for archive in (bad_sum, extra, no_db, garbage):
        with pytest.raises(backup.BackupError):
            backup.verify_backup(archive)
        assert admin.main(["restore", "--from", str(archive), "--force"]) == 2
    # повреждённая (не SQLite) база с верной контрольной суммой
    fake = tmp_path / "fake.zip"
    manifest = json.loads(zipfile.ZipFile(good).read("manifest.json"))
    import hashlib

    junk = b"SQLite format 3\x00" + b"\x00" * 100
    for f in manifest["files"]:
        if f["name"] == "blockcode.db":
            f["sha256"], f["size"] = hashlib.sha256(junk).hexdigest(), len(junk)
    _rewrite(good, fake, lambda n, d: json.dumps(manifest).encode() if n == "manifest.json"
             else (junk if n == "blockcode.db" else d))
    with pytest.raises(backup.BackupError):
        backup.verify_backup(fake)
