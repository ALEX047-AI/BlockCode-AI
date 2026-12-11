"""Маршруты AI Gateway (CONTRACT.md §4, кроме changesets — их обслуживает хранилище).

Ни один ответ не содержит API-ключей. Без AI-профиля маршруты возвращают честный статус
``unconfigured``/``disabled``; ответы модели никогда не имитируются.
"""

from __future__ import annotations

import importlib
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Body, Query
from fastapi.responses import JSONResponse, StreamingResponse

from ..ai import gateway, profiles
from ..ai.chat import chat_events, context_preview, new_request_id
from ..ai.models import (
    AiProfile,
    AiProfileInput,
    ChatRequest,
    ConnectionLogEntry,
    EstimateRequest,
    EstimateResult,
    FeatureAssignment,
    KeyInput,
    ModelsResponse,
    ProjectAiPolicy,
    ProviderInfo,
    TestRequest,
    TestResult,
)
from ..ai.providers import provider_infos
from ..ai.secrets import get_store
from ..errors import Conflict, NotFound

router = APIRouter()


def _require_enabled() -> None:
    if not profiles.is_enabled():
        raise gateway.AiUnavailable("disabled", "AI отключён: запросы к провайдерам не отправляются")


def _require_project(pid: str) -> None:
    try:
        storage = importlib.import_module("blockcode.storage.projects")
    except ImportError:  # хранилище ещё не подключено — проверку пропускаем
        return
    if not storage.project_exists(pid):
        raise NotFound(f"Проект {pid} не найден", code="project_not_found")


# ---------------------------------------------------------------------- providers & status

@router.get("/ai/providers", response_model=list[ProviderInfo], summary="Поддерживаемые AI-провайдеры")
def list_providers() -> list[ProviderInfo]:
    return provider_infos()


@router.get("/ai/status", summary="Состояние AI: включён ли, активный профиль, статус")
def ai_status() -> dict[str, Any]:
    return gateway.status_payload()


@router.post("/ai/enable", summary="Включить AI")
def ai_enable() -> dict[str, Any]:
    profiles.set_enabled(True)
    profiles.add_log(profile_id=None, provider=None, operation="enable", status="ok")
    return gateway.status_payload()


@router.post("/ai/disable", summary="Отключить AI полностью")
def ai_disable() -> dict[str, Any]:
    profiles.set_enabled(False)
    profiles.add_log(profile_id=None, provider=None, operation="disable", status="disabled")
    return gateway.status_payload()


# ---------------------------------------------------------------------- profiles

@router.get("/ai/profiles", response_model=list[AiProfile])
def get_profiles() -> list[AiProfile]:
    return profiles.list_profiles()


@router.post("/ai/profiles", response_model=AiProfile)
def create_profile(body: AiProfileInput) -> AiProfile:
    return profiles.create_profile(body)


@router.get("/ai/profiles/export", summary="Экспорт профилей без ключей")
def export_profiles() -> JSONResponse:
    return JSONResponse(profiles.export_profiles(),
                        headers={"Content-Disposition": 'attachment; filename="blockcode-ai-profiles.json"'})


@router.get("/ai/profiles/{profile_id}", response_model=AiProfile)
def get_profile(profile_id: str) -> AiProfile:
    return profiles.get_profile(profile_id)


@router.put("/ai/profiles/{profile_id}", response_model=AiProfile)
def update_profile(profile_id: str, body: AiProfileInput) -> AiProfile:
    return profiles.update_profile(profile_id, body)


@router.delete("/ai/profiles/{profile_id}")
def delete_profile(profile_id: str) -> dict[str, Any]:
    profiles.delete_profile(profile_id)
    return {"deleted": True}


@router.post("/ai/profiles/{profile_id}/duplicate", response_model=AiProfile)
def duplicate_profile(profile_id: str) -> AiProfile:
    return profiles.duplicate_profile(profile_id)


@router.post("/ai/profiles/{profile_id}/activate", response_model=AiProfile)
def activate_profile(profile_id: str) -> AiProfile:
    return profiles.set_active(profile_id)


@router.put("/ai/profiles/{profile_id}/key", response_model=AiProfile, summary="Задать ключ (не возвращается)")
def put_key(profile_id: str, body: KeyInput) -> AiProfile:
    return profiles.set_key(profile_id, body.api_key, body.storage)


@router.delete("/ai/profiles/{profile_id}/key", response_model=AiProfile)
def delete_key(profile_id: str) -> AiProfile:
    return profiles.delete_key(profile_id)


@router.get("/ai/profiles/{profile_id}/models", response_model=ModelsResponse)
async def profile_models(profile_id: str, refresh: bool = Query(False)) -> ModelsResponse:
    profiles.get_profile(profile_id)
    if refresh or profiles.get_cached_models(profile_id) is None:
        _require_enabled()
    return await gateway.list_models(profile_id, refresh=refresh)


@router.post("/ai/profiles/{profile_id}/test", response_model=TestResult, summary="Поэтапная проверка подключения")
async def test_profile(profile_id: str, body: TestRequest = Body(default_factory=TestRequest)) -> TestResult:
    profiles.get_profile(profile_id)
    _require_enabled()
    return await gateway.test_profile(profile_id, model=body.model, include_generation=body.include_generation)


# ---------------------------------------------------------------------- assignments, logs, estimate

@router.get("/ai/assignments", response_model=list[FeatureAssignment])
def get_assignments() -> list[FeatureAssignment]:
    return profiles.get_assignments()


@router.put("/ai/assignments", response_model=list[FeatureAssignment])
def put_assignments(body: list[FeatureAssignment]) -> list[FeatureAssignment]:
    return profiles.put_assignments(body)


@router.get("/ai/logs", response_model=list[ConnectionLogEntry])
def get_logs(limit: int = Query(200, ge=1, le=1000)) -> list[ConnectionLogEntry]:
    return profiles.list_logs(limit)


@router.post("/ai/estimate", response_model=EstimateResult)
async def estimate(body: EstimateRequest) -> EstimateResult:
    return await gateway.estimate(body.profile_id, body.model, body.input_tokens, body.max_tokens)


# ---------------------------------------------------------------------- project policy & chat

@router.get("/projects/{pid}/ai-policy", response_model=ProjectAiPolicy)
def get_policy(pid: str) -> ProjectAiPolicy:
    _require_project(pid)
    return profiles.get_policy(pid)


@router.put("/projects/{pid}/ai-policy", response_model=ProjectAiPolicy)
def put_policy(pid: str, body: ProjectAiPolicy) -> ProjectAiPolicy:
    _require_project(pid)
    return profiles.put_policy(pid, body)


@router.post("/projects/{pid}/ai/context-preview", summary="Что именно будет отправлено модели")
def preview(pid: str, body: ChatRequest) -> dict[str, Any]:
    _require_project(pid)
    return context_preview(pid, body)


def _sse(event: str, data: dict[str, Any], secrets: list[str]) -> str:
    text = json.dumps(data, ensure_ascii=False, default=str)
    for value in secrets:
        text = text.replace(value, "***")
    return f"event: {event}\ndata: {text}\n\n"


@router.post("/projects/{pid}/ai/chat", summary="AI-чат проекта (SSE)")
async def chat(pid: str, body: ChatRequest) -> StreamingResponse:
    _require_project(pid)
    if body.request_id and gateway.is_active(body.request_id):
        # SEC-07: занятый идентификатор не перехватывается (иначе владелец теряет отмену своего запроса)
        raise Conflict("Идентификатор запроса уже используется", code="request_id_in_use")
    request_id = body.request_id or new_request_id()
    secrets = sorted({v for v in get_store().known_values() if len(v) >= 8}, key=len, reverse=True)

    async def stream() -> AsyncIterator[str]:
        if not profiles.is_enabled():
            yield _sse("error", {"status": "disabled", "message": "AI отключён", "request_id": request_id}, secrets)
            return
        async for event, data in chat_events(pid, body, request_id):
            yield _sse(event, data, secrets)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no",
                                      "X-AI-Request-Id": request_id})


@router.post("/ai/requests/{request_id}/cancel", summary="Отменить AI-запрос")
def cancel_request(request_id: str) -> dict[str, Any]:
    return {"cancelled": gateway.cancel_request(request_id)}
