"""OPE-005 D: приёмка AI Connection Manager для каждого из 6 типов провайдеров — без реальных запросов.

Провайдеры имитируются на уровне HTTP (``httpx.MockTransport``, подменённый DNS). Это контрактная проверка
адаптеров и API, а не подтверждение работы настоящих провайдеров (живая приёмка —
``backend/research/live_ai_acceptance.py``, запускается координатором).
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from blockcode.ai import chat, gateway, netpolicy, secrets
from blockcode.ai.providers import base as pbase
from blockcode.api.app import create_app
from blockcode.config import Settings, set_settings
from blockcode.storage.db import reset_connections

V2 = "/api/v2"
KEY = "sk-test-NOT-A-REAL-KEY-0123456789abcdef"

PROVIDERS: dict[str, dict[str, Any]] = {
    "openrouter": {"base_url": "https://openrouter.ai/api/v1", "kind": "external", "key": True,
                   "model": "mistralai/codestral-2508"},
    "mistral": {"base_url": "https://api.mistral.ai/v1", "kind": "external", "key": True, "model": "mistral-small-latest"},
    "openai": {"base_url": "https://api.openai.com/v1", "kind": "external", "key": True, "model": "gpt-4o-mini"},
    "openai_compatible": {"base_url": "https://llm.example.org/v1", "kind": "custom_server", "key": False,
                          "model": "qwen2.5-coder"},
    "ollama": {"base_url": "http://localhost:11434", "kind": "local", "key": False, "model": "qwen2.5-coder:14b"},
    "custom": {"base_url": "https://llm.example.org/v2", "kind": "custom_server", "key": True, "model": "team-llm",
               "custom": {"request_format": "openai_chat", "auth_header": "X-Api-Key", "headers": {"X-Team": "qa"}}},
}

# Режим имитации → ожидаемый ConnStatus
ERROR_MODES = {"invalid_key": "invalid_key", "unreachable": "unreachable", "timeout": "timeout",
               "rate_limited": "rate_limited", "model_not_found": "model_unavailable", "too_large": "provider_error",
               "server_error": "provider_error"}


class ProviderSim:
    """Имитация HTTP-API провайдера: OpenAI-формат, OpenRouter (/key, цены) и Ollama (/api/*)."""

    def __init__(self, provider: str) -> None:
        self.provider = provider
        self.mode = "ok"
        self.calls: list[httpx.Request] = []

    def _authorized(self, request: httpx.Request) -> bool:
        if self.provider == "custom":
            return request.headers.get("x-api-key") == KEY
        if not PROVIDERS[self.provider]["key"]:
            return True
        return request.headers.get("authorization") == f"Bearer {KEY}"

    def models(self) -> dict[str, Any]:
        model = PROVIDERS[self.provider]["model"]
        if self.provider == "ollama":
            return {"models": [{"name": model, "size": 1}, {"name": "llama3:8b", "size": 1}]}
        item: dict[str, Any] = {"id": model}
        if self.provider == "openrouter":
            item.update({"context_length": 256000, "supported_parameters": ["tools", "response_format"],
                         "pricing": {"prompt": "0.0000003", "completion": "0.0000009"}})
        if self.provider == "mistral":
            item.update({"max_context_length": 32768, "capabilities": {"completion_chat": True}})
        return {"data": [item, {"id": "other-model"}]}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        path = request.url.path
        mode = self.mode
        if mode == "unreachable":
            raise httpx.ConnectError("connection refused", request=request)
        if mode == "timeout":
            raise httpx.ReadTimeout("timed out", request=request)
        if mode == "server_error":
            return httpx.Response(502, json={"error": {"message": "bad gateway"}})
        if path.endswith("/api/version"):
            return httpx.Response(200, json={"version": "0.5.0"})
        if mode == "invalid_key" and (PROVIDERS[self.provider]["key"] or self.provider == "openai_compatible"):
            return httpx.Response(401, json={"error": {"message": "Invalid API key"}})
        if not self._authorized(request):
            return httpx.Response(401, json={"error": {"message": "no key"}})
        if mode == "rate_limited":
            return httpx.Response(429, headers={"retry-after": "120"}, json={"error": {"message": "slow down"}})
        if path.endswith("/key"):
            return httpx.Response(200, json={"data": {"label": "qa"}})
        if path.endswith("/models") or path.endswith("/api/tags"):
            return httpx.Response(200, json=self.models())
        if path.endswith("/chat/completions") or path.endswith("/api/chat"):
            body = json.loads(request.content or b"{}")
            if mode == "model_not_found" or body.get("model") not in (PROVIDERS[self.provider]["model"],
                                                                      "manual-model-x"):
                return httpx.Response(404, json={"error": {"message": f"model {body.get('model')} not found"}})
            if mode == "too_large":
                return httpx.Response(200, content=b'{"choices": [{"message": {"content": "' + b"x" * (17 << 20)
                                      + b'"}}]}', headers={"content-type": "application/json"})
            text = "pong"
            if self.provider == "ollama":
                if body.get("stream"):
                    lines = [json.dumps({"message": {"content": t}, "done": False}) for t in ("po", "ng")]
                    lines.append(json.dumps({"done": True, "prompt_eval_count": 3, "eval_count": 2}))
                    return httpx.Response(200, content="\n".join(lines).encode())
                return httpx.Response(200, json={"message": {"content": text}, "done": True,
                                                 "prompt_eval_count": 3, "eval_count": 1})
            if body.get("stream"):
                chunks = [{"choices": [{"delta": {"content": t}}]} for t in ("po", "ng")]
                sse = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
                return httpx.Response(200, content=sse.encode(), headers={"content-type": "text/event-stream"})
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}],
                                             "usage": {"prompt_tokens": 3, "completion_tokens": 1}})
        return httpx.Response(404, json={"error": "not found"})


@pytest.fixture
def env(tmp_path: Any) -> Iterator[dict[str, Any]]:
    reset_connections()
    set_settings(Settings(data_dir=tmp_path / "data", enable_test_provider=True, allow_loopback_ai=True,
                          allow_private_ai=False))
    secrets.reset_process_state()
    chat.reset_session_notices()

    async def resolver(host: str) -> list[str]:
        return ["127.0.0.1"] if host == "localhost" else ["93.184.216.34"]

    netpolicy.set_resolver_override(resolver)
    state: dict[str, Any] = {"sims": {}}

    def route(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        for prov, cfg in PROVIDERS.items():
            base = httpx.URL(cfg["base_url"])
            if base.host == host and request.url.path.startswith(base.path.rstrip("/")):
                return state["sims"].setdefault(prov, ProviderSim(prov))(request)
        return httpx.Response(404)

    pbase.set_transport_override(httpx.MockTransport(route))
    yield state
    pbase.set_transport_override(None)
    netpolicy.set_resolver_override(None)
    reset_connections()


@pytest.fixture
def client(env: dict[str, Any]) -> Iterator[TestClient]:
    with TestClient(create_app()) as c:
        yield c


def sim(env: dict[str, Any], provider: str) -> ProviderSim:
    return env["sims"].setdefault(provider, ProviderSim(provider))  # type: ignore[no-any-return]


def create_profile(client: TestClient, provider: str, **over: Any) -> dict[str, Any]:
    cfg = PROVIDERS[provider]
    body: dict[str, Any] = {"name": f"{provider} профиль", "provider": provider, "base_url": cfg["base_url"],
                            "default_model": cfg["model"], "params": {"retries": 0, "timeout_sec": 5}}
    if cfg["key"]:
        body["api_key"] = KEY
    if cfg.get("custom"):
        body["custom"] = cfg["custom"]
    body.update(over)
    resp = client.post(f"{V2}/ai/profiles", json=body)
    assert resp.status_code == 200, resp.text
    assert KEY not in resp.text
    return dict(resp.json())


def make_project() -> str:
    from blockcode.storage import projects as st

    return str(st.create_project("AICM", "empty_python")["id"])


# ------------------------------------------------------------------------------- жизненный цикл профиля

@pytest.mark.parametrize("provider", list(PROVIDERS))
def test_profile_lifecycle(provider: str, client: TestClient, env: dict[str, Any]) -> None:
    cfg = PROVIDERS[provider]
    p = create_profile(client, provider)
    assert p["kind"] == cfg["kind"] and p["has_key"] is cfg["key"] and p["provider"] == provider
    assert "api_key" not in p

    # редактирование: имя, модель, параметры
    body = {"name": "Изменён", "provider": provider, "base_url": cfg["base_url"], "default_model": cfg["model"],
            "params": {"temperature": 0.7, "top_p": 0.9, "max_tokens": 512, "timeout_sec": 5, "retries": 0,
                       "parallel": 2, "stream": False, "context_limit": 8000}}
    if cfg.get("custom"):
        body["custom"] = cfg["custom"]
    upd = client.put(f"{V2}/ai/profiles/{p['id']}", json=body)
    assert upd.status_code == 200, upd.text
    assert upd.json()["name"] == "Изменён" and upd.json()["params"]["max_tokens"] == 512
    assert upd.json()["has_key"] is cfg["key"]  # ключ сохраняется при редактировании
    bad = dict(body, params={"temperature": 5})
    assert client.put(f"{V2}/ai/profiles/{p['id']}", json=bad).status_code == 422

    # дублирование и переключение
    dup = client.post(f"{V2}/ai/profiles/{p['id']}/duplicate").json()
    assert dup["id"] != p["id"] and dup["provider"] == provider
    assert client.post(f"{V2}/ai/profiles/{dup['id']}/activate").status_code == 200
    assert client.get(f"{V2}/ai/status").json()["active_profile_id"] == dup["id"]
    client.post(f"{V2}/ai/profiles/{p['id']}/activate")

    # каталог моделей (кэш и обновление)
    models = client.get(f"{V2}/ai/profiles/{p['id']}/models").json()
    ids = [m["id"] for m in models["models"]]
    assert cfg["model"] in ids and models["cached"] is False
    assert client.get(f"{V2}/ai/profiles/{p['id']}/models").json()["cached"] is True
    assert client.get(f"{V2}/ai/profiles/{p['id']}/models?refresh=1").json()["cached"] is False
    if provider == "openrouter":
        top = next(m for m in models["models"] if m["id"] == cfg["model"])
        assert top["pricing"] == {"in_per_1m": 0.3, "out_per_1m": 0.9} and "tools" in top["capabilities"]
    if provider == "ollama":
        assert all(m.get("installed") for m in models["models"])

    # проверка подключения (все этапы, включая генерацию)
    res = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={"include_generation": True}).json()
    assert res["status"] == "ok", res
    assert [s["id"] for s in res["stages"]] == ["reachability", "auth", "model", "generation"]
    assert all(s["status"] == "ok" for s in res["stages"])
    assert client.get(f"{V2}/ai/profiles/{p['id']}").json()["status"] == "ok"

    # ручной ввод модели (нет в каталоге): профиль сохраняется, проверка модели честно сообщает
    manual = dict(body, default_model="manual-model-x")
    assert client.put(f"{V2}/ai/profiles/{p['id']}", json=manual).json()["default_model"] == "manual-model-x"
    res = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={"model": "manual-model-x"}).json()
    assert res["status"] == "model_unavailable"
    client.put(f"{V2}/ai/profiles/{p['id']}", json=body)

    # назначение функции
    assign = [{"feature": "agents_llm", "profile_id": p["id"], "model": cfg["model"],
               "params_override": {"temperature": 0.1}}]
    put = client.put(f"{V2}/ai/assignments", json=assign)
    assert put.status_code == 200, put.text
    got = {a["feature"]: a for a in client.get(f"{V2}/ai/assignments").json()}
    assert got["agents_llm"]["profile_id"] == p["id"] and got["agents_llm"]["model"] == cfg["model"]

    # генерация через Gateway (внешним — после согласия проекта)
    pid = make_project()
    if cfg["kind"] == "external":  # пользовательский сервер и локальное — без согласия (AI_CONNECTION_SPEC §4)
        with pytest.raises(gateway.AiUnavailable) as exc:
            asyncio.run(gateway.generate([{"role": "user", "content": "ping"}], feature="agents_llm",
                                         project_id=pid))
        assert exc.value.reason == "consent_required"
        pol = client.get(f"{V2}/projects/{pid}/ai-policy").json()
        client.put(f"{V2}/projects/{pid}/ai-policy", json=pol | {"external_consent_given": True})
    out = asyncio.run(gateway.generate([{"role": "user", "content": "ping"}], feature="agents_llm", project_id=pid,
                                       max_tokens=16))
    assert out.text == "pong" and out.profile_id == p["id"] and out.model == cfg["model"]

    # оценка стоимости
    est = client.post(f"{V2}/ai/estimate", json={"profile_id": p["id"], "model": cfg["model"],
                                                  "input_tokens": 1900, "max_tokens": 4096}).json()
    if provider == "openrouter":
        assert est["cost_usd"] == pytest.approx(0.0042564, rel=1e-3)
    elif provider == "ollama":
        assert est["cost_usd"] in (None, 0.0) and "без оплаты" in est["note"]
    else:
        assert est["cost_usd"] is None and "недоступна" in est["note"]

    # журнал: операции есть, ключа и промптов нет
    logs = client.get(f"{V2}/ai/logs")
    entries = [e for e in logs.json() if e["profile_id"] == p["id"]]
    assert {"models", "test"} <= {e["operation"] for e in entries}
    assert KEY not in logs.text and "ping" not in logs.text

    # экспорт профилей без ключей
    exported = client.get(f"{V2}/ai/profiles/export")
    assert exported.status_code == 200 and KEY not in exported.text and "key_ref" not in exported.text
    assert any(x["provider"] == provider for x in exported.json()["profiles"])

    # отключение AI
    assert client.post(f"{V2}/ai/disable").json()["enabled"] is False
    assert gateway.ai_available("agents_llm") is False
    with pytest.raises(gateway.AiUnavailable) as exc:
        asyncio.run(gateway.generate([{"role": "user", "content": "x"}], feature="agents_llm", project_id=pid))
    assert exc.value.conn_status == "disabled"
    calls = len(sim(env, provider).calls)
    with pytest.raises(gateway.AiUnavailable):
        asyncio.run(gateway.generate([{"role": "user", "content": "x"}], feature="agents_llm", project_id=pid))
    assert len(sim(env, provider).calls) == calls  # при отключённом AI в сеть ничего не уходит
    client.post(f"{V2}/ai/enable")

    # удаление
    assert client.delete(f"{V2}/ai/profiles/{p['id']}").json() == {"deleted": True}
    assert client.get(f"{V2}/ai/profiles/{p['id']}").status_code == 404


# ------------------------------------------------------------------------------- состояния ошибок

@pytest.mark.parametrize("mode", list(ERROR_MODES))
@pytest.mark.parametrize("provider", list(PROVIDERS))
def test_error_states(provider: str, mode: str, client: TestClient, env: dict[str, Any]) -> None:
    cfg = PROVIDERS[provider]
    if mode == "invalid_key" and not cfg["key"] and provider != "openai_compatible":
        pytest.skip("провайдер без ключа (Ollama): состояние invalid_key неприменимо")
    p = create_profile(client, provider)
    s = sim(env, provider)
    s.mode = mode
    expected = ERROR_MODES[mode]
    if mode in ("model_not_found", "too_large"):
        # список моделей доступен, ошибка возникает при генерации
        res = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={"include_generation": True}).json()
        assert res["status"] == expected, res
        assert res["stages"][3]["status"] == "failed"
    else:
        res = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={"include_generation": True}).json()
        assert res["status"] == expected, res
        assert any(st["status"] == "failed" for st in res["stages"])
        assert client.get(f"{V2}/ai/profiles/{p['id']}").json()["status"] == expected
    # та же ошибка через Gateway: честный AiUnavailable с ConnStatus, без имитации ответа
    pid = make_project()
    pol = client.get(f"{V2}/projects/{pid}/ai-policy").json()
    client.put(f"{V2}/projects/{pid}/ai-policy", json=pol | {"external_consent_given": True})
    with pytest.raises(gateway.AiUnavailable) as exc:
        asyncio.run(gateway.generate([{"role": "user", "content": "hi"}], feature="assistant_chat",
                                     profile_id=p["id"], project_id=pid))
    assert exc.value.conn_status == expected
    if mode == "too_large":
        assert "слишком большой" in exc.value.message
    logs = client.get(f"{V2}/ai/logs")
    assert KEY not in logs.text


# ------------------------------------------------------------------------------- поток, отмена, резерв

@pytest.mark.parametrize("provider", list(PROVIDERS))
def test_streaming_and_fallback(provider: str, client: TestClient, env: dict[str, Any]) -> None:
    p = create_profile(client, provider, params={"retries": 0, "timeout_sec": 5, "stream": True})
    client.post(f"{V2}/ai/profiles/{p['id']}/activate")
    pid = make_project()
    fb = client.post(f"{V2}/ai/profiles", json={"name": "Резерв · локально", "provider": "test",
                                                 "default_model": "test-echo",
                                                 "base_url": "http://localhost:7"}).json()
    pol = client.get(f"{V2}/projects/{pid}/ai-policy").json()
    client.put(f"{V2}/projects/{pid}/ai-policy", json=pol | {
        "profile_id": p["id"], "external_consent_given": True, "fallback": "allow", "fallback_chain": [fb["id"]]})

    def chat_events(text: str) -> list[tuple[str, dict[str, Any]]]:
        resp = client.post(f"{V2}/projects/{pid}/ai/chat",
                           json={"feature": "assistant_chat", "messages": [{"role": "user", "content": text}]})
        assert resp.status_code == 200
        events = []
        for block in resp.text.strip().split("\n\n"):
            lines = block.splitlines()
            name = next(x[7:] for x in lines if x.startswith("event: "))
            events.append((name, json.loads(next(x[6:] for x in lines if x.startswith("data: ")))))
        return events

    ev = chat_events("привет")
    names = [e[0] for e in ev]
    assert names[0] == "meta" and names[-1] == "done" and names.count("delta") == 2
    assert ev[-1][1]["text"] == "pong"
    # основной провайдер упирается в лимит → резерв (локальный, политика allow) без вопроса
    sim(env, provider).mode = "rate_limited"
    ev = chat_events("привет")
    done = [e for e in ev if e[0] == "done"]
    assert done and done[0][1]["text"].startswith("Эхо"), ev
    assert any(e["operation"] == "fallback" for e in client.get(f"{V2}/ai/logs").json())
