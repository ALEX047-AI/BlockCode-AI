"""Тестовый провайдер ``test``: детерминированное эхо без сети.

Доступен только при ``settings.enable_test_provider`` и помечен в списке провайдеров как
тестовый. Нужен автотестам сценариев чата, согласия, резерва и отмены. Управляющие метки
в последнем сообщении пользователя:
* ``[[status:<ConnStatus>]]`` — вернуть указанную ошибку;
* ``[[slow]]`` — отдавать стрим медленно (для проверки отмены).
Ключ, начинающийся с ``invalid``, считается неверным.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from typing import Any

from ..models import AiParams, ModelInfo, Pricing, Usage
from .base import BaseAdapter, GenOutput, ModelsListing, ProviderError, StreamState

TEST_MODEL = "test-echo"
_STATUS = re.compile(r"\[\[status:([a-z_]+)\]\]")
# Последние сообщения, «отправленные» тестовому провайдеру (для проверок в тестах)
SENT: list[list[dict[str, str]]] = []


class EchoTestAdapter(BaseAdapter):
    __test__ = False
    provider = "test"
    title = "Тестовый провайдер (эхо)"
    default_base_url = "https://echo.test.invalid"
    key_required = False
    models_path = "/models"
    docs_url = ""
    is_test = True
    has_pricing = True

    def _model_info(self) -> ModelInfo:
        return ModelInfo(id=TEST_MODEL, name="Test Echo", context_length=8192,
                         capabilities=["chat", "code", "test"], pricing=Pricing(in_per_1m=0.30, out_per_1m=0.90),
                         description="Тестовая модель: возвращает эхо запроса")

    def _check_key(self) -> None:
        if self._api_key and self._api_key.startswith("invalid"):
            raise ProviderError("invalid_key", "Неверный ключ · 401", http_status=401)

    async def list_models(self, *, timeout: float | None = None) -> ModelsListing:
        self._check_key()
        return ModelsListing(models=[self._model_info()], state="ok")

    async def check_reachability(self) -> str | None:
        return "тестовый провайдер, без сети"

    async def check_auth(self) -> str | None:
        self._check_key()
        return None

    async def check_model(self, model: str) -> str | None:
        if model != TEST_MODEL:
            raise ProviderError("model_unavailable", f"Модель {model} недоступна · 404", http_status=404)
        return None

    def _answer(self, messages: list[dict[str, str]], model: str) -> str:
        self._check_key()
        if model != TEST_MODEL:
            raise ProviderError("model_unavailable", f"Модель {model} недоступна · 404", http_status=404)
        SENT.append([dict(m) for m in messages])
        del SENT[:-20]
        last = next((m["content"] for m in reversed(messages) if m.get("role") == "user"), "")
        match = _STATUS.search(last)
        if match:
            status: Any = match.group(1)
            raise ProviderError(status, f"Тестовая ошибка: {status}")
        return "Эхо: " + last

    async def generate(self, messages: list[dict[str, str]], model: str, params: AiParams | None = None) -> GenOutput:
        text = self._answer(messages, model)
        return GenOutput(text=text, usage=Usage(input_tokens=sum(len(m["content"]) for m in messages) // 4,
                                                output_tokens=len(text) // 4))

    async def stream_generate(self, messages: list[dict[str, str]], model: str, params: AiParams | None = None,
                              state: StreamState | None = None) -> AsyncIterator[str]:
        text = self._answer(messages, model)
        slow = "[[slow]]" in text
        for piece in re.findall(r"\S+\s*|\s+", text):
            if slow:
                await asyncio.sleep(0.2)
            if state is not None:
                state.chunks += 1
            yield piece
        if state is not None:
            state.usage = Usage(input_tokens=sum(len(m["content"]) for m in messages) // 4,
                                output_tokens=len(text) // 4)
