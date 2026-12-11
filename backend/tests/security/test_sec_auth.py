"""Тесты-эксплойты аутентификации облачного режима (SECURITY_REPORT SEC-01, SEC-04, SEC-05)."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

import pytest

PASSWORD = "correct-horse-battery"


def _register(cloud_user: Callable[..., Any], email: str) -> Any:
    return cloud_user(email)


def test_parallel_login_cannot_exceed_account_limit(cloud_user: Callable[..., Any],
                                                    monkeypatch: pytest.MonkeyPatch) -> None:
    """SEC-01: проверка лимита и запись попытки были разнесены (TOCTOU) — параллельные запросы
    проверяли пароль больше раз, чем разрешает лимит (5 за окно)."""
    from blockcode.accounts import passwords, service
    from blockcode.config import get_settings

    cloud_user("victim@example.org")
    limit = get_settings().login_max_per_account
    calls = 0
    lock = threading.Lock()
    real_verify = passwords.verify_password

    def slow_verify(h: str | None, pw: str) -> bool:
        nonlocal calls
        with lock:
            calls += 1
        time.sleep(0.15)  # окно гонки: Argon2 занимает десятки миллисекунд
        return real_verify(h, pw)

    monkeypatch.setattr(passwords, "verify_password", slow_verify)
    outcomes: list[str] = []

    def attempt(i: int) -> None:
        try:
            service.login("victim@example.org", f"wrong-password-{i}", ip=f"10.0.0.{i}", user_agent="t")
            outcomes.append("ok")
        except Exception as exc:  # noqa: BLE001
            outcomes.append(type(exc).__name__)

    threads = [threading.Thread(target=attempt, args=(i,)) for i in range(4 * limit)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert calls <= limit, f"пароль проверен {calls} раз при лимите {limit}"
    assert outcomes.count("RateLimited") >= 3 * limit


def test_successful_login_does_not_consume_ip_budget(cloud_user: Callable[..., Any]) -> None:
    from blockcode.accounts import service, store
    from blockcode.config import get_settings

    cloud_user("ok@example.org")
    for _ in range(3):
        service.login("ok@example.org", PASSWORD, ip="10.1.1.1", user_agent="t")
    assert store.count_attempts("login_ip", "10.1.1.1", get_settings().auth_window_minutes * 60) == 0


def test_current_password_checks_are_rate_limited(cloud_user: Callable[..., Any]) -> None:
    """SEC-04: похищенная сессия позволяла перебирать текущий пароль через смену пароля и удаление
    аккаунта без ограничения попыток."""
    alice = cloud_user("alice@example.org")
    codes = []
    for i in range(8):
        r = alice.post("/api/v2/account/password",
                       json={"current_password": f"wrong-guess-{i}", "new_password": "another-strong-pass"})
        codes.append(r.status_code)
    assert 429 in codes, codes
    r = alice.post("/api/v2/account/delete", json={"password": "wrong-guess-x"})
    assert r.status_code == 429
    # Правильный пароль после блокировки тоже отклоняется до конца окна
    r = alice.post("/api/v2/account/password",
                   json={"current_password": PASSWORD, "new_password": "another-strong-pass"})
    assert r.status_code == 429


def test_reset_request_does_not_reveal_accounts(cloud_user: Callable[..., Any],
                                                monkeypatch: pytest.MonkeyPatch) -> None:
    """SEC-05: при настроенной почте ответ на запрос сброса различался: для существующего email
    ошибка доставки давала 502 email_send_failed, для несуществующего — 200."""
    from blockcode.accounts import mail
    from blockcode.config import get_settings

    s = get_settings()
    monkeypatch.setattr(type(s), "smtp_configured", property(lambda self: True))
    sent = threading.Event()

    def failing_send(*a: Any, **k: Any) -> None:
        sent.set()
        raise mail.MailUnavailable("smtp down")

    monkeypatch.setattr(mail, "send_password_reset", failing_send)
    cloud_user("known@example.org")
    from fastapi.testclient import TestClient

    from blockcode.api.app import create_app

    with TestClient(create_app()) as anon:
        r1 = anon.post("/api/v2/auth/password-reset/request", json={"email": "known@example.org"})
        r2 = anon.post("/api/v2/auth/password-reset/request", json={"email": "nobody@example.org"})
    assert (r1.status_code, r1.json()) == (r2.status_code, r2.json())
    assert r1.status_code == 200
    assert sent.wait(5), "письмо существующему пользователю должно отправляться (в фоне)"
