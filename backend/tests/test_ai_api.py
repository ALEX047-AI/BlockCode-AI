"""Тесты маршрутов AI (/api/v2/ai/...), профилей, политики проекта, чата, резерва и отмены."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from blockcode.ai import chat, gateway, netpolicy, profiles, secrets
from blockcode.ai.providers import base as pbase
from blockcode.ai.providers import testing as ptest
from blockcode.api.app import create_app
from blockcode.config import Settings, set_settings
from blockcode.storage.db import reset_connections

V2 = "/api/v2"
FAKE_KEY = "sk-or-v1-NOTAREALKEY0000aaaabbbbccccdddd"
MODELS = {"data": [{"id": "mistralai/codestral-2508", "context_length": 256000,
                    "pricing": {"prompt": "0.0000003", "completion": "0.0000009"},
                    "supported_parameters": ["tools"]},
                   {"id": "tiny/model", "context_length": 1024, "pricing": {"prompt": "0", "completion": "0"}}]}


class Router:
    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.key_ok = True

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        auth = request.headers.get("authorization", "")
        if request.url.path == "/api/v1/models":
            return httpx.Response(200, json=MODELS)
        if request.url.path == "/api/v1/key":
            if self.key_ok and auth == f"Bearer {FAKE_KEY}":
                return httpx.Response(200, json={"data": {"label": "x"}})
            # провайдер «эхом» возвращает ключ в ошибке — он не должен утечь
            return httpx.Response(401, json={"error": {"message": f"Invalid key {auth[7:]}"}})
        if request.url.path == "/api/v1/chat/completions":
            return httpx.Response(200, json={"choices": [{"message": {"content": "pong"}}]})
        return httpx.Response(404)


@pytest.fixture()
def env(tmp_path: Any) -> Any:
    reset_connections()
    settings = Settings(data_dir=tmp_path / "data", enable_test_provider=True, allow_loopback_ai=True,
                        allow_private_ai=False)
    set_settings(settings)
    secrets.reset_process_state()
    chat.reset_session_notices()

    async def resolver(host: str) -> list[str]:
        if host == "localhost":
            return ["127.0.0.1"]
        if host == "unreachable.example.org":
            return ["93.184.216.35"]
        return ["93.184.216.34"]

    netpolicy.set_resolver_override(resolver)
    router = Router()
    pbase.set_transport_override(httpx.MockTransport(router))
    yield {"settings": settings, "router": router}
    pbase.set_transport_override(None)
    netpolicy.set_resolver_override(None)
    reset_connections()


@pytest.fixture()
def client(env: Any) -> Any:
    with TestClient(create_app()) as c:
        yield c


@pytest.fixture()
def project(env: Any) -> str:
    from blockcode.storage import projects as st

    pid = str(st.create_project("AI demo", "empty_python")["id"])
    st.write_files(pid, [("main.py", "def add(a, b):\n    return a + b\n\nprint(add(1, 2))\n"),
                         (".env", "OPENROUTER_KEY=very-secret-env-value\n"),
                         ("secrets/token.txt", "top-secret-token\n"),
                         ("config.py", f'API_KEY = "{FAKE_KEY}"\n')],
                   source="code", message="test files")
    return pid


def make_profile(client: TestClient, **over: Any) -> dict[str, Any]:
    body = {"name": "Эхо", "provider": "test", "default_model": "test-echo"}
    body.update(over)
    resp = client.post(f"{V2}/ai/profiles", json=body)
    assert resp.status_code == 200, resp.text
    return dict(resp.json())


def openrouter_profile(client: TestClient, storage: str = "session") -> dict[str, Any]:
    return make_profile(client, name="OpenRouter", provider="openrouter", default_model="mistralai/codestral-2508",
                        api_key=FAKE_KEY, key_storage=storage)


def sse(text: str) -> list[tuple[str, dict[str, Any]]]:
    events = []
    for block in text.strip().split("\n\n"):
        lines = block.splitlines()
        name = next(line[7:] for line in lines if line.startswith("event: "))
        data = json.loads(next(line[6:] for line in lines if line.startswith("data: ")))
        events.append((name, data))
    return events


def chat_call(client: TestClient, pid: str, text: str, **extra: Any) -> list[tuple[str, dict[str, Any]]]:
    body = {"feature": "assistant_chat", "messages": [{"role": "user", "content": text}]}
    body.update(extra)
    resp = client.post(f"{V2}/projects/{pid}/ai/chat", json=body)
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"].startswith("text/event-stream")
    return sse(resp.text)


def consent(client: TestClient, pid: str, **over: Any) -> None:
    policy = client.get(f"{V2}/projects/{pid}/ai-policy").json()
    policy.update({"external_consent_given": True}, **over)
    resp = client.put(f"{V2}/projects/{pid}/ai-policy", json=policy)
    assert resp.status_code == 200, resp.text


# ---------------------------------------------------------------------- status & providers

def test_unconfigured_status_and_honest_errors(client: TestClient, project: str) -> None:
    st = client.get(f"{V2}/ai/status").json()
    assert st == {"enabled": True, "active_profile_id": None, "profile": None, "status": "unconfigured"}
    events = chat_call(client, project, "привет")
    assert events == [("error", events[0][1])] and events[0][1]["status"] == "unconfigured"
    assert gateway.ai_available("assistant_chat") is False
    with pytest.raises(gateway.AiUnavailable) as exc:
        asyncio.run(gateway.generate([{"role": "user", "content": "x"}], feature="assistant_chat"))
    assert exc.value.conn_status == "unconfigured"


def test_providers_list_marks_test_provider(client: TestClient, env: Any) -> None:
    items = {p["provider"]: p for p in client.get(f"{V2}/ai/providers").json()}
    assert set(items) == {"openrouter", "mistral", "openai", "openai_compatible", "ollama", "custom", "test"}
    assert items["test"]["is_test"] is True
    assert items["ollama"]["kind"] == "local" and items["ollama"]["key_required"] is False
    assert items["openrouter"]["kind"] == "external" and items["openrouter"]["default_base_url"] == \
        "https://openrouter.ai/api/v1"
    env["settings"].enable_test_provider = False
    assert "test" not in {p["provider"] for p in client.get(f"{V2}/ai/providers").json()}
    assert client.post(f"{V2}/ai/profiles", json={"name": "t", "provider": "test"}).status_code == 422


def test_enable_disable(client: TestClient, project: str) -> None:
    make_profile(client)
    assert client.post(f"{V2}/ai/disable").json()["status"] == "disabled"
    assert gateway.ai_available("assistant_chat") is False
    events = chat_call(client, project, "x")
    assert events[0][0] == "error" and events[0][1]["status"] == "disabled"
    resp = client.post(f"{V2}/ai/profiles/{profiles.get_active_id()}/test", json={})
    assert resp.status_code == 503 and resp.json()["error"]["details"]["status"] == "disabled"
    client.post(f"{V2}/ai/enable")
    assert gateway.ai_available("assistant_chat") is True


# ---------------------------------------------------------------------- profiles

def test_create_profile_kind_and_no_key_in_response(client: TestClient) -> None:
    resp = client.post(f"{V2}/ai/profiles", json={"name": "OR", "provider": "openrouter", "api_key": FAKE_KEY,
                                                  "default_model": "mistralai/codestral-2508"})
    assert FAKE_KEY not in resp.text
    p = resp.json()
    assert p["kind"] == "external" and p["has_key"] is True and p["key_storage"] == "session"
    assert p["key_ref"] and FAKE_KEY not in p["key_ref"]
    local = make_profile(client, name="LM", provider="openai_compatible", base_url="http://localhost:1234/v1",
                         default_model="m")
    assert local["kind"] == "local"
    remote = make_profile(client, name="Srv", provider="openai_compatible", base_url="http://llm.example.org/v1",
                          default_model="m")
    assert remote["kind"] == "custom_server" and any("TLS" in w for w in remote["warnings"])


@pytest.mark.parametrize("url", ["http://169.254.169.254/latest/meta-data", "http://10.0.0.1:8000/v1",
                                 "http://[fd00:ec2::254]/", "ftp://example.org/"])
def test_create_profile_ssrf_rejected(client: TestClient, url: str) -> None:
    resp = client.post(f"{V2}/ai/profiles", json={"name": "x", "provider": "openai_compatible", "base_url": url})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "url_forbidden"


def test_switch_duplicate_delete_profiles(client: TestClient) -> None:
    a = make_profile(client, name="A")
    b = make_profile(client, name="B")
    assert client.get(f"{V2}/ai/status").json()["active_profile_id"] == a["id"]
    assert client.post(f"{V2}/ai/profiles/{b['id']}/activate").status_code == 200
    assert client.get(f"{V2}/ai/status").json()["active_profile_id"] == b["id"]
    dup = client.post(f"{V2}/ai/profiles/{b['id']}/duplicate").json()
    assert dup["id"] != b["id"] and dup["name"].endswith("(копия)")
    assert client.delete(f"{V2}/ai/profiles/{b['id']}").json() == {"deleted": True}
    assert client.get(f"{V2}/ai/status").json()["active_profile_id"] in {a["id"], dup["id"]}
    assert client.get(f"{V2}/ai/profiles/{b['id']}").status_code == 404
    assert len(client.get(f"{V2}/ai/profiles").json()) == 2


def test_update_profile_and_set_delete_key(client: TestClient) -> None:
    p = make_profile(client, name="OR", provider="openrouter", default_model="m")
    assert p["has_key"] is False and p["status"] == "unconfigured"
    resp = client.put(f"{V2}/ai/profiles/{p['id']}/key", json={"api_key": FAKE_KEY, "storage": "session"})
    assert resp.status_code == 200 and FAKE_KEY not in resp.text and resp.json()["has_key"] is True
    body = {"name": "OR2", "provider": "openrouter", "default_model": "m2",
            "params": {"temperature": 0.7, "max_tokens": 1000}}
    upd = client.put(f"{V2}/ai/profiles/{p['id']}", json=body).json()
    assert upd["name"] == "OR2" and upd["params"]["temperature"] == 0.7 and upd["has_key"] is True
    out = client.delete(f"{V2}/ai/profiles/{p['id']}/key").json()
    assert out["has_key"] is False and out["key_ref"] is None


def test_session_key_lost_after_restart_and_server_secret_kept(client: TestClient) -> None:
    sess = openrouter_profile(client, "session")
    srv = openrouter_profile(client, "server_secret")
    secrets.reset_process_state()  # «перезапуск» backend: память процесса очищена
    after = {p["id"]: p for p in client.get(f"{V2}/ai/profiles").json()}
    assert after[sess["id"]]["has_key"] is False and after[sess["id"]]["status"] == "unconfigured"
    assert after[srv["id"]]["has_key"] is True
    client.post(f"{V2}/ai/profiles/{sess['id']}/activate")
    assert gateway.ai_available("assistant_chat") is False


def test_browser_encrypted_key_accepted_as_session(client: TestClient) -> None:
    p = make_profile(client, name="OR", provider="openrouter", default_model="m", key_storage="browser_encrypted")
    assert any("браузере" in w for w in p["warnings"])
    out = client.put(f"{V2}/ai/profiles/{p['id']}/key", json={"api_key": FAKE_KEY, "storage": "session"}).json()
    assert out["key_storage"] == "browser_encrypted" and out["has_key"] is True
    secrets.reset_process_state()
    assert client.get(f"{V2}/ai/profiles/{p['id']}").json()["has_key"] is False


def test_delete_profile_removes_server_secret(client: TestClient, env: Any) -> None:
    p = openrouter_profile(client, "server_secret")
    ref = p["key_ref"]
    assert secrets.get_store().get(ref) == FAKE_KEY
    client.delete(f"{V2}/ai/profiles/{p['id']}")
    secrets.reset_process_state()
    assert secrets.get_store().get(ref) is None
    assert FAKE_KEY.encode() not in (env["settings"].data_dir / "ai_secrets.enc").read_bytes()


# ---------------------------------------------------------------------- models, test, logs

def test_models_cache_and_refresh(client: TestClient, env: Any) -> None:
    p = openrouter_profile(client)
    first = client.get(f"{V2}/ai/profiles/{p['id']}/models").json()
    assert first["cached"] is False and first["state"] == "ok"
    assert first["models"][0]["pricing"] == {"in_per_1m": 0.3, "out_per_1m": 0.9}
    calls = len(env["router"].calls)
    second = client.get(f"{V2}/ai/profiles/{p['id']}/models").json()
    assert second["cached"] is True and len(env["router"].calls) == calls
    third = client.get(f"{V2}/ai/profiles/{p['id']}/models?refresh=1").json()
    assert third["cached"] is False and len(env["router"].calls) == calls + 1


def test_connection_test_ok_updates_status_and_log(client: TestClient) -> None:
    p = openrouter_profile(client)
    res = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={"include_generation": True}).json()
    assert res["status"] == "ok" and [s["status"] for s in res["stages"]] == ["ok"] * 4
    prof = client.get(f"{V2}/ai/profiles/{p['id']}").json()
    assert prof["status"] == "ok" and prof["last_checked_at"]
    logs = client.get(f"{V2}/ai/logs").json()
    assert any(e["operation"] == "test" and e["status"] == "ok" and e["profile_id"] == p["id"] for e in logs)


def test_connection_test_invalid_key(client: TestClient, env: Any) -> None:
    env["router"].key_ok = False
    p = openrouter_profile(client)
    resp = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={})
    assert FAKE_KEY not in resp.text
    res = resp.json()
    assert res["status"] == "invalid_key"
    assert [s["status"] for s in res["stages"]] == ["ok", "failed", "skipped", "skipped"]
    assert client.get(f"{V2}/ai/profiles/{p['id']}").json()["status"] == "invalid_key"
    assert gateway.ai_available("assistant_chat") is False


def test_connection_test_unreachable(client: TestClient, env: Any) -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    pbase.set_transport_override(httpx.MockTransport(refuse))
    p = make_profile(client, name="Ollama", provider="ollama", default_model="qwen2.5-coder:14b")
    assert p["kind"] == "local"
    res = client.post(f"{V2}/ai/profiles/{p['id']}/test", json={}).json()
    assert res["status"] == "unreachable" and res["stages"][0]["status"] == "failed"


def test_no_key_leaks_anywhere(client: TestClient, env: Any, project: str) -> None:
    env["router"].key_ok = False
    p = openrouter_profile(client, "server_secret")
    texts = [client.get(f"{V2}/ai/profiles").text, client.get(f"{V2}/ai/profiles/{p['id']}").text,
             client.get(f"{V2}/ai/status").text,
             client.post(f"{V2}/ai/profiles/{p['id']}/test", json={"include_generation": True}).text,
             client.get(f"{V2}/ai/profiles/{p['id']}/models").text]
    exported = client.get(f"{V2}/ai/profiles/export")
    assert "attachment" in exported.headers["content-disposition"]
    texts.append(exported.text)
    assert "key_ref" not in exported.text
    consent(client, project)
    texts.append(client.post(f"{V2}/projects/{project}/ai/chat",
                             json={"messages": [{"role": "user", "content": f"вот мой ключ {FAKE_KEY}"}],
                                   "context": {"files": ["config.py"]}}).text)
    texts.append(client.post(f"{V2}/projects/{project}/ai/context-preview",
                             json={"messages": [{"role": "user", "content": FAKE_KEY}]}).text)
    texts.append(client.get(f"{V2}/ai/logs").text)
    with pytest.raises(gateway.AiUnavailable) as exc:
        asyncio.run(gateway.generate([{"role": "user", "content": "x"}], feature="assistant_chat",
                                     profile_id=p["id"]))
    texts.append(str(exc.value) + repr(exc.value.details))
    db_dump = "\n".join(str(tuple(r)) for t in ("ai_profiles", "ai_logs", "ai_state")
                        for r in profiles.get_conn().execute(f"SELECT * FROM {t}"))
    texts.append(db_dump)
    for text in texts:
        assert FAKE_KEY not in text
        assert FAKE_KEY[8:24] not in text


# ---------------------------------------------------------------------- assignments & params

def test_assignments_inherit_and_override(client: TestClient) -> None:
    a = make_profile(client, name="A", params={"temperature": 0.5, "max_tokens": 2000})
    b = make_profile(client, name="B")
    body = [{"feature": "changeset_review", "profile_id": b["id"], "params_override": {"temperature": 0.1}},
            {"feature": "blocks_explain", "profile_id": a["id"]}]
    out = client.put(f"{V2}/ai/assignments", json=body)
    assert out.status_code == 200, out.text
    assert [x["feature"] for x in client.get(f"{V2}/ai/assignments").json()] == ["changeset_review", "blocks_explain"]
    r1 = gateway.resolve("changeset_review")
    assert r1.profile.id == b["id"] and r1.params.temperature == 0.1 and r1.params.max_tokens == 4096
    r2 = gateway.resolve("blocks_explain")
    assert r2.profile.id == a["id"] and r2.params.temperature == 0.5 and r2.params.max_tokens == 2000
    r3 = gateway.resolve("assistant_chat")  # без назначения — активный профиль
    assert r3.profile.id == a["id"]
    dup = [{"feature": "blocks_explain", "profile_id": a["id"]}] * 2
    assert client.put(f"{V2}/ai/assignments", json=dup).status_code == 422


def test_assignment_params_validated_against_model(client: TestClient) -> None:
    p = openrouter_profile(client)
    client.get(f"{V2}/ai/profiles/{p['id']}/models")
    bad = [{"feature": "assistant_chat", "profile_id": p["id"], "model": "tiny/model",
            "params_override": {"max_tokens": 4096}}]
    resp = client.put(f"{V2}/ai/assignments", json=bad)
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "invalid_params"
    ok = [{"feature": "assistant_chat", "profile_id": p["id"], "model": "tiny/model",
           "params_override": {"max_tokens": 256, "context_limit": 1024}}]
    assert client.put(f"{V2}/ai/assignments", json=ok).status_code == 200


# ---------------------------------------------------------------------- estimate

def test_estimate_endpoint(client: TestClient) -> None:
    p = openrouter_profile(client)
    est = client.post(f"{V2}/ai/estimate", json={"profile_id": p["id"], "model": "mistralai/codestral-2508",
                                                 "input_tokens": 1900, "max_tokens": 4096}).json()
    assert est["cost_usd"] == pytest.approx(0.0042564) and "0.0043" in est["note"]
    unknown = client.post(f"{V2}/ai/estimate", json={"profile_id": p["id"], "model": "no/such",
                                                     "input_tokens": 10, "max_tokens": 10}).json()
    assert unknown["cost_usd"] is None and unknown["note"] == "оценка недоступна"
    local = make_profile(client, name="Ollama", provider="ollama", default_model="m")
    loc = client.post(f"{V2}/ai/estimate", json={"profile_id": local["id"], "input_tokens": 5, "max_tokens": 5}).json()
    assert loc["note"] == "без оплаты провайдеру" and loc["cost_usd"] == 0.0


# ---------------------------------------------------------------------- policy, consent, context

def test_policy_defaults_and_validation(client: TestClient, project: str) -> None:
    pol = client.get(f"{V2}/projects/{project}/ai-policy").json()
    assert pol["fallback"] == "ask" and pol["never_send"] == [".env", "*.key", "secrets/"]
    assert pol["external_consent_given"] is False and pol["require_review"] is True
    pol["fallback_chain"] = ["aip_missing"]
    assert client.put(f"{V2}/projects/{project}/ai-policy", json=pol).status_code == 422
    pol["fallback_chain"] = []
    pol["require_review"] = False
    assert client.put(f"{V2}/projects/{project}/ai-policy", json=pol).status_code == 422
    assert client.get(f"{V2}/projects/no-such-project/ai-policy").status_code == 404


def test_external_requires_consent(client: TestClient, project: str) -> None:
    make_profile(client)  # тестовый провайдер на внешнем адресе → kind external
    events = chat_call(client, project, "привет")
    assert [e[0] for e in events] == ["consent_required"]
    payload = events[0][1]
    assert payload["kind"] == "external" and payload["destination"] == "echo.test.invalid"
    assert payload["input_tokens"] > 0 and "cost" in payload
    consent(client, project)
    events = chat_call(client, project, "привет")
    names = [e[0] for e in events]
    assert names[0] == "meta" and names[-1] == "done" and "delta" in names
    assert events[-1][1]["text"] == "Эхо: привет"
    assert "".join(d["text"] for n, d in events if n == "delta") == "Эхо: привет"


def test_chat_proposals_and_log_without_prompt(client: TestClient, project: str) -> None:
    make_profile(client)
    consent(client, project)
    text = "исправь\n```python path=main.py\nprint('fixed')\n```"
    events = chat_call(client, project, text)
    done = events[-1][1]
    assert done["proposals"] == [{"path": "main.py", "content": "print('fixed')\n"}]
    assert done["require_review"] is True
    logs = client.get(f"{V2}/ai/logs").text
    assert "исправь" not in logs and "print('fixed')" not in logs
    assert "def add" not in logs


def test_never_send_and_secret_detection(client: TestClient, project: str) -> None:
    make_profile(client)
    consent(client, project)
    ctx = {"files": ["main.py", ".env", "secrets/token.txt", "config.py", "missing.py"]}
    preview = client.post(f"{V2}/projects/{project}/ai/context-preview",
                          json={"messages": [{"role": "user", "content": "объясни"}], "context": ctx}).json()
    refs = {i["ref"] for i in preview["items"]}
    excluded = {e["ref"]: e["reason"] for e in preview["excluded"]}
    assert refs == {"main.py"}
    assert excluded[".env"].startswith("never_send") and excluded["secrets/token.txt"].startswith("never_send")
    assert "секрет" in excluded["config.py"] and excluded["missing.py"] == "файл не найден"
    assert preview["tokens_note"].startswith("приблизительно")
    assert preview["input_tokens"] > 0 and preview["kind"] == "external"
    ptest.SENT.clear()
    chat_call(client, project, "объясни", context=ctx)
    sent = json.dumps(ptest.SENT[-1], ensure_ascii=False)
    assert "def add" in sent
    assert "very-secret-env-value" not in sent and "top-secret-token" not in sent and FAKE_KEY not in sent


def test_context_selection_graph_diagnostics(client: TestClient, project: str) -> None:
    make_profile(client)
    ctx = {"selection": {"path": "main.py", "start_line": 1, "end_line": 2}, "include_graph": True,
           "include_diagnostics": True, "run_id": "run_missing"}
    preview = client.post(f"{V2}/projects/{project}/ai/context-preview",
                          json={"messages": [{"role": "user", "content": "?"}], "context": ctx}).json()
    types = {i["type"] for i in preview["items"]}
    assert {"selection", "diagnostics"} <= types
    assert "graph" in types or any(e["ref"] == "graph" for e in preview["excluded"])
    assert any(e["ref"] == "run_missing" for e in preview["excluded"])
    assert preview["consent_required"] is True


def test_context_limit_excludes_large_files(client: TestClient, project: str) -> None:
    from blockcode.storage import projects as st

    st.write_files(project, [("big.py", "x = 1\n" * 3000)], source="code", message="big")
    make_profile(client, params={"context_limit": 2000, "max_tokens": 500})
    preview = client.post(f"{V2}/projects/{project}/ai/context-preview",
                          json={"messages": [{"role": "user", "content": "?"}],
                                "context": {"files": ["big.py", "main.py"]}}).json()
    assert "big.py" in {e["ref"] for e in preview["excluded"]}
    assert "main.py" in {i["ref"] for i in preview["items"]}


# ---------------------------------------------------------------------- fallback

def _fallback_setup(client: TestClient, project: str, policy: str, fb_url: str) -> tuple[str, str]:
    primary = make_profile(client, name="Основной", base_url="https://primary.example.org")
    reserve = make_profile(client, name="Резерв", base_url=fb_url)
    consent(client, project, fallback=policy, fallback_chain=[reserve["id"]])
    return primary["id"], reserve["id"]


def test_fallback_ask_then_consent(client: TestClient, project: str) -> None:
    primary, reserve = _fallback_setup(client, project, "ask", "https://other.example.org")
    events = chat_call(client, project, "q [[status:rate_limited]]")
    names = [e[0] for e in events]
    assert names == ["meta", "fallback_required"]
    fb = events[-1][1]
    assert fb["profile_id"] == reserve and fb["reason"] == "rate_limited" and fb["notice"] is False
    assert fb["kind"] == "external" and fb["input_tokens"] > 0 and "cost" in fb and fb["model"] == "test-echo"
    # Тестовый провайдер вернёт ошибку и для резерва, поэтому проверяем переход по meta
    events = chat_call(client, project, "q [[status:rate_limited]]", fallback_consent=reserve)
    metas = [d for n, d in events if n == "meta"]
    assert [m["profile"] for m in metas] == [primary, reserve] and metas[1]["fallback_from"] == primary
    assert events[-1][0] == "error"


def test_fallback_deny(client: TestClient, project: str) -> None:
    _fallback_setup(client, project, "deny", "http://localhost:9")
    events = chat_call(client, project, "q [[status:timeout]]")
    assert [e[0] for e in events] == ["meta", "error"] and events[-1][1]["status"] == "timeout"


def test_fallback_allow_local_is_automatic(client: TestClient, project: str) -> None:
    primary, reserve = _fallback_setup(client, project, "allow", "http://localhost:9")
    assert profiles.get_profile(reserve).kind == "local"
    events = chat_call(client, project, "q [[status:network_error]]")
    metas = [d for n, d in events if n == "meta"]
    assert [m["profile"] for m in metas] == [primary, reserve]
    logs = client.get(f"{V2}/ai/logs").json()
    assert any(e["operation"] == "fallback" and e["profile_id"] == reserve for e in logs)


def test_fallback_allow_other_owner_notice_once(client: TestClient, project: str) -> None:
    primary, reserve = _fallback_setup(client, project, "allow", "https://other-owner.example.net")
    first = chat_call(client, project, "q [[status:rate_limited]]")
    assert first[-1][0] == "fallback_required" and first[-1][1]["notice"] is True
    assert first[-1][1]["same_service"] is False
    second = chat_call(client, project, "q [[status:rate_limited]]")
    assert [d["profile"] for n, d in second if n == "meta"] == [primary, reserve]


def test_no_fallback_for_invalid_key(client: TestClient, project: str) -> None:
    _fallback_setup(client, project, "allow", "http://localhost:9")
    events = chat_call(client, project, "q [[status:invalid_key]]")
    assert [e[0] for e in events] == ["meta", "error"] and events[-1][1]["status"] == "invalid_key"


# ---------------------------------------------------------------------- generate() for subsystems & cancel

def test_gateway_generate_for_subsystems(client: TestClient, project: str) -> None:
    p = make_profile(client, base_url="http://localhost:7")  # локальный тестовый профиль
    res = asyncio.run(gateway.generate([{"role": "user", "content": "hi"}], feature="agents_llm",
                                       project_id=project))
    assert res.text == "Эхо: hi" and res.profile_id == p["id"] and res.model == "test-echo"
    with pytest.raises(gateway.AiUnavailable) as exc:
        asyncio.run(gateway.generate([{"role": "user", "content": "[[status:rate_limited]]"}], feature="agents_llm"))
    assert exc.value.conn_status == "rate_limited"
    ext = make_profile(client, name="ext")
    with pytest.raises(gateway.AiUnavailable) as exc:
        asyncio.run(gateway.generate([{"role": "user", "content": "x"}], feature="agents_llm",
                                     profile_id=ext["id"], project_id=project))
    assert exc.value.reason == "consent_required"


def test_cancel_generation_in_gateway(client: TestClient) -> None:
    make_profile(client)
    resolved = gateway.resolve("assistant_chat")

    async def scenario() -> tuple[list[str], bool]:
        got: list[str] = []
        outcome = gateway.StreamOutcome()

        async def consume() -> None:
            async for d in gateway.stream_chat(resolved, [{"role": "user", "content": "a b c d e f g [[slow]]"}],
                                               "req_cancel01", outcome):
                got.append(d)

        task = asyncio.create_task(consume())
        await asyncio.sleep(0.3)
        cancelled = gateway.cancel_request("req_cancel01")
        with pytest.raises(gateway.RequestCancelled):
            await task
        return got, cancelled

    got, cancelled = asyncio.run(scenario())
    assert cancelled is True and 0 < len(got) < 8
    assert gateway.cancel_request("req_cancel01") is False
    assert any(e.status == "cancelled" for e in profiles.list_logs())


def test_cancel_chat_route(client: TestClient, project: str) -> None:
    make_profile(client)
    consent(client, project)
    result: dict[str, Any] = {}

    def run_chat() -> None:
        body = {"messages": [{"role": "user", "content": "один два три четыре пять шесть [[slow]]"}],
                "request_id": "req_route0001"}
        result["resp"] = client.post(f"{V2}/projects/{project}/ai/chat", json=body)

    thread = threading.Thread(target=run_chat)
    thread.start()
    deadline = time.time() + 5
    cancelled = False
    while time.time() < deadline and not cancelled:
        time.sleep(0.05)
        cancelled = client.post(f"{V2}/ai/requests/req_route0001/cancel").json()["cancelled"]
    thread.join(10)
    assert cancelled
    events = sse(result["resp"].text)
    assert events[-1][0] == "error" and events[-1][1]["status"] == "cancelled"
    assert client.post(f"{V2}/ai/requests/req_unknown123/cancel").json() == {"cancelled": False}
