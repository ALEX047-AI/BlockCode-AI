"""Проверки готовности (readiness) и усиление песочницы для развёртывания (OPE-005, deploy/).

* ``GET /api/ready`` и ``GET /api/v2/ready`` — 200, когда каталог данных и база доступны; 503 с причиной,
  когда нет; публичны и в облачном режиме (оркестратор проверяет без сессии).
* Процесс песочницы на Linux повышает свой ``oom_score_adj``: при нехватке памяти контейнера ядро
  завершает программу пользователя, а не сервер.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient


@pytest.mark.parametrize("url", ["/api/ready", "/api/v2/ready"])
def test_ready_ok(client: TestClient, url: str) -> None:
    r = client.get(url)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "ready"
    assert body["mode"] == "local"
    assert body["checks"] == {"data_dir": "ok", "database": "ok"}
    assert body["version"]


def test_ready_reports_unwritable_data_dir(client: TestClient, data_dir: Path,
                                           monkeypatch: pytest.MonkeyPatch) -> None:
    real_write = Path.write_text

    def failing_write(self: Path, *args: Any, **kwargs: Any) -> int:
        if self.name.startswith(".ready-"):
            raise PermissionError(13, "Permission denied")
        return real_write(self, *args, **kwargs)

    monkeypatch.setattr(Path, "write_text", failing_write)
    r = client.get("/api/v2/ready")
    assert r.status_code == 503
    body = r.json()
    assert body["status"] == "not_ready"
    assert body["checks"]["data_dir"].startswith("failed:")
    assert body["checks"]["database"] == "ok"


def test_ready_reports_database_failure(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    import sqlite3
    from contextlib import contextmanager

    from blockcode.storage import db

    @contextmanager
    def broken() -> Any:
        raise sqlite3.OperationalError("unable to open database file")
        yield  # pragma: no cover

    monkeypatch.setattr(db, "reading", broken)
    r = client.get("/api/ready")
    assert r.status_code == 503
    assert r.json()["checks"]["database"] == "failed: unable to open database file"


def test_ready_checks_static_dirs(data_dir: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from blockcode.api.app import create_app

    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text('<div id="root"></div>', encoding="utf-8")
    monkeypatch.setenv("BLOCKCODE_STATIC_DIR", str(web))
    with TestClient(create_app()) as c:
        r = c.get("/api/ready")
        assert r.status_code == 200
        assert r.json()["checks"]["static"] == "ok"
        # Каталог сборки исчез после старта (неудачное обновление тома) — экземпляр не готов
        (web / "index.html").unlink()
        r = c.get("/api/ready")
        assert r.status_code == 503
        assert "BLOCKCODE_STATIC_DIR" in r.json()["checks"]["static"]


def test_ready_and_health_public_in_cloud(cloud_app: Any) -> None:
    with TestClient(cloud_app) as c:
        for url in ("/api/ready", "/api/v2/ready", "/api/health", "/api/v2/health"):
            r = c.get(url)
            assert r.status_code == 200, (url, r.text)
        assert c.get("/api/ready").json()["mode"] == "cloud"
        # Остальное API без сессии закрыто
        assert c.get("/api/v2/projects").status_code == 401


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="oom_score_adj есть только в Linux")
def test_sandbox_child_raises_oom_score() -> None:
    code = (
        "from blockcode.core.sandbox import _apply_rlimits\n"
        "from blockcode.core.interpreter import Limits\n"
        "applied = _apply_rlimits(Limits())\n"
        "print(open('/proc/self/oom_score_adj').read().strip(), 'oom_score_adj' in applied)\n"
    )
    backend = Path(__file__).resolve().parent.parent
    env = {**os.environ, "PYTHONPATH": str(backend)}
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=env, timeout=60,
                         check=True)
    assert out.stdout.split() == ["1000", "True"]
