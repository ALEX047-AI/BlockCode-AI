"""OPE-005 B: матрица приёмки Agent Studio — каждый из 14 типов узлов.

Для каждого типа: порты и их типы, валидация конфигурации, успешное исполнение, ошибка исполнения. Сквозные
проверки: отмена, история, циклы, лимиты, разрешения инструментов и сетевая политика, Human Approval,
LLM-узел с тестовым провайдером через AI Gateway и с недоступным провайдером (статус blocked),
сохранение, экспорт и импорт через API.
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from blockcode.ai import netpolicy, secrets
from blockcode.config import Settings, set_settings
from blockcode.workflows import engine
from blockcode.workflows.model import Workflow
from blockcode.workflows.nodes import NODE_TYPES, input_ports, output_ports
from blockcode.workflows.validate import validate_workflow

V2 = "/api/v2"
ALL_PERMS = {"tools": ["text_stats", "calc_evaluate", "json_extract", "regex_find", "python_analyze"],
             "api_hosts": ["api.example.com"], "allow_llm": True, "allow_restricted_code": True}


def wf(nodes: list[dict[str, Any]], edges: list[tuple[str, ...]], **extra: Any) -> Workflow:
    es = [{"id": f"e{i}", "source": e[0], "source_port": e[2] if len(e) > 2 else "out", "target": e[1],
           "target_port": e[3] if len(e) > 3 else "in"} for i, e in enumerate(edges)]
    return Workflow.model_validate({"id": "wf_m", "name": "matrix", "nodes": nodes, "edges": es, **extra})


def n(nid: str, type_: str, **config: Any) -> dict[str, Any]:
    return {"id": nid, "type": type_, "config": config}


def single(type_: str, config: dict[str, Any], out_port: str = "out", **extra: Any) -> Workflow:
    """Trigger → узел → Output."""
    edges: list[tuple[str, ...]] = [("t", "x")]
    if type_ != "Output":
        edges.append(("x", "o", out_port))
        nodes = [n("t", "Trigger"), n("x", type_, **config), n("o", "Output")]
    else:
        nodes = [n("t", "Trigger"), n("x", type_, **config)]
    return wf(nodes, edges, permissions=extra.pop("permissions", ALL_PERMS), **extra)


def error_codes(w: Workflow) -> set[str]:
    return {i.code for i in validate_workflow(w) if i.level == "error"}


@pytest.fixture
def public_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    async def resolver(host: str) -> list[str]:
        return {"internal.example.com": ["10.0.0.5"], "meta.example.com": ["169.254.169.254"]}.get(
            host, ["93.184.216.34"])

    monkeypatch.setattr(netpolicy, "_resolver_override", resolver)


@pytest.fixture
def http_mock(monkeypatch: pytest.MonkeyPatch, public_dns: None) -> list[httpx.Request]:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/fail":
            return httpx.Response(500, json={"error": "x"})
        return httpx.Response(200, json={"ok": True, "path": request.url.path})

    monkeypatch.setattr(engine, "_http_transport", httpx.MockTransport(handler))
    return seen


# ---------------------------------------------------------------------- матрица: конфиг, успех, ошибка

# type → (конфиг, вход, ожидаемый выход/порт, ошибочный конфиг → код валидации, вход → ошибка исполнения)
MATRIX: dict[str, dict[str, Any]] = {
    "Trigger": {"config": {}, "input": "go", "output": "go"},
    "Input": {"config": {"name": "data", "type": "json"}, "input": '{"a": 1}', "output": {"a": 1},
              "bad_config": {}, "bad_input": "{нет json"},
    "Prompt": {"config": {"template": "Привет, {{input}}!"}, "input": "мир", "output": "Привет, мир!",
               "bad_config": {}},
    "Tool": {"config": {"tool": "calc_evaluate"}, "input": "2*(3+4)", "check": lambda o: o["result"] == 14,
             "bad_config": {"tool": "shell_exec"}, "bad_input": "2+"},
    "Memory": {"config": {"op": "set", "key": "k"}, "input": 5, "output": 5,
               "bad_config": {"op": "set", "key": "плохой ключ!"}},
    "Condition": {"config": {"op": "gt", "value": 10}, "input": 11, "output": 11, "port": "true",
                  "bad_config": {"op": "between"}, "bad_input": "не число"},
    "Router": {"config": {"routes": ["a", "b"]}, "input": "b", "output": "b", "port": "b",
               "bad_config": {"routes": []}},
    "Transform": {"config": {"ops": [{"op": "trim"}, {"op": "upper"}]}, "input": "  ok ", "output": "OK",
                  "bad_config": {"ops": [{"op": "rm_rf"}]}, "bad_input": 42},
    "Structured Output": {"config": {"schema": {"type": "object", "required": ["n"],
                                                "properties": {"n": {"type": "integer"}}}},
                          "input": '```json\n{"n": 3}\n```', "output": {"n": 3}, "bad_config": {},
                          "bad_input": '{"n": "три"}'},
    "API Request": {"config": {"url": "https://api.example.com/v1/items"}, "input": {},
                    "check": lambda o: o["status"] == 200 and o["body"]["path"] == "/v1/items",
                    "bad_config": {"url": "ftp://api.example.com/x"}, "bad_config_code": {"invalid_config", "permission_denied"},
                    "bad_runtime_config": {"url": "https://api.example.com/fail"}},
    "Restricted Code": {"config": {"code": "print(INPUT * 2)"}, "input": 21, "output": 42, "bad_config": {},
                        "bad_input": "x", "bad_runtime_config": {"code": "print(1 / 0)"}},
    "Human Approval": {"config": {"message": "ok?"}, "input": "v", "awaits": True, "port": "approved"},
    "LLM": {"config": {"max_tokens": 50}, "input": "hi", "blocked": True, "bad_config": {"max_tokens": 0}},
    "Output": {"config": {"name": "result"}, "input": "r", "output": "r"},
}


def test_matrix_covers_all_fourteen_types() -> None:
    assert set(MATRIX) == set(NODE_TYPES) and len(NODE_TYPES) == 14


@pytest.mark.parametrize("type_", sorted(NODE_TYPES))
def test_node_ports_are_typed(type_: str) -> None:
    node = Workflow.model_validate({"id": "w", "name": "w", "nodes": [n("x", type_, **MATRIX[type_]["config"])],
                                    "edges": []}).nodes[0]
    for ports in (input_ports(node), output_ports(node)):
        assert all(t in ("text", "json", "bool", "any") for t in ports.values())
    nt = NODE_TYPES[type_]
    assert (type_ == "Trigger") == (not nt.inputs)
    assert (type_ == "Output") == (not nt.outputs)


@pytest.mark.parametrize("type_", sorted(NODE_TYPES))
def test_node_valid_config_and_run(type_: str, http_mock: list[httpx.Request]) -> None:
    spec = MATRIX[type_]
    port = spec.get("port", "out")
    w = single(type_, spec["config"], port) if type_ != "Trigger" else wf(
        [n("t", "Trigger"), n("o", "Output")], [("t", "o")])
    assert error_codes(w) == set(), [i.message for i in validate_workflow(w)]
    run = engine.start_run("proj", w, spec["input"])
    if spec.get("awaits"):
        assert run.status == "awaiting_approval" and run.awaiting_node == "x"
        done = engine.approve_run(run.id, True)
        assert done.status == "ok" and done.output == spec["input"]
        return
    if spec.get("blocked"):  # без подключения AI
        assert run.status == "blocked" and run.node_states["x"].status == "blocked" and run.output is None
        return
    assert run.status == "ok", (run.error, run.node_states)
    if "check" in spec:
        assert spec["check"](run.output)
    else:
        assert run.output == spec["output"]
    nid = "x" if type_ != "Trigger" else "t"
    assert run.node_states[nid].status == "ok"
    assert any(e.node_id == nid for e in run.log) or run.node_states[nid].ended_ms is not None


@pytest.mark.parametrize("type_", sorted(t for t in MATRIX if "bad_config" in MATRIX[t]))
def test_node_invalid_config_rejected(type_: str) -> None:
    spec = MATRIX[type_]
    w = single(type_, spec["bad_config"], spec.get("port", "out"))
    expected = spec.get("bad_config_code", {"missing_config", "invalid_config"})
    found = error_codes(w)
    assert found & (expected if isinstance(expected, set) else {expected}), found
    with pytest.raises(Exception) as exc:
        engine.start_run("proj", w, spec["input"])
    assert "workflow" in str(exc.value).lower() or getattr(exc.value, "code", "") in ("workflow_invalid",
                                                                                      "validation_failed")


@pytest.mark.parametrize("type_", sorted(t for t in MATRIX if "bad_input" in MATRIX[t]
                                         or "bad_runtime_config" in MATRIX[t]))
def test_node_runtime_error_stops_run(type_: str, http_mock: list[httpx.Request]) -> None:
    spec = MATRIX[type_]
    cfg = spec.get("bad_runtime_config", spec["config"])
    run = engine.start_run("proj", single(type_, cfg, spec.get("port", "out")),
                           spec.get("bad_input", spec["input"]))
    assert run.status == "error", run
    assert run.node_states["x"].status == "error" and run.node_states["x"].error
    assert run.node_states["o"].status in ("pending", "skipped")
    assert run.output is None


# ---------------------------------------------------------------------- граф: структура и типы портов

def test_graph_validation_rules() -> None:
    assert "trigger_count" in error_codes(wf([n("t", "Trigger"), n("t2", "Trigger"), n("o", "Output")],
                                             [("t", "o"), ("t2", "o")]))
    assert "no_output" in error_codes(wf([n("t", "Trigger"), n("p", "Prompt", template="x")], [("t", "p")]))
    cyc = wf([n("t", "Trigger"), n("a", "Transform", ops=[]), n("b", "Transform", ops=[]), n("o", "Output")],
             [("t", "a"), ("a", "b"), ("b", "a"), ("b", "o")])
    assert "cycle" in error_codes(cyc)
    mismatch = wf([n("t", "Trigger"), n("s", "Structured Output", schema={}), n("l", "LLM"), n("o", "Output")],
                  [("t", "s"), ("s", "l"), ("l", "o")], permissions=ALL_PERMS)  # json → text
    assert "port_type_mismatch" in error_codes(mismatch)
    assert "unknown_port" in error_codes(wf([n("t", "Trigger"), n("o", "Output")], [("t", "o", "nope")]))
    assert "unknown_type" in error_codes(wf([n("t", "Trigger"), n("x", "Shell"), n("o", "Output")],
                                            [("t", "x"), ("x", "o")]))
    assert "unreachable" in error_codes(wf([n("t", "Trigger"), n("o", "Output"), n("o2", "Output")], [("t", "o")]))


def test_permissions_required_for_every_external_capability() -> None:
    none: dict[str, Any] = {"tools": [], "api_hosts": [], "allow_llm": False, "allow_restricted_code": False}
    for type_, cfg in (("Tool", {"tool": "text_stats"}), ("API Request", {"url": "https://api.example.com/"}),
                       ("Restricted Code", {"code": "print(1)"}), ("LLM", {})):
        assert "permission_denied" in error_codes(single(type_, cfg, permissions=none)), type_


def test_api_request_netpolicy_blocks_private_and_metadata(http_mock: list[httpx.Request]) -> None:
    perms = {**ALL_PERMS, "api_hosts": ["internal.example.com", "meta.example.com", "127.0.0.1"]}
    for url in ("https://internal.example.com/x", "https://meta.example.com/latest/meta-data",
                "https://127.0.0.1/x"):
        run = engine.start_run("proj", single("API Request", {"url": url}, permissions=perms), {})
        assert run.status == "error" and "сетевой политикой" in (run.node_states["x"].error or ""), url
    assert http_mock == []  # ни одного запроса к запрещённым адресам


def test_tools_have_no_filesystem_or_network(http_mock: list[httpx.Request]) -> None:
    code = "import os\nprint(os.listdir('/'))"
    run = engine.start_run("proj", single("Restricted Code", {"code": code}), "x")
    assert run.status == "error"
    run = engine.start_run("proj", single("Restricted Code", {"code": "print(open('/etc/passwd').read())"}), "x")
    assert run.status == "error"
    # инструменты — только белый список, вне его — ошибка валидации
    assert "invalid_config" in error_codes(single("Tool", {"tool": "read_file"}))


# ---------------------------------------------------------------------- лимиты, циклы, отмена, история

def test_operation_limits() -> None:
    chain = [n("t", "Trigger")] + [n(f"s{i}", "Transform", ops=[{"op": "trim"}]) for i in range(5)] \
        + [n("o", "Output")]
    edges = [("t", "s0")] + [(f"s{i}", f"s{i + 1}") for i in range(4)] + [("s4", "o")]
    run = engine.start_run("proj", wf(chain, edges, limits={"max_steps": 3}), "x")
    assert run.status == "error" and "лимит шагов (3)" in (run.error or "")
    slow = single("Restricted Code", {"code": "i = 0\nwhile True:\n    i = i + 1", "timeout_s": 1})
    run = engine.start_run("proj", slow, 1)
    assert run.status == "error" and run.node_states["x"].status == "error"
    assert "лимит шагов исполнения" in (run.node_states["x"].error or "")  # бесконечный цикл остановлен


def test_cancel_and_history(client: TestClient, make_project: Any) -> None:
    pid = make_project()["id"]
    # Каждый шаг цикла дорогой (сортировка 60 000 элементов), поэтому узел работает десятки секунд,
    # не достигая лимита шагов интерпретатора (200 000): отмена гарантированно приходит раньше.
    body = single("Restricted Code", {"code": "i = 0\nwhile i < 20000:\n    s = sorted([5, 3, 1] * 20000)\n    i = i + 1\nprint(i)",
                                      "timeout_s": 20}, limits={"timeout_s": 60}).model_dump(mode="json")
    body["id"] = "wf_cancel"
    assert client.post(f"{V2}/projects/{pid}/workflows", json=body).status_code == 200
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_cancel/runs", json={"input": 1, "wait": False}).json()
    assert run["status"] == "running"
    time.sleep(0.5)
    cancelled = client.post(f"{V2}/workflow-runs/{run['id']}/cancel").json()
    deadline = time.monotonic() + 15
    while cancelled["status"] == "running" and time.monotonic() < deadline:
        time.sleep(0.2)
        cancelled = client.get(f"{V2}/workflow-runs/{run['id']}").json()
    assert cancelled["status"] == "cancelled", cancelled.get("error")
    history = client.get(f"{V2}/projects/{pid}/workflows/wf_cancel/runs").json()
    assert [r["id"] for r in history] == [run["id"]] and history[0]["status"] == "cancelled"


def test_human_approval_reject_and_restart_persistence(client: TestClient, make_project: Any) -> None:
    pid = make_project()["id"]
    w = wf([n("t", "Trigger"), n("h", "Human Approval", message="?"), n("ok", "Output", name="ok"),
            n("no", "Output", name="no")], [("t", "h"), ("h", "ok", "approved"), ("h", "no", "rejected")])
    body = w.model_dump(mode="json") | {"id": "wf_appr"}
    client.post(f"{V2}/projects/{pid}/workflows", json=body)
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_appr/runs", json={"input": "заявка"}).json()
    assert run["status"] == "awaiting_approval"
    from blockcode.storage.db import reset_connections

    reset_connections()  # «перезапуск» backend: ожидание хранится в SQLite
    rej = client.post(f"{V2}/workflow-runs/{run['id']}/approve", json={"approved": False}).json()
    assert rej["status"] == "ok" and rej["node_states"]["no"]["status"] == "ok"
    assert rej["node_states"]["ok"]["status"] == "skipped"
    again = client.post(f"{V2}/workflow-runs/{run['id']}/approve", json={"approved": True})
    assert again.status_code in (409, 422)


# ---------------------------------------------------------------------- LLM-узел через AI Gateway

@pytest.fixture
def ai_env(data_dir: Path) -> Iterator[None]:
    set_settings(Settings(data_dir=data_dir, enable_test_provider=True, allow_loopback_ai=True))
    secrets.reset_process_state()
    yield
    secrets.reset_process_state()


def _llm_wf() -> dict[str, Any]:
    w = wf([n("t", "Trigger"), n("p", "Prompt", template="Ответь: {{input}}"), n("l", "LLM", max_tokens=50),
            n("o", "Output")], [("t", "p"), ("p", "l"), ("l", "o")],
           permissions={"allow_llm": True}, limits={"max_llm_calls": 1})
    return w.model_dump(mode="json") | {"id": "wf_llm"}


def test_llm_node_with_test_provider(ai_env: None, client: TestClient, make_project: Any) -> None:
    pid = make_project()["id"]
    prof = client.post(f"{V2}/ai/profiles", json={"name": "Эхо", "provider": "test", "default_model": "test-echo",
                                                   "base_url": "http://localhost:7"}).json()
    assert prof["kind"] == "local"
    client.post(f"{V2}/ai/profiles/{prof['id']}/activate")
    client.post(f"{V2}/ai/enable")
    client.post(f"{V2}/projects/{pid}/workflows", json=_llm_wf())
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_llm/runs", json={"input": "2+2"}).json()
    assert run["status"] == "ok", run
    assert run["output"] == "Эхо: Ответь: 2+2"  # ответ тестового провайдера (эхо), не реального LLM
    assert run["llm_calls"] == 1
    logs = client.get(f"{V2}/ai/logs").json()
    assert any("agents_llm" in (e.get("detail") or "") for e in logs)
    # ошибка провайдера → узел blocked с ConnStatus
    err = client.post(f"{V2}/projects/{pid}/workflows/wf_llm/runs", json={"input": "[[status:rate_limited]]"}).json()
    assert err["status"] == "blocked" and "rate_limited" in err["blocked_reason"]
    # AI отключён → blocked
    client.post(f"{V2}/ai/disable")
    off = client.post(f"{V2}/projects/{pid}/workflows/wf_llm/runs", json={"input": "x"}).json()
    assert off["status"] == "blocked" and off["node_states"]["l"]["status"] == "blocked"


def test_llm_node_with_unreachable_provider(ai_env: None, client: TestClient, make_project: Any) -> None:
    pid = make_project()["id"]
    prof = client.post(f"{V2}/ai/profiles", json={
        "name": "Недоступен", "provider": "openai_compatible", "base_url": "http://127.0.0.1:9/v1",
        "default_model": "local-model", "params": {"retries": 0, "timeout_sec": 3}}).json()
    client.post(f"{V2}/ai/profiles/{prof['id']}/activate")
    client.post(f"{V2}/ai/enable")
    client.post(f"{V2}/projects/{pid}/workflows", json=_llm_wf())
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_llm/runs", json={"input": "x"}).json()
    assert run["status"] == "blocked", run
    assert "unreachable" in run["blocked_reason"] and run["output"] is None
    assert run["node_states"]["p"]["status"] == "ok" and run["node_states"]["l"]["status"] == "blocked"


def test_llm_node_without_profile_is_blocked(ai_env: None, client: TestClient, make_project: Any) -> None:
    pid = make_project()["id"]
    client.post(f"{V2}/projects/{pid}/workflows", json=_llm_wf())
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_llm/runs", json={"input": "x"}).json()
    assert run["status"] == "blocked" and run["blocked_reason"]


# ---------------------------------------------------------------------- сохранение, экспорт, импорт

def test_save_export_import_roundtrip(client: TestClient, make_project: Any) -> None:
    pid = make_project()["id"]
    from blockcode.workflows.demos import calc_assistant

    body = calc_assistant().model_dump(mode="json")
    assert {nd["type"] for nd in body["nodes"]} == set(NODE_TYPES)  # все 14 типов в одном workflow
    assert client.post(f"{V2}/projects/{pid}/workflows", json=body).status_code == 200
    exported = client.get(f"{V2}/projects/{pid}/workflows/{body['id']}/export")
    assert exported.status_code == 200
    data = exported.json()
    pid2 = make_project(name="Второй")["id"]
    imp = client.post(f"{V2}/projects/{pid2}/workflows/import", json=data)
    assert imp.status_code == 200, imp.text
    got = client.get(f"{V2}/projects/{pid2}/workflows/{imp.json()['id']}").json()
    for key in ("nodes", "edges", "permissions", "limits", "name"):
        assert got[key] == body[key], key
    assert client.post(f"{V2}/projects/{pid2}/workflows/{got['id']}/validate").json()["ok"] is True
    bad = client.post(f"{V2}/projects/{pid2}/workflows/import", json={"name": "x", "nodes": "не список"})
    assert bad.status_code == 422
