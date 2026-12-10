"""Маршруты Block Studio: /blocks/* и /projects/{pid}/blocks/{check,import,history}."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi.testclient import TestClient

from blockcode.storage import projects, templates

V2 = "/api/v2"
EVAL = "calculator/evaluator.py"
EVALUATOR_1431 = "".join(ln for i, ln in enumerate(templates.CALC_EVALUATOR.splitlines(keepends=True), 1)
                         if i not in (13, 14))


def put_file(client: TestClient, pid: str, path: str, content: str) -> None:
    r = client.put(f"{V2}/projects/{pid}/files/content", json={"path": path, "content": content})
    assert r.status_code == 200, r.text


def test_from_python_and_to_python_roundtrip(client: TestClient) -> None:
    code = "def add(a, b):\n    return a + b\n\n\nprint(add(1, 2))\n"
    r = client.post(f"{V2}/blocks/from-python", json={"code": code, "path": "main.py"})
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"workspace", "source_map", "unsupported", "coverage"}
    assert body["coverage"] == {"supported_statements": 3, "total_statements": 3, "ratio": 1.0}
    assert body["source_map"][-1].keys() >= {"block_id", "line", "end_line"}
    r2 = client.post(f"{V2}/blocks/to-python", json={"workspace": body["workspace"]})
    assert r2.status_code == 200
    assert r2.json()["code"] == code
    assert r2.json()["warnings"] == []


def test_from_python_reports_unsupported_and_upg_ids(client: TestClient) -> None:
    code = "LIMIT = 3\nsquares = [x for x in range(LIMIT)]\n"
    body = client.post(f"{V2}/blocks/from-python", json={"code": code, "path": "m.py", "project_id": "demo"}).json()
    assert body["unsupported"] == [{"line": 2, "end_line": 2, "construct": "listcomp",
                                    "message": body["unsupported"][0]["message"]}]
    upg = [e["upg_id"] for e in body["source_map"] if "upg_id" in e]
    assert upg == ["variable:demo:m::LIMIT", "variable:demo:m::squares"]


def test_from_python_validates_path(client: TestClient) -> None:
    r = client.post(f"{V2}/blocks/from-python", json={"code": "x = 1", "path": "../evil.py"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_path"


def test_supported_and_vocabulary(client: TestClient) -> None:
    sup = client.get(f"{V2}/blocks/supported").json()
    assert sup["block_types"] >= 55 and len(sup["constructs"]) >= 25
    assert {"construct", "example", "block", "status"} <= set(sup["constructs"][0])
    assert {"bc_ai_prompt", "bc_api_request"} <= set(sup["not_executable_block_types"])
    voc = client.get(f"{V2}/blocks/vocabulary").json()
    assert voc["version"] == "bc-blocks/1" and "AI" in voc["categories"]
    assert any(b["type"] == "bc_raw_python" and b["read_only"] for b in voc["blocks"])


def test_import_saves_block_state_and_contributes_to_upg(client: TestClient,
                                                         make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project("calc_engine")["id"]
    r = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["previous_workspace_version"] == 0
    state = body["block_state"]
    assert state["workspace_version"] == 1 and state["last_source"] == "code"
    assert state["code_version"] == projects.read_file(pid, EVAL)[1]
    assert state["generated_hash"].startswith("sha256:")
    assert any(e["block_id"] == "b-11-8-0" and e["line"] == 11 for e in state["source_map"])
    assert body["upg"] == {"block_nodes": 13, "maps_to_edges": 13, "dropped_edges": 0}
    graph = client.get(f"{V2}/projects/{pid}/graph").json()["graph"]
    block_nodes = [n for n in graph["nodes"] if n["kind"] == "Block"]
    assert len(block_nodes) == 13 and all(n["origin"] == "blocks" for n in block_nodes)
    left = next(n for n in block_nodes if n["attrs"]["block_id"] == "b-11-8-0")
    edge = next(e for e in graph["edges"] if e["source"] == left["id"])
    assert edge["kind"] == "MAPS_TO" and edge["target"].endswith("Evaluator.evaluate")
    # GET /blocks (контракт хранилища) возвращает то же состояние
    assert client.get(f"{V2}/projects/{pid}/blocks", params={"path": EVAL}).json() == state


def test_reimport_keeps_history_and_other_files_blocks(client: TestClient,
                                                       make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project("calc_engine")["id"]
    client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": "calculator/ops.py"})
    first = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL}).json()
    put_file(client, pid, EVAL, templates.CALC_EVALUATOR + "\nVERSION = 2\n")
    second = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL},
                         json={"workspace_version": 1}).json()
    assert second["previous_workspace_version"] == 1
    assert second["block_state"]["workspace_version"] == 2
    history = client.get(f"{V2}/projects/{pid}/blocks/history", params={"path": EVAL}).json()
    assert len(history) == 1 and history[0]["workspace_version"] == 1
    assert history[0]["workspace"] == first["block_state"]["workspace"]
    graph = client.get(f"{V2}/projects/{pid}/graph").json()["graph"]
    files = {n["file"] for n in graph["nodes"] if n["kind"] == "Block"}
    assert files == {"calculator/ops.py", EVAL}


def test_import_conflict_and_validation(client: TestClient, make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project("calc_engine")["id"]
    client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL})
    r = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL}, json={"workspace_version": 0})
    assert r.status_code == 409 and r.json()["error"]["code"] == "workspace_conflict"
    assert r.json()["error"]["details"] == {"current_workspace_version": 1}
    r = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": "pyproject.toml"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "not_python"
    r = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": "missing.py"})
    assert r.status_code == 404
    r = client.post(f"{V2}/projects/nope/blocks/check", params={"path": EVAL})
    assert r.status_code == 404


def test_check_detects_manual_edit_via_history_bc_tc_010(client: TestClient,
                                                        make_project: Callable[..., dict[str, Any]]) -> None:
    """Сюжет демо: блоки импортированы на версии 14:31, затем строки 13–14 добавлены в Code Studio."""
    pid = make_project("calc_engine")["id"]
    put_file(client, pid, EVAL, EVALUATOR_1431)
    client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL})
    assert client.post(f"{V2}/projects/{pid}/blocks/check", params={"path": EVAL}).json()["state"] == "in_sync"
    put_file(client, pid, EVAL, templates.CALC_EVALUATOR)
    res = client.post(f"{V2}/projects/{pid}/blocks/check", params={"path": EVAL}).json()
    assert res["state"] == "code_edited"
    assert res["manual_edit_lines"] == [13, 14]
    assert res["details"]["base"] == "history" and res["workspace_version"] == 1


def test_check_conflict_after_blocks_saved_bc_tc_011(client: TestClient,
                                                    make_project: Callable[..., dict[str, Any]]) -> None:
    pid = make_project("calc_engine")["id"]
    state = client.post(f"{V2}/projects/{pid}/blocks/import", params={"path": EVAL}).json()["block_state"]
    # Block Studio сохраняет изменённое рабочее пространство (код ещё не перегенерирован)
    workspace = state["workspace"]
    workspace["blocks"]["blocks"][0]["fields"]["TEXT"] = "Вычисление дерева (изменено в блоках)."
    saved = client.put(f"{V2}/projects/{pid}/blocks", params={"path": EVAL},
                       json={**state, "workspace": workspace, "last_source": "blocks"})
    assert saved.status_code == 200
    res = client.post(f"{V2}/projects/{pid}/blocks/check", params={"path": EVAL}).json()
    assert res["state"] == "blocks_edited"
    put_file(client, pid, EVAL, templates.CALC_EVALUATOR.replace("return result", "return result  # ручная правка"))
    res = client.post(f"{V2}/projects/{pid}/blocks/check", params={"path": EVAL}).json()
    assert res["state"] == "conflict" and res["manual_edit_lines"] == [16]
