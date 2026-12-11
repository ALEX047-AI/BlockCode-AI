"""Хранилище проектов: шаблоны, версии, история, ревизии, изоляция, валидация путей."""

from __future__ import annotations

import pytest

from blockcode.core.analyzer import analyze_project
from blockcode.core.upg import EdgeKind, NodeKind, Origin, UPGEdge, UPGGraph, UPGNode, file_version
from blockcode.errors import Conflict, NotFound, ValidationFailed
from blockcode.storage import projects as store
from blockcode.storage.templates import TEMPLATES, list_templates

CALC_FILES = ["README.md", "calculator/__init__.py", "calculator/errors.py", "calculator/evaluator.py", "calculator/ops.py",
              "calculator/parser.py", "calculator/tokenizer.py", "main.py", "pyproject.toml",
              "tests/test_evaluator.py"]


def test_templates_list_has_all_contract_ids():
    ids = {t["id"] for t in list_templates()}
    assert ids == {"empty_python", "python_calculator", "algorithm", "multi_file", "architecture", "ai_agent",
                   "agent_workflow", "web_app", "api_service", "database_app", "calc_engine"}
    demo = [t["id"] for t in list_templates() if t["demo"]]
    assert len(demo) == 10 and "empty_python" not in demo


@pytest.mark.parametrize("tid", ["empty_python", "python_calculator", "algorithm", "multi_file", "architecture",
                                 "ai_agent", "agent_workflow", "database_app", "calc_engine"])
def test_runnable_templates_respect_interpreter_restrictions(tid):
    import ast

    for path, src in TEMPLATES[tid]["files"].items():
        if not path.endswith(".py"):
            continue
        tree = ast.parse(src)
        for node in ast.walk(tree):
            assert not isinstance(node, ast.With | ast.AsyncWith | ast.AsyncFunctionDef | ast.AsyncFor), path
            if isinstance(node, ast.FunctionDef | ast.ClassDef):
                assert not node.decorator_list, path
            if isinstance(node, ast.Import):
                assert all(a.name in ("math", "statistics", "random") for a in node.names), path
            if isinstance(node, ast.ImportFrom):
                top = (node.module or "").split(".")[0]
                assert top in ("math", "statistics", "random") or any(
                    p.startswith(top + "/") or p == top + ".py" for p in TEMPLATES[tid]["files"]), path


def test_calc_engine_matches_demo_data(make_project):
    pr = make_project("calc_engine", name="Python Calculator")
    assert pr["id"] == "calc_engine" and pr["demo"] is True
    assert sorted(f["path"] for f in pr["files"]) == CALC_FILES
    files = store.read_all_files(pr["id"])
    ev = files["calculator/evaluator.py"].splitlines()
    assert ev[6].startswith("class Evaluator")
    assert ev[10].strip().startswith("left =")
    ops = files["calculator/ops.py"].splitlines()
    assert ops[8].strip() == "return a / b"
    res = analyze_project({p: c for p, c in files.items() if p.endswith(".py") and not p.startswith("tests/")},
                          "calc_engine")
    nodes = res.graph.nodes
    classes = [n for n in nodes if n.kind == NodeKind.CLASS and not n.attrs.get("external")]
    funcs = [n for n in nodes if n.kind in (NodeKind.FUNCTION, NodeKind.METHOD)]
    assert len(classes) == 4 and len(funcs) == 11
    assert res.metrics["files"] == 7
    evaluate = next(n for n in nodes if n.qualname == "calculator.evaluator.Evaluator.evaluate")
    assert (evaluate.range.line, evaluate.range.end_line) == (8, 16)
    apply_op = next(n for n in nodes if n.qualname == "calculator.ops.apply_op")
    assert (apply_op.range.line, apply_op.range.end_line) == (3, 10)
    assert not [d for d in res.diagnostics if d.severity == "error"]


def test_calc_engine_runs_with_zero_division_at_ops_line_9(make_project, tmp_path):
    import subprocess
    import sys

    files = store.read_all_files(make_project("calc_engine")["id"])
    for path, content in files.items():
        target = tmp_path / "src" / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    run = subprocess.run([sys.executable, "main.py"], cwd=tmp_path / "src", capture_output=True, text=True,
                         timeout=30)
    assert run.returncode == 1
    assert "2 ^ 10 = 1024.0" in run.stdout
    assert "ZeroDivisionError" in run.stderr and 'ops.py", line 9' in run.stderr


def test_create_sets_revision_settings_and_graph(make_project):
    pr = make_project("multi_file", name="Склад")
    assert pr["revision"] == 1 and pr["file_count"] == 6  # 5 модулей + README.md
    assert pr["settings"]["execution"]["entry"] == "main.py"
    assert pr["settings"]["autosave"] == {"enabled": True, "interval_ms": 1500}
    assert pr["settings"]["generation"] == {"indent": 4, "debounce_ms": 300}
    graph = store.get_graph(pr["id"])
    assert graph is not None and "inventory/models.py" in graph.file_versions


def test_slug_transliteration_and_uniqueness(make_project):
    a = make_project(name="Мой проект")
    b = make_project(name="Мой проект")
    assert a["id"] == "moy-proekt" and b["id"] == "moy-proekt-2"


def test_write_files_atomic_with_base_versions(make_project):
    pid = make_project()["id"]
    content, ver = store.read_file(pid, "main.py")
    rev = store.write_files(pid, [("main.py", "print(1)\n"), ("lib.py", "X = 1\n")], source="code", message="m",
                            base_versions={"main.py": ver, "lib.py": None})
    assert rev == 2 and store.current_revision(pid) == 2
    with pytest.raises(Conflict) as exc:
        store.write_files(pid, [("main.py", "print(2)\n"), ("other.py", "Y = 2\n")], source="code", message="m",
                          base_versions={"main.py": ver})
    assert exc.value.code == "revision_conflict"
    assert exc.value.details["current_version"] == file_version("print(1)\n")
    # ничего не записано — ни main.py, ни other.py
    assert store.read_all_files(pid) == {"main.py": "print(1)\n", "lib.py": "X = 1\n"}
    assert store.current_revision(pid) == 2


def test_unchanged_write_does_not_bump_revision(make_project):
    pid = make_project()["id"]
    content, _ = store.read_file(pid, "main.py")
    assert store.write_files(pid, [("main.py", content)], source="code", message="m") == 1


@pytest.mark.parametrize("bad", ["../x.py", "/etc/passwd", "a\\b.py", "a/../b.py", "a//b.py", "x\x00.py",
                                 "C:/x.py", "a" * 241, "", "./a.py", "dir/"])
def test_invalid_paths_rejected(make_project, bad):
    pid = make_project()["id"]
    with pytest.raises(ValidationFailed) as exc:
        store.write_files(pid, [(bad, "x")], source="code", message="m")
    assert exc.value.code == "invalid_path"


def test_file_size_limit(make_project):
    pid = make_project()["id"]
    with pytest.raises(ValidationFailed) as exc:
        store.write_files(pid, [("big.txt", "x" * (2 * 1024 * 1024 + 1))], source="code", message="m")
    assert exc.value.code == "file_too_large"


def test_project_isolation(make_project):
    a = make_project(name="A")["id"]
    b = make_project(name="B")["id"]
    store.write_files(a, [("secret_a.py", "A = 1\n")], source="code", message="m")
    with pytest.raises(NotFound):
        store.read_file(b, "secret_a.py")
    assert "secret_a.py" not in store.read_all_files(b)
    snap = store.file_history(a, "secret_a.py")[0]
    with pytest.raises(NotFound):
        store.get_snapshot(b, snap["id"])
    with pytest.raises(NotFound):
        store.get_project("../" + a)


def test_history_and_restore_as_new_revision(make_project):
    pid = make_project()["id"]
    original, _ = store.read_file(pid, "main.py")
    store.write_files(pid, [("main.py", "print('v2')\n")], source="code", message="v2")
    store.write_files(pid, [("extra.py", "E = 1\n")], source="code", message="extra")
    hist = store.file_history(pid, "main.py")
    assert [h["revision"] for h in hist] == [2, 1]
    assert store.get_snapshot(pid, hist[1]["id"])["content"] == original
    project = store.restore_revision(pid, 1)
    assert project["revision"] == 4
    assert store.read_all_files(pid) == {"main.py": original}
    revs = store.list_revisions(pid)
    assert revs[0]["source"] == "restore" and set(revs[0]["files"]) == {"main.py", "extra.py"}
    with pytest.raises(ValidationFailed):
        store.restore_revision(pid, 99)


def test_rename_keeps_blocks_and_ai_lines(make_project):
    pid = make_project()["id"]
    store.put_block_state(pid, "main.py", {"workspace": {"blocks": []}, "workspace_version": 0})
    meta = store.rename_file(pid, "main.py", "app.py")
    assert meta["path"] == "app.py"
    assert store.get_block_state(pid, "app.py")["workspace"] == {"blocks": []}
    with pytest.raises(NotFound):
        store.read_file(pid, "main.py")
    store.write_files(pid, [("b.py", "")], source="code", message="m")
    with pytest.raises(Conflict):
        store.rename_file(pid, "app.py", "b.py")


def test_block_state_optimistic_version(make_project):
    pid = make_project()["id"]
    empty = store.get_block_state(pid, "main.py")
    assert empty["workspace"] is None and empty["workspace_version"] == 0
    s1 = store.put_block_state(pid, "main.py", {"workspace": {"a": 1}, "workspace_version": 0,
                                                "source_map": [{"block_id": "b1", "line": 1, "end_line": 1}],
                                                "last_source": "blocks"})
    assert s1["workspace_version"] == 1 and s1["source_map"][0]["block_id"] == "b1"
    with pytest.raises(Conflict) as exc:
        store.put_block_state(pid, "main.py", {"workspace": {"a": 2}, "workspace_version": 0})
    assert exc.value.details["current_workspace_version"] == 1


def test_graph_contributions_preserved_across_static_analysis(make_project):
    pid = make_project("calc_engine")["id"]
    graph = store.get_graph(pid)
    target = next(n for n in graph.nodes if n.qualname == "calculator.ops.apply_op")
    block = UPGNode(id=f"block:{pid}:b1", kind=NodeKind.BLOCK, name="b1", project_id=pid, origin=Origin.BLOCKS)
    contribution = UPGGraph(project_id=pid, nodes=[block], edges=[UPGEdge(
        id="e:maps:b1", kind=EdgeKind.MAPS_TO, source=block.id, target=target.id, origin=Origin.BLOCKS)])
    store.merge_graph_contribution(pid, contribution, Origin.BLOCKS)
    store.analyze_and_store(pid)
    graph = store.get_graph(pid)
    assert any(n.id == block.id for n in graph.nodes)
    assert any(e.id == "e:maps:b1" for e in graph.edges)
    with pytest.raises(ValidationFailed):
        store.merge_graph_contribution(pid, UPGGraph(project_id="other"), Origin.BLOCKS)


def test_integrity_detects_tampering(make_project):
    from blockcode.storage.db import transaction

    pid = make_project("algorithm")["id"]
    assert store.integrity(pid)["ok"] is True
    with transaction() as conn:
        conn.execute("UPDATE project_files SET content='tampered' WHERE project_id=? AND path='main.py'", (pid,))
    report = store.integrity(pid)
    assert report["ok"] is False
    assert {p["code"] for p in report["problems"]} >= {"version_mismatch", "size_mismatch"}


def test_ai_lines_remap_on_edit():
    old = "a\nb\nc\n"
    new = "x\na\nb\nc\n"
    assert store.remap_lines(old, new, {2, 3}) == {3, 4}
    assert store.remap_lines(old, "a\nB\nc\n", {2}) == set()
    assert store.lines_to_ranges({1, 2, 3, 7}) == [[1, 3], [7, 7]]


def test_glob_matching():
    assert store.path_matches("main.py", ["**/*.py"], [])
    assert store.path_matches("a/b/c.py", ["**/*.py"], [])
    assert not store.path_matches("tests/t.py", ["**/*.py"], ["tests/**"])
