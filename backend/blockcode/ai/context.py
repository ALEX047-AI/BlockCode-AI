"""Сборка контекста AI-чата для проекта и предпросмотр того, что будет отправлено.

Источники: файлы, выделение, сущность UPG, граф, диагностика анализатора, запуск.
Правила приватности:
* пути из ``never_send`` политики проекта (по умолчанию ``.env``, ``*.key``, ``secrets/``)
  никогда не попадают в контекст;
* фрагменты, похожие на секреты (ключи API, приватные ключи, токены), не отправляются —
  они перечисляются в ``excluded`` (без самого значения);
* оценка токенов приблизительная: ≈ символы / 4.

Хранилище проектов импортируется лениво (``blockcode.storage.projects``).
"""

from __future__ import annotations

import importlib
import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from fnmatch import fnmatch
from typing import Any

from ..errors import BCError
from .gateway import Resolved, destination, estimate_sync, estimate_tokens
from .models import ChatRequest, ProjectAiPolicy
from .secrets import get_store

TOKENS_NOTE = "приблизительно: ≈ символы / 4"
MAX_GRAPH_NODES = 300
MAX_GRAPH_EDGES = 400

SYSTEM_PROMPT_RU = """Ты — AI-ассистент среды BlockCode AI 2.0 для обучения программированию на Python.
Отвечай кратко и по делу, объясняй понятно для начинающих.

Правила предложений изменений кода:
1. Ты НЕ меняешь файлы сам. Любое изменение — это предложение, которое пользователь проверит
   в ревью changeset и примет или отклонит.
2. Каждый изменяемый или новый файл присылай ЦЕЛИКОМ отдельным блоком кода с путём файла
   в строке открытия блока, например:
   ```python path=main.py
   print("Привет")
   ```
   Допустим также вариант ```python title="utils/helpers.py".
3. Путь — относительный путь внутри проекта (без «..» и без ведущего «/»).
4. Блоки без пути считаются примерами и не превращаются в изменения.
5. Не запрашивай и не выводи ключи API, пароли и другие секреты.
"""

SYSTEM_PROMPT_EN_SUFFIX = "\nОтвечай на английском языке (answer in English)."

# Детектор секретов в тексте: (название, шаблон). Значение секрета никогда не выводится.
SECRET_DETECTORS: list[tuple[str, re.Pattern[str]]] = [
    ("приватный ключ", re.compile(r"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----")),
    ("ключ OpenRouter", re.compile(r"sk-or-v1-[A-Za-z0-9]{16,}")),
    ("ключ API (sk-…)", re.compile(r"\bsk-(?:proj-|ant-)?[A-Za-z0-9_\-]{16,}")),
    ("ключ AWS", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("токен GitHub", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}")),
    ("токен Slack", re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}")),
    ("ключ Google API", re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}")),
    ("пароль в URL подключения", re.compile(
        r"\b[A-Za-z][A-Za-z0-9+.\-]*://[^\s:/@\"'<>]+:[^\s:/@\"'<>]{3,}@[^\s/\"'<>]")),
    ("секрет в присваивании", re.compile(
        r"(?i)\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret)\b"
        r"[\"']?\s*[:=]\s*[\"'][^\"'\s]{12,}[\"']")),
]

RunLoader = Callable[[str, str], dict[str, Any] | None]
_run_loader: RunLoader | None = None


def set_run_loader(loader: RunLoader | None) -> None:
    """Подсистема исполнения может зарегистрировать загрузчик запусков (project_id, run_id) → RunResult."""
    global _run_loader
    _run_loader = loader


def _storage() -> Any:
    return importlib.import_module("blockcode.storage.projects")


# ---------------------------------------------------------------------- privacy

def is_never_send(path: str, patterns: list[str]) -> bool:
    """Совпадает ли путь с одним из шаблонов never_send (``dir/`` — каталог на любом уровне)."""
    p = path.strip().replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    p = p.strip("/")
    base = p.rsplit("/", 1)[-1]
    for raw in patterns:
        pat = raw.strip()
        if not pat:
            continue
        if pat.endswith("/"):
            d = pat.strip("/")
            if p == d or p.startswith(d + "/") or f"/{d}/" in f"/{p}":
                return True
        elif "/" in pat:
            if fnmatch(p, pat.strip("/")):
                return True
        elif fnmatch(base, pat) or fnmatch(p, pat):
            return True
    return False


def detect_secrets(text: str) -> list[str]:
    """Названия найденных типов секретов (без значений)."""
    found = [name for name, pattern in SECRET_DETECTORS if pattern.search(text)]
    for value in get_store().known_values():
        if len(value) >= 8 and value in text:
            found.append("сохранённый ключ AI-профиля")
            break
    return found


def mask_secrets(text: str) -> tuple[str, list[str]]:
    kinds: list[str] = []
    for name, pattern in SECRET_DETECTORS:
        text, n = pattern.subn("[скрыто: возможный секрет]", text)
        if n:
            kinds.append(name)
    for value in get_store().known_values():
        if len(value) >= 8 and value in text:
            text = text.replace(value, "[скрыто: ключ]")
            kinds.append("сохранённый ключ AI-профиля")
    return text, kinds


# ---------------------------------------------------------------------- bundle

@dataclass
class ContextItem:
    type: str
    ref: str
    text: str
    tokens: int = 0


@dataclass
class ContextBundle:
    messages: list[dict[str, str]]
    items: list[ContextItem] = field(default_factory=list)
    excluded: list[dict[str, str]] = field(default_factory=list)
    input_tokens: int = 0

    def items_public(self) -> list[dict[str, Any]]:
        return [{"type": i.type, "ref": i.ref, "tokens": i.tokens} for i in self.items]


def _lang_of(path: str) -> str:
    return {"py": "python", "js": "javascript", "ts": "typescript", "json": "json", "md": "markdown",
            "html": "html", "css": "css", "toml": "toml", "yaml": "yaml", "yml": "yaml"}.get(
        path.rsplit(".", 1)[-1].lower() if "." in path else "", "")


def _gather(project_id: str, req: ChatRequest, policy: ProjectAiPolicy) -> tuple[list[ContextItem], list[dict[str, str]]]:
    items: list[ContextItem] = []
    excluded: list[dict[str, str]] = []
    ctx = req.context
    store = _storage()
    never = policy.never_send

    def read(path: str) -> str | None:
        if is_never_send(path, never):
            excluded.append({"ref": path, "reason": "never_send: путь запрещён политикой проекта"})
            return None
        try:
            content, _version = store.read_file(project_id, path)
        except BCError:
            excluded.append({"ref": path, "reason": "файл не найден"})
            return None
        return str(content)

    def guarded(ref: str, text: str) -> bool:
        kinds = detect_secrets(text)
        if kinds:
            excluded.append({"ref": ref, "reason": "обнаружен возможный секрет: " + ", ".join(sorted(set(kinds)))})
            return False
        return True

    if ctx.selection is not None:
        sel = ctx.selection
        content = read(sel.path)
        if content is not None:
            lines = content.splitlines()
            start, end = sel.start_line, max(sel.start_line, sel.end_line)
            chunk = "\n".join(lines[start - 1:end])
            ref = f"{sel.path}:{start}-{end}"
            if guarded(ref, chunk):
                items.append(ContextItem("selection", ref,
                                         f"Выделение {ref}:\n```{_lang_of(sel.path)}\n{chunk}\n```"))

    if ctx.entity_id:
        graph = store.get_graph(project_id)
        node = next((n for n in graph.nodes if n.id == ctx.entity_id), None) if graph is not None else None
        if node is None:
            excluded.append({"ref": ctx.entity_id, "reason": "сущность не найдена в графе проекта"})
        elif node.file and is_never_send(node.file, never):
            excluded.append({"ref": ctx.entity_id, "reason": "never_send: путь запрещён политикой проекта"})
        else:
            text = f"Сущность UPG: {node.kind.value} {node.qualname or node.name}"
            if node.file and node.range:
                text += f" ({node.file}:{node.range.line}-{node.range.end_line or node.range.line})"
                content = read(node.file)
                if content is not None:
                    lines = content.splitlines()
                    chunk = "\n".join(lines[node.range.line - 1:(node.range.end_line or node.range.line)])
                    if guarded(ctx.entity_id, chunk):
                        text += f"\n```{_lang_of(node.file)}\n{chunk}\n```"
                    else:
                        text += "\n(код сущности исключён: возможный секрет)"
            items.append(ContextItem("entity", ctx.entity_id, text))

    for path in ctx.files or []:
        content = read(path)
        if content is not None and guarded(path, content):
            items.append(ContextItem("file", path, f"Файл {path}:\n```{_lang_of(path)}\n{content}\n```"))

    if ctx.include_diagnostics:
        from ..core.analyzer import analyze_project

        files = {p: c for p, c in store.read_all_files(project_id).items()
                 if p.endswith(".py") and not is_never_send(p, never)}
        result = analyze_project(files, project_id)
        diag = [f"{d.file}:{d.line} [{d.severity}] {d.code}: {d.message}" for d in result.diagnostics[:200]]
        items.append(ContextItem("diagnostics", "analyzer",
                                 "Диагностика анализатора:\n" + ("\n".join(diag) if diag else "проблем не найдено")))

    if ctx.include_graph:
        graph = store.get_graph(project_id)
        if graph is None:
            excluded.append({"ref": "graph", "reason": "граф проекта ещё не построен"})
        else:
            nodes = [n for n in graph.nodes if not (n.file and is_never_send(n.file, never))]
            ids = {n.id for n in nodes}
            lines = [f"- {n.kind.value} {n.qualname or n.name}" + (f" @ {n.file}:{n.range.line}" if n.file and n.range
                                                                     else "") for n in nodes[:MAX_GRAPH_NODES]]
            names = {n.id: (n.qualname or n.name) for n in nodes}
            edges = [f"- {names[e.source]} -{e.kind.value}-> {names[e.target]}" for e in graph.edges
                     if e.source in ids and e.target in ids and e.attrs.get("review") != "rejected"][:MAX_GRAPH_EDGES]
            items.append(ContextItem("graph", "upg", "Граф программы (UPG):\nУзлы:\n" + "\n".join(lines)
                                     + "\nСвязи:\n" + "\n".join(edges)))

    if ctx.run_id:
        run = _load_run(project_id, ctx.run_id)
        if run is None:
            excluded.append({"ref": ctx.run_id, "reason": "данные запуска недоступны"})
        else:
            summary = {k: run.get(k) for k in ("status", "entry", "stdout", "error", "steps", "duration_ms")}
            text = json.dumps(summary, ensure_ascii=False, default=str)[:20_000]
            if guarded(ctx.run_id, text):
                items.append(ContextItem("run", ctx.run_id, f"Результат запуска {ctx.run_id}:\n{text}"))
    return items, excluded


def _load_run(project_id: str, run_id: str) -> dict[str, Any] | None:
    loaders: list[RunLoader] = [_run_loader] if _run_loader else []
    for module_name, func in (("blockcode.core.runs", "get_run"), ("blockcode.storage.runs", "get_run"),
                              ("blockcode.api.routes_exec", "get_run")):
        try:
            fn = getattr(importlib.import_module(module_name), func, None)
        except ImportError:
            fn = None
        if callable(fn):
            loaders.append(fn)
    for loader in loaders:
        try:
            run = loader(project_id, run_id)
        except (BCError, TypeError, KeyError, ValueError):
            continue
        if run is not None:
            return run if isinstance(run, dict) else dict(run.model_dump(mode="json"))
    return None


def build_context(project_id: str, req: ChatRequest, resolved: Resolved, policy: ProjectAiPolicy) -> ContextBundle:
    """Собирает сообщения для модели с учётом политики, детектора секретов и лимита контекста."""
    items, excluded = _gather(project_id, req, policy)
    system = SYSTEM_PROMPT_RU + (SYSTEM_PROMPT_EN_SUFFIX if resolved.profile.language == "en" else
                                 "\nОтвечай на русском языке.")
    params = resolved.params
    budget = max(512, params.context_limit - params.max_tokens)

    chat: list[dict[str, str]] = []
    for idx, msg in enumerate(req.messages):
        if msg.role == "system":
            excluded.append({"ref": f"messages[{idx}]", "reason": "системные сообщения задаёт BlockCode"})
            continue
        text, kinds = mask_secrets(msg.content)
        if kinds:
            excluded.append({"ref": f"messages[{idx}]",
                             "reason": "в сообщении замаскирован возможный секрет: " + ", ".join(sorted(set(kinds)))})
        chat.append({"role": msg.role, "content": text})

    used = estimate_tokens(system) + sum(estimate_tokens(m["content"]) for m in chat)
    accepted: list[ContextItem] = []
    for item in items:
        item.tokens = estimate_tokens(item.text)
        if used + item.tokens > budget:
            excluded.append({"ref": item.ref, "reason": f"превышен лимит контекста ({params.context_limit} ток.)"})
            continue
        used += item.tokens
        accepted.append(item)

    if accepted:
        system += "\n\nКонтекст проекта (только для чтения):\n\n" + "\n\n".join(i.text for i in accepted)
    messages = [{"role": "system", "content": system}] + chat
    input_tokens = sum(estimate_tokens(m["content"]) for m in messages)
    return ContextBundle(messages=messages, items=accepted, excluded=excluded, input_tokens=input_tokens)


def preview_payload(resolved: Resolved, bundle: ContextBundle) -> dict[str, Any]:
    params = resolved.params
    cost = estimate_sync(resolved.profile, resolved.model, bundle.input_tokens, params.max_tokens)
    return {"profile": resolved.profile.id, "profile_name": resolved.profile.name, "model": resolved.model,
            "kind": resolved.profile.kind, "destination": destination(resolved.profile),
            "items": bundle.items_public(), "excluded": bundle.excluded, "input_tokens": bundle.input_tokens,
            "max_tokens": params.max_tokens, "tokens_note": TOKENS_NOTE,
            "cost": cost.model_dump(mode="json")}
