"""Тесты маршрутов исполнения (контракт §3) и сервиса запусков."""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient

from blockcode.core.interpreter import RunResult
from blockcode.core.upg import EdgeKind, Origin
from blockcode.execution import runs

V2 = "/api/v2"

PROGRAM = '''\
def add(a, b):
    return a + b


class Calc:
    def total(self, xs):
        s = 0
        for x in xs:
            s = add(s, x)
        return s


def main():
    print("сумма", Calc().total([1, 2, 3]))


main()
'''


@pytest.fixture
def project(make_project: Callable[..., dict[str, Any]]) -> str:
    projects = pytest.importorskip("blockcode.storage.projects")
    pid = make_project("empty_python", name="Запуски")["id"]
    projects.write_files(pid, [("main.py", PROGRAM)], source="code", message="программа")
    projects.analyze_and_store(pid)
    return str(pid)


def parse_sse(text: str) -> list[tuple[str, Any]]:
    out: list[tuple[str, Any]] = []
    for block in text.strip().split("\n\n"):
        event, data = "", ""
        for line in block.splitlines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                data += line[6:]
        if event:
            out.append((event, json.loads(data)))
    return out


# ------------------------------------------------------------------ stateless


def test_execute_stateless(client: TestClient) -> None:
    r = client.post(f"{V2}/execute", json={"files": {"main.py": "print(input() * 2)\n"}, "entry": "main.py",
                                           "stdin": ["ab"], "limits": {"max_steps": 1000}})
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["stdout"] == "abab\n"
    assert body["mode"] == "recorded" and body["project_id"] is None
    assert body["limits"]["max_steps"] == 1000
    assert body["file_versions"]["main.py"].startswith("sha256:")
    assert body["events"][0]["kind"] == "start"


def test_execute_validation(client: TestClient) -> None:
    r = client.post(f"{V2}/execute", json={"files": {"../evil.py": "x=1"}, "entry": "../evil.py"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_path"
    r2 = client.post(f"{V2}/execute", json={"files": {"a.py": "x=1"}, "entry": "main.py"})
    assert r2.status_code == 422 and r2.json()["error"]["code"] == "entry_not_found"
    r3 = client.post(f"{V2}/execute", json={"files": {"main.py": "x=1"}, "limits": {"timeout_s": 10_000}})
    assert r3.status_code == 200 and r3.json()["limits"]["timeout_s"] == runs.MAX_LIMITS.timeout_s


def test_execute_unsupported(client: TestClient) -> None:
    r = client.post(f"{V2}/execute", json={"files": {"main.py": "print(open('/etc/passwd').read())\n"}})
    body = r.json()
    assert body["status"] == "unsupported" and body["unsupported"][0]["construct"] == "forbidden_builtin"
    assert body["stdout"] == "" and body["events"] == []


# ------------------------------------------------------------------ запуски проекта


def test_project_run_saved_and_listed(client: TestClient, project: str) -> None:
    from blockcode.storage import projects

    r = client.post(f"{V2}/projects/{project}/runs", json={"label": "первый"})
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["stdout"] == "сумма 6\n"
    assert body["project_id"] == project and body["mode"] == "recorded"
    assert body["revision"] == projects.current_revision(project)
    assert body["file_versions"] == projects.file_versions(project)
    run_id = body["run_id"]

    lst = client.get(f"{V2}/projects/{project}/runs").json()
    assert lst[0]["run_id"] == run_id and lst[0]["label"] == "первый" and lst[0]["status"] == "ok"
    one = client.get(f"{V2}/projects/{project}/runs/{run_id}").json()
    assert one["events"] == body["events"]
    exp = client.get(f"{V2}/projects/{project}/runs/{run_id}/export")
    assert exp.status_code == 200 and "attachment" in exp.headers["content-disposition"]
    assert exp.json()["format"] == "blockcode-trace/1" and exp.json()["run_id"] == run_id
    assert client.get(f"{V2}/projects/{project}/runs/run_missing").status_code == 404
    assert client.get(f"{V2}/projects/other/runs/{run_id}").status_code == 404


def test_project_run_errors(client: TestClient, project: str) -> None:
    assert client.post(f"{V2}/projects/no-such-project/runs", json={}).status_code == 404
    r = client.post(f"{V2}/projects/{project}/runs", json={"entry": "missing.py"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "entry_not_found"


def test_dynamic_edges_contributed_to_upg(client: TestClient, project: str) -> None:
    from blockcode.storage import projects

    r = client.post(f"{V2}/projects/{project}/runs", json={})
    assert r.json()["status"] == "ok"
    graph = projects.get_graph(project)
    assert graph is not None
    dyn = [e for e in graph.edges if e.origin == Origin.EXECUTION]
    pairs = {(e.kind, e.source, e.target) for e in dyn}
    assert all(e.dynamic for e in dyn)
    assert (EdgeKind.CALLS, f"method:{project}:main::Calc.total", f"function:{project}:main::add") in pairs
    assert (EdgeKind.CALLS, f"module:{project}:main", f"function:{project}:main::main") in pairs
    assert (EdgeKind.EXECUTES, f"module:{project}:main", f"function:{project}:main::add") in pairs
    count = next(e for e in dyn if e.kind == EdgeKind.CALLS and e.target.endswith("::add")).attrs["count"]
    assert count == 3
    ids = {n.id for n in graph.nodes}
    assert all(e.source in ids and e.target in ids for e in dyn)


def test_stale_graph_gets_no_dynamic_edges(client: TestClient, project: str) -> None:
    from blockcode.storage import projects

    projects.write_files(project, [("main.py", PROGRAM + "\nprint('изменено')\n")], source="code", message="m")
    r = client.post(f"{V2}/projects/{project}/runs", json={})
    assert r.json()["status"] == "ok"
    graph = projects.get_graph(project)
    assert graph is not None
    assert not [e for e in graph.edges if e.origin == Origin.EXECUTION]


def test_live_stream_sse(client: TestClient, project: str) -> None:
    with client.stream("POST", f"{V2}/projects/{project}/runs/stream", json={}) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        text = "".join(resp.iter_text())
    items = parse_sse(text)
    names = [n for n, _ in items]
    assert names[0] == "start" and names[-1] == "end"
    assert "event" in names and "stdout" in names
    start, end = items[0][1], items[-1][1]
    assert start["mode"] == "live" and end["mode"] == "live" and end["run_id"] == start["run_id"]
    streamed = [d for n, d in items if n in ("event", "stdout")]
    assert [e["seq"] for e in streamed] == [e["seq"] for e in end["events"]]
    assert next(d for n, d in items if n == "stdout")["text"] == "сумма 6\n"
    saved = client.get(f"{V2}/projects/{project}/runs/{start['run_id']}").json()
    assert saved["mode"] == "live" and saved["status"] == "ok"


def test_stream_unknown_project_is_json_404(client: TestClient) -> None:
    r = client.post(f"{V2}/projects/nope/runs/stream", json={})
    assert r.status_code == 404 and r.json()["error"]["code"] == "project_not_found"


def test_cancel_active_run(client: TestClient, project: str) -> None:
    from blockcode.storage import projects

    projects.write_files(project, [("loop.py", "i = 0\nwhile True:\n    i += 1\n")], source="code", message="loop")
    prep = runs.prepare_project_run(project, entry="loop.py", limits={"timeout_s": 30, "max_steps": 5_000_000})
    run_id = "run_cancel_test"
    holder: dict[str, RunResult] = {}
    t = threading.Thread(target=lambda: holder.setdefault("r", runs.execute_prepared(prep, run_id=run_id)))
    t.start()
    deadline = time.monotonic() + 20
    while not runs.is_active(run_id) and time.monotonic() < deadline:
        time.sleep(0.02)
    time.sleep(0.3)
    resp = client.post(f"{V2}/runs/{run_id}/cancel")
    assert resp.json() == {"cancelled": True}
    t.join(20)
    assert holder["r"].status == "cancelled"
    assert client.post(f"{V2}/runs/{run_id}/cancel").json() == {"cancelled": False}
    saved = client.get(f"{V2}/projects/{project}/runs/{run_id}").json()
    assert saved["status"] == "cancelled"


def test_merge_limits_from_settings() -> None:
    lim = runs.merge_limits({"timeout_s": 2, "max_steps": 10, "entry": "main.py"}, runs.LimitsPatch(max_steps=50))
    assert lim.timeout_s == 2 and lim.max_steps == 50
    capped = runs.merge_limits({"memory_mb": 100_000})
    assert capped.memory_mb == runs.MAX_LIMITS.memory_mb
