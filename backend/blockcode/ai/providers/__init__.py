"""Реестр адаптеров AI-провайдеров."""

from __future__ import annotations

from ...config import get_settings
from ...errors import ValidationFailed
from ..models import AiParams, CustomSettings, ProviderInfo, compute_kind
from .base import BaseAdapter, GenOutput, ModelsListing, OpenAICompatibleAdapter, ProviderError, StreamState
from .hosted import CustomAdapter, MistralAdapter, OpenAIAdapter, OpenRouterAdapter
from .ollama import OllamaAdapter
from .testing import EchoTestAdapter

ADAPTERS: dict[str, type[BaseAdapter]] = {
    "openrouter": OpenRouterAdapter,
    "mistral": MistralAdapter,
    "openai": OpenAIAdapter,
    "openai_compatible": OpenAICompatibleAdapter,
    "ollama": OllamaAdapter,
    "custom": CustomAdapter,
    "test": EchoTestAdapter,
}

__all__ = ["ADAPTERS", "BaseAdapter", "GenOutput", "ModelsListing", "ProviderError", "StreamState",
           "adapter_class", "create_adapter", "provider_infos"]


def adapter_class(provider: str) -> type[BaseAdapter]:
    cls = ADAPTERS.get(provider)
    if cls is None or (cls.is_test and not get_settings().enable_test_provider):
        raise ValidationFailed(f"Неизвестный провайдер: {provider}", code="unknown_provider")
    return cls


def provider_infos() -> list[ProviderInfo]:
    result: list[ProviderInfo] = []
    for name, cls in ADAPTERS.items():
        if cls.is_test and not get_settings().enable_test_provider:
            continue
        base = cls.default_base_url
        kind = compute_kind(name, base) if base else "custom_server"
        result.append(ProviderInfo(provider=name, title=cls.title, default_base_url=base,  # type: ignore[arg-type]
                                   kind=kind, key_required=cls.key_required,
                                   models_endpoint=cls.models_path if name != "custom" else "/models (если есть)",
                                   docs_url=cls.docs_url, is_test=cls.is_test))
    return result


def create_adapter(provider: str, *, base_url: str, api_key: str | None, kind: str,
                   params: AiParams | None = None, custom: CustomSettings | None = None) -> BaseAdapter:
    cls = adapter_class(provider)
    return cls(base_url=base_url, api_key=api_key, kind=kind, params=params, custom=custom)
