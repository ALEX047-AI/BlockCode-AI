"""Адаптеры облачных провайдеров: OpenRouter, Mistral, OpenAI и Custom Provider."""

from __future__ import annotations

from typing import Any

from ..models import ModelInfo, Pricing
from .base import (
    CHECK_TIMEOUT_SEC,
    BaseAdapter,
    OpenAICompatibleAdapter,
    ProviderError,
    heuristic_capabilities,
)

# Атрибуция приложения для OpenRouter — без персональных данных пользователя
OPENROUTER_REFERER = "https://blockcode.local"
OPENROUTER_TITLE = "BlockCode AI"

_OR_PARAM_CAPS = {
    "tools": "tools", "tool_choice": "tools", "response_format": "json", "structured_outputs": "json",
    "reasoning": "reasoning", "include_reasoning": "reasoning",
}


def _per_token_to_per_1m(value: Any) -> float | None:
    """Цена OpenRouter задаётся строкой в $ за 1 токен → $ за 1M токенов."""
    try:
        price = float(value)
    except (TypeError, ValueError):
        return None
    if price < 0:  # OpenRouter использует -1 для «переменной» цены
        return None
    return round(price * 1_000_000, 6)


class OpenRouterAdapter(BaseAdapter):
    provider = "openrouter"
    title = "OpenRouter"
    default_base_url = "https://openrouter.ai/api/v1"
    key_required = True
    docs_url = "https://openrouter.ai/docs/api-reference/list-available-models"
    has_pricing = True

    def _headers(self) -> dict[str, str]:
        headers = super()._headers()
        headers["HTTP-Referer"] = OPENROUTER_REFERER
        headers["X-Title"] = OPENROUTER_TITLE
        return headers

    def get_capabilities(self, raw: dict[str, Any]) -> list[str]:
        caps = heuristic_capabilities(str(raw.get("id", "")))
        for param in raw.get("supported_parameters") or []:
            cap = _OR_PARAM_CAPS.get(str(param))
            if cap and cap not in caps:
                caps.append(cap)
        modalities = (raw.get("architecture") or {}).get("input_modalities") or []
        if "image" in modalities and "vision" not in caps:
            caps.append("vision")
        return caps

    def parse_model(self, raw: dict[str, Any]) -> ModelInfo:
        info = super().parse_model(raw)
        pricing = raw.get("pricing") or {}
        p_in = _per_token_to_per_1m(pricing.get("prompt"))
        p_out = _per_token_to_per_1m(pricing.get("completion"))
        if p_in is not None and p_out is not None:
            info.pricing = Pricing(in_per_1m=p_in, out_per_1m=p_out)
        return info

    async def check_auth(self) -> str | None:
        # /models у OpenRouter публичный, ключ проверяется через GET /key
        if not self._api_key:
            raise ProviderError("invalid_key", "Ключ API не задан")
        await self._get_json("/key", timeout=CHECK_TIMEOUT_SEC, retries=0)
        return None


class MistralAdapter(BaseAdapter):
    provider = "mistral"
    title = "Mistral"
    default_base_url = "https://api.mistral.ai/v1"
    key_required = True
    docs_url = "https://docs.mistral.ai/api/"
    has_pricing = False  # Mistral не публикует цены в /models → state=partial

    def get_capabilities(self, raw: dict[str, Any]) -> list[str]:
        caps = heuristic_capabilities(str(raw.get("id", "")))
        flags = raw.get("capabilities") or {}
        mapping = {"completion_chat": "chat", "function_calling": "tools", "vision": "vision",
                   "completion_fim": "fim", "fine_tuning": "fine_tuning", "classification": "classification"}
        if isinstance(flags, dict):
            if flags.get("completion_chat") is False and "chat" in caps:
                caps.remove("chat")
            for key, cap in mapping.items():
                if flags.get(key) and cap not in caps:
                    caps.append(cap)
            if flags.get("completion_fim") and "code" not in caps:
                caps.append("code")
        return caps

    def parse_model(self, raw: dict[str, Any]) -> ModelInfo:
        info = super().parse_model(raw)
        if raw.get("deprecation"):
            info.description = ((info.description or "") + " (устаревает)").strip()
        return info


class OpenAIAdapter(BaseAdapter):
    provider = "openai"
    title = "OpenAI"
    default_base_url = "https://api.openai.com/v1"
    key_required = True
    docs_url = "https://platform.openai.com/docs/api-reference/models"
    has_pricing = False  # OpenAI не публикует цены и контекст в /models


class CustomAdapter(OpenAICompatibleAdapter):
    """Свой сервер: формат запросов openai_chat, свой заголовок авторизации и доп. заголовки."""

    provider = "custom"
    title = "Custom Provider"
    default_base_url = ""
    key_required = False
    docs_url = ""

    def _headers(self) -> dict[str, str]:
        headers = {"Accept": "application/json", "User-Agent": "BlockCode-AI/2.0"}
        custom = self.custom
        if custom is not None:
            headers.update(custom.headers)
        if self._api_key:
            name = (custom.auth_header if custom is not None else None) or "Authorization"
            headers[name] = f"Bearer {self._api_key}" if name.lower() == "authorization" else self._api_key
        return headers
