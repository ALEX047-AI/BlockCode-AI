"""Эксперимент 5: согласованность UPG.

* **Стабильность id при повторном анализе:** тот же проект анализируется дважды в одном процессе и в трёх
  процессах с разными ``PYTHONHASHSEED``; сравниваются канонические дампы графа (без ``generated_at``).
* **Стабильность id при правке:** (M1) в конец файла добавлена функция — строки прочих сущностей не сдвигаются;
  (M2) в начало файла добавлена строка-комментарий — все строки файла сдвигаются на 1. Считается доля
  сохранившихся id узлов по видам и рёбер по типам.
* **Инкрементальное обновление** ``replace_file_contributions`` против полного анализа изменённого проекта:
  вариант A — частичный граф = анализ одного изменённого файла (как при «обновлении одного файла»);
  вариант B — частичный граф = вклад изменённого файла, взятый из полного анализа нового проекта
  (проверка самого механизма слияния). Правки: M1 (несвязанная), M3 (переименование функции, которую
  вызывают другие файлы), M4 (в файл добавлена функция, которую другой файл уже вызывает, — вызов был
  неразрешённым).
* **Висячие рёбра:** ``validate_graph`` для всех графов (полных и инкрементальных).
* **Stale-детекция:** ``stale_files`` после правки, удаления и добавления файла.
"""

from __future__ import annotations

import ast
import hashlib
import json
import os
import subprocess
import sys
from collections import Counter
from typing import Any

from blockcode.core.analyzer import analyze_project
from blockcode.core.upg import UPGGraph, file_version, replace_file_contributions, stale_files, validate_graph

from .common import BACKEND, ratio, save_csv, save_json

PROJECTS = ("template/python_calculator", "template/algorithm", "template/multi_file", "template/ai_agent",
            "template/web_app", "template/api_service", "template/calc_engine", "project/mm_library",
            "project/mm_geometry", "project/mm_pipeline", "project/mm_cycles")


def backend_files() -> dict[str, str]:
    root = BACKEND / "blockcode"
    return {p.relative_to(BACKEND).as_posix(): p.read_text(encoding="utf-8") for p in sorted(root.rglob("*.py"))}


def canonical(graph: UPGGraph) -> dict[str, Any]:
    nodes = sorted(json.dumps(n.model_dump(mode="json"), sort_keys=True, ensure_ascii=False) for n in graph.nodes)
    edges = sorted(json.dumps(e.model_dump(mode="json"), sort_keys=True, ensure_ascii=False) for e in graph.edges)
    return {"nodes": nodes, "edges": edges, "file_versions": dict(sorted(graph.file_versions.items()))}


def digest(graph: UPGGraph) -> str:
    return hashlib.sha256(json.dumps(canonical(graph), ensure_ascii=False).encode()).hexdigest()[:16]


def _files_for(pid: str) -> dict[str, str]:
    from .common import project_files

    return backend_files() if pid == "backend" else project_files(pid)


# ---------------------------------------------------------------------------- (a) повторный анализ

def _digest_in_subprocess(pid: str, seed: int) -> str:
    code = ("import sys; sys.path.insert(0, %r)\n"
            "from research.exp_upg import _files_for, digest\n"
            "from blockcode.core.analyzer import analyze_project\n"
            "print(digest(analyze_project(_files_for(%r), 'research').graph))") % (str(BACKEND), pid)
    env = dict(os.environ, PYTHONHASHSEED=str(seed))
    cp = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=env, timeout=300,
                        cwd=str(BACKEND))
    return cp.stdout.strip() or "ERR:" + cp.stderr[-200:]


def repeat_stability(pid: str) -> dict[str, Any]:
    files = _files_for(pid)
    g1 = analyze_project(files, "research").graph
    g2 = analyze_project(files, "research").graph
    d1, d2 = digest(g1), digest(g2)
    sub = [_digest_in_subprocess(pid, seed) for seed in (1, 2, 3)]
    return {"project": pid, "files": len(files), "nodes": len(g1.nodes), "edges": len(g1.edges),
            "same_process_identical": d1 == d2, "subprocess_digests_identical": all(d == d1 for d in sub),
            "digest": d1}


# ---------------------------------------------------------------------------- правки

def _top_function_names(code: str) -> list[str]:
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return []
    return [s.name for s in tree.body if isinstance(s, ast.FunctionDef)]


def edit_append(code: str) -> str:
    return code + "\n\ndef research_added_function(x):\n    return x\n"


def edit_shift(code: str) -> str:
    return "# research: строка, сдвигающая нумерацию\n" + code


def id_stability(files: dict[str, str], path: str, edit: Any) -> dict[str, Any]:
    before = analyze_project(files, "research").graph
    after = analyze_project({**files, path: edit(files[path])}, "research").graph
    # учитываем только сущности изменённого файла (остальные файлы не менялись)
    nb = {n.id: n for n in before.nodes if n.file == path}
    na = {n.id for n in after.nodes if n.file == path}
    by_kind: dict[str, list[int]] = {}
    for nid, n in nb.items():
        k = n.kind.value
        by_kind.setdefault(k, [0, 0])
        by_kind[k][1] += 1
        by_kind[k][0] += nid in na
    eb = {e.id: e for e in before.edges if e.range is not None and e.range.file == path}
    ea = {e.id for e in after.edges if e.range is not None and e.range.file == path}
    by_edge: dict[str, list[int]] = {}
    for eid, e in eb.items():
        k = e.kind.value
        by_edge.setdefault(k, [0, 0])
        by_edge[k][1] += 1
        by_edge[k][0] += eid in ea
    return {"nodes": by_kind, "edges": by_edge}


def partial_from_full(full: UPGGraph, path: str) -> UPGGraph:
    """Вклад файла ``path`` в полный граф: его узлы, рёбра с диапазоном в файле и концы этих рёбер без файла."""
    nodes = {n.id: n for n in full.nodes}
    edges = [e for e in full.edges if e.range is not None and e.range.file == path]
    keep = {n.id for n in full.nodes if n.file == path}
    for e in edges:
        for end in (e.source, e.target):
            if end in nodes and nodes[end].file is None:
                keep.add(end)
    return UPGGraph(project_id=full.project_id, file_versions={path: full.file_versions[path]},
                    nodes=[n for n in full.nodes if n.id in keep], edges=edges)


def compare_graphs(a: UPGGraph, b: UPGGraph) -> dict[str, Any]:
    ca, cb = canonical(a), canonical(b)
    ida = {n.id for n in a.nodes}
    idb = {n.id for n in b.nodes}
    eda = {e.id for e in a.edges}
    edb = {e.id for e in b.edges}
    ea = {e.id: e for e in a.edges}
    eb = {e.id: e for e in b.edges}
    return {
        "identical": ca == cb,
        "node_ids_equal": ida == idb, "edge_ids_equal": eda == edb,
        "nodes_only_incremental": len(ida - idb), "nodes_only_full": len(idb - ida),
        "edges_only_incremental": len(eda - edb), "edges_only_full": len(edb - eda),
        "edge_kinds_only_incremental": dict(Counter(ea[i].kind.value for i in eda - edb)),
        "edge_kinds_only_full": dict(Counter(eb[i].kind.value for i in edb - eda)),
        "content_diff_nodes": sum(1 for x in set(ca["nodes"]) ^ set(cb["nodes"])) if ida == idb else None,
    }


def incremental(files: dict[str, str], path: str, new_code: str, extra: dict[str, str] | None = None) -> dict[str, Any]:
    old = analyze_project(files, "research").graph
    new_files = {**files, path: new_code, **(extra or {})}
    changed = {path, *(extra or {})}
    full = analyze_project(new_files, "research").graph
    part_a = analyze_project({p: new_files[p] for p in changed}, "research").graph
    inc_a = replace_file_contributions(old, part_a, changed)
    part_b = UPGGraph(project_id="research")
    for p in changed:
        pb = partial_from_full(full, p)
        part_b = UPGGraph(project_id="research", file_versions={**part_b.file_versions, **pb.file_versions},
                          nodes=part_b.nodes + [n for n in pb.nodes if n.id not in {m.id for m in part_b.nodes}],
                          edges=part_b.edges + [e for e in pb.edges if e.id not in {f.id for f in part_b.edges}])
    inc_b = replace_file_contributions(old, part_b, changed)

    def issues(g: UPGGraph) -> dict[str, int]:
        return dict(Counter(i.code for i in validate_graph(g)))

    return {"A_file_local": {**compare_graphs(inc_a, full), "validate": issues(inc_a)},
            "B_contribution": {**compare_graphs(inc_b, full), "validate": issues(inc_b)},
            "full_validate": issues(full)}


def _referenced_function(files: dict[str, str]) -> tuple[str, str, str] | None:
    """(файл-определение, имя функции, файл-вызывающий) для правки M3."""
    graph = analyze_project(files, "research").graph
    nodes = {n.id: n for n in graph.nodes}
    for e in graph.edges:
        if e.kind.value != "CALLS":
            continue
        t, s = nodes[e.target], nodes[e.source]
        if t.kind.value == "Function" and t.file and s.file and t.file != s.file:
            return t.file, t.name, s.file
    return None


def run() -> dict[str, Any]:
    stability = [repeat_stability(p) for p in (*PROJECTS, "backend")]

    shift_rows = []
    inc_rows = []
    stale_rows = []
    agg_nodes: dict[str, dict[str, list[int]]] = {"M1_append": {}, "M2_shift": {}}
    agg_edges: dict[str, dict[str, list[int]]] = {"M1_append": {}, "M2_shift": {}}
    for pid in PROJECTS:
        files = _files_for(pid)
        for path in sorted(files):
            for name, edit in (("M1_append", edit_append), ("M2_shift", edit_shift)):
                st = id_stability(files, path, edit)
                for k, (keep, tot) in st["nodes"].items():
                    a = agg_nodes[name].setdefault(k, [0, 0])
                    a[0] += keep
                    a[1] += tot
                for k, (keep, tot) in st["edges"].items():
                    a = agg_edges[name].setdefault(k, [0, 0])
                    a[0] += keep
                    a[1] += tot
            if len(files) > 1:
                res = incremental(files, path, edit_append(files[path]))
                inc_rows.append({"project": pid, "file": path, "edit": "M1_append", **_flat(res)})
        if len(files) > 1:
            ref = _referenced_function(files)
            if ref:
                fpath, fname, caller_file = ref
                renamed = files[fpath].replace(f"def {fname}(", f"def {fname}_renamed(", 1)
                res = incremental(files, fpath, renamed)
                inc_rows.append({"project": pid, "file": fpath, "edit": f"M3_rename {fname}", **_flat(res)})
                # M4: функция удалена, затем добавлена обратно правкой только её файла: вызывающий файл
                # (не переанализированный) должен снова получить ребро CALLS
                without = files[fpath].replace(f"def {fname}(", f"def {fname}_hidden(", 1)
                res4 = incremental({**files, fpath: without}, fpath, files[fpath])
                inc_rows.append({"project": pid, "file": fpath, "edit": f"M4_restore {fname} (вызов из {caller_file})",
                                 **_flat(res4)})
        # stale-детекция
        old = analyze_project(files, "research").graph
        first = sorted(files)[0]
        cases = {
            "unchanged": ({p: file_version(c) for p, c in files.items()}, {}),
            "modified": ({**{p: file_version(c) for p, c in files.items()}, first: file_version(files[first] + "#\n")},
                         {first: "modified"}),
            "deleted": ({p: file_version(c) for p, c in files.items() if p != first}, {first: "deleted"}),
            "added": ({**{p: file_version(c) for p, c in files.items()}, "new_module.py": file_version("x = 1\n")},
                      {"new_module.py": "not_analyzed"}),
        }
        for case, (versions, expected) in cases.items():
            got = stale_files(old, versions)
            stale_rows.append({"project": pid, "case": case, "expected": expected, "got": got, "correct": got == expected})

    def pct(d: dict[str, list[int]]) -> dict[str, Any]:
        return {k: {"kept": v[0], "total": v[1], "ratio": ratio(v[0], v[1])} for k, v in sorted(d.items())}

    full_issues = Counter()
    for pid in (*PROJECTS, "backend"):
        full_issues.update(i.code for i in validate_graph(analyze_project(_files_for(pid), "research").graph))

    def inc_summary(variant: str, edit_prefix: str) -> dict[str, Any]:
        rs = [r for r in inc_rows if r["edit"].startswith(edit_prefix)]
        return {"cases": len(rs), "identical": sum(r[f"{variant}_identical"] for r in rs),
                "dangling_after_update": sum(r[f"{variant}_dangling"] for r in rs)}

    data = {
        "experiment": "5. Согласованность UPG",
        "repeat_stability": stability,
        "id_stability": {"nodes": {k: pct(v) for k, v in agg_nodes.items()},
                         "edges": {k: pct(v) for k, v in agg_edges.items()}},
        "incremental_summary": {f"{v}/{e}": inc_summary(v, e) for v in ("A", "B") for e in ("M1", "M3", "M4")},
        "incremental": inc_rows,
        "validate_full_graphs": {"graphs": len(PROJECTS) + 1, "issues": dict(full_issues)},
        "stale_detection": {"cases": len(stale_rows), "correct": sum(r["correct"] for r in stale_rows),
                            "rows": stale_rows},
    }
    save_json("exp5_upg_consistency.json", data)
    save_csv("exp5_incremental.csv", inc_rows)
    return {k: v for k, v in data.items() if k not in ("incremental", "repeat_stability", "stale_detection",
                                                       "id_stability")} | {
        "stale_correct": f"{data['stale_detection']['correct']}/{data['stale_detection']['cases']}",
        "repeat_all_identical": all(s["same_process_identical"] and s["subprocess_digests_identical"]
                                    for s in stability)}


def _flat(res: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for variant, key in (("A", "A_file_local"), ("B", "B_contribution")):
        r = res[key]
        out[f"{variant}_identical"] = r["identical"]
        out[f"{variant}_node_ids_equal"] = r["node_ids_equal"]
        out[f"{variant}_edge_ids_equal"] = r["edge_ids_equal"]
        out[f"{variant}_edges_only_incremental"] = r["edge_kinds_only_incremental"]
        out[f"{variant}_edges_only_full"] = r["edge_kinds_only_full"]
        out[f"{variant}_nodes_only_incremental"] = r["nodes_only_incremental"]
        out[f"{variant}_nodes_only_full"] = r["nodes_only_full"]
        out[f"{variant}_dangling"] = sum(v for k, v in r["validate"].items() if k.startswith("dangling"))
    out["full_dangling"] = sum(v for k, v in res["full_validate"].items() if k.startswith("dangling"))
    return out


if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False, indent=2))
