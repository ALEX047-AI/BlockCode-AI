"""AI-чат проекта: согласие, резерв по политике, стрим событий и разбор предложений изменений.

События (CONTRACT.md §4): ``meta``, ``delta``, ``fallback_required``, ``consent_required``,
``done {text, usage, proposals}``, ``error {status, message}``.
"""

from __future__ import annotations

import asyncio
import re
import secrets as pysecrets
import threading
from collections.abc import AsyncIterator
from typing import Any

from ..errors import BCError
from . import profiles
from .context import ContextBundle, build_context, preview_payload
from .gateway import (
    AiUnavailable,
    RequestCancelled,
    Resolved,
    StreamOutcome,
    _usable,
    owner,
    resolve,
    stream_chat,
    unusable_status,
)
from .models import FALLBACK_STATUSES, AiProfile, ChatRequest, ProjectAiPolicy
from .providers import ProviderError

Event = tuple[str, dict[str, Any]]

# Предупреждения о резерве к стороннему владельцу при allow — один раз за сессию процесса
_noticed: set[tuple[str, str]] = set()
_noticed_lock = threading.Lock()

_FENCE = re.compile(r"^[ \t]*```([^\n`]*)\n(.*?)^[ \t]*```[ \t]*$", re.S | re.M)
_PATH_ATTR = re.compile(r"""(?:path|title|file|filename)\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))""")


def new_request_id() -> str:
    return "req_" + pysecrets.token_hex(8)


def reset_session_notices() -> None:
    with _noticed_lock:
        _noticed.clear()


def _valid_path(path: str) -> bool:
    if not path or len(path) > 240 or path.startswith("/") or "\\" in path:
        return False
    if any(ord(c) < 32 for c in path):
        return False
    parts = path.split("/")
    return all(p not in ("", ".", "..") for p in parts) and not re.match(r"^[A-Za-z]:", path)


def parse_proposals(text: str) -> list[dict[str, str]]:
    """Блоки ```lang path=... / ```python title="..." → [{path, content}] (последний блок пути побеждает)."""
    found: dict[str, str] = {}
    for match in _FENCE.finditer(text):
        info, body = match.group(1), match.group(2)
        attr = _PATH_ATTR.search(info)
        if not attr:
            continue
        path = (attr.group(1) or attr.group(2) or attr.group(3) or "").strip()
        if path.startswith("./"):
            path = path[2:]
        if not _valid_path(path):
            continue
        found[path] = body if body.endswith("\n") else body + "\n"
    return [{"path": p, "content": c} for p, c in found.items()]


def _meta(request_id: str, resolved: Resolved, **extra: Any) -> dict[str, Any]:
    return {"request_id": request_id, "profile": resolved.profile.id, "profile_name": resolved.profile.name,
            "model": resolved.model, "kind": resolved.profile.kind, **extra}


def _same_service(a: AiProfile, b: AiProfile) -> bool:
    return b.kind == "local" or owner(a) == owner(b)


def _fallback_candidate(policy: ProjectAiPolicy, current: AiProfile, tried: set[str]) -> AiProfile | None:
    for pid in policy.fallback_chain:
        if pid == current.id or pid in tried or not profiles.profile_exists(pid):
            continue
        candidate = profiles.get_profile(pid)
        if _usable(candidate) is None:
            return candidate
    return None


async def chat_events(project_id: str, req: ChatRequest, request_id: str) -> AsyncIterator[Event]:
    """Основной сценарий чата. Никогда не имитирует ответ модели."""
    policy = profiles.get_policy(project_id)
    try:
        resolved = resolve(req.feature, profile_id=req.profile_id, model=req.model, project_id=project_id)
    except AiUnavailable as err:
        yield "error", {"status": err.conn_status, "message": err.message, "request_id": request_id}
        return
    reason = _usable(resolved.profile)
    if reason:
        yield "error", {"status": unusable_status(resolved.profile), "message": f"AI недоступен: {reason}",
                        "request_id": request_id}
        return
    try:
        # Сборка контекста читает файлы и граф из SQLite — вне цикла событий.
        bundle = await asyncio.to_thread(build_context, project_id, req, resolved, policy)
    except BCError as err:
        yield "error", {"status": "provider_error", "message": err.message, "request_id": request_id}
        return

    if resolved.profile.kind == "external" and not policy.external_consent_given:
        payload = preview_payload(resolved, bundle)
        payload["message"] = (f"Контекст проекта будет отправлен внешнему провайдеру {payload['destination']}. "
                              "Подтвердите передачу данных в политике AI проекта.")
        payload["request_id"] = request_id
        yield "consent_required", payload
        return

    tried: set[str] = set()
    current, current_bundle = resolved, bundle
    fallback_from: str | None = None
    while True:
        tried.add(current.profile.id)
        yield "meta", _meta(request_id, current, fallback_from=fallback_from)
        parts: list[str] = []
        outcome = StreamOutcome()
        try:
            async for delta in stream_chat(current, current_bundle.messages, request_id, outcome):
                parts.append(delta)
                yield "delta", {"text": delta}
        except RequestCancelled:
            yield "error", {"status": "cancelled", "message": "Запрос отменён", "request_id": request_id,
                            "partial_text": "".join(parts)}
            return
        except ProviderError as err:
            if err.status not in FALLBACK_STATUSES or parts:
                yield "error", _error(err, request_id)
                return
            decision = _decide_fallback(project_id, policy, current, req, tried, err)
            if decision is None:
                yield "error", _error(err, request_id)
                return
            action, candidate = decision
            fb = resolve(req.feature, profile_id=candidate.id, project_id=project_id)
            fb_bundle = await asyncio.to_thread(build_context, project_id, req, fb, policy)
            if action != "use":
                payload = preview_payload(fb, fb_bundle)
                payload.update({"reason": err.status, "message": err.message, "retry_after": err.retry_after,
                                "from_profile": current.profile.id, "profile_id": candidate.id,
                                "same_service": _same_service(current.profile, candidate),
                                "notice": action == "notice", "request_id": request_id,
                                "hint": "Повторите запрос с fallback_consent=<profile_id>, чтобы использовать резерв"})
                yield "fallback_required", payload
                return
            profiles.add_log(profile_id=candidate.id, provider=candidate.provider, operation="fallback",
                             status="ok", detail=f"резерв после {err.status} профиля {current.profile.id}")
            fallback_from = current.profile.id
            current, current_bundle = fb, fb_bundle
            continue
        text = "".join(parts)
        yield "done", {"request_id": request_id, "text": text,
                       "usage": outcome.usage.model_dump(mode="json") if outcome.usage else None,
                       "proposals": parse_proposals(text), "profile": current.profile.id, "model": current.model,
                       "excluded": current_bundle.excluded, "require_review": True}
        return


def _error(err: ProviderError, request_id: str) -> dict[str, Any]:
    return {"status": err.status, "message": err.message, "retry_after": err.retry_after, "request_id": request_id}


def _decide_fallback(project_id: str, policy: ProjectAiPolicy, current: Resolved, req: ChatRequest,
                     tried: set[str], err: ProviderError) -> tuple[str, AiProfile] | None:
    """Решение о резерве: ("use"|"ask"|"notice", кандидат) или None (резерв запрещён/нет кандидата)."""
    if policy.fallback == "deny":
        return None
    candidate = _fallback_candidate(policy, current.profile, tried)
    if candidate is None:
        return None
    if req.fallback_consent == candidate.id:
        return "use", candidate
    if policy.fallback == "ask":
        return "ask", candidate
    # allow
    if _same_service(current.profile, candidate) or candidate.kind == "custom_server":
        return "use", candidate
    # Другой внешний сервис другого владельца: предупреждение один раз за сессию
    key = (project_id, candidate.id)
    with _noticed_lock:
        if key not in _noticed:
            _noticed.add(key)
            return "notice", candidate
    if not policy.external_consent_given:
        return "ask", candidate
    return "use", candidate


def context_preview(project_id: str, req: ChatRequest) -> dict[str, Any]:
    policy = profiles.get_policy(project_id)
    resolved = resolve(req.feature, profile_id=req.profile_id, model=req.model, project_id=project_id)
    bundle: ContextBundle = build_context(project_id, req, resolved, policy)
    payload = preview_payload(resolved, bundle)
    payload["consent_required"] = resolved.profile.kind == "external" and not policy.external_consent_given
    return payload
