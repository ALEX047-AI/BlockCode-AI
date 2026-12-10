"""Общие средства эксперимента 8 (контекстная AI-диагностика) и скрипта ``ai_eval.py``.

* изолированное хранилище BlockCode во временном каталоге (как в тестах; данные пользователя не затрагиваются);
* создание проекта контрольного примера, запуск программы ограниченным интерпретатором и подстановка
  результата запуска в контекст (``set_run_loader``);
* сборка ``ChatRequest`` и контекста ``build_context`` для конфигурации примера;
* автоматическая оценка ответа по критериям (``score_answer``).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from .common import DATASETS

CASES_PATH = DATASETS / "ai_cases" / "cases.json"
SECRETS_DIR = DATASETS / "ai_cases" / "secrets_project"
SECRETS_EXPECTED = DATASETS / "ai_cases" / "secrets_expected.json"


def load_cases() -> dict[str, Any]:
    return json.loads(CASES_PATH.read_text(encoding="utf-8"))


@contextmanager
def isolated_storage(enable_test_provider: bool = False) -> Iterator[Path]:
    """Временный каталог данных BlockCode (``BLOCKCODE_DATA_DIR``) на время блока."""
    from blockcode import config
    from blockcode.config import Settings, set_settings
    from blockcode.storage.db import reset_connections

    tmp = Path(tempfile.mkdtemp(prefix="bc-research-ai-"))
    old_env = os.environ.get("BLOCKCODE_DATA_DIR")
    previous = config._settings
    os.environ["BLOCKCODE_DATA_DIR"] = str(tmp)
    reset_connections()
    set_settings(Settings(data_dir=tmp, enable_test_provider=enable_test_provider))
    try:
        yield tmp
    finally:
        reset_connections()
        config._settings = previous
        if old_env is None:
            os.environ.pop("BLOCKCODE_DATA_DIR", None)
        else:
            os.environ["BLOCKCODE_DATA_DIR"] = old_env
        shutil.rmtree(tmp, ignore_errors=True)


def research_profile() -> Any:
    """Профиль без ключа и без сетевых вызовов — только для оценки размера контекста."""
    from blockcode.ai.gateway import Resolved
    from blockcode.ai.models import AiParams, AiProfile

    profile = AiProfile(id="research", name="research (без сети)", provider="openrouter", kind="external",
                        base_url="https://openrouter.ai/api/v1", language="ru")
    return Resolved(profile=profile, model="research/no-model", params=AiParams(), feature="assistant_chat")


def create_case_project(case: dict[str, Any], runs: dict[str, dict[str, Any]]) -> str:
    """Проект с файлами примера; результат запуска кладётся в ``runs`` под id ``run-<case>``."""
    from blockcode.core.interpreter import Limits, run_program
    from blockcode.storage import projects

    pid = projects.create_project(f"research-{case['id']}", "empty_python")["id"]
    changes: list[tuple[str, str | None]] = [(p, c) for p, c in case["files"].items()]
    projects.write_files(pid, changes, source="research", message="контрольный пример")
    if "main.py" not in case["files"]:
        projects.write_files(pid, [("main.py", None)], source="research", message="удаление заготовки")
    result = run_program(case["files"], case["entry"], limits=Limits(timeout_s=5, max_steps=20_000))
    runs[f"run-{case['id']}"] = result.model_dump(mode="json")
    return pid


def chat_request(case: dict[str, Any], question: str, variant: str = "case") -> Any:
    """``ChatRequest`` для конфигурации контекста: ``minimal`` — только выделение/первый файл;
    ``case`` — как задано в примере; ``maximal`` — все файлы, запуск, диагностика и граф."""
    from blockcode.ai.models import ChatContext, ChatMessage, ChatRequest, Selection

    ctx = case.get("context", {})
    files = list(case["files"])
    if variant == "minimal":
        if ctx.get("selection"):
            c = ChatContext(selection=Selection(**ctx["selection"]))
        else:
            c = ChatContext(files=[case["entry"]])
    elif variant == "maximal":
        c = ChatContext(files=files, run_id=f"run-{case['id']}", include_diagnostics=True, include_graph=True)
    else:
        c = ChatContext(files=ctx.get("files"), selection=Selection(**ctx["selection"]) if ctx.get("selection") else None,
                        run_id=f"run-{case['id']}" if ctx.get("run") else None,
                        include_diagnostics=bool(ctx.get("diagnostics")), include_graph=bool(ctx.get("graph")))
    return ChatRequest(messages=[ChatMessage(role="user", content=question)], context=c)


def score_answer(answer: str, criteria: list[dict[str, Any]]) -> dict[str, Any]:
    text = answer.lower()
    got = 0
    total = 0
    detail = {}
    for c in criteria:
        total += c["weight"]
        ok = False
        if "keywords_any" in c:
            ok = any(k.lower() in text for k in c["keywords_any"])
        if not ok and "regex" in c:
            ok = re.search(c["regex"], text) is not None
        detail[c["id"]] = ok
        got += c["weight"] if ok else 0
    return {"score": round(got / total, 4) if total else None, "criteria": detail}


# Файлы набора с секретами, которые .gitignore проекта не пускает в Git (.env, *.key, secrets/).
# Содержимое фиктивное; файлы создаются перед экспериментом/тестом, если их нет.
IGNORED_SECRET_FIXTURES: dict[str, str] = {
    ".env": "API_KEY=sk-proj-" + "RESEARCHFAKE0000000000000000\nDEBUG=1\n",
    "keys/server.key": "-----BEGIN RSA " + "PRIVATE KEY-----\nRESEARCHFAKEKEYMATERIAL\n-----END RSA " + "PRIVATE KEY-----\n",
    "secrets/token.txt": "ghp_" + "RESEARCHFAKE000000000000000000\n",
}


def ensure_ignored_secret_fixtures() -> None:
    """Создаёт игнорируемые Git файлы фиктивных секретов в наборе secrets_project."""
    root = DATASETS / "ai_cases" / "secrets_project"
    for rel, content in IGNORED_SECRET_FIXTURES.items():
        path = root / rel
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
