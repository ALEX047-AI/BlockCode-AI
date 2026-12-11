"""Белый список инструментов узла Tool.

Каждый инструмент — чистая функция ``(value, args) -> результат``; при ошибке бросает ToolError.
Сеть инструментам недоступна; calc_evaluate выполняет выражение в песочнице (core.sandbox).
"""

from __future__ import annotations

import ast
import json
import re
from collections import Counter
from collections.abc import Callable
from typing import Any

MAX_TEXT = 200_000


class ToolError(Exception):
    pass


class ToolBlocked(Exception):
    """Инструмент не может выполниться, потому что недоступна нужная подсистема."""


def _as_text(value: Any) -> str:
    if isinstance(value, str):
        text = value
    elif isinstance(value, dict) and isinstance(value.get("code"), str):
        text = value["code"]
    elif isinstance(value, dict) and isinstance(value.get("text"), str):
        text = value["text"]
    else:
        text = json.dumps(value, ensure_ascii=False, default=str)
    if len(text) > MAX_TEXT:
        raise ToolError(f"Входной текст больше {MAX_TEXT} символов")
    return text


def python_analyze(value: Any, args: dict[str, Any]) -> dict[str, Any]:
    from ..core.analyzer import analyze_code, outline

    code = _as_text(value)
    filename = str(args.get("filename") or "main.py")
    res = analyze_code(code, filename)
    return {"ok": not any(d.severity == "error" for d in res.diagnostics),
            "diagnostics": [d.model_dump() for d in res.diagnostics][:100],
            "symbols": outline(res, filename)[:200],
            "metrics": res.metrics}


_WORD_RE = re.compile(r"[\w'-]+", re.UNICODE)
_SENT_RE = re.compile(r"[.!?…]+(?:\s|$)")


def text_stats(value: Any, args: dict[str, Any]) -> dict[str, Any]:
    text = _as_text(value)
    words = _WORD_RE.findall(text)
    lowered = [w.lower() for w in words if len(w) > 2]
    top_n = int(args.get("top", 5))
    sentences = len(_SENT_RE.findall(text)) or (1 if text.strip() else 0)
    return {"chars": len(text), "chars_no_spaces": len(re.sub(r"\s", "", text)),
            "words": len(words), "lines": len(text.splitlines()) if text else 0,
            "sentences": sentences,
            "avg_word_len": round(sum(len(w) for w in words) / len(words), 2) if words else 0.0,
            "top_words": [[w, c] for w, c in Counter(lowered).most_common(max(0, min(top_n, 50)))]}


def extract_path(data: Any, path: str) -> Any:
    """Извлечение по пути вида ``a.b.0.c``; KeyError/IndexError → ToolError."""
    cur = data
    if not path:
        return cur
    for part in path.split("."):
        if isinstance(cur, dict):
            if part not in cur:
                raise ToolError(f"Ключ «{part}» не найден")
            cur = cur[part]
        elif isinstance(cur, list):
            if not re.fullmatch(r"-?\d+", part):
                raise ToolError(f"Ожидается индекс списка, получено «{part}»")
            idx = int(part)
            if not -len(cur) <= idx < len(cur):
                raise ToolError(f"Индекс {idx} вне диапазона")
            cur = cur[idx]
        else:
            raise ToolError(f"Нельзя взять «{part}» у значения типа {type(cur).__name__}")
    return cur


def json_extract(value: Any, args: dict[str, Any]) -> Any:
    data = value
    if isinstance(value, str):
        try:
            data = json.loads(value)
        except json.JSONDecodeError as exc:
            raise ToolError(f"Вход не является JSON: {exc.msg}") from exc
    return extract_path(data, str(args.get("path", "")))


def regex_find(value: Any, args: dict[str, Any]) -> dict[str, Any]:
    text = _as_text(value)
    pattern = args.get("pattern")
    if not isinstance(pattern, str) or not pattern:
        raise ToolError("regex_find: не задан args.pattern")
    if len(pattern) > 300:
        raise ToolError("regex_find: шаблон длиннее 300 символов")
    flags = 0
    for f in str(args.get("flags", "")):
        flags |= {"i": re.IGNORECASE, "m": re.MULTILINE, "s": re.DOTALL}.get(f, 0)
    try:
        rx = re.compile(pattern, flags)
    except re.error as exc:
        raise ToolError(f"Некорректное регулярное выражение: {exc}") from exc
    limit = max(1, min(int(args.get("limit", 100)), 1000))
    matches = []
    for m in rx.finditer(text[:50_000]):
        matches.append({"match": m.group(0), "start": m.start(), "groups": list(m.groups())})
        if len(matches) >= limit:
            break
    return {"count": len(matches), "matches": matches}


_ALLOWED_AST = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant, ast.Add, ast.Sub, ast.Mult, ast.Div,
                ast.FloorDiv, ast.Mod, ast.Pow, ast.USub, ast.UAdd)


def parse_arith(expr: str) -> str:
    """Проверяет, что выражение — только арифметика над числами; возвращает нормализованный текст."""
    text = expr.strip().replace("^", "**").replace("×", "*").replace("÷", "/")
    if not text or len(text) > 500:
        raise ToolError("Выражение пустое или длиннее 500 символов")
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError as exc:
        raise ToolError(f"Синтаксическая ошибка в выражении: {exc.msg}") from exc
    for node in ast.walk(tree):
        if not isinstance(node, _ALLOWED_AST):
            raise ToolError(f"Недопустимая конструкция в выражении: {type(node).__name__}")
        if isinstance(node, ast.Constant) and (isinstance(node.value, bool)
                                               or not isinstance(node.value, int | float)):
            raise ToolError("В выражении допустимы только числа")
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
            right = node.right
            if isinstance(right, ast.Constant) and isinstance(right.value, int | float) and abs(right.value) > 1000:
                raise ToolError("Слишком большая степень")
    return ast.unparse(tree)


def calc_evaluate(value: Any, args: dict[str, Any]) -> dict[str, Any]:
    if isinstance(value, dict):
        expr = value.get("expression")
        if not isinstance(expr, str):
            raise ToolError("calc_evaluate: во входе нет поля expression")
    else:
        expr = _as_text(value)
    expr = expr.strip().rstrip("?").strip()
    normalized = parse_arith(expr)
    try:
        from ..core.sandbox import Limits, run_isolated
    except ImportError as exc:
        raise ToolBlocked("Песочница исполнения (core.sandbox) недоступна") from exc
    code = f"print(repr({normalized}))\n"
    from ..accounts.quotas import QuotaExceeded, RateLimited, run_slot

    try:
        with run_slot():  # квоты запусков облачного режима (SEC-06)
            result = run_isolated({"main.py": code}, "main.py", limits=Limits(timeout_s=3))
    except (RateLimited, QuotaExceeded) as exc:
        raise ToolError(f"Квота запусков кода: {exc.message}") from exc
    data = result.model_dump(mode="json") if hasattr(result, "model_dump") else dict(result)
    if data.get("status") != "ok":
        err = data.get("error") or {}
        etype = err.get("type") or data.get("status")
        message = f"{etype}: {err.get('message') or 'ошибка вычисления'}"
        if args.get("capture_errors"):
            # ошибка вычисления — это данные (например, деление на ноль), а не сбой узла
            return {"expression": expr, "normalized": normalized, "result": None, "error": message}
        raise ToolError(message)
    out = (data.get("stdout") or "").strip().splitlines()
    if not out:
        raise ToolError("Песочница не вернула результат")
    try:
        num: Any = ast.literal_eval(out[-1])
    except (ValueError, SyntaxError):
        num = out[-1]
    return {"expression": expr, "normalized": normalized, "result": num, "error": None}


TOOLS: dict[str, Callable[[Any, dict[str, Any]], Any]] = {
    "python_analyze": python_analyze,
    "text_stats": text_stats,
    "json_extract": json_extract,
    "regex_find": regex_find,
    "calc_evaluate": calc_evaluate,
}
