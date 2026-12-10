"""Agent Studio: маршруты API §5 и вклад в UPG."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi.testclient import TestClient

from blockcode.workflows.demos import ensure_demo_workflows, structured_text_analysis

V2 = "/api/v2"


def test_node_types_endpoint(client: TestClient) -> None:
    data = client.get(f"{V2}/workflows/node-types").json()
    assert len(data) == 14
    tool = next(t for t in data if t["type"] == "Tool")
    assert tool["inputs"] == [{"name": "in", "type": "any"}] and "tool" in tool["config_schema"]["required"]


def test_crud_validate_run_history(client: TestClient, make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project()["id"]
    body = structured_text_analysis().model_dump(mode="json")
    r = client.post(f"{V2}/projects/{pid}/workflows", json=body)
    assert r.status_code == 200
    wid = r.json()["id"]
    assert client.post(f"{V2}/projects/{pid}/workflows", json=body).status_code == 409
    assert [w["id"] for w in client.get(f"{V2}/projects/{pid}/workflows").json()] == [wid]
    v = client.post(f"{V2}/projects/{pid}/workflows/{wid}/validate").json()
    assert v == {"ok": True, "issues": []}
    run = client.post(f"{V2}/projects/{pid}/workflows/{wid}/runs", json={"input": "Одно. Два. Три."}).json()
    assert run["status"] == "ok" and run["output"]["sentences"] == 3
    assert run["node_states"]["out"]["status"] == "ok"
    runs = client.get(f"{V2}/projects/{pid}/workflows/{wid}/runs").json()
    assert [x["id"] for x in runs] == [run["id"]]
    assert client.get(f"{V2}/workflow-runs/{run['id']}").json()["status"] == "ok"
    # PUT увеличивает версию
    body["description"] = "изменено"
    put = client.put(f"{V2}/projects/{pid}/workflows/{wid}", json=body).json()
    assert put["version"] == 2 and put["description"] == "изменено"
    assert client.delete(f"{V2}/projects/{pid}/workflows/{wid}").json() == {"deleted": True}
    assert client.get(f"{V2}/projects/{pid}/workflows/{wid}").status_code == 404


def test_invalid_workflow_cannot_run(client: TestClient, make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project()["id"]
    bad = {"id": "wf_bad", "name": "bad", "nodes": [{"id": "o", "type": "Output"}], "edges": []}
    client.post(f"{V2}/projects/{pid}/workflows", json=bad)
    v = client.post(f"{V2}/projects/{pid}/workflows/wf_bad/validate").json()
    assert v["ok"] is False and any(i["code"] == "trigger_count" for i in v["issues"])
    r = client.post(f"{V2}/projects/{pid}/workflows/wf_bad/runs", json={"input": 1})
    assert r.status_code == 422 and r.json()["error"]["code"] == "workflow_invalid"


def test_approve_and_cancel_routes(client: TestClient, make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project()["id"]
    wf = {"id": "wf_ap", "name": "ap", "nodes": [
        {"id": "t", "type": "Trigger"}, {"id": "h", "type": "Human Approval"}, {"id": "o", "type": "Output"}],
        "edges": [{"id": "e1", "source": "t", "target": "h"},
                  {"id": "e2", "source": "h", "source_port": "approved", "target": "o"}]}
    client.post(f"{V2}/projects/{pid}/workflows", json=wf)
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_ap/runs", json={"input": 42}).json()
    assert run["status"] == "awaiting_approval"
    done = client.post(f"{V2}/workflow-runs/{run['id']}/approve", json={"approved": True}).json()
    assert done["status"] == "ok" and done["output"] == 42
    assert client.post(f"{V2}/workflow-runs/{run['id']}/approve", json={"approved": True}).status_code == 409
    run2 = client.post(f"{V2}/projects/{pid}/workflows/wf_ap/runs", json={"input": 1}).json()
    assert client.post(f"{V2}/workflow-runs/{run2['id']}/cancel").json()["status"] == "cancelled"


def test_import_export_roundtrip(client: TestClient, make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project()["id"]
    ensure_demo_workflows(pid)
    exp = client.get(f"{V2}/projects/{pid}/workflows/calc_assistant/export")
    assert exp.status_code == 200 and "attachment" in exp.headers["content-disposition"]
    imported = client.post(f"{V2}/projects/{pid}/workflows/import", json=exp.json()).json()
    assert imported["id"] != "calc_assistant" and len(imported["nodes"]) == 14
    bad = client.post(f"{V2}/projects/{pid}/workflows/import", json={"nodes": "x"})
    assert bad.status_code == 422


def test_demo_workflows_and_upg_contribution(make_project: Callable[..., dict[str, Any]]) -> None:
    from blockcode.storage import projects

    pid = make_project()["id"]
    wfs = ensure_demo_workflows(pid)
    assert {w.name for w in wfs} >= {"Code Explanation Agent", "Structured Text Analysis", "Code Review Workflow",
                                     "Test Case Generator", "calc_assistant"}
    assert len(ensure_demo_workflows(pid)) == len(wfs)  # идемпотентно
    graph = projects.get_graph(pid)
    assert graph is not None
    kinds = {n.kind.value for n in graph.nodes if n.origin.value == "workflow"}
    assert {"Workflow", "Agent", "Tool"} <= kinds
    assert any(e.kind.value == "USES" and e.origin.value == "workflow" for e in graph.edges)


def test_unknown_project_404(client: TestClient) -> None:
    assert client.get(f"{V2}/projects/nope/workflows").status_code == 404
    assert client.get(f"{V2}/projects/BAD!/workflows").status_code == 422
