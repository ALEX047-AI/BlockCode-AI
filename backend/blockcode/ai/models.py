"""Модели данных AI Gateway (docs/API/CONTRACT.md §4, AI_CONNECTION_SPEC.md §12), snake_case.

Ни одна модель ответа не содержит API-ключа: ключ принимается только во входных моделях
(``AiProfileInput.api_key``, ``KeyInput``) и сразу уходит в хранилище секретов.
"""

from __future__ import annotations

import ipaddress
from datetime import UTC, datetime
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator

ProviderKind = Literal["openrouter", "mistral", "openai", "openai_compatible", "ollama", "custom", "test"]
ConnectionKind = Literal["local", "custom_server", "external"]
KeyStorage = Literal["session", "server_secret", "browser_encrypted"]
FallbackPolicy = Literal["deny", "ask", "allow"]
ConnStatus = Literal["unconfigured", "connecting", "ok", "invalid_key", "unreachable", "model_unavailable",
                     "rate_limited", "network_error", "timeout", "provider_error", "disabled"]
FeatureId = Literal["assistant_chat", "changeset_review", "blocks_explain", "map_questions", "agents_llm",
                    "app_generation", "project_summaries"]
Language = Literal["ui", "ru", "en"]

FEATURES: tuple[str, ...] = ("assistant_chat", "changeset_review", "blocks_explain", "map_questions",
                             "agents_llm", "app_generation", "project_summaries")
# Статусы, при которых допускается переход на резервный профиль (спецификация §9)
FALLBACK_STATUSES: frozenset[str] = frozenset({"rate_limited", "network_error", "timeout"})

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "[::1]", "localhost.localdomain"})
EXTERNAL_PROVIDERS = frozenset({"openrouter", "mistral", "openai"})


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def host_of(base_url: str) -> str:
    try:
        return (urlsplit(base_url).hostname or "").lower()
    except ValueError:
        return ""


def is_loopback_host(host: str) -> bool:
    host = host.strip("[]").lower()
    if host in LOOPBACK_HOSTS or host.endswith(".localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def compute_kind(provider: str, base_url: str) -> ConnectionKind:
    """Тип подключения по провайдеру и адресу: loopback-адрес всегда «локальное»."""
    if is_loopback_host(host_of(base_url)):
        return "local"
    if provider in EXTERNAL_PROVIDERS or provider == "test":
        return "external"
    return "custom_server"


class AiParams(BaseModel):
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    top_p: float = Field(default=1.0, ge=0.0, le=1.0)
    max_tokens: int = Field(default=4096, ge=1, le=1_000_000)
    timeout_sec: float = Field(default=60.0, ge=1.0, le=600.0)
    retries: int = Field(default=2, ge=0, le=5)
    parallel: int = Field(default=1, ge=1, le=8)
    stream: bool = True
    context_limit: int = Field(default=32_000, ge=256, le=2_000_000)


class AiParamsOverride(BaseModel):
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    max_tokens: int | None = Field(default=None, ge=1, le=1_000_000)
    timeout_sec: float | None = Field(default=None, ge=1.0, le=600.0)
    retries: int | None = Field(default=None, ge=0, le=5)
    parallel: int | None = Field(default=None, ge=1, le=8)
    stream: bool | None = None
    context_limit: int | None = Field(default=None, ge=256, le=2_000_000)


_FORBIDDEN_HEADERS = frozenset({"host", "content-length", "transfer-encoding", "connection", "cookie",
                                "proxy-authorization", "te", "upgrade"})


class CustomSettings(BaseModel):
    request_format: Literal["openai_chat"] = "openai_chat"
    auth_header: str | None = Field(default=None, max_length=64)
    headers: dict[str, str] = Field(default_factory=dict)

    @field_validator("auth_header")
    @classmethod
    def _check_auth_header(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        if not all(c.isalnum() or c in "-_" for c in v):
            raise ValueError("Недопустимое имя заголовка авторизации")
        if v.lower() in _FORBIDDEN_HEADERS:
            raise ValueError("Этот заголовок нельзя использовать для авторизации")
        return v

    @field_validator("headers")
    @classmethod
    def _check_headers(cls, v: dict[str, str]) -> dict[str, str]:
        if len(v) > 20:
            raise ValueError("Слишком много дополнительных заголовков (максимум 20)")
        for name, value in v.items():
            if not name or not all(c.isalnum() or c in "-_" for c in name) or len(name) > 64:
                raise ValueError(f"Недопустимое имя заголовка: {name!r}")
            if name.lower() in _FORBIDDEN_HEADERS or name.lower() == "authorization":
                raise ValueError(f"Заголовок {name} нельзя задавать вручную")
            if any(ch in value for ch in "\r\n\x00") or len(value) > 1024:
                raise ValueError(f"Недопустимое значение заголовка {name}")
        return v


class AiProfileInput(BaseModel):
    """Входная модель профиля. ``api_key`` — только запись, в ответах не возвращается."""

    name: str = Field(min_length=1, max_length=80)
    provider: ProviderKind
    base_url: str | None = Field(default=None, max_length=500)
    key_storage: KeyStorage = "session"
    default_model: str = Field(default="", max_length=200)
    language: Language = "ui"
    params: AiParams = Field(default_factory=lambda: AiParams())
    custom: CustomSettings | None = None
    api_key: str | None = Field(default=None, max_length=4096, repr=False)


class AiProfile(BaseModel):
    id: str
    name: str
    provider: ProviderKind
    kind: ConnectionKind
    base_url: str
    key_storage: KeyStorage = "session"
    key_ref: str | None = None
    has_key: bool = False
    default_model: str = ""
    language: Language = "ui"
    params: AiParams = Field(default_factory=lambda: AiParams())
    custom: CustomSettings | None = None
    status: ConnStatus = "unconfigured"
    last_checked_at: str | None = None
    latency_ms: int | None = None
    is_test: bool = False
    warnings: list[str] = Field(default_factory=list)


class ProviderInfo(BaseModel):
    provider: ProviderKind
    title: str
    default_base_url: str
    kind: ConnectionKind
    key_required: bool
    models_endpoint: str
    docs_url: str
    is_test: bool = False


class Pricing(BaseModel):
    in_per_1m: float
    out_per_1m: float


class ModelInfo(BaseModel):
    id: str
    name: str | None = None
    context_length: int | None = None
    capabilities: list[str] = Field(default_factory=list)
    pricing: Pricing | None = None
    installed: bool | None = None
    description: str | None = None


class ModelsResponse(BaseModel):
    models: list[ModelInfo]
    state: Literal["ok", "partial"]
    fetched_at: str
    cached: bool


class TestStage(BaseModel):
    __test__ = False

    id: Literal["reachability", "auth", "model", "generation"]
    status: Literal["ok", "failed", "skipped"]
    latency_ms: int | None = None
    detail: str | None = None


class TestResult(BaseModel):
    __test__ = False

    status: ConnStatus
    stages: list[TestStage]
    latency_ms: int


class FeatureAssignment(BaseModel):
    feature: FeatureId
    profile_id: str
    model: str | None = None
    params_override: AiParamsOverride | None = None


class ProjectAiPolicy(BaseModel):
    profile_id: str | None = None
    fallback_chain: list[str] = Field(default_factory=list, max_length=10)
    fallback: FallbackPolicy = "ask"
    never_send: list[str] = Field(default_factory=lambda: [".env", "*.key", "secrets/"], max_length=200)
    external_consent_given: bool = False
    # Ревью changeset для AI-изменений выключить нельзя (спецификация §13)
    require_review: Literal[True] = True


class ConnectionLogEntry(BaseModel):
    id: int | None = None
    at: str
    profile_id: str | None = None
    provider: str | None = None
    operation: str
    status: str
    latency_ms: int | None = None
    detail: str | None = None


class Usage(BaseModel):
    input_tokens: int | None = None
    output_tokens: int | None = None


class GenerationResult(BaseModel):
    text: str
    model: str
    profile_id: str
    usage: Usage | None = None


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(max_length=200_000)


class Selection(BaseModel):
    path: str
    start_line: int = Field(ge=1)
    end_line: int = Field(ge=1)


class ChatContext(BaseModel):
    files: list[str] | None = Field(default=None, max_length=200)
    selection: Selection | None = None
    entity_id: str | None = None
    include_graph: bool = False
    include_diagnostics: bool = False
    run_id: str | None = None


class ChatRequest(BaseModel):
    feature: FeatureId = "assistant_chat"
    messages: list[ChatMessage] = Field(default_factory=list, max_length=200)
    context: ChatContext = Field(default_factory=lambda: ChatContext())
    fallback_consent: str | None = None
    profile_id: str | None = None
    model: str | None = None
    # Необязательный идентификатор от клиента — чтобы отменить запрос до получения события meta
    request_id: str | None = Field(default=None, pattern=r"^req_[A-Za-z0-9]{6,32}$")


class KeyInput(BaseModel):
    api_key: str = Field(min_length=1, max_length=4096, repr=False)
    storage: KeyStorage = "session"


class TestRequest(BaseModel):
    __test__ = False

    model: str | None = None
    include_generation: bool = False


class EstimateRequest(BaseModel):
    profile_id: str | None = None
    model: str | None = None
    input_tokens: int = Field(ge=0, le=10_000_000)
    max_tokens: int = Field(ge=0, le=10_000_000)


class EstimateResult(BaseModel):
    input_tokens: int
    max_tokens: int
    cost_usd: float | None = None
    note: str


def dump(model: BaseModel) -> dict[str, Any]:
    return model.model_dump(mode="json")
