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
