"""Эксперимент 4: ограничения статического анализа (что анализатор находит и не находит).

Набор ``datasets/static_limits/cNN_*`` — специально построенные примеры динамических конструкций: getattr,
динамический импорт, вызов через переменную и словарь, monkey patching, декораторы, полиморфизм через self,
методы экземпляров, super(), реэкспорт, функции высшего порядка, ``import *``, условный импорт, eval,
замыкания, затенение имён, функции в атрибутах.

Для каждого примера:
* ``expected`` (ручная разметка ``expected.json``) — рёбра CALLS, которые реально происходят;
* ``absent`` — рёбра, которых при исполнении нет (их наличие в графе — ложное срабатывание);
* статический граф — ``analyze_project``;
* динамическая трасса CPython (``research/calltrace.py``) — проверка разметки: каждое наблюдаемое ребро должно
  быть в ``expected`` (обратное не требуется: создание экземпляра без ``__init__`` и вызовы через обёртки
  декораторов кадров не порождают).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from blockcode.core.analyzer import analyze_project

from .common import DATASETS, RESEARCH, project_files, save_csv, save_json

TRIVIAL = {("main", "main.main")}


def static_calls(files: dict[str, str]) -> set[tuple[str, str]]:
    result = analyze_project(files, "research")
    nodes = {n.id: n for n in result.graph.nodes}
    return {(nodes[e.source].qualname, nodes[e.target].qualname)
            for e in result.graph.edges if e.kind.value == "CALLS"}


def dynamic_calls(files: dict[str, str], entry: str = "main.py") -> dict[str, Any]:
    """Рёбра вызовов, наблюдаемые при исполнении в CPython (отдельный процесс, временный каталог)."""
    with tempfile.TemporaryDirectory(prefix="bc-trace-") as tmp:
        for p, c in files.items():
            dest = Path(tmp) / p
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(c, encoding="utf-8")
        env = {"PYTHONHASHSEED": "0", "PATH": os.environ.get("PATH", ""), "PYTHONIOENCODING": "utf-8",
               "PYTHONDONTWRITEBYTECODE": "1"}
        cp = subprocess.run([sys.executable, "-E", "-s", "-B", str(RESEARCH / "calltrace.py"), tmp, entry],
                            capture_output=True, text=True, env=env, timeout=120)
        if cp.returncode != 0:
            return {"ok": False, "edges": set(), "stderr": cp.stderr[-500:]}
        data = json.loads(cp.stdout)
        return {"ok": True, "edges": {tuple(e) for e in data["edges"]}, "stdout": data["stdout"],
                "error": data.get("error")}


def run() -> dict[str, Any]:
    spec = json.loads((DATASETS / "static_limits" / "expected.json").read_text(encoding="utf-8"))
    rows = []
    totals = {"expected": 0, "found": 0, "absent": 0, "absent_reported": 0, "other_fp": 0,
              "dynamic_edges": 0, "dynamic_not_in_expected": 0}
    for case, info in spec["cases"].items():
        files = project_files(f"static/{case}")
        static = static_calls(files) - TRIVIAL
        dyn = dynamic_calls(files)
        dyn_edges = dyn["edges"] - TRIVIAL
        expected = {(a, b): note for a, b, note in info["expected"]}
        absent = {(a, b): note for a, b, note in info["absent"]}
        found = [k for k in expected if k in static]
        missed = [k for k in expected if k not in static]
        absent_reported = [k for k in absent if k in static]
        other = sorted(static - set(expected) - set(absent))
        rows.append({
            "case": case, "construct": info["construct"],
            "expected": len(expected), "found": len(found),
            "found_edges": [[*k, expected[k]] for k in found],
            "missed_edges": [[*k, expected[k]] for k in missed],
            "absent": len(absent), "absent_reported": [[*k, absent[k]] for k in absent_reported],
            "other_static_edges": [list(k) for k in other],
            "dynamic_ok": dyn["ok"], "dynamic_edges": len(dyn_edges),
            "dynamic_not_in_expected": [list(k) for k in sorted(dyn_edges - set(expected))],
            "expected_not_observed_dynamically": [list(k) for k in expected if k not in dyn_edges],
        })
        totals["expected"] += len(expected)
        totals["found"] += len(found)
        totals["absent"] += len(absent)
        totals["absent_reported"] += len(absent_reported)
        totals["other_fp"] += len(other)
        totals["dynamic_edges"] += len(dyn_edges)
        totals["dynamic_not_in_expected"] += len(dyn_edges - set(expected))
    totals["recall"] = round(totals["found"] / totals["expected"], 4) if totals["expected"] else None
    data = {"experiment": "4. Ограничения статического анализа", "cases": len(rows), "totals": totals,
            "rows": rows}
    save_json("exp4_static_limits.json", data)
    save_csv("exp4_static_limits.csv", [{
        "case": r["case"], "construct": r["construct"], "expected": r["expected"], "found": r["found"],
        "missed": "; ".join(f"{a}→{b}" for a, b, _ in r["missed_edges"]),
        "false_positive_absent": "; ".join(f"{a}→{b}" for a, b, _ in r["absent_reported"]),
        "other_static_edges": "; ".join(f"{a}→{b}" for a, b in r["other_static_edges"]),
        "dynamic_not_in_expected": "; ".join(f"{a}→{b}" for a, b in r["dynamic_not_in_expected"]),
    } for r in rows])
    return {"cases": len(rows), "totals": totals}


if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False, indent=2))
