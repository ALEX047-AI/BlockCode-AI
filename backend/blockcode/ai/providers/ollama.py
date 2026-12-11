"""Адаптер Ollama (локальный сервер): /api/version, /api/tags, /api/chat с NDJSON-стримом."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx

from ..models import AiParams, ModelInfo
from ..secrets import redact
from .base import (
    CHECK_TIMEOUT_SEC,
    BaseAdapter,
    GenOutput,
    ModelsListing,
    ProviderError,
    StreamLimiter,
    StreamState,
    _usage,
    heuristic_capabilities,
)


class OllamaAdapter(BaseAdapter):
    provider = "ollama"
    title = "Ollama (локально)"
    default_base_url = "http://localhost:11434"
    key_required = False
    models_path = "/api/tags"
    chat_path = "/api/chat"
    docs_url = "https://github.com/ollama/ollama/blob/main/docs/api.md"

    def parse_model(self, raw: dict[str, Any]) -> ModelInfo:
        name = str(raw.get("name") or raw.get("model"))
        details = raw.get("details") or {}
        desc_parts = [str(details[k]) for k in ("family", "parameter_size", "quantization_level") if details.get(k)]
        return ModelInfo(id=name, name=name, capabilities=heuristic_capabilities(name), installed=True,
                         description=" · ".join(desc_parts) or None)

    async def list_models(self, *, timeout: float | None = None) -> ModelsListing:
        data = await self._get_json(self.models_path, timeout=timeout)
        items = data.get("models", []) if isinstance(data, dict) else []
        models = [self.parse_model(m) for m in items if isinstance(m, dict) and (m.get("name") or m.get("model"))]
        models.sort(key=lambda m: m.id)
        # Контекст и цены Ollama не сообщает в /api/tags → partial
        return ModelsListing(models=models, state="partial")

    async def check_reachability(self) -> str | None:
        data = await self._get_json("/api/version", timeout=CHECK_TIMEOUT_SEC, retries=0)
        version = data.get("version") if isinstance(data, dict) else None
        return f"Ollama {version}" if version else None

    async def check_auth(self) -> str | None:
        await self._get_json(self.models_path, timeout=CHECK_TIMEOUT_SEC, retries=0)
        return "ключ не требуется"

    async def check_model(self, model: str) -> str | None:
        if not model:
            raise ProviderError("model_unavailable", "Модель не выбрана")
        listing = await self.list_models(timeout=CHECK_TIMEOUT_SEC)
        names = {m.id for m in listing.models}
        if model not in names and f"{model}:latest" not in names:
            raise ProviderError("model_unavailable", f"Модель {model} не установлена (ollama pull {model})")
        return None

    def chat_body(self, messages: list[dict[str, str]], model: str, params: AiParams, stream: bool) -> dict[str, Any]:
        return {"model": model, "messages": messages, "stream": stream,
                "options": {"temperature": params.temperature, "top_p": params.top_p,
                            "num_predict": params.max_tokens}}

    @staticmethod
    def _usage_from(data: dict[str, Any]) -> Any:
        return _usage({"prompt_tokens": data.get("prompt_eval_count"), "completion_tokens": data.get("eval_count")})

    async def generate(self, messages: list[dict[str, str]], model: str, params: AiParams | None = None) -> GenOutput:
        params = params or self.params
        async with self._client(params.timeout_sec) as client:
            resp = await self._send(client, "POST", self.chat_path, body=self.chat_body(messages, model, params, False),
                                    model_context=True, retries=params.retries)
            try:
                data = resp.json()
                if data.get("error"):
                    raise ProviderError("provider_error", f"Ошибка Ollama: {redact(str(data['error']))[:300]}")
                text = (data.get("message") or {}).get("content") or ""
            except (ValueError, AttributeError) as exc:
                raise ProviderError("provider_error", "Некорректный ответ Ollama") from exc
            return GenOutput(text=str(text), usage=self._usage_from(data))

    async def stream_generate(self, messages: list[dict[str, str]], model: str, params: AiParams | None = None,
                              state: StreamState | None = None) -> AsyncIterator[str]:
        params = params or self.params
        state = state if state is not None else StreamState()
        async with self._client(params.timeout_sec) as client:
            resp = await self._send(client, "POST", self.chat_path, body=self.chat_body(messages, model, params, True),
                                    stream=True, model_context=True, retries=params.retries)
            limiter = StreamLimiter()
            try:
                async for line in resp.aiter_lines():
                    limiter.add(line)
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        chunk = json.loads(line)
                    except ValueError:
                        continue
                    if chunk.get("error"):
                        raise ProviderError("provider_error", f"Ошибка Ollama: {redact(str(chunk['error']))[:300]}")
                    delta = (chunk.get("message") or {}).get("content")
                    if delta:
                        state.chunks += 1
                        yield str(delta)
                    if chunk.get("done"):
                        state.usage = self._usage_from(chunk)
                        break
            except httpx.HTTPError as exc:
                raise self.normalize_error(exc) from None
            finally:
                await resp.aclose()
