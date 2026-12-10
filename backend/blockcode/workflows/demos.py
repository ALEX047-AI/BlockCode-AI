"""Демонстрационные workflows Agent Studio (создаются ensure_demo_workflows и при импорте шаблона)."""

from __future__ import annotations

from typing import Any

from .model import Workflow


def _n(nid: str, type_: str, x: float, y: float, title: str | None = None, **config: Any) -> dict[str, Any]:
    return {"id": nid, "type": type_, "title": title, "config": config, "position": {"x": x, "y": y}}


def _e(src: str, dst: str, sp: str = "out", tp: str = "in") -> dict[str, Any]:
    return {"id": f"e_{src}_{sp}_{dst}", "source": src, "source_port": sp, "target": dst, "target_port": tp}


def code_explanation_agent() -> Workflow:
    return Workflow.model_validate({
        "id": "wf_code_explain", "name": "Code Explanation Agent",
        "description": "Статический анализ кода + объяснение через LLM (без AI — статус blocked).",
        "nodes": [
            _n("trigger", "Trigger", 0, 0, "Запуск"),
            _n("code", "Input", 200, 0, "Код", name="code", type="text"),
            _n("analyze", "Tool", 400, 0, "Анализ Python", tool="python_analyze"),
            _n("prompt", "Prompt", 600, 0, "Промпт",
               template="Объясни простыми словами, что делает этот Python-код.\n\nКод:\n{{code}}\n\n"
                        "Результат статического анализа:\n{{input}}"),
            _n("llm", "LLM", 800, 0, "Объяснение", system="Ты — преподаватель Python. Отвечай по-русски.",
               max_tokens=800),
            _n("out", "Output", 1000, 0, "Объяснение", name="explanation"),
        ],
        "edges": [_e("trigger", "code"), _e("code", "analyze"), _e("analyze", "prompt"), _e("prompt", "llm"),
                  _e("llm", "out")],
        "permissions": {"tools": ["python_analyze"], "allow_llm": True},
        "limits": {"max_steps": 50, "timeout_s": 60, "max_llm_calls": 1},
    })


def structured_text_analysis() -> Workflow:
    tpl = ('{"category": "%s", "words": {{value.words}}, "sentences": {{value.sentences}}, '
           '"chars": {{value.chars}}, "top_words": {{value.top_words}}}')
    return Workflow.model_validate({
        "id": "wf_text_analysis", "name": "Structured Text Analysis",
        "description": "Полностью детерминированный анализ текста без AI: статистика, проверка схемы, "
                       "ветвление по длине, история в памяти workflow.",
        "nodes": [
            _n("trigger", "Trigger", 0, 0, "Запуск"),
            _n("text", "Input", 200, 0, "Текст", name="text", type="text"),
            _n("stats", "Tool", 400, 0, "Статистика", tool="text_stats", args={"top": 3}),
            _n("schema", "Structured Output", 600, 0, "Проверка схемы",
               schema={"type": "object", "required": ["chars", "words", "sentences", "top_words"],
                       "properties": {"chars": {"type": "integer"}, "words": {"type": "integer"},
                                      "sentences": {"type": "integer"}, "top_words": {"type": "array"}}}),
            _n("remember", "Memory", 800, 0, "История", op="append", key="history", scope="workflow"),
            _n("is_long", "Condition", 1000, 0, "Больше 20 слов?", op="gt", path="words", value=20),
            _n("long", "Transform", 1200, -80, "Длинный текст",
               ops=[{"op": "template", "arg": tpl % "long"}, {"op": "json_parse"}]),
            _n("short", "Transform", 1200, 80, "Короткий текст",
               ops=[{"op": "template", "arg": tpl % "short"}, {"op": "json_parse"}]),
            _n("out", "Output", 1400, 0, "Результат", name="analysis"),
        ],
        "edges": [_e("trigger", "text"), _e("text", "stats"), _e("stats", "schema"), _e("schema", "remember"),
                  _e("remember", "is_long"), _e("is_long", "long", "true"), _e("is_long", "short", "false"),
                  _e("long", "out"), _e("short", "out")],
        "permissions": {"tools": ["text_stats"]},
        "limits": {"max_steps": 50, "timeout_s": 10, "max_llm_calls": 0},
    })


def code_review_workflow() -> Workflow:
    return Workflow.model_validate({
        "id": "wf_code_review", "name": "Code Review Workflow",
        "description": "Если анализатор нашёл ошибки — отчёт без AI; иначе LLM-ревью, проверка JSON и "
                       "подтверждение человеком.",
        "nodes": [
            _n("trigger", "Trigger", 0, 0, "Запуск"),
            _n("code", "Input", 200, 0, "Код", name="code", type="text"),
            _n("analyze", "Tool", 400, 0, "Анализ", tool="python_analyze"),
            _n("clean", "Condition", 600, 0, "Без ошибок?", op="equals", path="ok", value=True),
            _n("report", "Transform", 800, 120, "Отчёт об ошибках",
               ops=[{"op": "template", "arg": '{"summary": "Найдены ошибки анализа", '
                                               '"issues": {{value.diagnostics}}}'}, {"op": "json_parse"}]),
            _n("prompt", "Prompt", 800, -80, "Промпт ревью",
               template="Сделай code review. Верни JSON {\"summary\": str, \"issues\": "
                        "[{\"line\": int, \"message\": str}]}.\n\nКод:\n{{code}}"),
            _n("llm", "LLM", 1000, -80, "Ревьюер", max_tokens=1200),
            _n("parse", "Structured Output", 1200, -80, "JSON ревью",
               schema={"required": ["summary", "issues"], "properties": {"summary": {"type": "string"},
                                                                         "issues": {"type": "array"}}}),
            _n("approve", "Human Approval", 1400, -80, "Подтвердить ревью", message="Опубликовать ревью?"),
            _n("out", "Output", 1600, 0, "Ревью", name="review"),
        ],
        "edges": [_e("trigger", "code"), _e("code", "analyze"), _e("analyze", "clean"),
                  _e("clean", "prompt", "true"), _e("clean", "report", "false"), _e("prompt", "llm"),
                  _e("llm", "parse"), _e("parse", "approve"), _e("approve", "out", "approved"),
                  _e("report", "out")],
        "permissions": {"tools": ["python_analyze"], "allow_llm": True},
        "limits": {"max_steps": 50, "timeout_s": 90, "max_llm_calls": 1},
    })


def test_case_generator() -> Workflow:
    return Workflow.model_validate({
        "id": "wf_test_gen", "name": "Test Case Generator",
        "description": "Генерация pytest-тестов через LLM с проверкой структуры ответа.",
        "nodes": [
            _n("trigger", "Trigger", 0, 0, "Запуск"),
            _n("code", "Input", 200, 0, "Код", name="code", type="text"),
            _n("symbols", "Tool", 400, 0, "Символы", tool="python_analyze"),
            _n("prompt", "Prompt", 600, 0, "Промпт",
               template="Сгенерируй pytest-тесты для функций {{input.symbols}}. Верни JSON "
                        "{\"tests\": [{\"name\": str, \"code\": str}]}.\n\nКод:\n{{code}}"),
            _n("llm", "LLM", 800, 0, "Генератор", max_tokens=1500),
            _n("parse", "Structured Output", 1000, 0, "JSON тестов",
               schema={"required": ["tests"], "properties": {"tests": {"type": "array"}}}),
            _n("out", "Output", 1200, 0, "Тесты", name="tests"),
        ],
        "edges": [_e("trigger", "code"), _e("code", "symbols"), _e("symbols", "prompt"), _e("prompt", "llm"),
                  _e("llm", "parse"), _e("parse", "out")],
        "permissions": {"tools": ["python_analyze"], "allow_llm": True},
        "limits": {"max_steps": 50, "timeout_s": 90, "max_llm_calls": 1},
    })


EXTRACT_CODE = """allowed = "0123456789+-*/().^ "
q = str(INPUT)
expr = ""
for ch in q:
    if ch in allowed:
        expr = expr + ch
expr = expr.strip()
has_digit = False
for ch in expr:
    if ch.isdigit():
        has_digit = True
kind = "calc" if has_digit else "chat"
print({"kind": kind, "expression": expr, "question": q})
"""


def calc_assistant() -> Workflow:
    """Агент calc_assistant (DEMO_DATA.agent): 14 узлов, по одному каждого типа."""
    return Workflow.model_validate({
        "id": "calc_assistant", "name": "calc_assistant", "version": 3,
        "description": "Ассистент калькулятора: арифметика через calc_evaluate в песочнице, ошибки "
                       "вычисления — через подтверждение человеком и объяснение LLM.",
        "nodes": [
            _n("trigger", "Trigger", 0, 0, "Trigger"),
            _n("question", "Input", 180, 0, "Вопрос", name="question", type="text"),
            _n("extract", "Restricted Code", 360, 0, "Выделить выражение", code=EXTRACT_CODE, timeout_s=3),
            _n("prompt", "Prompt", 900, -160, "Промпт",
               template="Пользователь спросил: {{question}}\nДанные: {{input}}\n"
                        "Ответь JSON {\"answer\": str}."),
            _n("memory", "Memory", 1260, 120, "История", op="append", key="history", scope="workflow"),
            _n("llm", "LLM", 1080, -160, "LLM", system="Ты — помощник калькулятора.", max_tokens=400),
            _n("router", "Router", 540, 0, "Маршрут", routes=["calc", "chat"], path="kind"),
            _n("calc", "Tool", 720, 80, "Tool: calc_engine.evaluate", tool="calc_evaluate",
               args={"capture_errors": True}),
            _n("ok", "Condition", 900, 80, "Без ошибки?", op="is_empty", path="error"),
            _n("format", "Transform", 1080, 40, "Ответ",
               ops=[{"op": "template", "arg": '{"answer": "{{value.expression}} = {{value.result}}", '
                                              '"source": "calc"}'}, {"op": "json_parse"}]),
            _n("parse", "Structured Output", 1260, -160, "JSON ответа",
               schema={"required": ["answer"], "properties": {"answer": {"type": "string"}}}),
            _n("approve", "Human Approval", 1080, 200, "Объяснить ошибку через LLM?",
               message="Вычисление завершилось ошибкой. Отправить вопрос в LLM за объяснением?"),
            _n("save", "API Request", 1440, 120, "API Request: POST /api/history (через /api/evaluate)",
               method="POST", url="http://localhost:8000/api/evaluate", timeout_s=5),
            _n("out", "Output", 1620, 0, "Output", name="answer"),
        ],
        "edges": [_e("trigger", "question"), _e("question", "extract"), _e("extract", "router"),
                  _e("router", "calc", "calc"), _e("router", "prompt", "chat"), _e("router", "prompt", "default"),
                  _e("calc", "ok"), _e("ok", "format", "true"), _e("ok", "approve", "false"),
                  _e("approve", "prompt", "approved"), _e("prompt", "llm"), _e("llm", "parse"),
                  _e("format", "memory"), _e("memory", "save"), _e("parse", "out"), _e("memory", "out")],
        "permissions": {"tools": ["calc_evaluate"], "api_hosts": ["localhost"], "allow_llm": True,
                        "allow_restricted_code": True, "allow_http_localhost": True},
        "limits": {"max_steps": 40, "timeout_s": 60, "max_llm_calls": 2},
    })


def demo_workflows() -> list[Workflow]:
    return [code_explanation_agent(), structured_text_analysis(), code_review_workflow(), test_case_generator(),
            calc_assistant()]


def ensure_demo_workflows(pid: str) -> list[Workflow]:
    """Создаёт отсутствующие демо-workflows проекта (идемпотентно) и обновляет вклад в UPG."""
    from . import store
    from .upg_contrib import publish_contribution

    created = []
    for wf in demo_workflows():
        if not store.workflow_exists(pid, wf.id):
            store.save_workflow(pid, wf)
            created.append(wf)
    if created:
        publish_contribution(pid)
    return store.list_workflows(pid)
