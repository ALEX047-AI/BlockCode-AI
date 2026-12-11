"""API анализа и UPG (CONTRACT §2)."""

from __future__ import annotations

V2 = "/api/v2"


def _project(client, template="calc_engine"):
    return client.post(f"{V2}/projects", json={"name": "Демо", "template_id": template}).json()["id"]


def test_stateless_analyze(client):
    r = client.post(f"{V2}/analyze", json={"files": {"a.py": "def f():\n    return g()\n\ndef g():\n    return 1\n"}})
    assert r.status_code == 200
    body = r.json()
    names = {n["qualname"] for n in body["graph"]["nodes"]}
    assert {"a.f", "a.g"} <= names and body["metrics"]["files"] == 1
    assert any(e["kind"] == "CALLS" for e in body["graph"]["edges"])
    assert client.get(f"{V2}/projects").json() == []  # ничего не сохранено
    r = client.post(f"{V2}/analyze", json={"files": {"../x.py": "x = 1"}})
    assert r.status_code == 422


def test_project_analyze_saves_graph_and_stale_flow(client):
    pid = _project(client)
    r = client.post(f"{V2}/projects/{pid}/analyze")
    assert r.status_code == 200
    body = r.json()
    assert body["stale"] == {} and body["metrics"]["files"] == 7
    g = client.get(f"{V2}/projects/{pid}/graph").json()
    assert g["stale"] == {} and g["analyzed_revision"] == 1
    assert "tests/test_evaluator.py" not in g["graph"]["file_versions"]
    client.put(f"{V2}/projects/{pid}/files/content", json={"path": "calculator/ops.py", "content": "X = 1\n"})
    client.put(f"{V2}/projects/{pid}/files/content", json={"path": "calculator/extra.py", "content": "Y = 1\n"})
    client.delete(f"{V2}/projects/{pid}/files", params={"path": "calculator/tokenizer.py"})
    stale = client.get(f"{V2}/projects/{pid}/graph").json()["stale"]
    assert stale == {"calculator/ops.py": "modified", "calculator/extra.py": "not_analyzed",
                     "calculator/tokenizer.py": "deleted"}
    client.post(f"{V2}/projects/{pid}/analyze")
    g = client.get(f"{V2}/projects/{pid}/graph").json()
    assert g["stale"] == {} and g["analyzed_revision"] == 4
    assert not any(n["file"] == "calculator/tokenizer.py" for n in g["graph"]["nodes"])


def test_outline(client):
    pid = _project(client)
    r = client.get(f"{V2}/projects/{pid}/graph/outline", params={"path": "calculator/evaluator.py"})
    symbols = r.json()
    ev = next(s for s in symbols if s["name"] == "evaluate")
    assert ev["kind"] == "Method" and (ev["line"], ev["end_line"]) == (8, 16)
    # устаревший файл — символы по текущему содержимому
    client.put(f"{V2}/projects/{pid}/files/content",
               json={"path": "calculator/ops.py", "content": "\n\ndef apply_op(op, a, b):\n    return a\n"})
    sym = client.get(f"{V2}/projects/{pid}/graph/outline", params={"path": "calculator/ops.py"}).json()
    assert [s["line"] for s in sym if s["name"] == "apply_op"] == [3]
    assert client.get(f"{V2}/projects/{pid}/graph/outline", params={"path": "nope.py"}).status_code == 404


def test_edge_review_confirm_and_reject(client):
    pid = _project(client)
    edges = client.get(f"{V2}/projects/{pid}/graph").json()["graph"]["edges"]
    inferred = next(e for e in edges if e["confidence"] == "inferred")
    calls = next(e for e in edges if e["kind"] == "CALLS")
    r = client.post(f"{V2}/projects/{pid}/graph/edges/{inferred['id']}/review", json={"decision": "confirm"})
    assert r.status_code == 200
    assert r.json()["confidence"] == "confirmed" and r.json()["attrs"]["review"] == "confirmed"
    r = client.post(f"{V2}/projects/{pid}/graph/edges/{calls['id']}/review", json={"decision": "reject"})
    assert r.json()["attrs"]["review"] == "rejected"
    # решения ревью переживают повторный анализ
    client.post(f"{V2}/projects/{pid}/analyze")
    edges = {e["id"]: e for e in client.get(f"{V2}/projects/{pid}/graph").json()["graph"]["edges"]}
    assert edges[inferred["id"]]["confidence"] == "confirmed"
    assert edges[calls["id"]]["attrs"]["review"] == "rejected"
    r = client.post(f"{V2}/projects/{pid}/graph/edges/e:none/review", json={"decision": "confirm"})
    assert r.status_code == 404
    r = client.post(f"{V2}/projects/{pid}/graph/edges/{calls['id']}/review", json={"decision": "maybe"})
    assert r.status_code == 422


def test_graph_export(client):
    pid = _project(client, "api_service")
    r = client.get(f"{V2}/projects/{pid}/graph/export")
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    graph = r.json()["graph"]
    kinds = {n["kind"] for n in graph["nodes"]}
    assert {"APIEndpoint", "DataModel"} <= kinds


def test_graph_isolation(client):
    a = _project(client)
    b = _project(client, "empty_python")
    edge = client.get(f"{V2}/projects/{a}/graph").json()["graph"]["edges"][0]
    r = client.post(f"{V2}/projects/{b}/graph/edges/{edge['id']}/review", json={"decision": "reject"})
    assert r.status_code == 404


def test_get_graph_raw_json_matches_model_and_migrates_legacy(client):
    """GET graph отдаёт сохранённый JSON без моделей (OPE-005): тело совпадает с сериализацией модели."""
    import json as _json

    from blockcode.storage import projects as store
    from blockcode.storage.db import transaction

    pid = _project(client)
    empty = client.get(f"{V2}/projects/{pid}/graph")
    assert empty.headers["content-type"].startswith("application/json")
    client.post(f"{V2}/projects/{pid}/analyze")
    body = client.get(f"{V2}/projects/{pid}/graph").json()
    graph, analyzed = store.get_graph_state(pid)
    assert body["graph"] == graph.model_dump(mode="json")
    assert body["stale"] == store.graph_stale(pid, graph) and body["analyzed_revision"] == analyzed
    # граф прежней схемы (upg/0.1) проходит migrate_graph
    legacy = {"project_id": pid, "nodes": [{"id": "n1", "type": "module", "label": "m"}], "edges": []}
    with transaction() as conn:
        conn.execute("UPDATE project_graphs SET graph=? WHERE project_id=?", (_json.dumps(legacy), pid))
    migrated = client.get(f"{V2}/projects/{pid}/graph").json()
    assert migrated["graph"]["schema_version"] == "upg/1.1"
    assert [n["id"] for n in migrated["graph"]["nodes"]] == ["n1"]
    assert set(migrated["stale"].values()) == {"not_analyzed"}


def test_repeated_analysis_of_unchanged_project_reuses_result(client, monkeypatch):
    """Повторный POST analyze без изменений файлов не повторяет разбор (OPE-005); правка — повторяет."""
    from blockcode.core import analyzer
    from blockcode.storage import projects as store

    store.clear_analysis_cache()
    calls = []
    real = analyzer.analyze_project

    def counting(files, project_id="default"):
        calls.append(project_id)
        return real(files, project_id)

    monkeypatch.setattr(analyzer, "analyze_project", counting)
    pid = _project(client)
    first = client.post(f"{V2}/projects/{pid}/analyze").json()
    second = client.post(f"{V2}/projects/{pid}/analyze").json()
    assert len(calls) == 1
    assert first["graph"]["nodes"] == second["graph"]["nodes"] and first["diagnostics"] == second["diagnostics"]
    client.put(f"{V2}/projects/{pid}/files/content", json={"path": "extra.py", "content": "def z():\n    return 1\n"})
    third = client.post(f"{V2}/projects/{pid}/analyze").json()
    assert len(calls) == 2 and "extra.z" in {n["qualname"] for n in third["graph"]["nodes"]}
    assert client.get(f"{V2}/projects/{pid}/graph").json()["stale"] == {}
