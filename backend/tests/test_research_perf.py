"""Генератор контрольных проектов и статистика набора замеров (OPE-005, docs/QA/PERFORMANCE.md)."""

from __future__ import annotations

import ast
from types import SimpleNamespace

from research import exp_ai_context, perf_projects, perf_suite


def test_generated_projects_are_deterministic_and_valid() -> None:
    a = perf_projects.generated_project(50)
    assert a == perf_projects.generated_project(50)  # тот же seed — побайтно те же тексты
    assert a != perf_projects.generated_project(50, seed=1)
    for path, text in a.items():
        ast.parse(text, filename=path)
    size = perf_projects.describe(a)
    assert 50 <= size["py_files"] <= 60 and 4_000 <= size["lines"] <= 6_500


def test_small_project_is_calc_engine_template() -> None:
    small = perf_projects.small_project()
    assert "main.py" in small and any(p.startswith("calculator/") for p in small)


def test_stats_median_and_p95() -> None:
    st = perf_suite.stats([float(x) for x in range(1, 21)])
    assert st["n"] == 20 and st["median"] == 10.5 and st["p95"] == 19.05
    assert st["min"] == 1.0 and st["max"] == 20.0 and len(st["samples"]) == 20
    assert perf_suite.stats([]) == {"n": 0, "unit": "ms"}
    assert perf_suite.stats([5.0])["p95"] == 5.0


def test_context_relevance_against_markup() -> None:
    case = {"files": {"main.py": "a\nb\nc\nd\n", "util.py": "x\ny\n"}, "relevant_lines": {"main.py": [2, 4]},
            "error_line": 4}
    item = SimpleNamespace
    sel = SimpleNamespace(items=[item(type="selection", ref="main.py:1-2")])
    r = exp_ai_context.relevance(case, sel, None)
    assert r["line_recall"] == 0.5 and r["line_precision"] == 0.5 and r["extra_files_sent"] == 0
    full = SimpleNamespace(items=[item(type="file", ref="main.py"), item(type="file", ref="util.py"),
                                  item(type="run", ref="run-1")])
    r = exp_ai_context.relevance(case, full, {"error": {"line": 4}})
    assert r["line_recall"] == 1.0 and r["code_lines_sent"] == 6 and r["extra_files_sent"] == 1
    assert r["run_sent"] and r["error_line_in_run"]
