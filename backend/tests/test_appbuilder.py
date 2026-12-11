"""App Builder: модель, валидация, генераторы, preview, export, API §6."""

from __future__ import annotations

import io
import json
import zipfile
from collections.abc import Callable
from typing import Any

from fastapi.testclient import TestClient

from blockcode.appbuilder.demo import demo_app_model
from blockcode.appbuilder.gen_ui import gen_index_html, gen_preview_html, safe_style
from blockcode.appbuilder.generate import export_checks, export_zip, generate_files
from blockcode.appbuilder.model import AppModel, validate_app_model
from blockcode.appbuilder.openapi import build_openapi

V2 = "/api/v2"


def codes(model: AppModel) -> set[str]:
    return {i.code for i in validate_app_model(model) if i.level == "error"}


def mutate(fn: Callable[[dict[str, Any]], None]) -> AppModel:
    data = demo_app_model().model_dump(mode="json")
    fn(data)
    return AppModel.model_validate(data)


def files_of(model: AppModel) -> dict[str, str]:
    return {f["path"]: f["content"] for f in generate_files(model)}


# ------------------------------------------------------------------ model

def test_demo_model_valid_and_matches_demo_data() -> None:
    m = demo_app_model()
    assert validate_app_model(m) == []
    assert {(r.method, r.path) for r in m.api.routes} == {
        ("POST", "/api/evaluate"), ("GET", "/api/history"), ("DELETE", "/api/history/{id}"), ("GET", "/api/health")}
    assert {e.table for e in m.db.entities} == {"history", "sessions"}
    ui_ids = {n.id for n in _walk(m)}
    assert {"CalcScreen", "Header", "ExpressionInput", "ErrorAlert", "Keypad", "EvaluateButton",
            "HistoryList"} <= ui_ids


def _walk(m: AppModel) -> list[Any]:
    from blockcode.appbuilder.model import walk_ui
    return [n for p in m.ui.pages for n in walk_ui(p.root)]


def test_validation_duplicate_ids_and_routes() -> None:
    def dup(d: dict[str, Any]) -> None:
        d["api"]["routes"].append(dict(d["api"]["routes"][0]))
        d["ui"]["pages"][0]["root"]["children"].append({"id": "Header", "type": "Text"})
    c = codes(mutate(dup))
    assert {"duplicate_id", "duplicate_route"} <= c


def test_validation_route_path_and_params() -> None:
    def bad(d: dict[str, Any]) -> None:
        d["api"]["routes"][0]["path"] = "/evaluate"
        d["api"]["routes"][2]["params"] = []
    c = codes(mutate(bad))
    assert {"invalid_path", "undeclared_path_param"} <= c


def test_validation_references() -> None:
    def bad(d: dict[str, Any]) -> None:
        d["api"]["routes"][1]["handler"]["entity"] = "ghost"
        d["api"]["routes"][0]["handler"]["function_id"] = "nope"
        d["ui"]["pages"][0]["root"]["children"][1]["children"][3]["children"][0]["events"]["on_click"][
            "route_id"] = "missing_route"
    c = codes(mutate(bad))
    assert {"unknown_entity", "unknown_service", "unknown_route"} <= c


def test_validation_field_types_fk_and_pk() -> None:
    def bad(d: dict[str, Any]) -> None:
        hist = d["db"]["entities"][1]["fields"]
        hist[2]["type"] = "varchar"
        hist[1]["foreign_key"] = {"entity": "sessions", "field": "client"}
        d["db"]["entities"][0]["fields"][0]["primary_key"] = False
    c = codes(mutate(bad))
    assert {"invalid_field_type", "primary_key_required", "fk_not_unique"} <= c

    def missing(d: dict[str, Any]) -> None:
        d["db"]["entities"][1]["fields"][1]["foreign_key"] = {"entity": "sessions", "field": "nope"}
    assert "unknown_field" in codes(mutate(missing))


def test_validation_logic_spec() -> None:
    def bad(d: dict[str, Any]) -> None:
        steps = d["backend"]["services"][0]["functions"][0]["logic"]["steps"]
        steps.insert(0, {"op": "exec_python", "code": "import os"})
        steps.append({"op": "return_expression", "expression": "__import__('os').system('x')"})
        d["backend"]["services"][1]["functions"][0]["logic"]["steps"][1]["expression"] = "open('x')"
    issues = [i for i in validate_app_model(mutate(bad)) if i.code == "invalid_logic"]
    text = " ".join(i.message for i in issues)
    assert "не поддерживается" in text and ("вызовы" in text or "неизвестная" in text)


# -------------------------------------------------------------- generation

def test_generated_file_set() -> None:
    files = files_of(demo_app_model())
    for p in ("frontend/index.html", "frontend/styles.css", "frontend/app.js", "backend/schema.sql",
              "backend/models.py", "backend/main.py", "backend/services.py", "backend/database.py", "README.md",
              "requirements.txt", "run.sh", "run.bat", "LIMITATIONS.md", "openapi.json"):
        assert p in files, p
    for p, c in files.items():
        if p.endswith(".py"):
            compile(c, p, "exec")


def test_schema_sql_constraints() -> None:
    import sqlite3

    sql = files_of(demo_app_model())["backend/schema.sql"]
    assert 'PRIMARY KEY' in sql and 'REFERENCES "sessions" ("id")' in sql and "NOT NULL" in sql
    assert sql.index('"sessions"') < sql.index('CREATE TABLE IF NOT EXISTS "history"')
    conn = sqlite3.connect(":memory:")
    conn.executescript(sql)
    conn.execute("PRAGMA foreign_keys=ON")
    import pytest
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO history(id, session_id, expression, created_at) VALUES('a', 'nope', '1', 'x')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO history(id, created_at) VALUES('b', 'x')")
    conn.close()


def test_unique_and_int_pk_and_bool() -> None:
    def add(d: dict[str, Any]) -> None:
        d["db"]["entities"].append({"id": "users", "name": "User", "table": "users", "fields": [
            {"name": "id", "type": "int", "primary_key": True}, {"name": "email", "type": "text", "unique": True},
            {"name": "active", "type": "bool", "default": True}]})
    m = mutate(add)
    assert validate_app_model(m) == []
    sql = files_of(m)["backend/schema.sql"]
    assert '"id" INTEGER PRIMARY KEY AUTOINCREMENT' in sql and '"email" TEXT NOT NULL UNIQUE' in sql
    models_py = files_of(m)["backend/models.py"]
    assert "class User(BaseModel)" in models_py and "class UserCreate(BaseModel)" in models_py


def test_ui_components_and_events() -> None:
    def add(d: dict[str, Any]) -> None:
        d["ui"]["pages"].append({"id": "about", "name": "О программе", "route": "/about", "root": {
            "id": "AboutRoot", "type": "Container", "children": [
                {"id": "Nav", "type": "Navigation"}, {"id": "Notes", "type": "Textarea", "props": {"name": "notes"}},
                {"id": "Mode", "type": "Select", "props": {"name": "mode", "options": ["deg", "rad"]}},
                {"id": "Agree", "type": "Checkbox", "props": {"name": "agree", "label": "Да"}},
                {"id": "Logo", "type": "Image", "props": {"src": "javascript:alert(1)", "alt": "logo"}},
                {"id": "F", "type": "Form", "children": [{"id": "Back", "type": "Button", "props": {"text": "Назад"},
                                                          "events": {"on_click": {"action": "navigate",
                                                                                  "target": "calc"}}}]}]}})
    m = mutate(add)
    assert validate_app_model(m) == []
    html = gen_index_html(m)
    for tag in ("<nav", "<textarea", "<select", 'type="checkbox"', "<img", "<form", "<table", "<h1", "<button",
                "<input", "bc-card", "bc-container"):
        assert tag in html, tag
    assert "javascript:" not in html  # небезопасный src отброшен
    cfg = json.loads(html.split('id="bc-config">')[1].split("</script>")[0])
    assert cfg["events"]["EvaluateButton"]["route_id"] == "evaluate"
    assert cfg["routes"]["evaluate"] == {"method": "POST", "path": "/api/evaluate", "params": []}
    assert cfg["events"]["Back"]["action"] == "navigate"
    css = files_of(m)["frontend/styles.css"]
    assert "@media (max-width: 640px)" in css and "#bc-Keypad" in css


def test_escaping_of_user_text() -> None:
    evil = '<script>alert("x")</script>'

    def inject(d: dict[str, Any]) -> None:
        d["name"] = evil
        root = d["ui"]["pages"][0]["root"]
        root["children"][0]["props"]["text"] = evil
        root["children"][1]["children"][0]["props"]["placeholder"] = '"><img src=x onerror=alert(1)>'
        root["style"] = {"background": "url(javascript:alert(1))", "color": "red;}</style><script>"}
    m = mutate(inject)
    for html in (gen_index_html(m), gen_preview_html(m)):
        assert evil not in html
        assert "<img src=x" not in html
        assert "&lt;script&gt;" in html
        assert "javascript:alert" not in html
    assert safe_style({"color": "red", "background": "url(x)", "position": "fixed"}) == ["color: red"]


def test_openapi_from_model() -> None:
    spec = build_openapi(demo_app_model())
    assert spec["openapi"] == "3.1.0"
    assert set(spec["paths"]) == {"/api/evaluate", "/api/history", "/api/history/{id}", "/api/health"}
    assert spec["paths"]["/api/history/{id}"]["delete"]["parameters"][0]["in"] == "path"
    body = spec["paths"]["/api/evaluate"]["post"]["requestBody"]["content"]["application/json"]["schema"]
    assert body == {"$ref": "#/components/schemas/EvaluateRequest"}
    assert "History" in spec["components"]["schemas"]


def test_preview_is_self_contained_and_offline() -> None:
    html = gen_preview_html(demo_app_model())
    assert "connect-src 'none'" in html
    assert '<link rel="stylesheet"' not in html and '<script src=' not in html
    assert "<style>" in html and "<script>" in html
    assert "backend превью не запущен" in html
    assert '"preview": true' in html
    for forbidden in ("localStorage", "sessionStorage", "document.cookie", "window.parent", "top.location"):
        assert forbidden not in html
    assert "</script>" not in html.split("<script>")[1].split("</script>")[0]


def test_export_checks_and_zip() -> None:
    m = demo_app_model()
    res = export_checks(m)
    assert res["ok"] is True
    assert {c["id"] for c in res["checks"]} == {"model_valid", "generation", "no_secrets", "py_compile"}
    zf = zipfile.ZipFile(io.BytesIO(export_zip(m)))
    names = zf.namelist()
    assert "calc_web/backend/main.py" in names and "calc_web/frontend/index.html" in names
    assert "calc_web/app_model.json" in names


def test_export_checks_detect_secrets_and_invalid_model() -> None:
    def secret(d: dict[str, Any]) -> None:
        d["ui"]["pages"][0]["root"]["children"][0]["props"]["text"] = "sk-demo-NOT-A-REAL-KEY-0000aaaa"
    res = export_checks(mutate(secret))
    assert res["ok"] is False
    assert next(c for c in res["checks"] if c["id"] == "no_secrets")["status"] == "failed"

    def broken(d: dict[str, Any]) -> None:
        d["db"]["entities"][0]["fields"][0]["primary_key"] = False
    res2 = export_checks(mutate(broken))
    assert next(c for c in res2["checks"] if c["id"] == "generation")["status"] == "skipped"


# ------------------------------------------------------------------- API

def test_app_routes(client: TestClient, make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project()["id"]
    empty = client.get(f"{V2}/projects/{pid}/app").json()
    assert empty["version"] == 1 and empty["ui"]["pages"] == []
    body = demo_app_model().model_dump(mode="json")
    assert client.put(f"{V2}/projects/{pid}/app", json=body).json()["name"] == "calc_web"
    assert client.post(f"{V2}/projects/{pid}/app/validate").json() == {"ok": True, "issues": []}
    gen = client.post(f"{V2}/projects/{pid}/app/generate").json()
    assert any(f["path"] == "backend/main.py" and f["language"] == "python" for f in gen["files"])
    assert set(client.get(f"{V2}/projects/{pid}/app/openapi").json()["paths"]) >= {"/api/evaluate"}
    prev = client.get(f"{V2}/projects/{pid}/app/preview", params={"page": "calc"}).json()
    assert prev["html"].startswith("<!DOCTYPE html>")
    assert client.post(f"{V2}/projects/{pid}/app/export/check").json()["ok"] is True
    z = client.post(f"{V2}/projects/{pid}/app/export")
    assert z.status_code == 200 and z.headers["content-type"] == "application/zip"
    # невалидная модель: generate → 422
    body["db"]["entities"][0]["fields"][0]["primary_key"] = False
    client.put(f"{V2}/projects/{pid}/app", json=body)
    assert client.post(f"{V2}/projects/{pid}/app/generate").status_code == 422
    assert client.post(f"{V2}/projects/{pid}/app/export").status_code == 422


def test_app_write_creates_changeset_and_upg(client: TestClient,
                                             make_project: Callable[..., dict[str, Any]]) -> None:
    from blockcode.storage import projects

    pid = make_project()["id"]
    client.post(f"{V2}/projects/{pid}/app/demo")
    cs = client.post(f"{V2}/projects/{pid}/app/write").json()
    assert cs["origin"]["kind"] == "app_builder" and cs["status"] == "pending"
    assert {f["path"] for f in cs["files"]} >= {"app/backend/main.py", "app/frontend/index.html"}
    graph = projects.get_graph(pid)
    assert graph is not None
    kinds = {n.kind.value for n in graph.nodes if n.origin.value == "app_builder"}
    assert {"UIComponent", "APIEndpoint", "DataModel"} <= kinds
    assert any(e.kind.value == "CONNECTS_TO" for e in graph.edges if e.origin.value == "app_builder")
    # после применения changeset и анализа появляются рёбра GENERATED_FROM от кода к модели
    applied = client.post(f"{V2}/projects/{pid}/changesets/{cs['id']}/apply", json={})
    assert applied.status_code == 200, applied.text
    client.post(f"{V2}/projects/{pid}/analyze")
    client.post(f"{V2}/projects/{pid}/app/demo")
    graph = projects.get_graph(pid)
    assert graph is not None
    assert any(e.kind.value == "GENERATED_FROM" for e in graph.edges if e.origin.value == "app_builder")


def test_validation_service_route_params() -> None:
    def bad(d: dict[str, Any]) -> None:
        d["api"]["routes"][0]["params"] = [{"name": "foo", "location": "query", "type": "text"}]
        d["api"]["routes"][0]["method"] = "GET"
        d["api"]["routes"][0]["path"] = "/api/evaluate2"
    c = codes(mutate(bad))
    assert {"unknown_param", "get_with_body"} <= c
