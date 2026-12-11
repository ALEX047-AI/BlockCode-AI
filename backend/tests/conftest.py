"""Общие фикстуры тестов backend.

* ``data_dir`` (autouse) — изолированный каталог данных: ``BLOCKCODE_DATA_DIR`` указывает на временный
  каталог, настройки подменяются через ``set_settings``, соединения SQLite сбрасываются до и после теста.
  Тесты никогда не пишут в ``~/.blockcode``.
* ``client`` — ``TestClient(create_app())`` поверх изолированного каталога.
* ``make_project`` — фабрика проектов через хранилище: ``make_project("calc_engine", name="Демо")``.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from blockcode import config
from blockcode.config import Settings, set_settings
from blockcode.storage.db import reset_connections


@pytest.fixture(autouse=True)
def data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    path = (tmp_path / "bc-data").resolve()
    monkeypatch.setenv("BLOCKCODE_DATA_DIR", str(path))
    previous = config._settings
    reset_connections()
    set_settings(Settings(data_dir=path))
    yield path
    reset_connections()
    config._settings = previous


@pytest.fixture
def client(data_dir: Path) -> Iterator[TestClient]:
    from blockcode.api.app import create_app

    with TestClient(create_app()) as c:
        yield c


@pytest.fixture
def make_project(data_dir: Path) -> Callable[..., dict[str, Any]]:
    from blockcode.storage import projects

    def factory(template_id: str = "empty_python", name: str = "Тестовый проект", **kw: Any) -> dict[str, Any]:
        return projects.create_project(name, template_id, **kw)

    return factory


# ------------------------------------------------------------------ облачный режим (OPE-005)

class CloudUser:
    """Клиент одного пользователя облачного режима: свой cookie-jar и CSRF-заголовок."""

    def __init__(self, client: TestClient, email: str, user: dict[str, Any]) -> None:
        self.client = client
        self.email = email
        self.user = user

    def csrf(self) -> dict[str, str]:
        token = self.client.cookies.get("bc_csrf")
        return {"X-CSRF-Token": token} if token else {}

    def request(self, method: str, url: str, **kw: Any) -> Any:
        headers = {**self.csrf(), **kw.pop("headers", {})}
        return self.client.request(method, url, headers=headers, **kw)

    def get(self, url: str, **kw: Any) -> Any:
        return self.request("GET", url, **kw)

    def post(self, url: str, **kw: Any) -> Any:
        return self.request("POST", url, **kw)

    def put(self, url: str, **kw: Any) -> Any:
        return self.request("PUT", url, **kw)

    def patch(self, url: str, **kw: Any) -> Any:
        return self.request("PATCH", url, **kw)

    def delete(self, url: str, **kw: Any) -> Any:
        return self.request("DELETE", url, **kw)


CLOUD_PASSWORD = "correct-horse-battery"


@pytest.fixture
def cloud_settings(data_dir: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    """Облачный режим поверх изолированного каталога (лимиты регистрации подняты для тестов)."""
    from blockcode.accounts import quotas

    monkeypatch.setenv("BLOCKCODE_MODE", "cloud")
    reset_connections()
    s = Settings(data_dir=data_dir, register_max_per_ip=1000, login_max_per_ip=1000)
    set_settings(s)
    quotas.reset()
    return s


@pytest.fixture
def cloud_app(cloud_settings: Settings) -> Any:
    from blockcode.api.app import create_app

    return create_app()


@pytest.fixture
def cloud_user(cloud_app: Any) -> Iterator[Callable[..., CloudUser]]:
    """Фабрика зарегистрированных пользователей: ``alice = cloud_user("alice@example.org")``."""
    clients: list[TestClient] = []

    def factory(email: str, name: str = "Тест", password: str = CLOUD_PASSWORD) -> CloudUser:
        c = TestClient(cloud_app)
        c.__enter__()
        clients.append(c)
        r = c.post("/api/v2/auth/register", json={"email": email, "password": password, "name": name})
        assert r.status_code == 201, r.text
        return CloudUser(c, email, r.json()["user"])

    yield factory
    for c in clients:
        c.__exit__(None, None, None)
