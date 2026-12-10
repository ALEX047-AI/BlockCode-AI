"""Корректность эталонных данных исследования (backend/research/datasets, docs/RESEARCH/DATASETS.md).

Эталоны проверяются независимо от анализатора и конвертера: по AST исходников, исполнением в CPython
и ограниченном интерпретаторе.
"""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from blockcode.core.interpreter import Limits, run_program  # noqa: E402
from research.ai_common import load_cases, score_answer  # noqa: E402
from research.common import (  # noqa: E402
    DATASETS,
    module_name_for_path,
    own_programs,
    own_projects,
    project_files,
)
from research.exp_codegen import run_cpython  # noqa: E402

GRAPH_TRUTH = sorted((DATASETS / "graphs").glob("*.json"))


def _ast_entities(files: dict[str, str]) -> dict[str, set[str]]:
    """Модули, классы, функции и методы верхнего уровня по AST (независимо от анализатора)."""
    out: dict[str, set[str]] = {"Module": set(), "Class": set(), "Function": set(), "Method": set()}
    for path, code in files.items():
        mod = module_name_for_path(path)
        out["Module"].add(mod)
        for st in ast.parse(code).body:
            if isinstance(st, ast.FunctionDef | ast.AsyncFunctionDef):
                out["Function"].add(f"{mod}.{st.name}")
            elif isinstance(st, ast.ClassDef):
                out["Class"].add(f"{mod}.{st.name}")
                out["Method"].update(f"{mod}.{st.name}.{m.name}" for m in st.body
                                     if isinstance(m, ast.FunctionDef | ast.AsyncFunctionDef))
    return out


def test_at_least_ten_graph_projects_with_required_templates() -> None:
    projects = {json.loads(p.read_text(encoding="utf-8"))["project"] for p in GRAPH_TRUTH}
    assert len(projects) >= 10
    assert {"template/calc_engine", "template/multi_file", "template/algorithm"} <= projects


@pytest.mark.parametrize("path", GRAPH_TRUTH, ids=lambda p: p.stem)
def test_graph_truth_consistent_with_sources(path: Path) -> None:
    truth = json.loads(path.read_text(encoding="utf-8"))
    files = project_files(truth["project"])
    entities = _ast_entities(files)
    for kind, names in truth["entities"].items():
        assert set(names) == entities[kind], (kind, set(names) ^ entities[kind])
    modules = entities["Module"]
    known = set().union(*entities.values())
    # DEPENDS_ON — внутренние цели IMPORTS без петель; концы рёбер — существующие сущности или ext:
    internal = {(a, b) for a, b in truth["edges"]["IMPORTS"] if not b.startswith("ext:") and a != b}
    assert {tuple(x) for x in truth["edges"]["DEPENDS_ON"]} == internal
    for kind, edges in truth["edges"].items():
        for e in edges:
            assert e[0] in known, (kind, e)
            assert e[1] in known or e[1].startswith("ext:"), (kind, e)
            if kind in ("IMPORTS", "DEPENDS_ON"):
                assert e[0] in modules
    kinds = {"direct", "module_attr", "self", "super", "instance", "polymorphic", "value", "reexport"}
    assert all(len(e) == 3 and e[2] in kinds for e in truth["edges"]["CALLS"])
    for cyc in truth["cycles"]:
        assert set(cyc) <= modules


def test_static_limit_cases_reference_existing_entities() -> None:
    spec = json.loads((DATASETS / "static_limits" / "expected.json").read_text(encoding="utf-8"))
    dirs = {p.name for p in (DATASETS / "static_limits").iterdir() if p.is_dir()}
    assert set(spec["cases"]) == dirs and len(dirs) >= 15
    for case, info in spec["cases"].items():
        entities = _ast_entities(project_files(f"static/{case}"))
        known = set().union(*entities.values())
        for a, b, _note in info["expected"] + info["absent"]:
            assert a in known and b in known, (case, a, b)


@pytest.mark.parametrize("prog", own_programs() + own_projects(), ids=lambda p: p.id)
def test_own_control_programs_run_identically_in_interpreter_and_cpython(prog) -> None:  # type: ignore[no-untyped-def]
    res = run_program(prog.files, "main.py", limits=Limits(timeout_s=30, max_steps=5_000_000))
    assert res.status == "ok", res.error
    assert res.stdout == run_cpython(prog.files, "main.py")["stdout"]


def test_own_control_set_size() -> None:
    assert len(own_programs()) >= 15
    assert len(own_projects()) >= 3


def test_ai_cases_programs_behave_as_declared_and_references_score_full() -> None:
    spec = load_cases()
    assert len(spec["cases"]) >= 10
    for case in spec["cases"]:
        res = run_program(case["files"], case["entry"], limits=Limits(timeout_s=5, max_steps=20_000))
        assert res.status == case["expected_status"], case["id"]
        if case["expected_error_type"]:
            assert res.error is not None and res.error.type == case["expected_error_type"], case["id"]
        assert score_answer(case["reference"], case["criteria"])["score"] == 1.0, case["id"]
        assert score_answer("", case["criteria"])["score"] == 0.0


def test_secrets_dataset_matches_expectations_file() -> None:
    from research.ai_common import ensure_ignored_secret_fixtures

    ensure_ignored_secret_fixtures()
    expected = json.loads((DATASETS / "ai_cases" / "secrets_expected.json").read_text(encoding="utf-8"))
    root = DATASETS / "ai_cases" / "secrets_project"
    present = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}
    assert present == set(expected["files"])
