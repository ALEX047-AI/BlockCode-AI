"""Учётные записи и сессии облачного режима (OPE-005): регистрация, вход, выход, профиль, пароль,
сессии, CSRF, ограничение попыток, сброс пароля, удаление и экспорт, режим local без входа."""

from __future__ import annotations

import io
import json
import time
import zipfile

import pytest
from fastapi.testclient import TestClient

from blockcode.accounts import passwords, service, store
from blockcode.accounts.context import acting_as
from blockcode.config import Settings, set_settings
from blockcode.storage.db import get_conn, reset_connections

CLOUD_PASSWORD = "correct-horse-battery"  # как в conftest.py

V2 = "/api/v2"


# ------------------------------------------------------------------ local

def test_local_mode_has_no_login(client):
    sysinfo = client.get(f"{V2}/system").json()
    assert sysinfo["mode"] == "local" and sysinfo["auth_required"] is False
    assert sysinfo["features"]["accounts"] is False
    # данные доступны без сессии, как в rc.1
    assert client.get(f"{V2}/projects").status_code == 200
    assert client.get(f"{V2}/auth/session").json()["authenticated"] is True
    r = client.post(f"{V2}/auth/register", json={"email": "a@example.org", "password": CLOUD_PASSWORD, "name": "A"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "cloud_only"
    assert client.get(f"{V2}/account").json()["error"]["code"] == "cloud_only"


def test_invalid_mode_rejected(monkeypatch):
    monkeypatch.setenv("BLOCKCODE_MODE", "server")
    with pytest.raises(ValueError):
        Settings()


# ------------------------------------------------------------------ пароли

def test_argon2id_hash_and_policy():
    h = passwords.hash_password("long enough password")
    assert h.startswith("$argon2id$")
    assert passwords.verify_password(h, "long enough password")
    assert not passwords.verify_password(h, "wrong password!!")
    assert not passwords.verify_password(None, "long enough password")
    assert passwords.password_problem("short") is not None
    assert passwords.password_problem("a@example.org", email="A@example.org") is not None
    assert passwords.password_problem("x" * 300) is not None
    assert passwords.password_problem("ten chars!") is None


# ------------------------------------------------------------------ облако: доступ без сессии

def test_cloud_requires_session(cloud_app):
    with TestClient(cloud_app) as c:
        assert c.get("/api/health").status_code == 200
        assert c.get(f"{V2}/health").status_code == 200
        info = c.get(f"{V2}/system").json()
        assert info["mode"] == "cloud" and info["auth_required"] and info["user"] is None
        assert info["features"]["password_reset_email"] is False  # SMTP не настроен
        assert info["features"]["email_verification"] is False
        assert info["features"]["test_provider"] is False
        for method, url in (("GET", f"{V2}/projects"), ("GET", f"{V2}/settings"), ("GET", f"{V2}/ai/profiles"),
                            ("POST", "/api/analyze"), ("POST", "/api/execute"), ("POST", f"{V2}/execute"),
                            ("GET", f"{V2}/inbox"), ("GET", f"{V2}/account")):
            r = c.request(method, url, json={"code": "print(1)"})
            assert r.status_code == 401, (method, url)
            assert r.json()["error"]["code"] == "auth_required"
        assert c.get(f"{V2}/auth/session").json()["authenticated"] is False


def test_register_login_logout_cycle(cloud_user, cloud_app):
    alice = cloud_user("Alice@Example.org", name="Алиса")
    assert alice.user["email"] == "alice@example.org" and alice.user["name"] == "Алиса"
    jar = alice.client.cookies
    assert jar.get("bc_session") and jar.get("bc_csrf")
    assert alice.get(f"{V2}/auth/session").json()["user"]["id"] == alice.user["id"]
    assert alice.get(f"{V2}/system").json()["user"]["email"] == "alice@example.org"
    assert alice.get(f"{V2}/projects").json() == []
    # cookie: HttpOnly, SameSite=Lax; без https — без Secure (BLOCKCODE_COOKIE_SECURE=auto)
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": CLOUD_PASSWORD})
        assert r.status_code == 200
        cookies = r.headers.get_list("set-cookie")
        sess = next(h for h in cookies if h.startswith("bc_session="))
        assert "HttpOnly" in sess and "SameSite=lax" in sess and "Secure" not in sess
        csrf = next(h for h in cookies if h.startswith("bc_csrf="))
        assert "HttpOnly" not in csrf
    # выход отзывает сессию: тот же токен больше не действует
    token = alice.client.cookies.get("bc_session")
    assert alice.post(f"{V2}/auth/logout").json() == {"logged_out": True}
    with TestClient(cloud_app) as c:
        c.cookies.set("bc_session", token)
        assert c.get(f"{V2}/projects").status_code == 401
    # повторный вход
    r = alice.client.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": CLOUD_PASSWORD})
    assert r.status_code == 200 and alice.get(f"{V2}/projects").status_code == 200


def test_session_secrets_not_stored_in_clear(cloud_user):
    alice = cloud_user("alice@example.org")
    token = alice.client.cookies.get("bc_session")
    csrf = alice.client.cookies.get("bc_csrf")
    dump = "\n".join(get_conn().iterdump())
    assert token not in dump and csrf not in dump and CLOUD_PASSWORD not in dump
    assert store.token_hash(token) in dump


def test_secure_cookie_setting(cloud_settings, cloud_app):
    cloud_settings.cookie_secure = "1"
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/register", json={"email": "s@example.org", "password": CLOUD_PASSWORD, "name": "S"})
        assert all("Secure" in h for h in r.headers.get_list("set-cookie"))
    cloud_settings.cookie_secure = "auto"
    with TestClient(cloud_app, base_url="https://testserver") as c:
        r = c.post(f"{V2}/auth/register", json={"email": "t@example.org", "password": CLOUD_PASSWORD, "name": "T"})
        assert all("Secure" in h for h in r.headers.get_list("set-cookie"))


def test_register_validation_and_duplicates(cloud_user, cloud_app):
    cloud_user("dup@example.org")
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/register", json={"email": "DUP@example.org", "password": CLOUD_PASSWORD, "name": "X"})
        assert r.status_code == 409 and r.json()["error"]["code"] == "email_taken"
        r = c.post(f"{V2}/auth/register", json={"email": "not-an-email", "password": CLOUD_PASSWORD, "name": "X"})
        assert r.json()["error"]["code"] == "invalid_email"
        r = c.post(f"{V2}/auth/register", json={"email": "w@example.org", "password": "short", "name": "X"})
        assert r.json()["error"]["code"] == "weak_password"
        r = c.post(f"{V2}/auth/register", json={"email": "n@example.org", "password": CLOUD_PASSWORD, "name": " "})
        assert r.json()["error"]["code"] == "invalid_name"


def test_registration_closed(cloud_settings, cloud_app):
    cloud_settings.registration = "closed"
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/register", json={"email": "a@example.org", "password": CLOUD_PASSWORD, "name": "A"})
        assert r.status_code == 403 and r.json()["error"]["code"] == "registration_closed"
        assert c.get(f"{V2}/system").json()["features"]["registration"] is False


def test_login_errors_do_not_reveal_accounts(cloud_user, cloud_app):
    cloud_user("bob@example.org")
    with TestClient(cloud_app) as c:
        a = c.post(f"{V2}/auth/login", json={"email": "bob@example.org", "password": "wrong-password-1"})
        b = c.post(f"{V2}/auth/login", json={"email": "nobody@example.org", "password": "wrong-password-1"})
        assert a.status_code == b.status_code == 401
        assert a.json()["error"]["message"] == b.json()["error"]["message"]
        assert a.json()["error"]["code"] == "invalid_credentials"


def test_login_creates_new_session_fixation(cloud_user, cloud_app):
    """Вход всегда выдаёт новый токен; токен, бывший в браузере до входа, отзывается."""
    alice = cloud_user("alice@example.org")
    old = alice.client.cookies.get("bc_session")
    r = alice.client.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": CLOUD_PASSWORD})
    new = alice.client.cookies.get("bc_session")
    assert r.status_code == 200 and new != old
    with TestClient(cloud_app) as c:
        c.cookies.set("bc_session", old)
        assert c.get(f"{V2}/projects").status_code == 401
        # подставленный злоумышленником произвольный токен не становится сессией
        c.cookies.set("bc_session", "attacker-chosen-token")
        assert c.get(f"{V2}/projects").status_code == 401


def test_csrf_double_submit(cloud_user):
    alice = cloud_user("alice@example.org")
    c = alice.client
    r = c.post(f"{V2}/projects", json={"name": "Без токена"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
    r = c.post(f"{V2}/projects", json={"name": "Чужой токен"}, headers={"X-CSRF-Token": "forged"})
    assert r.status_code == 403
    assert alice.post(f"{V2}/projects", json={"name": "С токеном"}).status_code == 200
    # Origin guard (ADR-015) действует и для cookie-сессии
    r = alice.post(f"{V2}/projects", json={"name": "Чужой сайт"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden_origin"
    # GET без токена разрешён
    assert c.get(f"{V2}/projects").status_code == 200


def test_session_expiry_and_sliding_renewal(cloud_user, cloud_settings):
    alice = cloud_user("alice@example.org")
    token = alice.client.cookies.get("bc_session")
    sess = store.session_by_token(token)
    assert sess is not None
    # скользящее продление: после бездействия > 1 мин срок сдвигается
    with get_conn() as conn:
        conn.execute("UPDATE user_sessions SET last_seen_at=?, expires_at=? WHERE id=?",
                     (time.time() - 3600, time.time() + 10, sess.id))
    assert alice.get(f"{V2}/projects").status_code == 200
    renewed = store.session_by_token(token)
    assert renewed is not None and renewed.expires_at > time.time() + 3600
    # истёкшая сессия
    with get_conn() as conn:
        conn.execute("UPDATE user_sessions SET expires_at=? WHERE id=?", (time.time() - 1, sess.id))
    r = alice.get(f"{V2}/projects")
    assert r.status_code == 401 and "bc_session=" in r.headers.get("set-cookie", "")
    # абсолютный срок не продлевается
    alice.client.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": CLOUD_PASSWORD})
    s2 = store.session_by_token(alice.client.cookies.get("bc_session"))
    assert s2 is not None
    with get_conn() as conn:
        conn.execute("UPDATE user_sessions SET last_seen_at=?, absolute_expires_at=? WHERE id=?",
                     (time.time() - 3600, time.time() - 1, s2.id))
    assert alice.get(f"{V2}/projects").status_code == 401


def test_profile_password_and_sessions(cloud_user, cloud_app):
    alice = cloud_user("alice@example.org", name="Алиса")
    assert alice.patch(f"{V2}/account", json={"name": "Алиса Петровна"}).json()["name"] == "Алиса Петровна"
    # вторая сессия (другое устройство)
    other = TestClient(cloud_app)
    other.__enter__()
    try:
        assert other.post(f"{V2}/auth/login", json={"email": "alice@example.org",
                                                     "password": CLOUD_PASSWORD}).status_code == 200
        sessions = alice.get(f"{V2}/account/sessions").json()
        assert len(sessions) == 2 and sum(s["current"] for s in sessions) == 1
        assert all("token" not in json.dumps(s) for s in sessions)
        # отзыв чужой (другой) сессии
        foreign = next(s for s in sessions if not s["current"])
        assert alice.delete(f"{V2}/account/sessions/{foreign['id']}").json()["revoked"] is True
        assert other.get(f"{V2}/projects").status_code == 401
        assert alice.delete(f"{V2}/account/sessions/{foreign['id']}").status_code == 404
        # смена пароля: неверный текущий
        r = alice.post(f"{V2}/account/password", json={"current_password": "wrong-password",
                                                        "new_password": "new-password-123"})
        assert r.status_code == 403 and r.json()["error"]["code"] == "invalid_password"
        # снова вторая сессия, затем смена пароля отзывает прочие
        other.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": CLOUD_PASSWORD})
        r = alice.post(f"{V2}/account/password", json={"current_password": CLOUD_PASSWORD,
                                                        "new_password": "new-password-123"})
        assert r.json() == {"changed": True, "revoked_sessions": 1}
        assert other.get(f"{V2}/projects").status_code == 401
        assert alice.get(f"{V2}/projects").status_code == 200  # текущая сессия сохранена
        r = other.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": CLOUD_PASSWORD})
        assert r.status_code == 401
        r = other.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": "new-password-123"})
        assert r.status_code == 200
    finally:
        other.__exit__(None, None, None)


def test_sessions_of_other_user_cannot_be_revoked(cloud_user):
    alice = cloud_user("alice@example.org")
    bob = cloud_user("bob@example.org")
    a_sid = alice.get(f"{V2}/account/sessions").json()[0]["id"]
    assert bob.delete(f"{V2}/account/sessions/{a_sid}").status_code == 404
    assert alice.get(f"{V2}/projects").status_code == 200


# ------------------------------------------------------------------ ограничение попыток

def test_login_rate_limit_per_account(cloud_user, cloud_settings, cloud_app):
    cloud_settings.login_max_per_account = 3
    cloud_user("victim@example.org")
    with TestClient(cloud_app) as c:
        for _ in range(3):
            assert c.post(f"{V2}/auth/login", json={"email": "victim@example.org",
                                                    "password": "bad-password-x"}).status_code == 401
        r = c.post(f"{V2}/auth/login", json={"email": "victim@example.org", "password": CLOUD_PASSWORD})
        assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited"
        assert r.json()["error"]["details"]["retry_after"] >= 1
    # после окна — снова можно (сдвигаем попытки в прошлое)
    with get_conn() as conn:
        conn.execute("UPDATE auth_attempts SET at = at - 3600")
    with TestClient(cloud_app) as c:
        assert c.post(f"{V2}/auth/login", json={"email": "victim@example.org",
                                                "password": CLOUD_PASSWORD}).status_code == 200
        # успешный вход сбрасывает счётчик аккаунта
        assert store.count_attempts("login_account", "victim@example.org", 900) == 0


def test_login_rate_limit_per_ip(cloud_user, cloud_settings, cloud_app):
    cloud_settings.login_max_per_ip = 4
    cloud_user("ip@example.org")
    with TestClient(cloud_app) as c:
        for i in range(4):
            c.post(f"{V2}/auth/login", json={"email": f"u{i}@example.org", "password": "bad-password-x"})
        r = c.post(f"{V2}/auth/login", json={"email": "ip@example.org", "password": CLOUD_PASSWORD})
        assert r.status_code == 429


def test_register_rate_limit_per_ip(cloud_settings, cloud_app):
    cloud_settings.register_max_per_ip = 2
    with TestClient(cloud_app) as c:
        for i in range(2):
            r = c.post(f"{V2}/auth/register", json={"email": f"r{i}@example.org", "password": CLOUD_PASSWORD,
                                                    "name": "R"})
            assert r.status_code == 201
        r = c.post(f"{V2}/auth/register", json={"email": "r9@example.org", "password": CLOUD_PASSWORD, "name": "R"})
        assert r.status_code == 429


# ------------------------------------------------------------------ восстановление доступа

def test_password_reset_without_smtp_is_honest(cloud_user, cloud_app):
    cloud_user("alice@example.org")
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/password-reset/request", json={"email": "alice@example.org"})
        assert r.status_code == 503 and r.json()["error"]["code"] == "email_unavailable"
        assert "администратор" in r.json()["error"]["message"]


def test_admin_reset_token_flow(cloud_user, cloud_app, capsys):
    from blockcode import admin

    alice = cloud_user("alice@example.org")
    assert admin.main(["reset-password", "--email", "alice@example.org"]) == 0
    out = capsys.readouterr().out
    token = out.strip().splitlines()[1]
    assert token not in "\n".join(get_conn().iterdump())  # в БД только хеш
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/password-reset/confirm", json={"token": token, "new_password": "short"})
        assert r.json()["error"]["code"] == "weak_password"
        r = c.post(f"{V2}/auth/password-reset/confirm", json={"token": token, "new_password": "reset-password-123"})
        assert r.status_code == 200 and r.json() == {"reset": True}
        # одноразовый
        r = c.post(f"{V2}/auth/password-reset/confirm", json={"token": token, "new_password": "another-pass-123"})
        assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_reset_token"
    # все сессии отозваны, новый пароль действует
    assert alice.get(f"{V2}/projects").status_code == 401
    r = alice.client.post(f"{V2}/auth/login", json={"email": "alice@example.org", "password": "reset-password-123"})
    assert r.status_code == 200


def test_reset_token_expires(cloud_user, cloud_app):
    cloud_user("alice@example.org")
    token, _, _ = service.create_reset_token("alice@example.org", created_by="admin")
    with get_conn() as conn:
        conn.execute("UPDATE password_resets SET expires_at=?", (time.time() - 1,))
    with TestClient(cloud_app) as c:
        r = c.post(f"{V2}/auth/password-reset/confirm", json={"token": token, "new_password": "reset-password-123"})
        assert r.json()["error"]["code"] == "invalid_reset_token"


def test_smtp_reset_sends_mail_only_when_configured(cloud_user, cloud_settings, cloud_app, monkeypatch):
    from blockcode.accounts import mail

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(mail, "send_password_reset", lambda to, link, ttl: sent.append((to, link)))
    cloud_settings.smtp_host, cloud_settings.smtp_from = "smtp.example.org", "noreply@example.org"
    cloud_settings.public_url = "https://ide.example.org/app"
    cloud_user("alice@example.org")
    with TestClient(cloud_app) as c:
        assert c.get(f"{V2}/system").json()["features"]["password_reset_email"] is True
        assert c.post(f"{V2}/auth/password-reset/request", json={"email": "alice@example.org"}).json() == \
            {"requested": True}
        # для неизвестного email — тот же ответ, письма нет
        assert c.post(f"{V2}/auth/password-reset/request", json={"email": "ghost@example.org"}).json() == \
            {"requested": True}
    assert len(sent) == 1 and sent[0][0] == "alice@example.org"
    assert sent[0][1].startswith("https://ide.example.org/app/reset?token=")


# ------------------------------------------------------------------ удаление и экспорт

def test_delete_account_removes_all_user_data(cloud_user):
    alice = cloud_user("alice@example.org")
    bob = cloud_user("bob@example.org")
    pid = alice.post(f"{V2}/projects", json={"name": "Проект Алисы"}).json()["id"]
    bob_pid = bob.post(f"{V2}/projects", json={"name": "Проект Боба"}).json()["id"]
    alice.put(f"{V2}/settings", json={"theme": "light"})
    alice.post(f"{V2}/projects/{pid}/changesets", json={
        "title": "t", "origin": {"kind": "user"}, "files": [{"path": "x.py", "new_content": "x = 1\n"}]})
    r = alice.post(f"{V2}/account/delete", json={"password": "wrong-password"})
    assert r.status_code == 403
    r = alice.post(f"{V2}/account/delete", json={"password": CLOUD_PASSWORD})
    assert r.status_code == 200 and r.json() == {"deleted": True}
    conn = get_conn()
    uid = alice.user["id"]
    assert conn.execute("SELECT COUNT(*) FROM users WHERE id=?", (uid,)).fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM user_sessions WHERE user_id=?", (uid,)).fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM projects WHERE id=?", (pid,)).fetchone()[0] == 0
    for table in ("project_files", "project_revisions", "changesets", "file_snapshots"):
        assert conn.execute(f"SELECT COUNT(*) FROM {table} WHERE project_id=?", (pid,)).fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM user_settings WHERE owner_id=?", (uid,)).fetchone()[0] == 0
    assert alice.get(f"{V2}/projects").status_code == 401
    # данные другого пользователя не затронуты
    assert [p["id"] for p in bob.get(f"{V2}/projects").json()] == [bob_pid]


def test_delete_account_is_transactional(cloud_user, monkeypatch):
    alice = cloud_user("alice@example.org")
    pid = alice.post(f"{V2}/projects", json={"name": "Проект"}).json()["id"]
    original = service.delete_user_data

    def failing(conn, user_id):
        original(conn, user_id)
        raise RuntimeError("сбой посередине")

    monkeypatch.setattr(service, "delete_user_data", failing)
    with pytest.raises(RuntimeError):
        service.delete_account(alice.user["id"], CLOUD_PASSWORD)
    conn = get_conn()
    assert conn.execute("SELECT COUNT(*) FROM projects WHERE id=?", (pid,)).fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM users WHERE id=?", (alice.user["id"],)).fetchone()[0] == 1


def test_export_user_data(cloud_user):
    alice = cloud_user("alice@example.org", name="Алиса")
    pid = alice.post(f"{V2}/projects", json={"name": "Экспорт"}).json()["id"]
    alice.put(f"{V2}/settings", json={"theme": "light"})
    r = alice.post(f"{V2}/ai/profiles", json={"name": "Мой", "provider": "openrouter",
                                              "api_key": "sk-or-v1-QAFAKEKEY0000000000000000", "key_storage": "session"})
    assert r.status_code == 200, r.text
    r = alice.get(f"{V2}/account/export")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    zf = zipfile.ZipFile(io.BytesIO(r.content))
    names = set(zf.namelist())
    assert {"account.json", "settings.json", "ai_profiles.json", f"projects/{pid}.bcproj.zip"} <= names
    account = json.loads(zf.read("account.json"))
    assert account["account"]["email"] == "alice@example.org" and "password_hash" not in json.dumps(account)
    assert json.loads(zf.read("settings.json"))["theme"] == "light"
    profiles = zf.read("ai_profiles.json").decode()
    assert "QAFAKEKEY" not in profiles and "key_ref" not in profiles
    assert json.loads(profiles)["profiles"][0]["name"] == "Мой"
    inner = zipfile.ZipFile(io.BytesIO(zf.read(f"projects/{pid}.bcproj.zip")))
    assert "manifest.json" in inner.namelist()


# ------------------------------------------------------------------ admin CLI и миграция local → cloud

def test_admin_create_user_and_assign_local_data(data_dir, monkeypatch, capsys):
    from blockcode import admin
    from blockcode.storage import projects

    # данные, созданные в локальном режиме
    local_pid = projects.create_project("Локальный проект")["id"]
    monkeypatch.setenv("BLOCKCODE_MODE", "cloud")
    reset_connections()
    set_settings(Settings(data_dir=data_dir))
    monkeypatch.setattr("sys.stdin", io.StringIO("admin-password-123\n"))
    assert admin.main(["create-user", "--email", "owner@example.org", "--name", "Владелец", "--password-stdin"]) == 0
    assert "admin-password-123" not in capsys.readouterr().out
    user = store.find_user_by_email("owner@example.org")
    assert user is not None and passwords.verify_password(user.password_hash, "admin-password-123")
    with acting_as(user.id):
        assert projects.list_projects() == []
    assert admin.main(["assign-local-data", "--email", "owner@example.org"]) == 0
    with acting_as(user.id):
        assert [p["id"] for p in projects.list_projects()] == [local_pid]
    assert admin.main(["list-users"]) == 0
    assert "owner@example.org" in capsys.readouterr().out


def test_smtp_sender_uses_starttls_and_reports_failures(cloud_settings, monkeypatch):
    from blockcode.accounts import mail

    with pytest.raises(mail.MailUnavailable):
        mail.send_password_reset("a@example.org", "token", 60)  # SMTP не настроен
    cloud_settings.smtp_host, cloud_settings.smtp_from = "smtp.example.org", "noreply@example.org"
    cloud_settings.smtp_user, cloud_settings.smtp_password = "user", "pw"
    sent: list[object] = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            assert (host, port) == ("smtp.example.org", 587)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def starttls(self, context):
            sent.append("starttls")

        def login(self, user, password):
            sent.append(("login", user))

        def send_message(self, msg):
            sent.append(msg)

    monkeypatch.setattr(mail.smtplib, "SMTP", FakeSMTP)
    mail.send_password_reset("a@example.org", "https://ide.example.org/reset?token=t", 60)
    assert sent[0] == "starttls" and sent[1] == ("login", "user")
    msg = sent[2]
    assert msg["To"] == "a@example.org" and "reset?token=t" in msg.get_content()

    class BrokenSMTP(FakeSMTP):
        def send_message(self, msg):
            raise OSError("connection refused")

    monkeypatch.setattr(mail.smtplib, "SMTP", BrokenSMTP)
    with pytest.raises(mail.MailUnavailable):
        mail.send_password_reset("a@example.org", "t", 60)
