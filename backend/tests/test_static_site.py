"""Раздача сборки IDE и публичного сайта: BLOCKCODE_STATIC_DIR / BLOCKCODE_SITE_DIR и базовые пути."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from blockcode.api.app import create_app, normalize_mount_base


def _ide(root: Path) -> Path:
    d = root / "ide"
    (d / "assets").mkdir(parents=True)
    (d / "index.html").write_text("<div id=\"root\">IDE</div>", encoding="utf-8")
    (d / "assets" / "index-abcdef12.js").write_text("console.log(1)", encoding="utf-8")
    (d / "sw.js").write_text("// sw", encoding="utf-8")
    return d


def _site(root: Path) -> Path:
    d = root / "site"
    (d / "docs" / "api").mkdir(parents=True)
    (d / "en" / "docs").mkdir(parents=True)
    (d / "assets").mkdir()
    (d / "index.html").write_text("SITE HOME", encoding="utf-8")
    (d / "docs" / "index.html").write_text("DOCS HOME", encoding="utf-8")
    (d / "docs" / "api" / "index.html").write_text("DOCS API", encoding="utf-8")
    (d / "en" / "docs" / "index.html").write_text("DOCS EN", encoding="utf-8")
    (d / "assets" / "site-abcdef12.css").write_text("body{}", encoding="utf-8")
    return d


@pytest.fixture
def make_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    def factory(*, ide: bool = True, site: bool = True, app_base: str | None = None,
                site_base: str | None = None) -> TestClient:
        for var in ("BLOCKCODE_STATIC_DIR", "BLOCKCODE_SITE_DIR", "BLOCKCODE_APP_BASE", "BLOCKCODE_SITE_BASE"):
            monkeypatch.delenv(var, raising=False)
        if ide:
            monkeypatch.setenv("BLOCKCODE_STATIC_DIR", str(_ide(tmp_path)))
        if site:
            monkeypatch.setenv("BLOCKCODE_SITE_DIR", str(_site(tmp_path)))
        if app_base is not None:
            monkeypatch.setenv("BLOCKCODE_APP_BASE", app_base)
        if site_base is not None:
            monkeypatch.setenv("BLOCKCODE_SITE_BASE", site_base)
        return TestClient(create_app())

    return factory


def test_default_layout_ide_root_site_under_site(make_client) -> None:
    c = make_client()
    assert "IDE" in c.get("/").text
    assert "IDE" in c.get("/p/calc/code").text  # SPA-фолбэк IDE не сломан
    assert c.get("/assets/index-abcdef12.js").text == "console.log(1)"
    assert c.get("/site/").text == "SITE HOME"
    assert c.get("/site/docs/").text == "DOCS HOME"
    assert c.get("/site/docs/api/").text == "DOCS API"
    assert c.get("/site/en/docs/").text == "DOCS EN"
    assert c.get("/site/assets/site-abcdef12.css").text == "body{}"


def test_site_directory_redirects_to_trailing_slash(make_client) -> None:
    c = make_client()
    r = c.get("/site", follow_redirects=False)
    assert r.status_code == 308 and r.headers["location"] == "/site/"
    r = c.get("/site/docs/api?x=1", follow_redirects=False)
    assert r.status_code == 308 and r.headers["location"] == "/site/docs/api/?x=1"


def test_site_unknown_path_is_404_not_spa(make_client) -> None:
    c = make_client()
    r = c.get("/site/no-such-page/")
    assert r.status_code == 404
    assert "IDE" not in r.text


def test_api_paths_never_served_as_static(make_client) -> None:
    c = make_client()
    assert c.get("/api/health").json()["status"] == "ok"
    r = c.get("/api/v2/no-such-route")
    assert r.status_code == 404 and r.json()["error"]["code"]
    assert c.get("/api/v2/projects").status_code == 200


def test_path_traversal_is_blocked(make_client, tmp_path: Path) -> None:
    (tmp_path / "secret.txt").write_text("SECRET", encoding="utf-8")
    c = make_client()
    for url in ("/site/../secret.txt", "/site/%2e%2e/secret.txt", "/%2e%2e/secret.txt"):
        assert "SECRET" not in c.get(url).text


def test_single_domain_layout_site_root_ide_app(make_client) -> None:
    c = make_client(app_base="/app/", site_base="/")
    assert c.get("/").text == "SITE HOME"
    assert c.get("/docs/").text == "DOCS HOME"
    assert "IDE" in c.get("/app/").text
    assert "IDE" in c.get("/app/p/calc/map").text
    assert c.get("/app/assets/index-abcdef12.js").text == "console.log(1)"
    assert c.get("/app", follow_redirects=False).headers["location"] == "/app/"
    assert c.get("/api/health").status_code == 200


def test_site_only_and_ide_only(make_client) -> None:
    assert make_client(ide=False).get("/site/").text == "SITE HOME"
    c = make_client(site=False)
    assert "IDE" in c.get("/site/docs/").text  # без сайта путь — обычный маршрут SPA


@pytest.mark.parametrize(("raw", "expected"), [
    (None, "/site/"), ("", "/site/"), ("/", "/"), ("app", "/app/"), ("/app", "/app/"), ("/a/b/", "/a/b/"),
])
def test_normalize_mount_base(raw: str | None, expected: str) -> None:
    assert normalize_mount_base(raw, "/site/") == expected


@pytest.mark.parametrize("raw", ["/api/", "/api/x", "/a/../b"])
def test_normalize_mount_base_rejects(raw: str) -> None:
    with pytest.raises(ValueError):
        normalize_mount_base(raw, "/")
