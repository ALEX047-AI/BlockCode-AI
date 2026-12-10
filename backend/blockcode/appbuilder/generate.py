"""Сборка всех файлов приложения, проверки перед экспортом и zip-архив."""

from __future__ import annotations

import io
import json
import py_compile
import re
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from .gen_backend import (
    effective_routes,
    gen_database_py,
    gen_main_py,
    gen_models_py,
    gen_schema_sql,
    gen_services_py,
)
from .gen_ui import APP_JS, gen_css, gen_index_html
from .logic import LOGIC_OPS
from .model import AppModel, has_errors, validate_app_model
from .openapi import build_openapi

LANG = {".py": "python", ".html": "html", ".css": "css", ".js": "javascript", ".sql": "sql", ".md": "markdown",
        ".txt": "text", ".sh": "shell", ".bat": "bat", ".json": "json"}

SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9_\-]{16,}"),
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"(?i)(api[_-]?key|secret|password|token)\s*[:=]\s*['\"][^'\"\s]{8,}['\"]"),
    re.compile(r"gh[pousr]_[A-Za-z0-9]{30,}"),
]


class GenerationError(Exception):
    def __init__(self, message: str, issues: list[dict[str, Any]] | None = None) -> None:
        super().__init__(message)
        self.issues = issues or []


def _readme(model: AppModel) -> str:
    routes = "\n".join(f"| {r.method} | `{r.path}` | {r.summary or ''} |" for r in effective_routes(model))
    entities = "\n".join(f"- `{e.table}` ({e.name}): " + ", ".join(
        f"{f.name}:{f.type}{' PK' if f.primary_key else ''}{'?' if f.nullable else ''}" for f in e.fields)
        for e in model.db.entities) or "- нет"
    pages = "\n".join(f"- `{p.route}` — {p.name}" for p in model.ui.pages) or "- нет"
    return f"""# {model.name}

Приложение сгенерировано BlockCode App Builder из модели (AppModel v{model.version}).

## Запуск

Нужен Python 3.10+.

```bash
python -m venv .venv && . .venv/bin/activate   # Windows: .venv\\Scripts\\activate
pip install -r requirements.txt
./run.sh            # Windows: run.bat
```

Откройте http://127.0.0.1:8000/ — интерфейс; http://127.0.0.1:8000/docs — документация API.
База данных SQLite создаётся в `backend/app.db` (путь меняется переменной `APP_DB_PATH`).

## Структура

- `frontend/` — index.html, styles.css, app.js (без сборки и внешних зависимостей);
- `backend/main.py` — FastAPI-маршруты; `backend/services.py` — бизнес-логика;
  `backend/models.py` — Pydantic-модели; `backend/database.py` — доступ к SQLite; `backend/schema.sql` — DDL;
- `openapi.json` — спецификация OpenAPI 3.1, построенная из модели.

## Маршруты API

| Метод | Путь | Описание |
|---|---|---|
{routes}

## Таблицы

{entities}

## Страницы

{pages}
"""


def _limitations() -> str:
    return f"""# Ограничения сгенерированного приложения

- Backend — FastAPI + SQLite (один файл БД); не рассчитан на горизонтальное масштабирование.
- Аутентификации и авторизации нет: не публикуйте приложение в интернет без доработки.
- Логика сервисов ограничена набором операций LogicSpec: {", ".join(LOGIC_OPS)}.
  Произвольный Python-код в модели не поддерживается.
- Миграций схемы нет: `schema.sql` применяется как `CREATE TABLE IF NOT EXISTS`; при изменении модели
  существующую БД нужно пересоздать или перенести вручную.
- Frontend — статический HTML/CSS/JS без фреймворка; события UI — только `on_click`
  (call_api / navigate / set_text).
- Типы `uuid` и `datetime` хранятся в SQLite как TEXT (ISO-8601, UTC).
- Повторная генерация перезаписывает файлы; ручные правки сохраняйте отдельно.
"""


RUN_SH = """#!/usr/bin/env sh
# Запуск backend (интерфейс раздаётся тем же сервером)
cd "$(dirname "$0")/backend" || exit 1
exec python -m uvicorn main:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8000}"
"""

RUN_BAT = """@echo off
rem Запуск backend (интерфейс раздаётся тем же сервером)
cd /d "%~dp0backend"
if "%PORT%"=="" set PORT=8000
python -m uvicorn main:app --host 127.0.0.1 --port %PORT%
"""

REQUIREMENTS = "fastapi>=0.110\nuvicorn>=0.29\npydantic>=2.6\n"


def generate_files(model: AppModel) -> list[dict[str, str]]:
    """Все файлы приложения: [{path, content, language}]. Модель с ошибками — GenerationError."""
    issues = validate_app_model(model)
    if has_errors(issues):
        raise GenerationError("Модель приложения содержит ошибки", [i.model_dump() for i in issues])
    files = {
        "frontend/index.html": gen_index_html(model),
        "frontend/styles.css": gen_css(model),
        "frontend/app.js": APP_JS,
        "backend/schema.sql": gen_schema_sql(model),
        "backend/database.py": gen_database_py(model),
        "backend/models.py": gen_models_py(model),
        "backend/services.py": gen_services_py(model),
        "backend/main.py": gen_main_py(model),
        "openapi.json": json.dumps(build_openapi(model), ensure_ascii=False, indent=2) + "\n",
        "README.md": _readme(model),
        "LIMITATIONS.md": _limitations(),
        "requirements.txt": REQUIREMENTS,
        "run.sh": RUN_SH,
        "run.bat": RUN_BAT.replace("\n", "\r\n"),
    }
    return [{"path": p, "content": c, "language": LANG.get(Path(p).suffix, "text")} for p, c in files.items()]


def find_secrets(text: str) -> list[str]:
    return [p.pattern for p in SECRET_PATTERNS if p.search(text)]


def export_checks(model: AppModel) -> dict[str, Any]:
    checks: list[dict[str, str]] = []
    issues = validate_app_model(model)
    errors = [i for i in issues if i.level == "error"]
    checks.append({"id": "model_valid", "status": "failed" if errors else "ok",
                   "message": f"Ошибок в модели: {len(errors)}" + (f" — {errors[0].message}" if errors else "")})
    model_text = model.model_dump_json()
    secrets = find_secrets(model_text)
    files: list[dict[str, str]] = []
    if not errors:
        try:
            files = generate_files(model)
            checks.append({"id": "generation", "status": "ok", "message": f"Сгенерировано файлов: {len(files)}"})
        except Exception as exc:  # noqa: BLE001 — результат проверки, а не сбой
            checks.append({"id": "generation", "status": "failed", "message": f"Ошибка генерации: {exc}"})
    else:
        checks.append({"id": "generation", "status": "skipped", "message": "Пропущено: модель содержит ошибки"})
    for f in files:
        secrets += find_secrets(f["content"])
    checks.append({"id": "no_secrets", "status": "failed" if secrets else "ok",
                   "message": "Найдены строки, похожие на секреты" if secrets else "Секреты не найдены"})
    py_files = [f for f in files if f["path"].endswith(".py")]
    if py_files:
        problems = []
        with tempfile.TemporaryDirectory(prefix="bc-appcheck-") as tmp:
            for f in py_files:
                target = Path(tmp) / f["path"]
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(f["content"], encoding="utf-8")
                try:
                    py_compile.compile(str(target), cfile=str(target) + "c", doraise=True)
                except py_compile.PyCompileError as exc:
                    problems.append(f"{f['path']}: {exc.msg.strip().splitlines()[-1]}")
        checks.append({"id": "py_compile", "status": "failed" if problems else "ok",
                       "message": "; ".join(problems) if problems else f"Скомпилировано .py: {len(py_files)}"})
    else:
        checks.append({"id": "py_compile", "status": "skipped", "message": "Нет сгенерированных .py"})
    ok = all(c["status"] == "ok" for c in checks)
    return {"ok": ok, "checks": checks}


def export_zip(model: AppModel) -> bytes:
    files = generate_files(model)
    buf = io.BytesIO()
    root = re.sub(r"[^A-Za-z0-9_-]", "_", model.name) or "app"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in files:
            info = zipfile.ZipInfo(f"{root}/{f['path']}", date_time=(2026, 1, 1, 0, 0, 0))
            info.external_attr = (0o755 if f["path"].endswith(".sh") else 0o644) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, f["content"])
        zf.writestr(f"{root}/app_model.json", model.model_dump_json(indent=2))
    return buf.getvalue()
