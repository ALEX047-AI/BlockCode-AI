"""Обход всех маршрутов облачного режима (внутренняя проверка): без сессии → 401, изменяющий запрос
с сессией, но без CSRF-токена → 403, с чужим Origin → 403. Новый маршрут попадёт в обход автоматически
(перечисление через OpenAPI)."""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

from fastapi.testclient import TestClient

UNSAFE = {"post", "put", "patch", "delete"}


def _routes(app: Any) -> list[tuple[str, str]]:
    out = []
    for path, item in app.openapi()["paths"].items():
        concrete = re.sub(r"\{[^}]+\}", "x1", path)
        for method in item:
            out.append((method, concrete))
    return out


def test_every_private_route_requires_session(cloud_app: Any) -> None:
    from blockcode.accounts.middleware import is_public_path

    with TestClient(cloud_app) as anon:
        checked = 0
        for method, path in _routes(cloud_app):
            if is_public_path(path):
                continue
            r = anon.request(method.upper(), path, json={})
            assert r.status_code == 401, (method, path, r.status_code)
            checked += 1
    assert checked > 60


def test_every_unsafe_route_requires_csrf_and_origin(cloud_user: Callable[..., Any], cloud_app: Any) -> None:
    from blockcode.accounts.middleware import CSRF_EXEMPT

    alice = cloud_user("alice@example.org")
    checked = 0
    for method, path in _routes(cloud_app):
        if method not in UNSAFE or path in CSRF_EXEMPT:
            continue
        r = alice.client.request(method.upper(), path, json={})  # cookie-сессия есть, заголовка нет
        assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed", (method, path, r.status_code)
        r = alice.request(method.upper(), path, json={}, headers={"Origin": "https://evil.example"})
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden_origin", (method, path)
        checked += 1
    assert checked > 40
    # Сессия после этого жива: отказ CSRF не разлогинивает
    assert alice.get("/api/v2/account").status_code == 200


def test_csrf_token_of_other_session_is_rejected(cloud_user: Callable[..., Any]) -> None:
    alice = cloud_user("alice@example.org")
    bob = cloud_user("bob@example.org")
    r = alice.client.post("/api/v2/projects", json={"name": "A", "template_id": "empty_python"},
                          headers={"X-CSRF-Token": bob.client.cookies.get("bc_csrf")})
    assert r.status_code == 403
