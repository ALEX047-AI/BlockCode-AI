"""Agent Studio: валидация графов и исполнитель workflow."""

from __future__ import annotations

import threading
import time
from typing import Any

import httpx
import pytest

from blockcode.workflows import demos, engine, store, tools
from blockcode.workflows.model import Workflow
from blockcode.workflows.nodes import NODE_TYPES
from blockcode.workflows.validate import validate_workflow


def wf(nodes: list[dict[str, Any]], edges: list[tuple[str, str] | tuple[str, str, str] | tuple[str, str, str, str]],
       **extra: Any) -> Workflow:
    es = []
    for i, e in enumerate(edges):
        src, dst = e[0], e[1]
        sp = e[2] if len(e) > 2 else "out"
        tp = e[3] if len(e) > 3 else "in"
        es.append({"id": f"e{i}", "source": src, "source_port": sp, "target": dst, "target_port": tp})
    return Workflow.model_validate({"id": "wf_t", "name": "t", "nodes": nodes, "edges": es, **extra})


def n(nid: str, type_: str, **config: Any) -> dict[str, Any]:
    return {"id": nid, "type": type_, "config": config}


def public_dns(monkeypatch: pytest.MonkeyPatch, ip: str = "93.184.216.34") -> None:
    """Подменённый DNS: хост разрешается в заданный адрес (без сетевых запросов)."""
    from blockcode.ai import netpolicy

    async def resolver(host: str) -> list[str]:
        return [ip]

    monkeypatch.setattr(netpolicy, "_resolver_override", resolver)


def codes(w: Workflow) -> set[str]:
    return {i.code for i in validate_workflow(w) if i.level == "error"}


# ------------------------------------------------------------------ registry

def test_fourteen_node_types_with_typed_ports() -> None:
    assert len(NODE_TYPES) == 14
    for t in NODE_TYPES.values():
        for p in t.inputs + t.outputs:
            assert p.type in ("text", "json", "bool", "any")
        assert t.config_schema["type"] == "object"
    assert NODE_TYPES["Tool"].requires == ["tool"]
    assert NODE_TYPES["LLM"].inputs[0].type == "text"


# ---------------------------------------------------------------- validation

def test_demo_workflows_are_valid() -> None:
    for w in demos.demo_workflows():
        assert [i.message for i in validate_workflow(w) if i.level == "error"] == [], w.name
    calc = demos.calc_assistant()
    assert len(calc.nodes) == 14
    assert {x.type for x in calc.nodes} == set(NODE_TYPES)


def test_unknown_type_and_missing_config() -> None:
    w = wf([n("t", "Trigger"), n("x", "Magic"), n("p", "Prompt"), n("o", "Output")],
           [("t", "x"), ("t", "p"), ("p", "o")])
    c = codes(w)
    assert "unknown_type" in c and "missing_config" in c


def test_exactly_one_trigger_and_output_required() -> None:
    assert "trigger_count" in codes(wf([n("o", "Output")], []))
    two = wf([n("a", "Trigger"), n("b", "Trigger"), n("o", "Output")], [("a", "o"), ("b", "o")])
    assert "trigger_count" in codes(two)
    assert "no_output" in codes(wf([n("t", "Trigger")], []))


def test_cycle_detected_with_nodes_in_message() -> None:
    w = wf([n("t", "Trigger"), n("a", "Transform", ops=[{"op": "trim"}]), n("b", "Transform", ops=[{"op": "trim"}]),
            n("o", "Output")], [("t", "a"), ("a", "b"), ("b", "a"), ("b", "o")])
    issues = [i for i in validate_workflow(w) if i.code == "cycle"]
    assert issues and "a" in issues[0].message and "b" in issues[0].message


def test_unreachable_and_dangling_edges() -> None:
    w = wf([n("t", "Trigger"), n("o", "Output"), n("lost", "Output")], [("t", "o"), ("t", "ghost")])
    c = codes(w)
    assert "unreachable" in c and "dangling_edge" in c


def test_port_type_mismatch_and_unknown_port() -> None:
    # json (Structured Output) -> text (LLM.in) несовместимы
    w = wf([n("t", "Trigger"), n("s", "Structured Output", schema={"required": []}), n("l", "LLM"),
            n("o", "Output")], [("t", "s"), ("s", "l"), ("l", "o"), ("t", "o", "nope")],
           permissions={"allow_llm": True})
    c = codes(w)
    assert "port_type_mismatch" in c and "unknown_port" in c


def test_permissions_required_for_tool_api_code_llm() -> None:
    w = wf([n("t", "Trigger"), n("tool", "Tool", tool="text_stats"), n("api", "API Request", url="https://x.io/a"),
            n("code", "Restricted Code", code="print(1)"), n("llm", "LLM"), n("o", "Output")],
           [("t", "tool"), ("tool", "api"), ("api", "code"), ("code", "o"), ("t", "llm"), ("llm", "o")])
    perm = [i for i in validate_workflow(w) if i.code == "permission_denied"]
    assert {i.node_id for i in perm} == {"tool", "api", "code", "llm"}


def test_api_request_scheme_rules() -> None:
    base = [n("t", "Trigger"), n("o", "Output")]
    http = wf(base + [n("a", "API Request", url="http://localhost:8000/x")], [("t", "a"), ("a", "o")],
              permissions={"api_hosts": ["localhost"]})
    assert "permission_denied" in codes(http)
    http_ok = wf(base + [n("a", "API Request", url="http://localhost:8000/x")], [("t", "a"), ("a", "o")],
                 permissions={"api_hosts": ["localhost"], "allow_http_localhost": True})
    assert "permission_denied" not in codes(http_ok)
    ftp = wf(base + [n("a", "API Request", url="ftp://x.io/")], [("t", "a"), ("a", "o")],
             permissions={"api_hosts": ["x.io"]})
    assert "permission_denied" in codes(ftp)


# ----------------------------------------------------------------- execution

TEXT = ("Агентная студия собирает граф из узлов. Каждый узел выполняет одну задачу и передаёт результат "
        "дальше по рёбрам. Валидация проверяет типы портов, циклы и разрешения до запуска. "
        "Исполнитель идёт в топологическом порядке!")


def test_structured_text_analysis_runs_fully_without_ai() -> None:
    w = demos.structured_text_analysis()
    run = engine.start_run("proj", w, TEXT)
    assert run.status == "ok", run.error
    assert run.output["category"] == "long"
    assert run.output["words"] > 20 and run.output["sentences"] == 4
    assert run.node_states["short"].status == "skipped"
    assert all(run.node_states[x].status == "ok" for x in ("trigger", "text", "stats", "schema", "remember",
                                                            "is_long", "long", "out"))
    ts = [e.t_ms for e in run.log]
    assert ts == sorted(ts)
    # память workflow персистентна между запусками
    engine.start_run("proj", w, "Коротко.")
    found, history = store.memory_get("proj", w.id, "history")
    assert found and len(history) == 2
    # история запусков в SQLite
    assert len(store.list_runs("proj", w.id)) == 2


def test_short_branch() -> None:
    run = engine.start_run("proj", demos.structured_text_analysis(), "Две фразы. Всего.")
    assert run.output["category"] == "short"
    assert run.node_states["long"].status == "skipped"


def test_llm_blocked_without_ai() -> None:
    run = engine.start_run("proj", demos.code_explanation_agent(), "def f(x):\n    return x * 2\n")
    assert run.status == "blocked"
    assert run.node_states["llm"].status == "blocked"
    assert run.node_states["out"].status == "pending"
    assert run.output is None and run.blocked_reason


def test_llm_blocked_when_gateway_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    from blockcode.ai import gateway

    async def boom(*a: Any, **k: Any) -> Any:
        raise gateway.AiUnavailable("invalid_key", "Ключ отклонён")

    monkeypatch.setattr(gateway, "ai_available", lambda feature: True)
    monkeypatch.setattr(gateway, "generate", boom)
    run = engine.start_run("proj", demos.code_explanation_agent(), "x = 1\n")
    assert run.status == "blocked" and "invalid_key" in (run.blocked_reason or "")


def test_llm_uses_gateway_and_counts_calls(monkeypatch: pytest.MonkeyPatch) -> None:
    from blockcode.ai import gateway

    calls: list[dict[str, Any]] = []

    async def gen(messages: list[dict[str, str]], **kw: Any) -> Any:
        calls.append(kw)
        return {"text": '{"tests": [{"name": "test_f", "code": "assert f(1) == 2"}]}'}

    monkeypatch.setattr(gateway, "ai_available", lambda feature: True)
    monkeypatch.setattr(gateway, "generate", gen)
    run = engine.start_run("proj", demos.test_case_generator(), "def f(x):\n    return x + 1\n")
    assert run.status == "ok", run.error
    assert run.output["tests"][0]["name"] == "test_f"
    assert calls[0]["feature"] == "agents_llm" and run.llm_calls == 1


def test_node_error_stops_run() -> None:
    w = wf([n("t", "Trigger"), n("p", "Transform", ops=[{"op": "json_parse"}]), n("o", "Output")],
           [("t", "p"), ("p", "o")])
    run = engine.start_run("proj", w, "{not json")
    assert run.status == "error"
    assert run.node_states["p"].status == "error" and "json_parse" in (run.node_states["p"].error or "")
    assert run.node_states["o"].status == "pending"


def test_structured_output_schema_violation() -> None:
    w = wf([n("t", "Trigger"), n("s", "Structured Output", schema={"required": ["a"], "properties": {
        "a": {"type": "integer"}}}), n("o", "Output")], [("t", "s"), ("s", "o")])
    assert engine.start_run("proj", w, '{"a": "x"}').status == "error"
    assert engine.start_run("proj", w, '```json\n{"a": 5}\n```').output == {"a": 5}


def test_max_steps_limit() -> None:
    w = wf([n("t", "Trigger"), n("a", "Transform", ops=[{"op": "trim"}]), n("b", "Transform", ops=[{"op": "upper"}]),
            n("o", "Output")], [("t", "a"), ("a", "b"), ("b", "o")], limits={"max_steps": 2})
    run = engine.start_run("proj", w, " x ")
    assert run.status == "error" and "шагов" in (run.error or "")
    assert run.steps == 2


def test_timeout_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    def slow(value: Any, args: dict[str, Any]) -> Any:
        time.sleep(0.3)
        return value

    monkeypatch.setitem(tools.TOOLS, "text_stats", slow)
    monkeypatch.setitem(engine.TOOLS, "text_stats", slow)
    w = wf([n("t", "Trigger"), n("s", "Tool", tool="text_stats"), n("o", "Output")], [("t", "s"), ("s", "o")],
           permissions={"tools": ["text_stats"]}, limits={"timeout_s": 0.1})
    run = engine.start_run("proj", w, "x")
    assert run.status == "error" and "времени" in (run.error or "")
    assert run.node_states["s"].status == "error"


def test_max_llm_calls_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    from blockcode.ai import gateway

    async def gen(messages: list[dict[str, str]], **kw: Any) -> Any:
        return {"text": "ok"}

    monkeypatch.setattr(gateway, "ai_available", lambda feature: True)
    monkeypatch.setattr(gateway, "generate", gen)
    w = wf([n("t", "Trigger"), n("a", "LLM"), n("b", "LLM"), n("o", "Output")], [("t", "a"), ("a", "b"), ("b", "o")],
           permissions={"allow_llm": True}, limits={"max_llm_calls": 1})
    run = engine.start_run("proj", w, "hi")
    assert run.status == "error" and "LLM" in (run.error or "")
    assert run.node_states["a"].status == "ok" and run.node_states["b"].status == "error"


def test_cancel_background_run(monkeypatch: pytest.MonkeyPatch) -> None:
    gate = threading.Event()

    def slow(value: Any, args: dict[str, Any]) -> Any:
        gate.set()
        time.sleep(0.3)
        return value

    monkeypatch.setitem(engine.TOOLS, "text_stats", slow)
    w = wf([n("t", "Trigger"), n("s", "Tool", tool="text_stats"), n("s2", "Tool", tool="text_stats"),
            n("o", "Output")], [("t", "s"), ("s", "s2"), ("s2", "o")], permissions={"tools": ["text_stats"]})
    run = engine.start_run("proj", w, "x", wait=False)
    assert gate.wait(5)
    result = engine.cancel_run(run.id)
    assert result.status == "cancelled"
    assert result.node_states["s2"].status == "pending"
    assert any("отмен" in e.message for e in result.log)


def _approval_wf() -> Workflow:
    return wf([n("t", "Trigger"), n("h", "Human Approval", message="ok?"),
               n("yes", "Transform", ops=[{"op": "upper"}]), n("o", "Output")],
              [("t", "h"), ("h", "yes", "approved"), ("yes", "o")])


def test_human_approval_approve() -> None:
    run = engine.start_run("proj", _approval_wf(), "deploy")
    assert run.status == "awaiting_approval" and run.node_states["h"].status == "waiting"
    assert [r.id for r in store.awaiting_runs("proj")] == [run.id]
    done = engine.approve_run(run.id, True, "ок")
    assert done.status == "ok" and done.output == "DEPLOY"
    assert done.node_states["h"].status == "ok"


def test_human_approval_reject_and_cancel() -> None:
    run = engine.start_run("proj", _approval_wf(), "deploy")
    rejected = engine.approve_run(run.id, False)
    assert rejected.status == "cancelled" and rejected.node_states["yes"].status == "skipped"
    from blockcode.errors import Conflict
    with pytest.raises(Conflict):
        engine.approve_run(run.id, True)
    second = engine.start_run("proj", _approval_wf(), "x")
    assert engine.cancel_run(second.id).status == "cancelled"


def test_rerun_creates_new_run() -> None:
    w = demos.structured_text_analysis()
    a = engine.start_run("proj", w, TEXT)
    b = engine.start_run("proj", w, TEXT)
    assert a.id != b.id and a.output == b.output


def test_router_and_condition_branches() -> None:
    w = wf([n("t", "Trigger"), n("r", "Router", routes=["a", "b"], path="kind"),
            n("ta", "Transform", ops=[{"op": "template", "arg": "A:{{value.v}}"}]),
            n("tb", "Transform", ops=[{"op": "template", "arg": "B:{{value.v}}"}]),
            n("td", "Transform", ops=[{"op": "json_stringify"}]), n("o", "Output")],
           [("t", "r"), ("r", "ta", "a"), ("r", "tb", "b"), ("r", "td", "default"), ("ta", "o"), ("tb", "o"),
            ("td", "o")])
    assert engine.start_run("proj", w, {"kind": "b", "v": 1}).output == "B:1"
    assert engine.start_run("proj", w, {"kind": "zzz", "v": 1}).output == '{"kind": "zzz", "v": 1}'


def test_memory_run_scope_and_prompt_vars() -> None:
    w = wf([n("t", "Trigger"), n("i", "Input", name="name", type="text"),
            n("m", "Memory", op="set", key="greeting", scope="run"),
            n("p", "Prompt", template="Привет, {{name}}! ({{greeting}})"), n("o", "Output")],
           [("t", "i"), ("i", "m"), ("m", "p"), ("p", "o")])
    assert engine.start_run("proj", w, "Аня").output == "Привет, Аня! (Аня)"


def test_api_request_forbidden_host_at_runtime() -> None:
    w = wf([n("t", "Trigger"), n("a", "API Request", url="https://{{input}}/data"), n("o", "Output")],
           [("t", "a"), ("a", "o")], permissions={"api_hosts": ["api.example.com"]})
    run = engine.start_run("proj", w, "evil.example.net")
    assert run.status == "error" and "api_hosts" in (run.node_states["a"].error or "")


def test_api_request_allowed_host_no_redirects_and_size(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/big":
            return httpx.Response(200, content=b"x" * (300 * 1024))
        if request.url.path == "/redir":
            return httpx.Response(302, headers={"location": "https://evil.example.net/"})
        return httpx.Response(200, json={"echo": request.content.decode()})

    monkeypatch.setattr(engine, "_http_transport", httpx.MockTransport(handler))
    public_dns(monkeypatch)

    def make(path: str) -> Workflow:
        return wf([n("t", "Trigger"), n("a", "API Request", url=f"https://api.example.com{path}", method="POST"),
                   n("o", "Output")], [("t", "a"), ("a", "o")], permissions={"api_hosts": ["api.example.com"]})

    ok = engine.start_run("proj", make("/echo"), {"q": 1})
    assert ok.status == "ok" and ok.output["status"] == 200 and ok.output["body"]["echo"] == '{"q":1}'
    assert "256" in (engine.start_run("proj", make("/big"), {}).error or "")
    redir = engine.start_run("proj", make("/redir"), {})
    assert redir.status == "error" and "перенаправления" in (redir.error or "")
    assert all(r.url.host == "api.example.com" for r in seen)


def test_restricted_code_in_sandbox() -> None:
    w = wf([n("t", "Trigger"), n("c", "Restricted Code", code="total = 0\nfor x in INPUT['nums']:\n"
                                                              "    total = total + x\nprint({'sum': total})"),
            n("o", "Output")], [("t", "c"), ("c", "o")], permissions={"allow_restricted_code": True})
    run = engine.start_run("proj", w, {"nums": [1, 2, 3]})
    assert run.status == "ok", run.error
    assert run.output == {"sum": 6}


def test_restricted_code_has_no_file_or_network_access() -> None:
    w = wf([n("t", "Trigger"), n("c", "Restricted Code", code="import socket\nprint(1)"), n("o", "Output")],
           [("t", "c"), ("c", "o")], permissions={"allow_restricted_code": True})
    run = engine.start_run("proj", w, None)
    assert run.status == "error"
    w2 = wf([n("t", "Trigger"), n("c", "Restricted Code", code="open('/tmp/x', 'w').write('x')"), n("o", "Output")],
            [("t", "c"), ("c", "o")], permissions={"allow_restricted_code": True})
    assert engine.start_run("proj", w2, None).status == "error"


def test_calc_assistant_waits_for_approval_on_division_by_zero() -> None:
    run = engine.start_run("proj", demos.calc_assistant(), "сколько будет 12 / (3 - 3)?")
    assert run.status == "awaiting_approval" and run.awaiting_node == "approve"
    assert run.node_states["calc"].output["error"]


def test_tools_direct() -> None:
    assert tools.json_extract('{"a": [1, {"b": 2}]}', {"path": "a.1.b"}) == 2
    assert tools.regex_find("a1 b22 c333", {"pattern": r"\d+"})["count"] == 3
    assert tools.python_analyze("def f(:\n", {})["ok"] is False
    with pytest.raises(tools.ToolError):
        tools.parse_arith("__import__('os')")
