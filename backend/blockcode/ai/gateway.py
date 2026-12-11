"""AI Gateway: единая точка обращения к AI для всех подсистем BlockCode.

Публичный интерфейс для других подсистем (CONTRACT.md §8):
* ``async generate(messages, *, feature, profile_id=None, model=None, project_id=None, max_tokens=None)``
  → ``GenerationResult``; при выключенном/ненастроенном AI или ошибке провайдера бросает
  ``AiUnavailable`` — ответ никогда не имитируется;
* ``ai_available(feature) -> bool`` — без сетевых запросов.

Также: разрешение профиля/модели/параметров для функции, список моделей с кэшем 24 ч,
поэтапная проверка подключения, оценка стоимости, реестр запросов для отмены.
"""

from __future__ import annotations

import asyncio
import math
import threading
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from ..errors import BCError, NotFound
from . import profiles
from .models import (
    AiParams,
    AiProfile,
    ConnStatus,
    EstimateResult,
    GenerationResult,
    ModelInfo,
    ModelsResponse,
    TestResult,
    Usage,
)
from .providers import BaseAdapter, ProviderError, StreamState, create_adapter
from .secrets import redact

__all__ = ["AiUnavailable", "GenerationResult", "Resolved", "ai_available", "cancel_request", "estimate",
           "generate", "list_models", "resolve", "status_payload", "stream_chat", "test_profile"]


class AiUnavailable(BCError):
    """AI недоступен: выключен, не настроен, нет согласия или ошибка провайдера."""

    status = 503
    code = "ai_unavailable"

    def __init__(self, conn_status: ConnStatus | str, message: str, *, reason: str | None = None,
                 retry_after: float | None = None) -> None:
        self.conn_status = conn_status
        self.reason = reason
        super().__init__(redact(message), details={"status": conn_status, "reason": reason,
                                                   "retry_after": retry_after})


class RequestCancelled(Exception):
    """Запрос отменён пользователем."""


@dataclass
class Resolved:
    profile: AiProfile
    model: str
    params: AiParams
    feature: str
    model_info: ModelInfo | None = None


# ---------------------------------------------------------------------- resolution

def _usable(profile: AiProfile) -> str | None:
    """Причина, по которой профиль нельзя использовать, или None."""
    from .providers import adapter_class

    try:
        cls = adapter_class(profile.provider)
    except BCError:
        return "провайдер недоступен"
    if cls.key_required and not profile.has_key:
        return "ключ API не задан"
    if profile.status == "invalid_key":
        return "ключ API отклонён провайдером"
    return None


def unusable_status(profile: AiProfile) -> ConnStatus:
    """ConnStatus для профиля, который нельзя использовать: отклонённый ключ — invalid_key, иначе unconfigured."""
    return "invalid_key" if profile.status == "invalid_key" else "unconfigured"


def resolve(feature: str, *, profile_id: str | None = None, model: str | None = None,
            project_id: str | None = None) -> Resolved:
    """Профиль, модель и параметры для функции.

    Порядок: явный profile_id → назначение функции → профиль проекта → активный профиль.
    Параметры профиля наследуются, назначение может их переопределить.
    """
    if not profiles.is_enabled():
        raise AiUnavailable("disabled", "AI отключён")
    assignment = profiles.get_assignment(feature)
    override = None
    chosen = profile_id
    assigned_model = None
    if chosen is None and assignment is not None:
        chosen = assignment.profile_id
        assigned_model = assignment.model
        override = assignment.params_override
    if chosen is None and project_id is not None:
        chosen = profiles.get_policy(project_id).profile_id
    if chosen is None:
        chosen = profiles.get_active_id()
    if chosen is None:
        raise AiUnavailable("unconfigured", "AI ещё не подключён: создайте профиль подключения")
    try:
        profile = profiles.get_profile(chosen)
    except NotFound:
        raise AiUnavailable("unconfigured", "AI-профиль не найден") from None
    eff_override = override if (assignment is not None and assignment.profile_id == profile.id) else None
    params = profiles.merge_params(profile.params, eff_override)
    final_model = model or assigned_model or profile.default_model
    if not final_model:
        raise AiUnavailable("unconfigured", "Не выбрана модель по умолчанию в профиле")
    return Resolved(profile=profile, model=final_model, params=params, feature=feature,
                    model_info=profiles.cached_model_info(profile.id, final_model))


def ai_available(feature: str) -> bool:
    """Можно ли сейчас обращаться к AI для функции (без сетевых запросов)."""
    try:
        resolved = resolve(feature)
    except BCError:
        return False
    return _usable(resolved.profile) is None


def status_payload() -> dict[str, Any]:
    enabled = profiles.is_enabled()
    active_id = profiles.get_active_id()
    profile = None
    if active_id:
        try:
            profile = profiles.get_profile(active_id)
        except NotFound:
            profile = None
    if not enabled:
        status = "disabled"
    elif profile is None:
        status = "unconfigured"
    else:
        status = profile.status
    return {"enabled": enabled, "active_profile_id": profile.id if profile else None,
            "profile": profile.model_dump(mode="json") if profile else None, "status": status}


def make_adapter(profile: AiProfile, params: AiParams | None = None) -> BaseAdapter:
    return create_adapter(profile.provider, base_url=profile.base_url, api_key=profiles.get_api_key(profile),
                          kind=profile.kind, params=params or profile.params, custom=profile.custom)


def destination(profile: AiProfile) -> str:
    if profile.kind == "local":
        return "на этом устройстве (" + (urlsplit(profile.base_url).netloc or "localhost") + ")"
    return urlsplit(profile.base_url).netloc or profile.base_url


def owner(profile: AiProfile) -> tuple[str, str]:
    """Владелец сервиса: провайдер + хост (для правил резерва)."""
    return profile.provider, (urlsplit(profile.base_url).hostname or "").lower()


# ---------------------------------------------------------------------- models & checks

async def list_models(profile_id: str, *, refresh: bool = False) -> ModelsResponse:
    profile = profiles.get_profile(profile_id)
    if not refresh:
        cached = profiles.get_cached_models(profile_id)
        if cached is not None:
            models, state, ts = cached
            return ModelsResponse(models=models, state=state, fetched_at=_iso(ts), cached=True)  # type: ignore[arg-type]
    adapter = make_adapter(profile)
    t0 = time.monotonic()
    try:
        listing = await adapter.list_models()
    except ProviderError as err:
        profiles.add_log(profile_id=profile.id, provider=profile.provider, operation="models", status=err.status,
                         latency_ms=_ms(t0), detail=err.message)
        raise AiUnavailable(err.status, err.message, retry_after=err.retry_after) from None
    ts = profiles.put_cached_models(profile_id, listing.models, listing.state)
    profiles.add_log(profile_id=profile.id, provider=profile.provider, operation="models", status="ok",
                     latency_ms=_ms(t0), detail=f"моделей: {len(listing.models)}")
    return ModelsResponse(models=listing.models, state=listing.state, fetched_at=_iso(ts), cached=False)  # type: ignore[arg-type]


async def test_profile(profile_id: str, *, model: str | None = None, include_generation: bool = False) -> TestResult:
    profile = profiles.get_profile(profile_id)
    adapter = make_adapter(profile)
    profiles.set_status(profile_id, "connecting")
    result = await adapter.validate_connection(model or profile.default_model, include_generation)
    profiles.set_status(profile_id, result.status, result.latency_ms if result.status == "ok" else None)
    failed = next((s for s in result.stages if s.status == "failed"), None)
    detail = f"этап {failed.id}: {failed.detail}" if failed else \
        ("проверка с генерацией" if include_generation else "проверка без генерации")
    profiles.add_log(profile_id=profile.id, provider=profile.provider, operation="test", status=result.status,
                     latency_ms=result.latency_ms, detail=detail)
    return result


async def estimate(profile_id: str | None, model: str | None, input_tokens: int, max_tokens: int) -> EstimateResult:
    """Оценка: (input_tokens·in_per_1m + max_tokens·out_per_1m)/1e6. Цены — из кэша /models (24 ч)."""
    pid = profile_id or profiles.get_active_id()
    if pid is None:
        return EstimateResult(input_tokens=input_tokens, max_tokens=max_tokens, cost_usd=None,
                              note="оценка недоступна")
    profile = profiles.get_profile(pid)
    if profile.kind == "local":
        return EstimateResult(input_tokens=input_tokens, max_tokens=max_tokens, cost_usd=0.0,
                              note="без оплаты провайдеру")
    model_id = model or profile.default_model
    info = profiles.cached_model_info(pid, model_id)
    if info is None and profiles.get_cached_models(pid) is None and _usable(profile) is None:
        try:
            await list_models(pid)
            info = profiles.cached_model_info(pid, model_id)
        except BCError:
            info = None
    return cost_for(info, input_tokens, max_tokens)


def cost_for(info: ModelInfo | None, input_tokens: int, max_tokens: int) -> EstimateResult:
    if info is None or info.pricing is None:
        return EstimateResult(input_tokens=input_tokens, max_tokens=max_tokens, cost_usd=None,
                              note="оценка недоступна")
    cost = (input_tokens * info.pricing.in_per_1m + max_tokens * info.pricing.out_per_1m) / 1e6
    return EstimateResult(input_tokens=input_tokens, max_tokens=max_tokens, cost_usd=round(cost, 8),
                          note=f"приблизительно ≈ ${cost:.4f} (максимум, по ценам из списка моделей)")


def estimate_sync(profile: AiProfile, model: str, input_tokens: int, max_tokens: int) -> EstimateResult:
    if profile.kind == "local":
        return EstimateResult(input_tokens=input_tokens, max_tokens=max_tokens, cost_usd=0.0,
                              note="без оплаты провайдеру")
    return cost_for(profiles.cached_model_info(profile.id, model), input_tokens, max_tokens)


# ---------------------------------------------------------------------- generation

_semaphores: dict[tuple[int, str, int], asyncio.Semaphore] = {}


def _semaphore(profile: AiProfile, params: AiParams) -> asyncio.Semaphore:
    key = (id(asyncio.get_running_loop()), profile.id, params.parallel)
    sem = _semaphores.get(key)
    if sem is None:
        sem = asyncio.Semaphore(params.parallel)
        _semaphores[key] = sem
    return sem


def effective_params(resolved: Resolved, max_tokens: int | None = None) -> AiParams:
    params = resolved.params
    if max_tokens is not None:
        params = params.model_copy(update={"max_tokens": max_tokens})
    info = resolved.model_info
    if info is not None and info.context_length and params.max_tokens > info.context_length:
        params = params.model_copy(update={"max_tokens": info.context_length})
    return params


def _record(resolved: Resolved, operation: str, status: str, t0: float, detail: str | None = None) -> None:
    latency = _ms(t0)
    profiles.add_log(profile_id=resolved.profile.id, provider=resolved.profile.provider, operation=operation,
                     status=status, latency_ms=latency,
                     detail=f"feature={resolved.feature}; model={resolved.model}" + (f"; {detail}" if detail else ""))
    if status != "cancelled":
        profiles.set_status(resolved.profile.id, status, latency if status == "ok" else None)


async def generate(messages: list[dict[str, str]], *, feature: str, profile_id: str | None = None,
                   model: str | None = None, project_id: str | None = None,
                   max_tokens: int | None = None) -> GenerationResult:
    """Генерация для подсистем BlockCode. Бросает AiUnavailable; ответ никогда не имитируется."""
    resolved = resolve(feature, profile_id=profile_id, model=model, project_id=project_id)
    reason = _usable(resolved.profile)
    if reason:
        status: ConnStatus = unusable_status(resolved.profile) if "ключ" in reason else "disabled"
        raise AiUnavailable(status, f"AI недоступен: {reason}")
    if project_id is not None:
        policy = profiles.get_policy(project_id)
        if resolved.profile.kind == "external" and not policy.external_consent_given:
            raise AiUnavailable("disabled", "Нет согласия на передачу данных проекта внешнему провайдеру",
                                reason="consent_required")
    try:
        return await _generate_once(resolved, messages, max_tokens)
    except AiUnavailable as err:
        if project_id is None or err.conn_status not in ("rate_limited", "network_error", "timeout"):
            raise
        # Без участия пользователя резерв возможен только при allow и для локального/того же сервиса
        policy = profiles.get_policy(project_id)
        if policy.fallback != "allow":
            raise
        for candidate_id in policy.fallback_chain:
            if candidate_id == resolved.profile.id or not profiles.profile_exists(candidate_id):
                continue
            candidate = profiles.get_profile(candidate_id)
            if _usable(candidate) or not (candidate.kind == "local" or owner(candidate) == owner(resolved.profile)):
                continue
            fb = resolve(feature, profile_id=candidate.id, project_id=project_id)
            profiles.add_log(profile_id=candidate.id, provider=candidate.provider, operation="fallback",
                             status="ok", detail=f"резерв после {err.conn_status}")
            return await _generate_once(fb, messages, max_tokens)
        raise


async def _generate_once(resolved: Resolved, messages: list[dict[str, str]], max_tokens: int | None) -> GenerationResult:
    params = effective_params(resolved, max_tokens)
    adapter = make_adapter(resolved.profile, params)
    t0 = time.monotonic()
    try:
        async with _semaphore(resolved.profile, params):
            out = await adapter.generate(messages, resolved.model, params)
    except ProviderError as err:
        _record(resolved, "generate", err.status, t0, err.message)
        raise AiUnavailable(err.status, err.message, retry_after=err.retry_after) from None
    _record(resolved, "generate", "ok", t0)
    return GenerationResult(text=out.text, model=resolved.model, profile_id=resolved.profile.id, usage=out.usage)


@dataclass
class StreamOutcome:
    usage: Usage | None = None
    extra: dict[str, Any] = field(default_factory=dict)


async def stream_chat(resolved: Resolved, messages: list[dict[str, str]], request_id: str,
                      outcome: StreamOutcome, *, operation: str = "chat") -> AsyncIterator[str]:
    """Стрим дельт. Генерация идёт в отдельной задаче, которую можно отменить по request_id.

    Бросает ProviderError при ошибке провайдера и RequestCancelled при отмене.
    """
    params = effective_params(resolved)
    adapter = make_adapter(resolved.profile, params)
    queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
    state = StreamState()

    async def worker() -> None:
        try:
            async with _semaphore(resolved.profile, params):
                if params.stream:
                    async for delta in adapter.stream_generate(messages, resolved.model, params, state):
                        queue.put_nowait(("delta", delta))
                else:
                    out = await adapter.generate(messages, resolved.model, params)
                    state.usage = out.usage
                    queue.put_nowait(("delta", out.text))
            queue.put_nowait(("end", None))
        except asyncio.CancelledError:
            queue.put_nowait(("cancelled", None))
            raise
        except ProviderError as exc:
            queue.put_nowait(("error", exc))
        except Exception as exc:  # noqa: BLE001 — нормализуем любую ошибку адаптера
            queue.put_nowait(("error", adapter.normalize_error(exc)))

    t0 = time.monotonic()
    task = asyncio.create_task(worker())
    _register(request_id, task)
    try:
        while True:
            kind, value = await queue.get()
            if kind == "delta":
                yield value
            elif kind == "end":
                outcome.usage = state.usage
                _record(resolved, operation, "ok", t0)
                return
            elif kind == "cancelled":
                profiles.add_log(profile_id=resolved.profile.id, provider=resolved.profile.provider,
                                 operation=operation, status="cancelled", latency_ms=_ms(t0),
                                 detail=f"feature={resolved.feature}; отменено пользователем")
                raise RequestCancelled()
            else:
                err: ProviderError = value
                _record(resolved, operation, err.status, t0, err.message)
                raise err
    finally:
        if not task.done():
            task.cancel()
        _unregister(request_id, task)


# ---------------------------------------------------------------------- cancellation

_requests: dict[str, tuple[asyncio.AbstractEventLoop, asyncio.Task[Any]]] = {}
_request_owner: dict[str, str] = {}
_req_lock = threading.Lock()


def _register(request_id: str, task: asyncio.Task[Any]) -> None:
    from ..accounts.context import current_user_or_none

    owner = current_user_or_none()
    with _req_lock:
        _requests[request_id] = (asyncio.get_running_loop(), task)
        if owner is not None:
            _request_owner[request_id] = owner


def request_owner(request_id: str) -> str | None:
    """Владелец активного AI-запроса (проверка доступа к отмене); None — запрос не активен."""
    with _req_lock:
        return _request_owner.get(request_id) if request_id in _requests else None


def is_active(request_id: str) -> bool:
    """Идентификатор занят активным запросом (любого пользователя)."""
    with _req_lock:
        entry = _requests.get(request_id)
    return entry is not None and not entry[1].done()


def _unregister(request_id: str, task: asyncio.Task[Any]) -> None:
    with _req_lock:
        current = _requests.get(request_id)
        if current is not None and current[1] is task:
            del _requests[request_id]
            _request_owner.pop(request_id, None)


def cancel_request(request_id: str) -> bool:
    """Отмена генерации: отмена asyncio-задачи (потокобезопасно)."""
    with _req_lock:
        entry = _requests.get(request_id)
    if entry is None:
        return False
    loop, task = entry
    if task.done():
        return False
    loop.call_soon_threadsafe(task.cancel)
    return True


# ---------------------------------------------------------------------- utils

def _ms(t0: float) -> int:
    return int((time.monotonic() - t0) * 1000)


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, UTC).isoformat(timespec="seconds")


def estimate_tokens(text: str) -> int:
    """Приблизительная оценка: ≈ символы / 4 (не точный токенизатор модели)."""
    return math.ceil(len(text) / 4) if text else 0
