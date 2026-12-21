"""Работоспособность исследовательских скриптов (backend/research) на малых входах.

Тесты не пишут в docs/RESEARCH/results: вызываются функции нижнего уровня экспериментов.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from blockcode.core.analyzer import analyze_project  # noqa: E402
from blockcode.core.interpreter import run_program  # noqa: E402
from research import ai_eval, exp_codegen, exp_graphs, exp_perf, exp_repro, exp_static_limits, exp_upg  # noqa: E402
from research.common import DATASETS, own_programs, prf, project_files, summarize  # noqa: E402


def test_summarize_and_prf() -> None:
    s = summarize([1.0, 2.0, 3.0, 4.0, 100.0])
    assert s["median"] == 3.0 and s["q1"] == 2.0 and s["q3"] == 4.0 and s["iqr"] == 2.0 and s["n"] == 5
    assert prf(3, 1, 0) == {"tp": 3, "fp": 1, "fn": 0, "precision": 0.75, "recall": 1.0, "f1": 0.8571}


def test_codegen_and_mapping_metrics_on_control_program() -> None:
    prog = own_programs()[0]
    code = prog.files["main.py"]
    conv = exp_codegen.convert(code, "main.py")
    m = exp_codegen.conversion_metrics(code, "main.py", conv)
    assert m["roundtrip_ast"] is True and m["statements"] > 0
    mm = exp_codegen.mapping_metrics(code, "main.py", conv)
    assert mm is not None and mm["precision"] == 1.0 and mm["recall"] == 1.0
    regen = {"main.py": conv["generated"].code}
    row = exp_codegen.execution_equivalence(prog, regen)
    assert row["equivalent"] and row["interp_equals_cpython_stdout"]


def test_graph_comparison_on_ground_truth() -> None:
    truth = json.loads((DATASETS / "graphs" / "calc_engine.json").read_text(encoding="utf-8"))
    files = project_files(truth["project"])
    res = exp_graphs.compare(truth, exp_graphs.predicted(files))
    assert all(v["recall"] == 1.0 and v["precision"] == 1.0 for v in res["entities"].values())
    assert res["edges"]["IMPORTS"]["f1"] == 1.0 and res["edges"]["CALLS"]["precision"] == 1.0
    # методы экземпляров с однозначным классом (parser = Parser(...); parser.parse_expr()) разрешаются (OPE-005)
    assert res["calls_recall_by_kind"]["instance"] == {"found": 2, "total": 2}
    val = exp_graphs.validate_truth(truth, files)
    assert val["ok"] and val["observed_not_in_truth"] == []


def test_static_limits_case_and_dynamic_trace() -> None:
    files = project_files("static/c04_dispatch_dict")
    static = exp_static_limits.static_calls(files)
    assert ("main.main", "main.dispatch") in static
    assert ("main.dispatch", "main.do_add") not in static
    dyn = exp_static_limits.dynamic_calls(files)
    assert dyn["ok"] and ("main.dispatch", "main.do_add") in dyn["edges"]


def test_upg_incremental_mechanism_matches_full_analysis() -> None:
    files = project_files("project/mm_library")
    path = "library/report.py"
    res = exp_upg.incremental(files, path, exp_upg.edit_append(files[path]))
    assert res["B_contribution"]["identical"] is True
    assert not any(k.startswith("dangling") for k in res["B_contribution"]["validate"])
    st = exp_upg.id_stability(files, path, exp_upg.edit_append)
    assert all(keep == total for keep, total in st["nodes"].values())


def test_repro_fingerprint_is_stable_without_timestamps() -> None:
    files = {"main.py": "import random\nprint(random.randint(1, 6))\nx = [1, 2]\n"}
    a = run_program(files, "main.py")
    b = run_program(files, "main.py")
    assert exp_repro.fingerprint(a) == exp_repro.fingerprint(b)


def test_synthetic_project_is_deterministic_and_analyzable() -> None:
    a, b = exp_perf.synthetic_project(30), exp_perf.synthetic_project(30)
    assert a == b and len([p for p in a if "mod" in p]) == 30
    res = analyze_project(a, "perf")
    assert not res.diagnostics and res.metrics["files"] == len(a)


def test_ai_eval_refuses_without_explicit_flag_and_profile(capsys) -> None:  # type: ignore[no-untyped-def]
    assert ai_eval.main([]) == 2
    assert ai_eval.main(["--allow-paid"]) == 2
    assert ai_eval.main(["--profile", "x"]) == 2
    assert "--allow-paid" in capsys.readouterr().err


def test_ai_eval_smoke_with_test_provider_has_no_network_and_scores() -> None:
    data = ai_eval.smoke_test(["name_typo", "key_error"], save=False)
    assert data["cases"] == 2 and data["errors"] == 0
    assert all(r["answer"].startswith("Эхо:") for r in data["rows"])
    assert data["quality_measured"] is False
