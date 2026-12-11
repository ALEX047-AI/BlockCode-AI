"""Эксперимент 3: корректность архитектурных графов анализатора против ручной разметки.

Эталон — ``datasets/graphs/*.json`` (разметка вручную по исходному коду, см. docs/RESEARCH/DATASETS.md):
сущности Module/Class/Function/Method (квалифицированные имена) и связи IMPORTS, DEPENDS_ON, INHERITS, CALLS
(для CALLS — вид вызова: direct, module_attr, self, super, instance, polymorphic, value, reexport), циклы модулей.

Предсказание — граф ``analyze_project``. Связи сравниваются как множества уникальных пар (источник, цель)
по квалифицированным именам; внешние пакеты и классы — с префиксом ``ext:``. Для каждого типа сущностей
и связей — precision/recall/F1; для CALLS дополнительно recall по видам вызова; все расхождения перечислены.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

from blockcode.core.analyzer import analyze_project

from .common import DATASETS, prf, project_files, save_csv, save_json

ENTITY_KINDS = ("Module", "Class", "Function", "Method")
EDGE_KINDS = ("IMPORTS", "DEPENDS_ON", "INHERITS", "CALLS")

# Причина пропуска эталонной связи CALLS по виду вызова (проверяется вручную в отчёте)
MISS_REASON = {  # после OPE-005: instance — только там, где класс получателя не выводится однозначно
    "instance": "вызов метода экземпляра obj.m(): класс obj не выводится (результат функции, элемент коллекции, параметр)",
    "value": "вызов через значение (словарь, параметр, атрибут-функция)",
    "polymorphic": "динамическая диспетчеризация: self.m() вызывает переопределение в наследнике",
    "reexport": "имя реэкспортировано из __init__ пакета (pkg.Name), реэкспорт не отслеживается",
}


def load_truth() -> list[dict[str, Any]]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted((DATASETS / "graphs").glob("*.json"))]


def predicted(files: dict[str, str], project_id: str = "research") -> dict[str, Any]:
    result = analyze_project(files, project_id)
    nodes = {n.id: n for n in result.graph.nodes}

    def name(nid: str) -> str:
        n = nodes[nid]
        return ("ext:" if n.attrs.get("external") else "") + (n.qualname or n.name)

    entities: dict[str, set[str]] = {k: set() for k in ENTITY_KINDS}
    for n in result.graph.nodes:
        if n.kind.value in entities and not n.attrs.get("external"):
            entities[n.kind.value].add(n.qualname)
    edges: dict[str, set[tuple[str, str]]] = {k: set() for k in EDGE_KINDS}
    for e in result.graph.edges:
        if e.kind.value in edges:
            edges[e.kind.value].add((name(e.source), name(e.target)))
    return {"entities": entities, "edges": edges, "cycles": [sorted(c) for c in result.cycles],
            "unresolved_calls": len(result.unresolved_calls)}


def compare(truth: dict[str, Any], pred: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"project": truth["project"], "entities": {}, "edges": {}, "discrepancies": []}
    for kind in ENTITY_KINDS:
        t = set(truth["entities"][kind])
        p = pred["entities"][kind]
        out["entities"][kind] = prf(len(t & p), len(p - t), len(t - p))
        out["discrepancies"] += [{"type": kind, "kind": "FN", "item": x} for x in sorted(t - p)]
        out["discrepancies"] += [{"type": kind, "kind": "FP", "item": x} for x in sorted(p - t)]
    call_kind: dict[tuple[str, str], str] = {}
    for kind in EDGE_KINDS:
        t_list = truth["edges"][kind]
        t = {(x[0], x[1]) for x in t_list}
        if kind == "CALLS":
            call_kind = {(x[0], x[1]): x[2] for x in t_list}
        p = pred["edges"][kind]
        out["edges"][kind] = prf(len(t & p), len(p - t), len(t - p))
        for x in sorted(t - p):
            d = {"type": kind, "kind": "FN", "item": list(x)}
            if kind == "CALLS":
                d["call_kind"] = call_kind[x]
                d["reason"] = MISS_REASON.get(call_kind[x], "требует разбора (вид вызова поддерживается)")
            out["discrepancies"].append(d)
        out["discrepancies"] += [{"type": kind, "kind": "FP", "item": list(x)} for x in sorted(p - t)]
    by_kind: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for x, k in call_kind.items():
        by_kind[k][1] += 1
        by_kind[k][0] += x in pred["edges"]["CALLS"]
    out["calls_recall_by_kind"] = {k: {"found": v[0], "total": v[1]} for k, v in sorted(by_kind.items())}
    t_cyc = {tuple(sorted(c)) for c in truth["cycles"]}
    p_cyc = {tuple(c) for c in pred["cycles"]}
    out["cycles"] = prf(len(t_cyc & p_cyc), len(p_cyc - t_cyc), len(t_cyc - p_cyc))
    out["unresolved_calls"] = pred["unresolved_calls"]
    return out


DYNAMIC_ENTRY = {"template/python_calculator", "template/algorithm", "template/multi_file", "template/ai_agent",
                 "template/calc_engine", "project/mm_library", "project/mm_geometry", "project/mm_pipeline",
                 "project/mm_cycles"}


def validate_truth(truth: dict[str, Any], files: dict[str, str]) -> dict[str, Any]:
    """Проверка ручной разметки CALLS динамической трассой CPython: наблюдаемые рёбра ⊆ эталон."""
    from .exp_static_limits import dynamic_calls

    dyn = dynamic_calls(files, "main.py")
    t = {(x[0], x[1]) for x in truth["edges"]["CALLS"]}
    # неявные вызовы dunder-методов (print → __repr__ и т.п.) в эталон не входят по определению
    implicit = {x for x in dyn["edges"] if x[1].rsplit(".", 1)[-1].startswith("__") and not x[1].endswith(".__init__")}
    observed = dyn["edges"] - implicit
    return {"ok": dyn["ok"], "program_exception": dyn.get("error"), "observed": len(observed),
            "implicit_dunder_calls": [list(x) for x in sorted(implicit)],
            "observed_not_in_truth": [list(x) for x in sorted(observed - t)],
            "truth_not_observed": len(t - observed)}


def run(tag: str = "", validate: bool = True) -> dict[str, Any]:
    rows = []
    for truth in load_truth():
        files = project_files(truth["project"])
        row = compare(truth, predicted(files))
        if validate and truth["project"] in DYNAMIC_ENTRY:
            row["truth_validation"] = validate_truth(truth, files)
        rows.append(row)
    totals: dict[str, Any] = {"entities": {}, "edges": {}}
    for sect, kinds in (("entities", ENTITY_KINDS), ("edges", EDGE_KINDS)):
        for k in kinds:
            tp = sum(r[sect][k]["tp"] for r in rows)
            fp = sum(r[sect][k]["fp"] for r in rows)
            fn = sum(r[sect][k]["fn"] for r in rows)
            totals[sect][k] = prf(tp, fp, fn)
    ck: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for r in rows:
        for k, v in r["calls_recall_by_kind"].items():
            ck[k][0] += v["found"]
            ck[k][1] += v["total"]
    totals["calls_recall_by_kind"] = {k: {"found": f, "total": t, "recall": round(f / t, 4)}
                                      for k, (f, t) in sorted(ck.items())}
    totals["cycles"] = prf(sum(r["cycles"]["tp"] for r in rows), sum(r["cycles"]["fp"] for r in rows),
                           sum(r["cycles"]["fn"] for r in rows))
    # CALLS только по видам, которые анализатор заявляет как поддерживаемые (docstring analyzer.py)
    supported = ("direct", "module_attr", "self")
    s_f = sum(ck[k][0] for k in supported)
    s_t = sum(ck[k][1] for k in supported)
    totals["calls_supported_kinds_recall"] = {"kinds": list(supported), "found": s_f, "total": s_t,
                                              "recall": round(s_f / s_t, 4) if s_t else None}
    vals = [r["truth_validation"] for r in rows if "truth_validation" in r]
    totals["truth_validation"] = {
        "projects": len(vals), "all_ok": all(v["ok"] for v in vals),
        "observed_edges": sum(v["observed"] for v in vals),
        "observed_not_in_truth": sum(len(v["observed_not_in_truth"]) for v in vals),
        "truth_edges_not_observed": sum(v["truth_not_observed"] for v in vals)}
    import blockcode

    data = {"experiment": "3. Корректность архитектурных графов", "tag": tag or "current",
            "blockcode_path": str(Path(blockcode.__file__).parent),
            "projects": len(rows), "totals": totals, "per_project": rows}
    suffix = f"_{tag}" if tag else ""
    save_json(f"exp3_graphs{suffix}.json", data)
    csv_rows = []
    for r in rows:
        for sect in ("entities", "edges"):
            for k, v in r[sect].items():
                csv_rows.append({"project": r["project"], "type": k, **v})
    save_csv(f"exp3_graphs{suffix}.csv", csv_rows)
    return {"projects": len(rows), "totals": totals}


if __name__ == "__main__":
    tag = sys.argv[sys.argv.index("--tag") + 1] if "--tag" in sys.argv else ""
    print(json.dumps(run(tag, validate="--no-validate" not in sys.argv), ensure_ascii=False, indent=2))
