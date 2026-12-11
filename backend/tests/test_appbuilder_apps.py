"""OPE-005 A: сквозная проверка App Builder на четырёх контрольных приложениях.

Для каждого приложения (calculator, todo, validated_api, library_db):
создание модели через API → валидация → генерация исходников → сохранение и повторное открытие (модель
эквивалентна, генерация детерминирована) → preview (содержимое и CSP) → проверки экспорта → zip →
распаковка во временный каталог вне репозитория → проверка самостоятельности (нет импорта blockcode,
нет путей репозитория) → установка зависимостей в отдельный чистый venv → запуск uvicorn → HTTP-сценарии.

Медленные тесты помечены ``slow``; в CI они выполняются (маркер не исключается).
Порты: ``BLOCKCODE_TEST_PORTS=8850-8859`` задаёт диапазон, иначе — свободный порт ОС.
Без сети pip не сможет поставить зависимости: тогда тест падает с понятным сообщением
(``BLOCKCODE_OFFLINE=1`` — явный пропуск).
"""

from __future__ import annotations

import io
import json
import os
import re
import socket
import subprocess
import sys
import time
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from blockcode.appbuilder.generate import REQUIREMENTS
from blockcode.appbuilder.openapi import build_openapi
from blockcode.appbuilder.samples import SAMPLE_APPS
from blockcode.storage.db import reset_connections

V2 = "/api/v2"
REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLES = list(SAMPLE_APPS)


# ------------------------------------------------------------------------------------------ helpers

def _port_candidates() -> list[int]:
    spec = os.environ.get("BLOCKCODE_TEST_PORTS", "")
    m = re.fullmatch(r"(\d+)-(\d+)", spec.strip())
    return list(range(int(m.group(1)), int(m.group(2)) + 1)) if m else []


def free_port() -> int:
    for port in _port_candidates():
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
            except OSError:
                continue
            return port
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def clean_env(**extra: str) -> dict[str, str]:
    """Окружение без PYTHONPATH/прокси и без переменных BlockCode: экспортированное приложение самостоятельно."""
    drop = ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV")
    env = {k: v for k, v in os.environ.items()
           if k not in drop and not k.upper().endswith("_PROXY") and not k.startswith("BLOCKCODE_")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env.update(extra)
    return env


class RunningApp:
    def __init__(self, python: Path, backend_dir: Path, db_path: Path) -> None:
        self.python, self.backend_dir, self.db_path = python, backend_dir, db_path
        self.proc: subprocess.Popen[str] | None = None
        self.base = ""

    def start(self) -> httpx.Client:
        port = free_port()
        self.base = f"http://127.0.0.1:{port}"
        self.proc = subprocess.Popen(
            [str(self.python), "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=self.backend_dir, env=clean_env(APP_DB_PATH=str(self.db_path)), stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True)
        client = httpx.Client(base_url=self.base, timeout=10, trust_env=False)
        deadline = time.monotonic() + 60
        while True:
            try:
                if client.get("/api/health").status_code == 200:
                    return client
            except httpx.TransportError:
                pass
            if self.proc.poll() is not None or time.monotonic() > deadline:
                out = self.proc.stdout.read() if self.proc.stdout else ""
                self.stop()
                pytest.fail(f"экспортированное приложение не запустилось: {out[-3000:]}")
            time.sleep(0.2)

    def stop(self) -> None:
        if self.proc is None:
            return
        self.proc.terminate()
        try:
            self.proc.wait(15)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(5)
        self.proc = None


# ------------------------------------------------------------------------------------------ fixtures

@pytest.fixture(scope="session")
def export_venv(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Отдельный чистый venv (без site-packages окружения тестов) с зависимостями из requirements.txt."""
    if os.environ.get("BLOCKCODE_OFFLINE") == "1":
        pytest.skip("BLOCKCODE_OFFLINE=1: установка зависимостей экспортированного приложения пропущена")
    root = tmp_path_factory.mktemp("export-venv")
    assert REPO_ROOT not in root.resolve().parents, "venv должен быть вне репозитория"
    venv = root / "venv"
    subprocess.run([sys.executable, "-m", "venv", str(venv)], check=True, timeout=300, env=clean_env())
    req = root / "requirements.txt"
    req.write_text(REQUIREMENTS, encoding="utf-8")
    pip_env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "VIRTUAL_ENV")}
    res = subprocess.run([str(venv_python(venv)), "-m", "pip", "install", "--disable-pip-version-check", "-q",
                          "-r", str(req)], capture_output=True, text=True, timeout=900, env=pip_env)
    if res.returncode != 0:
        pytest.fail("pip install -r requirements.txt экспортированного приложения не выполнен "
                    f"(нужна сеть или BLOCKCODE_OFFLINE=1): {res.stderr[-2000:]}")
    probe = subprocess.run([str(venv_python(venv)), "-c", "import blockcode"], capture_output=True, text=True,
                           env=clean_env(), cwd=root, timeout=60)
    assert probe.returncode != 0 and "No module named 'blockcode'" in probe.stderr, \
        "в чистом venv пакет blockcode должен быть недоступен"
    return venv


def _new_project(client: TestClient, name: str) -> str:
    r = client.post(f"{V2}/projects", json={"name": name, "template_id": "empty_python"})
    assert r.status_code == 200, r.text
    return str(r.json()["id"])


# --------------------------------------------------------------------- модель → генерация → preview

@pytest.mark.parametrize("sample", SAMPLES)
def test_model_roundtrip_generation_preview(sample: str, client: TestClient, data_dir: Path) -> None:
    model = SAMPLE_APPS[sample]()
    payload = model.model_dump(mode="json")
    pid = _new_project(client, f"App {sample}")

    put = client.put(f"{V2}/projects/{pid}/app", json=payload)
    assert put.status_code == 200 and put.json() == payload
    val = client.post(f"{V2}/projects/{pid}/app/validate").json()
    assert val["ok"] is True and not [i for i in val["issues"] if i["level"] == "error"], val

    gen = client.post(f"{V2}/projects/{pid}/app/generate")
    assert gen.status_code == 200
    files = {f["path"]: f["content"] for f in gen.json()["files"]}
    assert {"frontend/index.html", "frontend/app.js", "frontend/styles.css", "backend/main.py",
            "backend/models.py", "backend/services.py", "backend/database.py", "backend/schema.sql",
            "openapi.json", "README.md", "LIMITATIONS.md", "requirements.txt", "run.sh", "run.bat"} == set(files)
    for path, content in files.items():
        if path.endswith(".py"):
            compile(content, path, "exec")
    assert json.loads(files["openapi.json"]) == build_openapi(model)

    # повторное открытие после «перезапуска» backend: модель эквивалентна, генерация детерминирована
    reset_connections()
    from blockcode.api.app import create_app

    with TestClient(create_app()) as c2:
        again = c2.get(f"{V2}/projects/{pid}/app").json()
        assert again == payload
        files2 = {f["path"]: f["content"] for f in c2.post(f"{V2}/projects/{pid}/app/generate").json()["files"]}
        assert files2 == files

        prev = c2.get(f"{V2}/projects/{pid}/app/preview").json()
    html = prev["html"]
    assert prev["sandbox"] == "allow-scripts" and "allow-same-origin" not in prev["sandbox"]
    csp = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html)
    assert csp is not None
    for directive in ("default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'"):
        assert directive in csp.group(1)
    assert "<script src=" not in html and "<link " not in html  # самодостаточный, без внешних ресурсов
    assert "localStorage" not in html and "document.cookie" not in html
    for page in model.ui.pages:
        assert f'data-bc-page="{page.id}"' in html
    for node_id in _all_node_ids(payload):
        assert f'data-bc-id="{node_id}"' in html
    assert "Backend превью не запущен" in html

    check = client.post(f"{V2}/projects/{pid}/app/export/check").json()
    assert check["ok"] is True, check
    assert {c["id"] for c in check["checks"]} == {"model_valid", "generation", "no_secrets", "py_compile"}


def _all_node_ids(payload: dict[str, Any]) -> list[str]:
    out: list[str] = []

    def walk(node: dict[str, Any]) -> None:
        out.append(node["id"])
        for ch in node.get("children", []):
            walk(ch)

    for page in payload["ui"]["pages"]:
        walk(page["root"])
    return out


# ----------------------------------------------------------------------- экспорт → чистый venv → запуск

def _export(client: TestClient, sample: str, dest: Path) -> Path:
    model = SAMPLE_APPS[sample]()
    pid = _new_project(client, f"Export {sample}")
    assert client.put(f"{V2}/projects/{pid}/app", json=model.model_dump(mode="json")).status_code == 200
    resp = client.post(f"{V2}/projects/{pid}/app/export")
    assert resp.status_code == 200 and resp.headers["content-type"] == "application/zip"
    zf = zipfile.ZipFile(io.BytesIO(resp.content))
    assert zf.testzip() is None
    names = zf.namelist()
    assert all(n.startswith(model.name + "/") and ".." not in n for n in names)
    assert REPO_ROOT not in dest.resolve().parents, "распаковка должна быть вне репозитория"
    zf.extractall(dest)
    root = dest / model.name
    assert json.loads((root / "app_model.json").read_text(encoding="utf-8")) == model.model_dump(mode="json")
    _assert_self_contained(root)
    return root


def _assert_self_contained(root: Path) -> None:
    import_re = re.compile(r"^\s*(from|import)\s+blockcode\b", re.MULTILINE)
    repo = str(REPO_ROOT)
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8")
        assert not import_re.search(text), f"{path} импортирует blockcode"
        assert repo not in text, f"{path} содержит путь репозитория"
    reqs = (root / "requirements.txt").read_text(encoding="utf-8").split()
    assert all(not r.lower().startswith("blockcode") for r in reqs)


def _launch(export_venv: Path, root: Path, db: Path) -> RunningApp:
    return RunningApp(venv_python(export_venv), root / "backend", db)


def _scenario_calculator(c: httpx.Client) -> None:
    assert c.get("/api/health").json() == {"status": "ok", "db": True}
    rec = c.post("/api/evaluate", json={"expression": "2 * (3 + 4)"}).json()
    assert rec["result"] == 14.0 and rec["error"] is None
    assert c.post("/api/evaluate", json={"expression": "2 ^ 10"}).json()["result"] == 1024.0
    div = c.post("/api/evaluate", json={"expression": "12 / (3 - 3)"}).json()
    assert div["result"] is None and "ноль" in div["error"]
    assert c.post("/api/evaluate", json={"expression": "  "}).status_code == 422
    assert c.post("/api/evaluate", json={"expression": "x" * 201}).status_code == 422
    assert c.post("/api/evaluate", json={"expression": "__import__('os').getcwd()"}).json()["error"]
    hist = c.get("/api/history").json()
    assert [h["expression"] for h in hist][:1] == ["__import__('os').getcwd()"] and len(hist) == 4
    assert c.delete(f"/api/history/{rec['id']}").status_code == 200
    assert c.delete(f"/api/history/{rec['id']}").status_code == 404


def _scenario_todo(c: httpx.Client) -> None:
    t1 = c.post("/api/tasks", json={"title": "  Купить молоко  "})
    assert t1.status_code == 200, t1.text
    task = t1.json()
    assert task["title"] == "Купить молоко" and task["done"] is False and task["id"]
    t2 = c.post("/api/tasks", json={"title": "Позвонить"}).json()
    assert c.post("/api/tasks", json={"title": ""}).status_code == 422
    assert c.post("/api/tasks", json={"title": "x" * 201}).status_code == 422
    assert c.post("/api/tasks", json={}).status_code == 422
    # отметить выполненной: частичное изменение, название не трогается
    done = c.patch(f"/api/tasks/{task['id']}", json={"done": True})
    assert done.status_code == 200, done.text
    assert done.json()["done"] is True and done.json()["title"] == "Купить молоко"
    assert c.patch(f"/api/tasks/{task['id']}", json={"title": None}).status_code == 422
    assert c.patch(f"/api/tasks/{task['id']}", json={"unknown": 1}).status_code == 422
    assert c.patch("/api/tasks/00000000-0000-0000-0000-000000000000", json={"done": True}).status_code == 404
    assert [t["id"] for t in c.get("/api/tasks", params={"done": "true"}).json()] == [task["id"]]
    assert [t["id"] for t in c.get("/api/tasks", params={"done": "false"}).json()] == [t2["id"]]
    assert c.get(f"/api/tasks/{task['id']}").json()["done"] is True
    # удалить
    assert c.delete(f"/api/tasks/{t2['id']}").json() == {"deleted": True, "id": t2["id"]}
    assert c.get(f"/api/tasks/{t2['id']}").status_code == 404
    assert c.delete(f"/api/tasks/{t2['id']}").status_code == 404
    assert [t["id"] for t in c.get("/api/tasks").json()] == [task["id"]]


def _scenario_validated_api(c: httpx.Client) -> None:
    ok = c.post("/api/contacts", json={"name": " Анна ", "email": "anna@example.org", "age": 30})
    assert ok.status_code == 200, ok.text
    contact = ok.json()
    assert contact["name"] == "Анна" and isinstance(contact["id"], int)
    assert c.get(f"/api/contacts/{contact['id']}").json()["email"] == "anna@example.org"
    invalid = [
        {"name": "", "email": "a@b.co", "age": 1},                  # пустое имя (LogicSpec)
        {"name": "Б", "email": "not-an-email", "age": 1},            # формат e-mail (validate_pattern)
        {"name": "Б", "email": "b@b.co", "age": 151},                # диапазон (validate_range)
        {"name": "Б", "email": "b@b.co", "age": -1},
        {"name": "Б", "email": "b@b.co", "age": "много"},            # тип (Pydantic)
        {"name": "Б", "email": "b@b.co"},                            # нет обязательного поля
        {"name": "Б", "email": "b@b.co", "age": 1, "role": "admin"},  # лишнее поле (extra=forbid)
        {"name": "x" * 101, "email": "b@b.co", "age": 1},            # длина
    ]
    for body in invalid:
        r = c.post("/api/contacts", json=body)
        assert r.status_code == 422, (body, r.status_code, r.text)
    assert c.post("/api/contacts", content=b"{bad json", headers={"content-type": "application/json"}
                  ).status_code == 422
    dup = c.post("/api/contacts", json={"name": "Анна 2", "email": "anna@example.org", "age": 31})
    assert dup.status_code == 409
    assert len(c.get("/api/contacts").json()) == 1  # невалидные данные не сохранены
    assert c.get("/api/contacts/999").status_code == 404
    assert c.get("/api/contacts/abc").status_code == 422
    bmi = c.post("/api/bmi", json={"weight_kg": 70, "height_m": 1.75})
    assert bmi.status_code == 200 and bmi.json() == {"bmi": 22.9, "category": "норма"}
    assert c.post("/api/bmi", json={"weight_kg": 0, "height_m": 1.75}).status_code == 422
    assert c.post("/api/bmi", json={"weight_kg": 70, "height_m": 9}).status_code == 422
    assert c.post("/api/bmi", json={"weight_kg": "a", "height_m": 1.7}).status_code == 422


def _scenario_library_db_first(c: httpx.Client) -> dict[str, Any]:
    a = c.post("/api/authors", json={"name": "Толстой"})
    assert a.status_code == 201, a.text
    author = a.json()
    assert isinstance(author["id"], int) and author["created_at"]
    assert c.post("/api/authors", json={"name": "Толстой"}).status_code == 409  # UNIQUE
    b = c.post("/api/books", json={"title": "Война и мир", "author_id": author["id"], "year": 1869})
    assert b.status_code == 201, b.text
    book = b.json()
    assert book["available"] is True and book["year"] == 1869
    assert c.post("/api/books", json={"title": "Без автора", "author_id": 9999}).status_code == 409  # FK
    upd = c.patch(f"/api/books/{book['id']}", json={"available": False})
    assert upd.status_code == 200 and upd.json()["available"] is False and upd.json()["title"] == "Война и мир"
    chekhov = c.post("/api/authors", json={"name": "Чехов"}).json()
    short = c.post("/api/books", json={"title": "Каштанка", "author_id": chekhov["id"]}).json()
    assert short["year"] is None
    assert [x["id"] for x in c.get("/api/books", params={"author_id": chekhov["id"]}).json()] == [short["id"]]
    assert c.get("/api/stats").json() == {"authors": 2, "books": 2, "db": True}
    return {"author": author, "book": book, "chekhov": chekhov, "short": short}


def _scenario_library_db_after_restart(c: httpx.Client, saved: dict[str, Any]) -> None:
    book = c.get(f"/api/books/{saved['book']['id']}").json()
    assert book["title"] == "Война и мир" and book["available"] is False
    assert {a["name"] for a in c.get("/api/authors").json()} == {"Толстой", "Чехов"}
    # каскадное удаление: книги автора удаляются вместе с ним
    assert c.delete(f"/api/authors/{saved['chekhov']['id']}").status_code == 200
    assert c.get(f"/api/books/{saved['short']['id']}").status_code == 404
    assert c.get("/api/stats").json() == {"authors": 1, "books": 1, "db": True}


@pytest.mark.slow
@pytest.mark.parametrize("sample", SAMPLES)
def test_exported_app_runs_in_clean_venv(sample: str, client: TestClient, export_venv: Path,
                                         tmp_path_factory: pytest.TempPathFactory) -> None:
    work = tmp_path_factory.mktemp(f"export-{sample}")
    root = _export(client, sample, work)
    db = work / "data" / "app.db"
    db.parent.mkdir()
    app = _launch(export_venv, root, db)
    scenarios: dict[str, Callable[[httpx.Client], Any]] = {
        "calculator": _scenario_calculator, "todo": _scenario_todo, "validated_api": _scenario_validated_api,
        "library_db": _scenario_library_db_first}
    try:
        c = app.start()
        saved = scenarios[sample](c)
        index = c.get("/")
        assert index.status_code == 200 and 'id="bc-config"' in index.text
        assert c.get("/app.js").status_code == 200 and c.get("/styles.css").status_code == 200
        live = c.get("/openapi.json").json()
        assert set(live["paths"]) == set(build_openapi(SAMPLE_APPS[sample]())["paths"])
        c.close()
        app.stop()
        assert db.is_file()
        # перезапуск: данные в SQLite сохраняются
        c = app.start()
        if sample == "library_db":
            _scenario_library_db_after_restart(c, saved)
        elif sample == "todo":
            assert len(c.get("/api/tasks").json()) == 1
        elif sample == "validated_api":
            assert [x["name"] for x in c.get("/api/contacts").json()] == ["Анна"]
        else:
            assert len(c.get("/api/history").json()) == 3
        c.close()
    finally:
        app.stop()


# ----------------------------------------------------------------------------- unit: доработки генератора

def test_validate_pattern_checked_in_model() -> None:
    from blockcode.appbuilder.model import validate_app_model

    model = SAMPLE_APPS["validated_api"]()
    fn = model.backend.services[0].functions[0]
    step = next(s for s in fn.logic["steps"] if s["op"] == "validate_pattern")
    step["pattern"] = "([a-z"
    msgs = [i.message for i in validate_app_model(model) if i.level == "error"]
    assert any("регулярное выражение" in m for m in msgs)
    step["pattern"] = "a" * 201
    assert any("pattern" in i.message for i in validate_app_model(model))


def test_patch_route_uses_partial_update_model() -> None:
    from blockcode.appbuilder.gen_backend import gen_main_py, gen_models_py

    model = SAMPLE_APPS["todo"]()
    models_py = gen_models_py(model)
    assert "class TaskUpdate(BaseModel):" in models_py and "title: str | None = None" in models_py
    main_py = gen_main_py(model)
    assert "body: models.TaskUpdate" in main_py and "exclude_unset=True" in main_py
    spec = build_openapi(model)
    body = spec["paths"]["/api/tasks/{id}"]["patch"]["requestBody"]["content"]["application/json"]["schema"]
    assert body == {"$ref": "#/components/schemas/TaskUpdate"}
    assert spec["components"]["schemas"]["TaskUpdate"]["required"] == []
