"""Контрактные тесты адаптеров AI-провайдеров (httpx.MockTransport), сетевой политики и секретов."""

from __future__ import annotations

import asyncio
import json
import os
import stat
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from blockcode.ai import netpolicy, secrets
from blockcode.ai.chat import parse_proposals
from blockcode.ai.context import detect_secrets, is_never_send, mask_secrets
from blockcode.ai.gateway import cost_for
from blockcode.ai.models import AiParams, CustomSettings, ModelInfo, Pricing, compute_kind
from blockcode.ai.providers import ProviderError, StreamState, create_adapter
from blockcode.ai.providers import base as pbase
from blockcode.config import Settings, set_settings
from blockcode.storage.db import reset_connections

FAKE_KEY = "sk-or-v1-NOTAREALKEY0000aaaabbbbccccdddd"


@pytest.fixture(autouse=True)
def env(tmp_path: Any, monkeypatch: pytest.MonkeyPatch) -> Any:
    reset_connections()
    settings = Settings(data_dir=tmp_path / "data", enable_test_provider=True, allow_loopback_ai=True,
                        allow_private_ai=False)
    set_settings(settings)
    secrets.reset_process_state()
    dns = {"openrouter.ai": ["104.18.2.115"], "api.mistral.ai": ["162.159.142.207"],
           "api.openai.com": ["162.159.140.245"], "llm.example.org": ["93.184.216.34"],
           "localhost": ["127.0.0.1"], "evil.example.org": ["169.254.169.254"],
           "lan.example.org": ["10.0.0.5"], "rebind.example.org": ["127.0.0.1"]}

    async def resolver(host: str) -> list[str]:
        if host not in dns:
            raise OSError("NXDOMAIN")
        return dns[host]

    netpolicy.set_resolver_override(resolver)

    async def no_sleep(_s: float) -> None:
        sleeps.append(_s)

    sleeps: list[float] = []
    monkeypatch.setattr(pbase, "_sleep", no_sleep)
    yield {"settings": settings, "sleeps": sleeps}
    netpolicy.set_resolver_override(None)
    reset_connections()


Handler = Callable[[httpx.Request], httpx.Response]


class Recorder:
    def __init__(self, routes: dict[tuple[str, str], Handler | httpx.Response | list[Any]]) -> None:
        self.routes = routes
        self.calls: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        key = (request.method, request.url.path)
        target = self.routes.get(key)
        if target is None:
            return httpx.Response(404, json={"error": {"message": "not found"}})
        if isinstance(target, list):
            item = target.pop(0) if len(target) > 1 else target[0]
            if isinstance(item, Exception):
                raise item
            return item if isinstance(item, httpx.Response) else item(request)
        if isinstance(target, httpx.Response):
            return target
        return target(request)

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)


def make(provider: str, rec: Recorder, *, base_url: str | None = None, key: str | None = FAKE_KEY,
         params: AiParams | None = None, custom: CustomSettings | None = None) -> Any:
    from blockcode.ai.providers import adapter_class

    cls = adapter_class(provider)
    url = base_url or cls.default_base_url
    adapter = create_adapter(provider, base_url=url, api_key=key, kind=compute_kind(provider, url),
                             params=params or AiParams(retries=2, timeout_sec=5), custom=custom)
    adapter._transport = rec.transport()
    return adapter


def run(coro: Any) -> Any:
    return asyncio.run(coro)


OPENROUTER_MODELS = {"data": [
    {"id": "mistralai/codestral-2508", "name": "Codestral", "context_length": 256000,
     "pricing": {"prompt": "0.0000003", "completion": "0.0000009"},
     "supported_parameters": ["tools", "tool_choice", "response_format", "temperature"],
     "architecture": {"input_modalities": ["text"]}},
    {"id": "openai/gpt-4o", "context_length": 128000, "pricing": {"prompt": "0.0000025", "completion": "0.00001"},
     "supported_parameters": ["tools", "structured_outputs"], "architecture": {"input_modalities": ["text", "image"]}},
]}


# ---------------------------------------------------------------------- OpenRouter

def test_openrouter_models_pricing_normalized_to_per_million() -> None:
    rec = Recorder({("GET", "/api/v1/models"): httpx.Response(200, json=OPENROUTER_MODELS)})
    listing = run(make("openrouter", rec).list_models())
    by_id = {m.id: m for m in listing.models}
    codestral = by_id["mistralai/codestral-2508"]
    assert codestral.pricing is not None
    assert codestral.pricing.in_per_1m == pytest.approx(0.30)
    assert codestral.pricing.out_per_1m == pytest.approx(0.90)
    assert codestral.context_length == 256000
    assert {"chat", "code", "tools", "json"} <= set(codestral.capabilities)
    assert "vision" in by_id["openai/gpt-4o"].capabilities
    assert by_id["openai/gpt-4o"].pricing.out_per_1m == pytest.approx(10.0)
    assert listing.state == "ok"


def test_openrouter_variable_price_gives_partial() -> None:
    data = {"data": [{"id": "openrouter/auto", "context_length": 2000000, "pricing": {"prompt": "-1", "completion": "-1"}}]}
    rec = Recorder({("GET", "/api/v1/models"): httpx.Response(200, json=data)})
    listing = run(make("openrouter", rec).list_models())
    assert listing.models[0].pricing is None
    assert listing.state == "partial"


def test_openrouter_headers_without_personal_data() -> None:
    rec = Recorder({("GET", "/api/v1/models"): httpx.Response(200, json=OPENROUTER_MODELS)})
    run(make("openrouter", rec).list_models())
    req = rec.calls[0]
    assert req.headers["X-Title"] == "BlockCode AI"
    assert req.headers["HTTP-Referer"].startswith("https://")
    assert req.headers["Authorization"] == f"Bearer {FAKE_KEY}"
    assert os.environ.get("USER", "@@") not in req.headers["HTTP-Referer"]


def test_openrouter_auth_checked_via_key_endpoint() -> None:
    rec = Recorder({("GET", "/api/v1/key"): httpx.Response(401, json={"error": {"message": "No auth credentials"}})})
    with pytest.raises(ProviderError) as exc:
        run(make("openrouter", rec).check_auth())
    assert exc.value.status == "invalid_key"
    assert rec.calls[0].url.path == "/api/v1/key"


# ---------------------------------------------------------------------- Mistral / OpenAI / compatible

def test_mistral_models_capabilities_and_partial_without_prices() -> None:
    data = {"object": "list", "data": [
        {"id": "codestral-2508", "max_context_length": 256000, "description": "code",
         "capabilities": {"completion_chat": True, "completion_fim": True, "function_calling": True, "vision": False}},
        {"id": "mistral-embed", "max_context_length": 8192, "capabilities": {"completion_chat": False}},
    ]}
    rec = Recorder({("GET", "/v1/models"): httpx.Response(200, json=data)})
    listing = run(make("mistral", rec, key="dummy").list_models())
    by_id = {m.id: m for m in listing.models}
    assert by_id["codestral-2508"].context_length == 256000
    assert {"chat", "tools", "fim", "code"} <= set(by_id["codestral-2508"].capabilities)
    assert "vision" not in by_id["codestral-2508"].capabilities
    assert "chat" not in by_id["mistral-embed"].capabilities
    assert all(m.pricing is None for m in listing.models)
    assert listing.state == "partial"


def test_openai_models_without_prices() -> None:
    rec = Recorder({("GET", "/v1/models"): httpx.Response(200, json={"data": [{"id": "gpt-4o-mini", "owned_by": "x"}]})})
    listing = run(make("openai", rec).list_models())
    assert listing.models[0].id == "gpt-4o-mini" and listing.models[0].pricing is None
    assert listing.state == "partial"


def test_openai_compatible_without_models_endpoint() -> None:
    rec = Recorder({})
    adapter = make("openai_compatible", rec, base_url="https://llm.example.org/v1", key=None)
    assert adapter.kind == "custom_server"
    listing = run(adapter.list_models())
    assert listing.models == [] and listing.state == "partial"


def test_openai_compatible_generate_and_usage() -> None:
    body = {"choices": [{"message": {"role": "assistant", "content": "Привет"}}],
            "usage": {"prompt_tokens": 7, "completion_tokens": 2}}
    rec = Recorder({("POST", "/v1/chat/completions"): httpx.Response(200, json=body)})
    out = run(make("openai_compatible", rec, base_url="https://llm.example.org/v1").generate(
        [{"role": "user", "content": "hi"}], "m1"))
    assert out.text == "Привет"
    assert out.usage.input_tokens == 7 and out.usage.output_tokens == 2
    sent = json.loads(rec.calls[0].content)
    assert sent["model"] == "m1" and sent["stream"] is False and sent["max_tokens"] == 4096


def _sse(*chunks: Any) -> bytes:
    lines = [": OPENROUTER PROCESSING\n\n"]
    for c in chunks:
        lines.append("data: " + (c if isinstance(c, str) else json.dumps(c)) + "\n\n")
    return "".join(lines).encode()


def test_openai_stream_deltas_and_usage() -> None:
    payload = _sse({"choices": [{"delta": {"content": "При"}}]}, {"choices": [{"delta": {"content": "вет"}}]},
                   {"choices": [], "usage": {"prompt_tokens": 3, "completion_tokens": 2}}, "[DONE]")
    rec = Recorder({("POST", "/api/v1/chat/completions"): httpx.Response(
        200, content=payload, headers={"content-type": "text/event-stream"})})
    adapter = make("openrouter", rec)
    state = StreamState()

    async def collect() -> list[str]:
        return [d async for d in adapter.stream_generate([{"role": "user", "content": "x"}], "m", None, state)]

    assert run(collect()) == ["При", "вет"]
    assert state.usage is not None and state.usage.output_tokens == 2
    assert json.loads(rec.calls[0].content)["stream"] is True


def test_stream_error_chunk_is_provider_error() -> None:
    payload = _sse({"choices": [{"delta": {"content": "a"}}]}, {"error": {"message": "upstream failed"}})
    rec = Recorder({("POST", "/v1/chat/completions"): httpx.Response(200, content=payload)})
    adapter = make("openai", rec)

    async def collect() -> list[str]:
        return [d async for d in adapter.stream_generate([{"role": "user", "content": "x"}], "m")]

    with pytest.raises(ProviderError) as exc:
        run(collect())
    assert exc.value.status == "provider_error"


# ---------------------------------------------------------------------- Ollama

def test_ollama_tags_version_and_generate() -> None:
    tags = {"models": [{"name": "qwen2.5-coder:14b", "details": {"family": "qwen2", "parameter_size": "14.8B"}}]}
    rec = Recorder({
        ("GET", "/api/version"): httpx.Response(200, json={"version": "0.5.7"}),
        ("GET", "/api/tags"): httpx.Response(200, json=tags),
        ("POST", "/api/chat"): httpx.Response(200, json={"message": {"content": "ok"}, "done": True,
                                                         "prompt_eval_count": 5, "eval_count": 1}),
    })
    adapter = make("ollama", rec, key=None)
    assert adapter.kind == "local"
    listing = run(adapter.list_models())
    assert listing.models[0].installed is True and "code" in listing.models[0].capabilities
    assert run(adapter.check_reachability()) == "Ollama 0.5.7"
    out = run(adapter.generate([{"role": "user", "content": "hi"}], "qwen2.5-coder:14b"))
    assert out.text == "ok" and out.usage.input_tokens == 5
    body = json.loads(rec.calls[-1].content)
    assert body["options"]["num_predict"] == 4096 and "Authorization" not in rec.calls[-1].headers


def test_ollama_ndjson_stream() -> None:
    lines = [{"message": {"content": "Hel"}, "done": False}, {"message": {"content": "lo"}, "done": False},
             {"message": {"content": ""}, "done": True, "prompt_eval_count": 4, "eval_count": 2}]
    content = "\n".join(json.dumps(x) for x in lines).encode()
    rec = Recorder({("POST", "/api/chat"): httpx.Response(200, content=content)})
    adapter = make("ollama", rec, key=None)
    state = StreamState()

    async def collect() -> list[str]:
        return [d async for d in adapter.stream_generate([{"role": "user", "content": "x"}], "m", None, state)]

    assert "".join(run(collect())) == "Hello"
    assert state.usage.output_tokens == 2  # type: ignore[union-attr]


def test_ollama_missing_model_is_model_unavailable() -> None:
    rec = Recorder({("POST", "/api/chat"): httpx.Response(404, json={"error": "model \"x\" not found, try pulling it first"})})
    with pytest.raises(ProviderError) as exc:
        run(make("ollama", rec, key=None).generate([{"role": "user", "content": "x"}], "x"))
    assert exc.value.status == "model_unavailable"


# ---------------------------------------------------------------------- Custom

def test_custom_auth_header_and_extra_headers() -> None:
    rec = Recorder({("GET", "/api/models"): httpx.Response(200, json={"data": [{"id": "m"}]})})
    custom = CustomSettings(auth_header="X-Api-Key", headers={"X-Team": "edu"})
    adapter = make("custom", rec, base_url="https://llm.example.org/api", key="custom-secret-123", custom=custom)
    run(adapter.list_models())
    req = rec.calls[0]
    assert req.headers["X-Api-Key"] == "custom-secret-123"
    assert req.headers["X-Team"] == "edu"
    assert "Authorization" not in req.headers


def test_custom_default_authorization_bearer() -> None:
    rec = Recorder({("GET", "/api/models"): httpx.Response(200, json={"data": []})})
    adapter = make("custom", rec, base_url="https://llm.example.org/api", key="abc12345",
                   custom=CustomSettings(auth_header="Authorization"))
    run(adapter.list_models())
    assert rec.calls[0].headers["Authorization"] == "Bearer abc12345"


@pytest.mark.parametrize("headers", [{"Host": "x"}, {"X-A": "a\r\nInjected: 1"}, {"Authorization": "x"}])
def test_custom_headers_validation(headers: dict[str, str]) -> None:
    with pytest.raises(ValueError):
        CustomSettings(headers=headers)


# ---------------------------------------------------------------------- error normalization

@pytest.mark.parametrize("response,model_ctx,expected", [
    (httpx.Response(401, json={"error": {"message": "bad key"}}), True, "invalid_key"),
    (httpx.Response(403, json={"error": "forbidden"}), False, "invalid_key"),
    (httpx.Response(404, json={"error": {"message": "model not found"}}), True, "model_unavailable"),
    (httpx.Response(400, json={"error": {"message": "x is not a valid model ID"}}), True, "model_unavailable"),
    (httpx.Response(429, json={"error": {"message": "slow down"}}), True, "rate_limited"),
    (httpx.Response(500, text="boom"), True, "provider_error"),
    (httpx.Response(503, text="unavailable"), True, "provider_error"),
    (httpx.Response(302, headers={"location": "http://169.254.169.254/"}), True, "provider_error"),
])
def test_http_errors_normalized(response: httpx.Response, model_ctx: bool, expected: str) -> None:
    rec = Recorder({("POST", "/v1/chat/completions"): response})
    adapter = make("openai", rec, params=AiParams(retries=0, timeout_sec=5))
    with pytest.raises(ProviderError) as exc:
        run(adapter.generate([{"role": "user", "content": "x"}], "m"))
    assert exc.value.status == expected
    assert len(rec.calls) == 1  # redirect не выполняется, повтор не нужен


@pytest.mark.parametrize("error,expected", [
    (httpx.ConnectError("refused"), "unreachable"),
    (httpx.ReadTimeout("slow"), "timeout"),
    (httpx.ConnectTimeout("slow"), "timeout"),
    (httpx.ReadError("reset"), "network_error"),
    (httpx.RemoteProtocolError("bad"), "network_error"),
])
def test_transport_errors_normalized(error: Exception, expected: str) -> None:
    rec = Recorder({("GET", "/v1/models"): [error]})
    adapter = make("openai", rec, params=AiParams(retries=0, timeout_sec=5))
    with pytest.raises(ProviderError) as exc:
        run(adapter.list_models())
    assert exc.value.status == expected


def test_retry_on_429_respects_retry_after(env: Any) -> None:
    ok = httpx.Response(200, json={"data": [{"id": "m"}]})
    rec = Recorder({("GET", "/v1/models"): [httpx.Response(429, headers={"Retry-After": "3"}), ok]})
    listing = run(make("openai", rec).list_models())
    assert listing.models[0].id == "m"
    assert len(rec.calls) == 2
    assert env["sleeps"] == [3.0]


def test_retry_on_timeout_with_backoff_then_fail(env: Any) -> None:
    rec = Recorder({("GET", "/v1/models"): [httpx.ReadTimeout("t")]})
    with pytest.raises(ProviderError) as exc:
        run(make("openai", rec, params=AiParams(retries=2, timeout_sec=5)).list_models())
    assert exc.value.status == "timeout"
    assert len(rec.calls) == 3
    assert env["sleeps"] == [0.5, 1.0]


def test_no_retry_for_invalid_key_and_long_retry_after(env: Any) -> None:
    rec = Recorder({("GET", "/v1/models"): httpx.Response(401)})
    with pytest.raises(ProviderError):
        run(make("openai", rec).list_models())
    assert len(rec.calls) == 1
    rec2 = Recorder({("GET", "/v1/models"): httpx.Response(429, headers={"Retry-After": "3600"})})
    with pytest.raises(ProviderError) as exc:
        run(make("openai", rec2).list_models())
    assert exc.value.status == "rate_limited" and exc.value.retry_after == 3600
    assert len(rec2.calls) == 1


def test_provider_error_message_redacts_echoed_key() -> None:
    rec = Recorder({("GET", "/v1/models"): httpx.Response(401, json={"error": {"message": f"Incorrect API key {FAKE_KEY}"}})})
    with pytest.raises(ProviderError) as exc:
        run(make("openai", rec).list_models())
    assert FAKE_KEY not in str(exc.value) and FAKE_KEY not in exc.value.message
    assert FAKE_KEY not in repr(make("openai", rec))


# ---------------------------------------------------------------------- validate_connection

def test_validate_connection_all_stages_ok() -> None:
    rec = Recorder({
        ("GET", "/api/v1/models"): httpx.Response(200, json=OPENROUTER_MODELS),
        ("GET", "/api/v1/key"): httpx.Response(200, json={"data": {"label": "x"}}),
        ("POST", "/api/v1/chat/completions"): httpx.Response(200, json={"choices": [{"message": {"content": "."}}]}),
    })
    result = run(make("openrouter", rec).validate_connection("mistralai/codestral-2508", True))
    assert result.status == "ok"
    assert [(s.id, s.status) for s in result.stages] == [("reachability", "ok"), ("auth", "ok"), ("model", "ok"),
                                                         ("generation", "ok")]
    gen = json.loads(rec.calls[-1].content)
    assert gen["max_tokens"] == 1


def test_validate_connection_invalid_key_skips_rest() -> None:
    rec = Recorder({("GET", "/api/v1/models"): httpx.Response(200, json=OPENROUTER_MODELS),
                    ("GET", "/api/v1/key"): httpx.Response(401, json={"error": {"message": "bad"}})})
    result = run(make("openrouter", rec).validate_connection("mistralai/codestral-2508", True))
    assert result.status == "invalid_key"
    assert [s.status for s in result.stages] == ["ok", "failed", "skipped", "skipped"]


def test_validate_connection_unreachable() -> None:
    rec = Recorder({("GET", "/api/tags"): [httpx.ConnectError("refused")],
                    ("GET", "/api/version"): [httpx.ConnectError("refused")]})
    result = run(make("ollama", rec, key=None).validate_connection("m", False))
    assert result.status == "unreachable"
    assert result.stages[0].status == "failed" and result.stages[-1].status == "skipped"


def test_validate_connection_model_unavailable() -> None:
    rec = Recorder({("GET", "/api/v1/models"): httpx.Response(200, json=OPENROUTER_MODELS),
                    ("GET", "/api/v1/key"): httpx.Response(200, json={"data": {}})})
    result = run(make("openrouter", rec).validate_connection("no/such-model", False))
    assert result.status == "model_unavailable"
    assert result.stages[2].status == "failed" and result.stages[3].status == "skipped"


# ---------------------------------------------------------------------- SSRF / netpolicy

@pytest.mark.parametrize("url,kind", [
    ("http://169.254.169.254/latest", "local"),
    ("http://169.254.169.254/latest", "custom_server"),
    ("http://[fd00:ec2::254]/", "custom_server"),
    ("http://[::ffff:169.254.169.254]/", "custom_server"),
    ("http://0.0.0.0:11434", "local"),
    ("http://10.0.0.1:8000/v1", "custom_server"),
    ("http://127.0.0.1:11434", "custom_server"),
    ("ftp://llm.example.org/", "custom_server"),
    ("file:///etc/passwd", "custom_server"),
    ("https://user:pass@llm.example.org/v1", "custom_server"),
])
def test_ssrf_blocked(url: str, kind: str) -> None:
    with pytest.raises(netpolicy.NetPolicyError):
        run(netpolicy.check_url(url, kind))


def test_metadata_blocked_even_with_private_allowed(env: Any) -> None:
    env["settings"].allow_private_ai = True
    with pytest.raises(netpolicy.NetPolicyError):
        run(netpolicy.check_url("http://169.254.169.254/", "custom_server"))
    run(netpolicy.check_url("http://10.0.0.1:8000/v1", "custom_server"))  # теперь разрешено


def test_dns_resolution_checked() -> None:
    with pytest.raises(netpolicy.NetPolicyError):
        run(netpolicy.check_url("https://evil.example.org/v1", "custom_server"))  # → 169.254.169.254
    with pytest.raises(netpolicy.NetPolicyError):
        run(netpolicy.check_url("https://rebind.example.org/v1", "custom_server"))  # → 127.0.0.1
    with pytest.raises(netpolicy.NetPolicyError):
        run(netpolicy.check_url("https://lan.example.org/v1", "custom_server"))  # → 10.0.0.5


def test_localhost_only_for_local_kind(env: Any) -> None:
    assert compute_kind("openai_compatible", "http://localhost:1234/v1") == "local"
    assert compute_kind("ollama", "http://gpu.example.org:11434") == "custom_server"
    assert compute_kind("openrouter", "https://openrouter.ai/api/v1") == "external"
    run(netpolicy.check_url("http://localhost:11434", "local"))
    env["settings"].allow_loopback_ai = False
    with pytest.raises(netpolicy.NetPolicyError):
        run(netpolicy.check_url("http://localhost:11434", "local"))


def test_http_warning_for_custom_server_and_fixed_paths() -> None:
    check = netpolicy.check_url_syntax("http://llm.example.org/v1", "custom_server")
    assert any("TLS" in w for w in check.warnings)
    with pytest.raises(netpolicy.NetPolicyError):
        netpolicy.build_url("https://llm.example.org/v1", "/../admin")
    assert netpolicy.build_url("https://llm.example.org/v1/", "/models") == "https://llm.example.org/v1/models"


def test_adapter_blocked_address_is_not_contacted() -> None:
    rec = Recorder({})
    adapter = make("openai_compatible", rec, base_url="https://evil.example.org/v1")
    with pytest.raises(ProviderError) as exc:
        run(adapter.list_models())
    assert exc.value.status == "unreachable" and "политик" in exc.value.message
    assert rec.calls == []


# ---------------------------------------------------------------------- secrets

def test_session_key_lost_after_restart() -> None:
    store = secrets.get_store()
    ref = store.put(FAKE_KEY, "session")
    assert FAKE_KEY not in ref and store.get(ref) == FAKE_KEY
    secrets.reset_process_state()
    assert secrets.get_store().get(ref) is None


def test_server_secret_encrypted_on_disk(env: Any) -> None:
    store = secrets.get_store()
    ref = store.put(FAKE_KEY, "server_secret")
    data_dir = env["settings"].data_dir
    raw = (data_dir / "ai_secrets.enc").read_bytes()
    assert FAKE_KEY.encode() not in raw and ref.encode() not in raw
    if os.name != "nt":  # права POSIX; на Windows доступ ограничивается ACL профиля пользователя
        mode = stat.S_IMODE((data_dir / "ai_secrets.key").stat().st_mode)
        assert mode == 0o600
    secrets.reset_process_state()
    assert secrets.get_store().get(ref) == FAKE_KEY  # переживает перезапуск
    secrets.get_store().delete(ref)
    assert secrets.get_store().get(ref) is None


def test_redact_removes_keys() -> None:
    secrets.get_store().put("plainsecretvalue-123", "session")
    text = f"error key={FAKE_KEY} Authorization: Bearer abcdefghijkl plainsecretvalue-123 sk-proj-ABCDEFGHIJKLMNOPQRST"
    out = secrets.redact(text)
    for leaked in (FAKE_KEY, "abcdefghijkl", "plainsecretvalue-123", "sk-proj-ABCDEFGHIJKLMNOPQRST"):
        assert leaked not in out


# ---------------------------------------------------------------------- cost, context helpers, proposals

def test_cost_estimate_example_from_spec() -> None:
    info = ModelInfo(id="demo", pricing=Pricing(in_per_1m=0.30, out_per_1m=0.90))
    est = cost_for(info, 1900, 4096)
    assert est.cost_usd == pytest.approx(0.0042564)
    assert round(est.cost_usd, 4) == 0.0043  # type: ignore[arg-type]
    none = cost_for(ModelInfo(id="x"), 1900, 4096)
    assert none.cost_usd is None and none.note == "оценка недоступна"


def test_never_send_patterns() -> None:
    pats = [".env", "*.key", "secrets/"]
    assert is_never_send(".env", pats)
    assert is_never_send("config/.env", pats)
    assert is_never_send("certs/server.key", pats)
    assert is_never_send("secrets/token.txt", pats)
    assert is_never_send("app/secrets/a.py", pats)
    assert not is_never_send("main.py", pats)
    assert not is_never_send("secrets_helper.py", pats)


def test_secret_detector_and_mask() -> None:
    assert detect_secrets(f'OPENROUTER = "{FAKE_KEY}"')
    assert detect_secrets("-----BEGIN RSA PRIVATE KEY-----\nabc")
    assert detect_secrets('api_key = "abcd1234efgh5678"')
    assert not detect_secrets("token = tokenize(text)\nprint('hello')")
    # D5 (эксперимент 8): пароль в строке подключения не распознавался и уходил в контекст модели
    assert detect_secrets('DB_URL = "postgres://admin:S3cretPassw0rd@db.internal:5432/app"')
    assert not detect_secrets('URL = "https://example.com:8080/path"\nREPO = "git@github.com:org/repo.git"')
    assert not detect_secrets('DSN = "postgres://user@localhost/app"')
    masked, kinds = mask_secrets(f"мой ключ {FAKE_KEY}")
    assert FAKE_KEY not in masked and kinds


def test_parse_proposals_formats() -> None:
    text = (
        "Вот исправление:\n```python path=main.py\nprint('a')\n```\n"
        "И новый модуль:\n```python title=\"utils/helpers.py\"\ndef f():\n    return 1\n```\n"
        "Пример без пути:\n```python\nx = 1\n```\n"
        "Опасный путь:\n```python path=../etc/passwd\nbad\n```\n"
        "```python path=/abs.py\nbad\n```\n"
    )
    proposals = parse_proposals(text)
    assert proposals == [{"path": "main.py", "content": "print('a')\n"},
                         {"path": "utils/helpers.py", "content": "def f():\n    return 1\n"}]


def test_reachability_error_body_is_read_for_message(monkeypatch: pytest.MonkeyPatch) -> None:
    """Регрессия OPE-005: 5xx на этапе reachability даёт provider_error с текстом, а не исключение."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, json={"error": {"message": "bad gateway"}})

    monkeypatch.setattr(pbase, "_transport_override", httpx.MockTransport(handler))
    adapter = create_adapter("openai_compatible", base_url="https://llm.example.org/v1", api_key=None,
                             kind="custom_server", params=AiParams(retries=0))
    res = asyncio.run(adapter.validate_connection("m", False))
    assert res.status == "provider_error" and "bad gateway" in (res.stages[0].detail or "")


def test_payment_required_is_explained() -> None:
    from blockcode.ai.providers.base import status_from_response

    err = status_from_response(httpx.Response(402, json={"message": "You need a subscription"}), model_context=True)
    assert err.status == "provider_error" and "402" in str(err) and "тарифа" in str(err)
