"""Базовый адаптер провайдера и OpenAI-совместимая реализация.

Единый интерфейс адаптера:
* ``list_models()`` → ``ModelsListing``;
* ``validate_connection(model, include_generation)`` — поэтапная проверка
  reachability → auth → model → generation;
* ``generate()`` / ``stream_generate()`` — генерация (стрим — асинхронный генератор дельт);
* отмена — через отмену asyncio-задачи (клиент httpx закрывается в ``async with``);
* ``normalize_error()`` — приведение любой ошибки к ``ConnStatus``;
* ``get_capabilities()`` — возможности модели из ответа провайдера.

Запросы выполняются только к фиксированным путям относительно base_url, без redirect,
с проверкой сетевой политики перед каждым запросом.
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, ClassVar
from urllib.parse import urlsplit

import httpx

from .. import netpolicy
from ..models import AiParams, ConnStatus, CustomSettings, ModelInfo, TestResult, TestStage, Usage
from ..secrets import redact

_transport_override: httpx.AsyncBaseTransport | None = None
_RETRYABLE: frozenset[str] = frozenset({"network_error", "timeout", "rate_limited"})
MAX_RETRY_AFTER_SEC = 30.0
CHECK_TIMEOUT_SEC = 10.0
# Предел размера ответа провайдера: JSON-ответ (в т.ч. список моделей OpenRouter, ~ единицы МБ) и поток генерации.
MAX_RESPONSE_BYTES = 16 * 1024 * 1024
MAX_STREAM_BYTES = 8 * 1024 * 1024
TOO_LARGE_MESSAGE = "Ответ провайдера слишком большой"

STATUS_MESSAGES: dict[str, str] = {
    "invalid_key": "Неверный ключ API",
    "unreachable": "Сервер недоступен",
    "model_unavailable": "Модель недоступна",
    "rate_limited": "Превышен лимит запросов",
    "network_error": "Ошибка сети",
    "timeout": "Тайм-аут ответа",
    "provider_error": "Ошибка на стороне провайдера",
    "unconfigured": "AI ещё не подключён",
    "disabled": "AI отключён",
}


def set_transport_override(transport: httpx.AsyncBaseTransport | None) -> None:
    """Подмена HTTP-транспорта (только для тестов: httpx.MockTransport)."""
    global _transport_override
    _transport_override = transport


async def _sleep(seconds: float) -> None:
    await asyncio.sleep(seconds)


class ProviderError(Exception):
    """Нормализованная ошибка провайдера. ``message`` безопасно показывать пользователю."""

    def __init__(self, status: ConnStatus, message: str = "", *, http_status: int | None = None,
                 retry_after: float | None = None) -> None:
        self.status: ConnStatus = status
        self.message = redact(message or STATUS_MESSAGES.get(status, status))
        self.http_status = http_status
        self.retry_after = retry_after
        super().__init__(self.message)


@dataclass
class ModelsListing:
    models: list[ModelInfo]
    state: str = "ok"  # ok | partial


@dataclass
class GenOutput:
    text: str
    usage: Usage | None = None


@dataclass
class StreamState:
    usage: Usage | None = None
    chunks: int = 0
    extra: dict[str, Any] = field(default_factory=dict)


def _error_text(resp: httpx.Response) -> str:
    try:
        data = resp.json()
    except (ValueError, json.JSONDecodeError):
        return resp.text[:300] if resp.text else ""
    if isinstance(data, dict):
        err = data.get("error", data.get("message", data.get("detail")))
        if isinstance(err, dict):
            err = err.get("message") or err.get("code") or ""
        if isinstance(err, list):
            err = "; ".join(str(e.get("msg", e)) if isinstance(e, dict) else str(e) for e in err)
        return str(err or "")[:300]
    return str(data)[:300]


_MODEL_ERR = re.compile(r"(?i)model.*(not found|does not exist|invalid|unknown|not a valid|no endpoints|"
                        r"not available|unavailable)|(not found|unknown|invalid|not a valid).*model")


def _retry_after(resp: httpx.Response) -> float | None:
    raw = resp.headers.get("retry-after")
    if not raw:
        return None
    try:
        return max(0.0, float(raw))
    except ValueError:
        return None


def too_large(limit: int) -> ProviderError:
    return ProviderError("provider_error", f"{TOO_LARGE_MESSAGE} (больше {limit // (1024 * 1024)} МБ) — "
                                           "ответ отброшен")


async def read_limited(resp: httpx.Response, limit: int = MAX_RESPONSE_BYTES) -> httpx.Response:
    """Читает потоковый ответ не больше ``limit`` байт и возвращает обычный (прочитанный) Response."""
    declared = resp.headers.get("content-length")
    try:
        if declared is not None and int(declared) > limit:
            await resp.aclose()
            raise too_large(limit)
    except ValueError:
        pass
    chunks: list[bytes] = []
    size = 0
    try:
        async for chunk in resp.aiter_bytes():
            size += len(chunk)
            if size > limit:
                raise too_large(limit)
            chunks.append(chunk)
    finally:
        await resp.aclose()
    headers = [(k, v) for k, v in resp.headers.multi_items()
               if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")]
    return httpx.Response(resp.status_code, headers=headers, content=b"".join(chunks), request=resp.request)


class StreamLimiter:
    """Счётчик байтов потока генерации: превышение ``MAX_STREAM_BYTES`` → ProviderError."""

    def __init__(self, limit: int = MAX_STREAM_BYTES) -> None:
        self.limit = limit
        self.size = 0

    def add(self, line: str) -> None:
        self.size += len(line.encode("utf-8", errors="replace")) + 1
        if self.size > self.limit:
            raise too_large(self.limit)


def status_from_response(resp: httpx.Response, *, model_context: bool) -> ProviderError:
    code = resp.status_code
    detail = redact(_error_text(resp))
    suffix = f": {detail}" if detail else ""
    if code in (401, 403):
        return ProviderError("invalid_key", f"Неверный ключ или нет доступа · {code}{suffix}", http_status=code)
    if code == 429:
        ra = _retry_after(resp)
        tail = f"; повтор через {int(ra)} с" if ra is not None else ""
        return ProviderError("rate_limited", f"Превышен лимит · 429{tail}", http_status=code, retry_after=ra)
    if code == 402:
        return ProviderError("provider_error", f"У провайдера нет оплаченного тарифа или средств для этого запроса · 402{suffix}",
                             http_status=code)
    if code == 408:
        return ProviderError("timeout", "Тайм-аут ответа · 408", http_status=code)
    if code == 404 and model_context:
        return ProviderError("model_unavailable", f"Модель недоступна · 404{suffix}", http_status=code)
    if code in (400, 404, 422) and model_context and _MODEL_ERR.search(detail):
        return ProviderError("model_unavailable", f"Модель недоступна · {code}{suffix}", http_status=code)
    if 300 <= code < 400:
        return ProviderError("provider_error", f"Сервер вернул перенаправление {code}; перенаправления запрещены",
                             http_status=code)
    if code >= 500:
        return ProviderError("provider_error", f"Ошибка провайдера · {code}{suffix}", http_status=code)
    return ProviderError("provider_error", f"Ошибка запроса · {code}{suffix}", http_status=code)


class BaseAdapter:
    provider: ClassVar[str] = ""
    title: ClassVar[str] = ""
    default_base_url: ClassVar[str] = ""
    key_required: ClassVar[bool] = True
    models_path: ClassVar[str] = "/models"
    chat_path: ClassVar[str] = "/chat/completions"
    docs_url: ClassVar[str] = ""
    is_test: ClassVar[bool] = False
    has_pricing: ClassVar[bool] = False

    def __init__(self, *, base_url: str | None, api_key: str | None, kind: str,
                 params: AiParams | None = None, custom: CustomSettings | None = None,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.base_url = netpolicy.normalize_base_url(base_url or self.default_base_url)
        self._api_key = api_key
        self.kind = kind
        self.params = params or AiParams()
        self.custom = custom
        self._transport = transport

    def __repr__(self) -> str:  # без ключа
        return f"<{type(self).__name__} {self.base_url} kind={self.kind} has_key={bool(self._api_key)}>"

    # ------------------------------------------------------------------ HTTP
    def _headers(self) -> dict[str, str]:
        headers = {"Accept": "application/json", "User-Agent": "BlockCode-AI/2.0"}
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"
        return headers

    def _client(self, timeout: float | None = None) -> httpx.AsyncClient:
        t = timeout if timeout is not None else self.params.timeout_sec
        # Без подмены (тесты) — транспорт с привязкой к проверенному IP (защита от DNS rebinding, SEC-02)
        transport = self._transport or _transport_override or netpolicy.PinnedAsyncTransport(self.kind)
        return httpx.AsyncClient(transport=transport, follow_redirects=False,
                                 timeout=httpx.Timeout(t, connect=min(t, 10.0)))

    def normalize_error(self, exc: BaseException) -> ProviderError:
        """Любая ошибка → ProviderError с ConnStatus и безопасным сообщением."""
        if isinstance(exc, ProviderError):
            return exc
        if isinstance(exc, netpolicy.NetPolicyError):
            return ProviderError("unreachable", f"Запрещено сетевой политикой: {exc}")
        if isinstance(exc, httpx.TimeoutException):
            return ProviderError("timeout", "Тайм-аут ответа сервера")
        if isinstance(exc, httpx.ConnectError):
            return ProviderError("unreachable", f"Не удалось подключиться к {urlsplit(self.base_url).netloc}")
        if isinstance(exc, httpx.TransportError):
            return ProviderError("network_error", f"Ошибка сети: {type(exc).__name__}")
        if isinstance(exc, httpx.HTTPStatusError):
            return status_from_response(exc.response, model_context=False)
        if isinstance(exc, (ValueError, KeyError, TypeError)):
            return ProviderError("provider_error", "Некорректный ответ провайдера")
        return ProviderError("provider_error", f"Непредвиденная ошибка: {type(exc).__name__}")

    async def _send(self, client: httpx.AsyncClient, method: str, path: str, *, body: Any = None,
                    stream: bool = False, model_context: bool = False, retries: int | None = None) -> httpx.Response:
        """Запрос с проверкой сетевой политики и повторами (только network_error/timeout/429)."""
        url = netpolicy.build_url(self.base_url, path)
        try:
            await netpolicy.check_url(url, self.kind)
        except netpolicy.NetPolicyError as exc:
            raise self.normalize_error(exc) from None
        attempts = (self.params.retries if retries is None else retries) + 1
        last: ProviderError | None = None
        for attempt in range(attempts):
            request = client.build_request(method, url, headers=self._headers(),
                                           json=body if body is not None else None)
            try:
                resp = await client.send(request, stream=True)
                if resp.status_code < 300 and stream:
                    return resp
                resp = await read_limited(resp)
            except ProviderError:
                raise
            except (httpx.HTTPError, OSError) as exc:
                last = self.normalize_error(exc)
            else:
                if resp.status_code < 300:
                    return resp
                last = status_from_response(resp, model_context=model_context)
            if last.status not in _RETRYABLE or attempt == attempts - 1:
                break
            delay = 0.5 * (2 ** attempt)
            if last.retry_after is not None:
                if last.retry_after > MAX_RETRY_AFTER_SEC:
                    break
                delay = last.retry_after
            await _sleep(delay)
        assert last is not None
        raise last

    async def _get_json(self, path: str, *, timeout: float | None = None, model_context: bool = False,
                        retries: int | None = None) -> Any:
        async with self._client(timeout) as client:
            resp = await self._send(client, "GET", path, model_context=model_context, retries=retries)
            try:
                return resp.json()
            except ValueError as exc:
                raise ProviderError("provider_error", "Сервер вернул не JSON") from exc

    # ------------------------------------------------------------------ models
    def get_capabilities(self, raw: dict[str, Any]) -> list[str]:
        return heuristic_capabilities(str(raw.get("id", "")))

    def parse_model(self, raw: dict[str, Any]) -> ModelInfo:
        return ModelInfo(id=str(raw["id"]), name=raw.get("name") or None,
                         context_length=_int_or_none(raw.get("context_length") or raw.get("max_context_length")),
                         capabilities=self.get_capabilities(raw), description=raw.get("description") or None)

    async def list_models(self, *, timeout: float | None = None) -> ModelsListing:
        data = await self._get_json(self.models_path, timeout=timeout)
        items = data.get("data", []) if isinstance(data, dict) else data
        if not isinstance(items, list):
            raise ProviderError("provider_error", "Неожиданный формат списка моделей")
        models: list[ModelInfo] = []
        for raw in items:
            if isinstance(raw, dict) and raw.get("id"):
                try:
                    models.append(self.parse_model(raw))
                except (ValueError, TypeError, KeyError):
                    continue
        models.sort(key=lambda m: m.id)
        partial = not self.has_pricing or any(m.pricing is None or m.context_length is None for m in models)
        return ModelsListing(models=models, state="partial" if partial else "ok")

    # ------------------------------------------------------------------ checks
    async def check_reachability(self) -> str | None:
        """Сервер отвечает по HTTP (любой ответ, кроме сетевой ошибки)."""
        url = netpolicy.build_url(self.base_url, self.models_path)
        await netpolicy.check_url(url, self.kind)
        async with self._client(CHECK_TIMEOUT_SEC) as client:
            try:
                resp = await client.send(client.build_request("GET", url, headers={"User-Agent": "BlockCode-AI/2.0"}),
                                         stream=True)
                if resp.status_code < 300:
                    await resp.aclose()  # для проверки доступности тело успешного ответа не нужно
                else:
                    resp = await read_limited(resp)  # тело ошибки — для понятного сообщения
            except (httpx.HTTPError, OSError) as exc:
                raise self.normalize_error(exc) from None
            if 300 <= resp.status_code < 400:
                raise status_from_response(resp, model_context=False)
            if resp.status_code >= 500:
                raise status_from_response(resp, model_context=False)
        return None

    async def check_auth(self) -> str | None:
        """Проверка ключа. Возвращает пояснение или None. Бросает ProviderError."""
        if self.key_required and not self._api_key:
            raise ProviderError("invalid_key", "Ключ API не задан")
        await self._get_json(self.models_path, timeout=CHECK_TIMEOUT_SEC, retries=0)
        return None

    async def check_model(self, model: str) -> str | None:
        if not model:
            raise ProviderError("model_unavailable", "Модель не выбрана")
        listing = await self.list_models(timeout=CHECK_TIMEOUT_SEC)
        if listing.models and model not in {m.id for m in listing.models}:
            raise ProviderError("model_unavailable", f"Модель {model} отсутствует в списке провайдера")
        if not listing.models:
            return "список моделей недоступен — модель будет проверена генерацией"
        return None

    async def validate_connection(self, model: str | None, include_generation: bool) -> TestResult:
        """Поэтапная проверка: reachability → auth → model → generation (тайм-аут 10 с на этап)."""
        stages: list[TestStage] = []
        started = time.monotonic()
        status: ConnStatus = "ok"
        model = model or ""

        async def run(stage_id: str, coro: Any) -> bool:
            nonlocal status
            t0 = time.monotonic()
            try:
                detail = await asyncio.wait_for(coro, timeout=CHECK_TIMEOUT_SEC + 1)
            except (ProviderError, netpolicy.NetPolicyError, httpx.HTTPError, OSError, TimeoutError,
                    ValueError) as exc:
                err = self.normalize_error(exc) if not isinstance(exc, TimeoutError) else \
                    ProviderError("timeout", "Тайм-аут проверки (10 с)")
                status = err.status
                stages.append(TestStage(id=stage_id, status="failed",  # type: ignore[arg-type]
                                        latency_ms=int((time.monotonic() - t0) * 1000), detail=err.message))
                return False
            stages.append(TestStage(id=stage_id, status="ok", latency_ms=int((time.monotonic() - t0) * 1000),  # type: ignore[arg-type]
                                    detail=detail))
            return True

        order = ["reachability", "auth", "model", "generation"]
        coros = {
            "reachability": lambda: self.check_reachability(),
            "auth": lambda: self.check_auth(),
            "model": lambda: self.check_model(model),
            "generation": lambda: self._check_generation(model),
        }
        failed = False
        for stage_id in order:
            if failed or (stage_id == "generation" and not include_generation):
                reason = "не запрашивалась" if not failed else "пропущено после ошибки"
                stages.append(TestStage(id=stage_id, status="skipped", detail=reason))  # type: ignore[arg-type]
                continue
            if not await run(stage_id, coros[stage_id]()):
                failed = True
        return TestResult(status=status, stages=stages, latency_ms=int((time.monotonic() - started) * 1000))

    async def _check_generation(self, model: str) -> str | None:
        params = self.params.model_copy(update={"max_tokens": 1, "stream": False, "retries": 0,
                                                "timeout_sec": CHECK_TIMEOUT_SEC})
        await self.generate([{"role": "user", "content": "ping"}], model, params)
        return None

    # ------------------------------------------------------------------ generation
    def chat_body(self, messages: list[dict[str, str]], model: str, params: AiParams, stream: bool) -> dict[str, Any]:
        body: dict[str, Any] = {"model": model, "messages": messages, "temperature": params.temperature,
                                "top_p": params.top_p, "max_tokens": params.max_tokens, "stream": stream}
        if stream:
            body["stream_options"] = {"include_usage": True}
        return body

    async def generate(self, messages: list[dict[str, str]], model: str, params: AiParams | None = None) -> GenOutput:
        params = params or self.params
        async with self._client(params.timeout_sec) as client:
            resp = await self._send(client, "POST", self.chat_path,
                                    body=self.chat_body(messages, model, params, False), model_context=True,
                                    retries=params.retries)
            try:
                data = resp.json()
                if isinstance(data, dict) and data.get("error"):
                    raise ProviderError("provider_error", f"Ошибка провайдера: {_error_text(resp)}")
                choice = data["choices"][0]
                text = (choice.get("message") or {}).get("content") or ""
            except (ValueError, KeyError, IndexError, TypeError) as exc:
                raise ProviderError("provider_error", "Некорректный ответ провайдера") from exc
            return GenOutput(text=str(text), usage=_usage(data.get("usage")))

    async def stream_generate(self, messages: list[dict[str, str]], model: str, params: AiParams | None = None,
                              state: StreamState | None = None) -> AsyncIterator[str]:
        """SSE-стрим OpenAI-формата: ``data: {...}`` ... ``data: [DONE]``."""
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
                    if not line or line.startswith(":") or not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        chunk = json.loads(payload)
                    except ValueError:
                        continue
                    if isinstance(chunk, dict) and chunk.get("error"):
                        err = chunk["error"]
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        raise ProviderError("provider_error", f"Ошибка провайдера: {redact(str(msg))[:300]}")
                    if chunk.get("usage"):
                        state.usage = _usage(chunk["usage"])
                    for choice in chunk.get("choices") or []:
                        delta = (choice.get("delta") or {}).get("content")
                        if delta:
                            state.chunks += 1
                            yield str(delta)
            except httpx.HTTPError as exc:
                raise self.normalize_error(exc) from None
            finally:
                await resp.aclose()


def _int_or_none(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _usage(raw: Any) -> Usage | None:
    if not isinstance(raw, dict):
        return None
    return Usage(input_tokens=_int_or_none(raw.get("prompt_tokens", raw.get("input_tokens"))),
                 output_tokens=_int_or_none(raw.get("completion_tokens", raw.get("output_tokens"))))


_CODE_HINT = re.compile(r"(?i)cod(e|er|estral)|devstral|starcoder|deepseek-coder")


def heuristic_capabilities(model_id: str) -> list[str]:
    caps = ["chat"]
    if _CODE_HINT.search(model_id):
        caps.append("code")
    return caps


class OpenAICompatibleAdapter(BaseAdapter):
    provider = "openai_compatible"
    title = "OpenAI-compatible"
    default_base_url = ""
    key_required = False
    docs_url = "https://platform.openai.com/docs/api-reference/chat"

    async def list_models(self, *, timeout: float | None = None) -> ModelsListing:
        try:
            return await super().list_models(timeout=timeout)
        except ProviderError as exc:
            if exc.http_status == 404:  # сервер без /models — список вводится вручную
                return ModelsListing(models=[], state="partial")
            raise

    async def check_auth(self) -> str | None:
        try:
            await self._get_json(self.models_path, timeout=CHECK_TIMEOUT_SEC, retries=0)
        except ProviderError as exc:
            if exc.http_status == 404:
                return "сервер не предоставляет /models — ключ будет проверен генерацией"
            raise
        return None if self._api_key else "ключ не задан (сервер его не требует)"
