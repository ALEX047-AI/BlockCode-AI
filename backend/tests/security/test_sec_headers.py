"""SEC-03: заголовки безопасности backend (API, SPA, ответы Guard) — регрессионный тест-эксплойт.

До исправления ответы backend не содержали X-Content-Type-Options, защиты от встраивания во фрейм
(clickjacking), Referrer-Policy (утечка токена сброса ``/reset?token=…`` через Referer) и CSP.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


def _assert_common(headers: object) -> None:
    h = headers  # httpx.Headers
    assert h.get("x-content-type-options") == "nosniff"  # type: ignore[attr-defined]
    assert h.get("x-frame-options") == "DENY"  # type: ignore[attr-defined]
    assert h.get("referrer-policy") == "same-origin"  # type: ignore[attr-defined]
    csp = h.get("content-security-policy") or ""  # type: ignore[attr-defined]
    assert "frame-ancestors 'none'" in csp
    assert "object-src 'none'" in csp or "default-src 'none'" in csp


def test_api_responses_have_security_headers(client: TestClient) -> None:
    r = client.get("/api/v2/health")
    _assert_common(r.headers)
    assert "default-src 'none'" in r.headers["content-security-policy"]
    assert "no-store" in r.headers.get("cache-control", "")


def test_guard_rejections_have_security_headers(client: TestClient) -> None:
    r = client.post("/api/v2/projects", json={}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    _assert_common(r.headers)


def test_spa_html_has_csp(tmp_path: Path, data_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>x</title>", encoding="utf-8")
    monkeypatch.setenv("BLOCKCODE_STATIC_DIR", str(dist))
    from blockcode.api.app import create_app

    with TestClient(create_app()) as c:
        r = c.get("/projects/anything")
    assert r.status_code == 200
    _assert_common(r.headers)
    csp = r.headers["content-security-policy"]
    assert "base-uri 'self'" in csp and "form-action 'self'" in csp
    assert "strict-transport-security" not in r.headers  # только по https


def test_hsts_only_over_https(data_dir: Path) -> None:
    from blockcode.api.app import create_app

    with TestClient(create_app(), base_url="https://localhost") as c:
        r = c.get("/api/v2/health")
    assert r.headers.get("strict-transport-security", "").startswith("max-age=")
