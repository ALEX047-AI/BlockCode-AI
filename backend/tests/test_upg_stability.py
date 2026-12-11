"""Architecture Map / UPG (OPE-005): стабильность id, отсутствие дублей и устаревших связей, виды связей."""

from __future__ import annotations

from collections import Counter

from blockcode.blocks.py2blocks import python_to_blocks
from blockcode.blocks.sync import contribute_blocks
from blockcode.core.upg import Confidence, EdgeKind, Origin, UPGEdge, UPGGraph, edge_id, validate_graph
from blockcode.execution import runs
from blockcode.storage import projects as store

UTIL = "def helper(x):\n    return x * 2\n\n\ndef unused():\n    return 0\n"
MAIN = "from util import helper\n\n\ndef main():\n    print(helper(21))\n\n\nmain()\n"


def _project(make_project) -> str:
    pid = make_project()["id"]
    store.write_files(pid, [("util.py", UTIL), ("main.py", MAIN)], source="code", message="m")
    store.analyze_and_store(pid)
    return pid


def _graph(pid: str) -> UPGGraph:
    g = store.get_graph(pid)
    assert g is not None
    return g


def _no_duplicates_or_dangling(g: UPGGraph) -> None:
    assert not [c for c, n in Counter(n.id for n in g.nodes).items() if n > 1]
    assert not [c for c, n in Counter(e.id for e in g.edges).items() if n > 1]
    errors = [i for i in validate_graph(g) if i.level == "error"]
    assert errors == [], errors


def test_ids_stable_between_reanalyses(make_project):
    pid = _project(make_project)
    g1 = _graph(pid)
    store.analyze_and_store(pid)
    store.analyze_and_store(pid)
    g2 = _graph(pid)
    assert {n.id for n in g1.nodes} == {n.id for n in g2.nodes}
    assert {e.id for e in g1.edges} == {e.id for e in g2.edges}
    _no_duplicates_or_dangling(g2)


def test_unrelated_edit_keeps_other_ids(make_project):
    pid = _project(make_project)
    before = {n.id for n in _graph(pid).nodes if n.file == "util.py"}
    store.write_files(pid, [("main.py", MAIN + "\n# комментарий\n")], source="code", message="m")
    store.analyze_and_store(pid)
    after = {n.id for n in _graph(pid).nodes if n.file == "util.py"}
    assert before == after


def test_delete_file_leaves_no_stale_entities(make_project):
    pid = _project(make_project)
    store.delete_file(pid, "util.py")
    store.analyze_and_store(pid)
    g = _graph(pid)
    assert not [n for n in g.nodes if n.file == "util.py"]
    assert "util.py" not in g.file_versions
    assert store.graph_stale(pid, g) == {}
    _no_duplicates_or_dangling(g)
    assert not [p for p in store.integrity(pid)["problems"] if p["code"].startswith("graph_")]


def test_rename_file_and_function(make_project):
    pid = _project(make_project)
    store.rename_file(pid, "util.py", "tools.py")
    store.write_files(pid, [("tools.py", UTIL.replace("def helper", "def doubler")),
                            ("main.py", MAIN.replace("from util import helper", "from tools import doubler")
                             .replace("helper(21)", "doubler(21)"))], source="code", message="m")
    store.analyze_and_store(pid)
    g = _graph(pid)
    names = {n.qualname for n in g.nodes}
    assert not [n for n in g.nodes if n.file == "util.py"]
    assert "tools.doubler" in names and "tools.helper" not in names and "util.helper" not in names
    calls = [e for e in g.edges if e.kind == EdgeKind.CALLS]
    assert any(e.target.endswith("tools::doubler") for e in calls)
    _no_duplicates_or_dangling(g)


def test_dynamic_edges_removed_when_function_renamed_or_changed(make_project):
    pid = _project(make_project)
    res = runs.execute_prepared(runs.prepare_project_run(pid), mode="recorded")
    assert res.status == "ok"
    dyn = [e for e in _graph(pid).edges if e.dynamic]
    assert dyn and all(e.origin == Origin.EXECUTION for e in dyn)
    assert all(e.attrs.get("file_versions") for e in dyn)
    # Изменение тела вызываемой функции: старые динамические связи больше не подтверждены этим кодом
    store.write_files(pid, [("util.py", UTIL.replace("x * 2", "x + x"))], source="code", message="m")
    store.analyze_and_store(pid)
    g = _graph(pid)
    stale = [e for e in g.edges if e.dynamic and any(
        e.attrs["file_versions"].get(p) not in (None, g.file_versions.get(p)) for p in e.attrs["file_versions"])]
    assert stale == []
    assert not [e for e in g.edges if e.dynamic and "util.py" in e.attrs.get("file_versions", {})]
    # Новый запуск восстанавливает динамические связи для актуальной версии
    runs.execute_prepared(runs.prepare_project_run(pid), mode="recorded")
    assert [e for e in _graph(pid).edges if e.dynamic and e.target.endswith("util::helper")]
    # Переименование функции: связи к старому узлу исчезают
    store.write_files(pid, [("util.py", UTIL.replace("def helper", "def helper2")),
                            ("main.py", MAIN.replace("helper", "helper2"))], source="code", message="m")
    store.analyze_and_store(pid)
    g = _graph(pid)
    assert not [e for e in g.edges if e.target.endswith("util::helper")]
    _no_duplicates_or_dangling(g)


def test_edge_kinds_confirmed_inferred_dynamic_ai(make_project):
    pid = _project(make_project)
    store.write_files(pid, [("models.py", "import json\n\n\nclass Base(json.JSONEncoder):\n    pass\n")],
                      source="code", message="m")
    store.analyze_and_store(pid)
    runs.execute_prepared(runs.prepare_project_run(pid), mode="recorded")
    g = _graph(pid)
    static_calls = [e for e in g.edges if e.kind == EdgeKind.CALLS and not e.dynamic]
    assert static_calls and all(e.confidence == Confidence.CONFIRMED and e.origin == Origin.STATIC_ANALYSIS
                                for e in static_calls)
    inferred = [e for e in g.edges if e.confidence == Confidence.INFERRED and not e.dynamic]
    assert inferred, "наследование от внешнего класса — выведенная связь"
    dynamic = [e for e in g.edges if e.dynamic]
    assert dynamic and all(e.origin == Origin.EXECUTION for e in dynamic)
    # Связь, предложенная AI: origin project, attrs.ai_inferred, confidence inferred — переживает повторный анализ
    src = next(n.id for n in g.nodes if n.qualname == "main.main")
    dst = next(n.id for n in g.nodes if n.qualname == "util.unused")
    ai = UPGEdge(id=edge_id(EdgeKind.DEPENDS_ON, src, dst), kind=EdgeKind.DEPENDS_ON, source=src, target=dst,
                 origin=Origin.PROJECT, confidence=Confidence.INFERRED, attrs={"ai_inferred": True})
    store.merge_graph_contribution(pid, UPGGraph(project_id=pid, edges=[ai]), Origin.PROJECT)
    store.analyze_and_store(pid)
    g = _graph(pid)
    kept = next(e for e in g.edges if e.id == ai.id)
    assert kept.attrs["ai_inferred"] is True and kept.confidence == Confidence.INFERRED
    # Подтверждение пользователем: confidence confirmed, источник AI сохраняется
    store.review_edge(pid, ai.id, "confirm")
    store.analyze_and_store(pid)
    kept = next(e for e in _graph(pid).edges if e.id == ai.id)
    assert kept.confidence == Confidence.CONFIRMED and kept.attrs["ai_inferred"] is True
    # Отклонённая статическая связь остаётся отклонённой после повторного анализа
    call = static_calls[0]
    store.review_edge(pid, call.id, "reject")
    store.analyze_and_store(pid)
    assert next(e for e in _graph(pid).edges if e.id == call.id).attrs["review"] == "rejected"


def _blocks(pid: str, path: str) -> None:
    code, _ = store.read_file(pid, path)
    res = python_to_blocks(code, path, pid, graph=store.get_graph(pid))
    contribute_blocks(pid, path, res.workspace, res.source_map, code)


def test_block_contributions_are_per_file(make_project):
    """Вклад блоков одного файла не стирает блоки другого файла; блоки удалённого файла исчезают."""
    pid = _project(make_project)
    _blocks(pid, "util.py")
    _blocks(pid, "main.py")
    g = _graph(pid)
    files = {n.file for n in g.nodes if n.origin == Origin.BLOCKS}
    assert files == {"util.py", "main.py"}
    _blocks(pid, "main.py")  # повторный вклад того же файла — без дублей
    _no_duplicates_or_dangling(_graph(pid))
    store.delete_file(pid, "util.py")
    store.analyze_and_store(pid)
    g = _graph(pid)
    assert {n.file for n in g.nodes if n.origin == Origin.BLOCKS} == {"main.py"}
    _no_duplicates_or_dangling(g)
