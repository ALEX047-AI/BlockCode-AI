"""Защита входа backend (QA OPE-004): заголовок Host (DNS rebinding) и лимит размера тела, в том числе chunked."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from blockcode import config


def test_foreign_host_rejected(client: TestClient) -> None:
    r = client.get("/api/v2/projects", headers={"Host": "evil.example:8765"})
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "forbidden_host"


@pytest.mark.parametrize("host", ["127.0.0.1:8765", "localhost:5173", "[::1]:8765", "LOCALHOST"])
def test_local_hosts_allowed(client: TestClient, host: str) -> None:
    assert client.get("/api/v2/projects", headers={"Host": host}).status_code == 200


def test_non_loopback_bind_skips_host_check(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BLOCKCODE_ALLOWED_HOSTS", raising=False)
    monkeypatch.setattr(config.get_settings(), "host", "0.0.0.0")
    assert client.get("/api/v2/projects", headers={"Host": "192.168.1.20:8765"}).status_code == 200


@pytest.fixture
def small_limits() -> Iterator[None]:
    s = config.get_settings()
    old = (s.max_request_bytes, s.max_import_bytes)
    s.max_request_bytes, s.max_import_bytes = 1000, 5000
    yield
    s.max_request_bytes, s.max_import_bytes = old


def test_body_limit_with_content_length(client: TestClient, small_limits: None) -> None:
    r = client.post("/api/v2/analyze", content=b"{" + b" " * 2000 + b"}", headers={"Content-Type": "application/json"})
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "limit_exceeded"


def test_body_limit_chunked_without_content_length(client: TestClient, small_limits: None) -> None:
    def gen() -> Iterator[bytes]:
        for _ in range(10):
            yield b" " * 500

    r = client.post("/api/v2/analyze", content=gen(), headers={"Content-Type": "application/json"})
    assert r.status_code == 413


def test_import_route_has_larger_limit(client: TestClient, small_limits: None) -> None:
    # 3000 байт больше обычного лимита, но меньше лимита импорта: дальше работает проверка архива (422).
    r = client.post("/api/v2/projects/import", files={"file": ("x.bcproj.zip", b"0" * 3000, "application/zip")})
    assert r.status_code != 413
    r = client.post("/api/v2/projects/import", files={"file": ("x.bcproj.zip", b"0" * 6000, "application/zip")})
    assert r.status_code == 413


def test_normal_request_passes(client: TestClient) -> None:
    r = client.post("/api/v2/analyze", json={"files": {"main.py": "print(1)\n"}})
    assert r.status_code == 200
