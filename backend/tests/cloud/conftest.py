"""Прогон ключевых API-тестов в облачном режиме (OPE-005).

Фикстуры ``client`` и ``make_project`` переопределяются: ``client`` — TestClient вошедшего пользователя
облачного режима (cookie-сессия, CSRF-заголовок добавляется к каждому запросу), прямые вызовы хранилища
в тестах выполняются от имени того же пользователя (``acting_as``). Сами тесты импортируются из
модулей ``tests/test_*.py`` без изменений (см. ``test_cloud_api.py``).
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # импорт модулей tests/test_*.py

PASSWORD = "correct-horse-battery"


class CsrfTestClient(TestClient):
    """TestClient, который добавляет X-CSRF-Token из cookie bc_csrf (как api-клиент frontend)."""

    def build_request(self, method: str, url: Any, **kwargs: Any) -> Any:  # type: ignore[override]
        request = super().build_request(method, url, **kwargs)
        token = self.cookies.get("bc_csrf")
        if token and "x-csrf-token" not in request.headers:
            request.headers["X-CSRF-Token"] = token
        return request


@pytest.fixture
def cloud_identity(cloud_app: Any) -> Iterator[tuple[CsrfTestClient, str]]:
    with CsrfTestClient(cloud_app) as c:
        r = c.post("/api/v2/auth/register", json={"email": "cloud@example.org", "password": PASSWORD,
                                                  "name": "Облачный пользователь"})
        assert r.status_code == 201, r.text
        yield c, r.json()["user"]["id"]


@pytest.fixture
def client(cloud_identity: tuple[CsrfTestClient, str]) -> Iterator[CsrfTestClient]:
    yield cloud_identity[0]


@pytest.fixture(autouse=True)
def _as_cloud_user(request: pytest.FixtureRequest) -> Iterator[None]:
    """Прямые вызовы хранилища в тестах — от имени пользователя сессии."""
    from blockcode.accounts.context import acting_as

    _, uid = request.getfixturevalue("cloud_identity")
    with acting_as(uid):
        yield


@pytest.fixture
def make_project(cloud_identity: tuple[CsrfTestClient, str]) -> Callable[..., dict[str, Any]]:
    from blockcode.accounts.context import acting_as
    from blockcode.storage import projects

    _, uid = cloud_identity

    def factory(template_id: str = "empty_python", name: str = "Тестовый проект", **kw: Any) -> dict[str, Any]:
        with acting_as(uid):
            return projects.create_project(name, template_id, **kw)

    return factory
