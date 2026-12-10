"""Эксперименты 1–2: корректность генерации Python из блоков и точность Source Mapping.

Эксперимент 1 (генерация):
* для каждого .py контрольного набора: Python → блоки → Python; метрики — совпадение ``ast.dump``,
  побайтное совпадение текста, покрытие инструкций блоками (не код-блоками), доля код-блоков ``bc_raw_python``
  среди блоков-инструкций;
* эталонные пары ``tests/fixtures/blocks/*.json → *.py``: генерация из заранее заданных блоков побайтно
  совпадает с эталонным текстом;
* исполнительная эквивалентность: исходная и регенерированная программа исполняются ограниченным
  интерпретатором (``run_program``), сравниваются статус, stdout, тип и текст ошибки; дополнительно stdout
  интерпретатора сравнивается с CPython (эталонная семантика) для программ, которые CPython может выполнить.

Эксперимент 2 (Source Mapping):
* эталон строится независимо от карт: AST исходного и сгенерированного кода обходятся параллельно
  (при совпадении ``ast.dump`` структуры идентичны), каждой инструкции исходника сопоставляется инструкция
  сгенерированного кода; диапазон инструкции — от первой строки декоратора до ``end_lineno``;
* предсказание — пары (диапазон блока в карте импорта, диапазон блока в карте генератора);
* precision = доля предсказанных пар, совпадающих с эталонными; recall = доля эталонных инструкций,
  для которых есть блок с правильной парой диапазонов (инструкции внутри код-блоков блоков не имеют);
* построчно: код→блок (самый вложенный блок, покрывающий строку, против самой вложенной инструкции AST) —
  в исходном и в сгенерированном тексте; блок→код — совпадение диапазона блока в сгенерированном коде
  с диапазоном эталонной инструкции;
* ``upg_id`` блоков: узел UPG того же имени, объявленный на строке инструкции.
"""

from __future__ import annotations

import ast
import json
import os
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any

from blockcode.blocks import blocks_to_python, python_to_blocks
from blockcode.blocks.blocks2py import iter_blocks
from blockcode.core.interpreter import Limits, run_program

from .common import BACKEND, Program, all_programs, ratio, save_csv, save_json

EXEC_LIMITS = Limits(timeout_s=30, max_steps=5_000_000, max_events=200)


# ============================================================================ конвертация

def convert(code: str, path: str) -> dict[str, Any]:
    imported = python_to_blocks(code, path, "research")
    generated = blocks_to_python(imported.workspace)
    return {"imported": imported, "generated": generated}


def _stmt_start(st: ast.stmt) -> int:
    decs = getattr(st, "decorator_list", None) or []
    return min([st.lineno] + [d.lineno for d in decs])


def _stmts(tree: ast.AST) -> list[ast.stmt]:
    return [n for n in ast.walk(tree) if isinstance(n, ast.stmt)]


def _elif_ids(tree: ast.AST, text: str) -> set[int]:
    """Узлы ``If``, записанные как ``elif``: в блоках это ветка родительского ``controls_if``, а не
    отдельная инструкция, поэтому в эталоне они объединяются с родителем."""
    lines = text.splitlines()
    out: set[int] = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.If) and len(n.orelse) == 1 and isinstance(n.orelse[0], ast.If):
            child = n.orelse[0]
            if lines[child.lineno - 1].lstrip().startswith("elif"):
                out.add(id(child))
    return out


def conversion_metrics(code: str, path: str, conv: dict[str, Any]) -> dict[str, Any]:
    imported, generated = conv["imported"], conv["generated"]
    try:
        ast_equal = ast.dump(ast.parse(code)) == ast.dump(ast.parse(generated.code))
    except SyntaxError:
        ast_equal = False
    stmt_blocks = [b for b, _p, is_stmt in iter_blocks(imported.workspace) if is_stmt]
    non_comment = [b for b in stmt_blocks if b.get("type") != "bc_comment"]
    raw = [b for b in non_comment if b.get("type") == "bc_raw_python"]
    types = Counter(b.get("type") for b in non_comment)
    return {
        "path": path,
        "lines": code.count("\n") + (0 if code.endswith("\n") else 1),
        "roundtrip_ast": ast_equal,
        "identical_text": generated.code == code,
        "statements": imported.coverage.get("total_statements", 0),
        "statements_in_blocks": imported.coverage.get("supported_statements", 0),
        "coverage": imported.coverage.get("ratio"),
        "statement_blocks": len(non_comment),
        "raw_blocks": len(raw),
        "raw_share": ratio(len(raw), len(non_comment)),
        "unsupported_constructs": sorted({u["construct"] for u in imported.unsupported}),
        "block_types": len(types),
        "generator_warnings": len(generated.warnings),
    }


# ============================================================================ Source Mapping

def _innermost(ranges: list[tuple[int, int]], line: int) -> tuple[int, int] | None:
    cover = [r for r in ranges if r[0] <= line <= r[1]]
    return min(cover, key=lambda r: (r[1] - r[0], -r[0])) if cover else None


def _code_lines(text: str) -> list[int]:
    out = []
    for i, ln in enumerate(text.splitlines(), start=1):
        s = ln.strip()
        if s and not s.startswith("#"):
            out.append(i)
    return out


def mapping_metrics(code: str, path: str, conv: dict[str, Any]) -> dict[str, Any] | None:
    imported, generated = conv["imported"], conv["generated"]
    try:
        src_tree = ast.parse(code)
        gen_tree = ast.parse(generated.code)
    except SyntaxError:
        return None
    if ast.dump(src_tree) != ast.dump(gen_tree):
        return None  # эталон по выравниванию AST строится только при совпадающей структуре
    src_all, gen_all = _stmts(src_tree), _stmts(gen_tree)
    src_elif = _elif_ids(src_tree, code)
    keep = [i for i, s in enumerate(src_all) if id(s) not in src_elif]
    src_stmts = [src_all[i] for i in keep]
    gen_stmts = [gen_all[i] for i in keep]
    truth = Counter()
    truth_src_to_gen: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for s, g in zip(src_stmts, gen_stmts, strict=True):
        sr = (_stmt_start(s), s.end_lineno or s.lineno)
        gr = (_stmt_start(g), g.end_lineno or g.lineno)
        truth[(sr, gr)] += 1
        truth_src_to_gen.setdefault(sr, []).append(gr)

    imp_map = {e["block_id"]: e for e in imported.source_map}
    gen_map = {e["block_id"]: e for e in generated.source_map}
    predicted = Counter()
    raw_ranges: list[tuple[int, int]] = []
    pred_src_ranges: list[tuple[int, int]] = []
    pred_gen_ranges: list[tuple[int, int]] = []
    missing_in_gen_map = 0
    for block, _parent, is_stmt in iter_blocks(imported.workspace):
        if not is_stmt or block.get("type") == "bc_comment":
            continue
        bid = block.get("id")
        if bid not in imp_map or bid not in gen_map:
            missing_in_gen_map += 1
            continue
        sr = (imp_map[bid]["line"], imp_map[bid]["end_line"])
        gr = (gen_map[bid]["line"], gen_map[bid]["end_line"])
        predicted[(sr, gr)] += 1
        pred_src_ranges.append(sr)
        pred_gen_ranges.append(gr)
        if block.get("type") == "bc_raw_python":
            raw_ranges.append(sr)
    tp = sum((predicted & truth).values())
    src_lines_text = code.splitlines()
    mismatches = [{"src": list(sr), "gen": list(gr), "extra_blocks": c - truth.get((sr, gr), 0),
                   "truth_gen_ranges": [list(x) for x in truth_src_to_gen.get(sr, [])],
                   "text": src_lines_text[sr[0] - 1].strip()[:80]}
                  for (sr, gr), c in (predicted - truth).items()]
    n_pred = sum(predicted.values()) + missing_in_gen_map
    n_truth = sum(truth.values())
    # инструкции, вложенные в код-блок (своего блока у них нет по построению)
    nested_in_raw = sum(c for (sr, _g), c in truth.items()
                        if any(r[0] <= sr[0] and sr[1] <= r[1] and r != sr for r in raw_ranges))

    # код → блок (исходный текст): самый вложенный блок против самой вложенной инструкции
    src_truth_ranges = [(_stmt_start(s), s.end_lineno or s.lineno) for s in src_stmts]
    gen_truth_ranges = [(_stmt_start(g), g.end_lineno or g.lineno) for g in gen_stmts]

    def line_accuracy(lines: list[int], pred: list[tuple[int, int]], true: list[tuple[int, int]]) -> tuple[int, int, int]:
        ok = covered = 0
        for ln in lines:
            t = _innermost(true, ln)
            if t is None:
                continue  # строка вне инструкций (например, продолжение строки комментария)
            covered += 1
            p = _innermost(pred, ln)
            ok += p == t
        return ok, covered, len(lines)

    src_ok, src_cov, src_lines = line_accuracy(_code_lines(code), pred_src_ranges, src_truth_ranges)
    gen_ok, gen_cov, gen_lines = line_accuracy(_code_lines(generated.code), pred_gen_ranges, gen_truth_ranges)

    # upg_id: узел UPG с тем же именем, объявленный на строке инструкции
    from blockcode.core.analyzer import analyze_code

    graph = analyze_code(code, path, "research").graph
    nodes = {n.id: n for n in graph.nodes}
    upg_total = upg_ok = 0
    stmt_by_line: dict[int, list[ast.stmt]] = {}
    for s in src_stmts:
        stmt_by_line.setdefault(s.lineno, []).append(s)
    for e in imported.source_map:
        uid = e.get("upg_id")
        if not uid:
            continue
        upg_total += 1
        node = nodes.get(uid)
        if node is None or node.range is None:
            continue
        names = set()
        for s in stmt_by_line.get(node.range.line, []):
            if isinstance(s, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                names.add(s.name)
            elif isinstance(s, ast.Assign | ast.AnnAssign | ast.AugAssign):
                tgts = s.targets if isinstance(s, ast.Assign) else [s.target]
                names.update(n.id for t in tgts for n in ast.walk(t) if isinstance(n, ast.Name))
        block_start = e["line"]
        upg_ok += node.name in names and node.range.line in range(block_start, e["end_line"] + 1)
    # полнота: узлы анализатора Function/Method/Class/Variable файла, получившие блок с их upg_id
    expected_ids = {n.id for n in graph.nodes if n.kind.value in ("Function", "Method", "Class", "Variable")
                    and n.file == path}
    got_ids = {e["upg_id"] for e in imported.source_map if e.get("upg_id")}

    return {
        "path": path,
        "elif_merged": len(src_elif),
        "mismatches": mismatches[:20],
        "truth_statements": n_truth,
        "predicted_blocks": n_pred,
        "pairs_correct": tp,
        "precision": ratio(tp, n_pred),
        "recall": ratio(tp, n_truth),
        "statements_nested_in_raw": nested_in_raw,
        "recall_excluding_raw_nested": ratio(tp, n_truth - nested_in_raw),
        "src_lines": src_lines, "src_lines_in_statements": src_cov, "src_line_correct": src_ok,
        "gen_lines": gen_lines, "gen_lines_in_statements": gen_cov, "gen_line_correct": gen_ok,
        "same_start_line": sum(c for (sr, gr), c in (predicted & truth).items() if sr[0] == gr[0]),
        "upg_ids": upg_total, "upg_ids_correct": upg_ok, "upg_nodes_expected": len(expected_ids),
        "upg_nodes_with_block": len(expected_ids & got_ids),
    }


# ============================================================================ исполнение

def _run(files: dict[str, str], entry: str) -> dict[str, Any]:
    r = run_program(files, entry, limits=EXEC_LIMITS)
    return {"status": r.status, "stdout": r.stdout,
            "error": None if r.error is None else {"type": r.error.type, "message": r.error.message,
                                                   "file": r.error.file, "line": r.error.line},
            "unsupported": sorted({u.construct for u in r.unsupported})}


def run_cpython(files: dict[str, str], entry: str, timeout: float = 60) -> dict[str, Any]:
    """Эталонный запуск в CPython (отдельный процесс, временный каталог, PYTHONHASHSEED=0)."""
    with tempfile.TemporaryDirectory(prefix="bc-research-") as tmp:
        for p, c in files.items():
            dest = Path(tmp) / p
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(c, encoding="utf-8")
        env = {"PYTHONHASHSEED": "0", "PATH": os.environ.get("PATH", ""), "PYTHONIOENCODING": "utf-8",
               "PYTHONDONTWRITEBYTECODE": "1"}
        if os.name == "nt" and "SYSTEMROOT" in os.environ:  # без него CPython на Windows не стартует штатно
            env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]
        # -E игнорирует PYTHONIOENCODING, поэтому UTF-8 задаётся флагом -X utf8 и явной кодировкой чтения
        # (иначе на Windows вывод кириллицы обрывается на cp1252).
        cp = subprocess.run([sys.executable, "-E", "-s", "-X", "utf8", entry], cwd=tmp, capture_output=True,
                            text=True, encoding="utf-8", errors="replace", env=env, timeout=timeout)
        return {"returncode": cp.returncode, "stdout": cp.stdout, "stderr_tail": cp.stderr[-300:]}


def execution_equivalence(prog: Program, regenerated: dict[str, str]) -> dict[str, Any]:
    assert prog.entry is not None
    orig = _run(prog.files, prog.entry)
    regen = _run(regenerated, prog.entry)
    same = (orig["status"] == regen["status"] and orig["stdout"] == regen["stdout"]
            and (orig["error"] or {}).get("type") == (regen["error"] or {}).get("type")
            and (orig["error"] or {}).get("message") == (regen["error"] or {}).get("message"))
    informative = orig["status"] in ("ok", "error") and bool(orig["stdout"] or orig["error"])
    row: dict[str, Any] = {
        "program": prog.id, "group": prog.group, "status": orig["status"], "regen_status": regen["status"],
        "stdout_chars": len(orig["stdout"]), "equivalent": same, "informative": informative,
        "error_type": (orig["error"] or {}).get("type"),
        "error_line_orig": (orig["error"] or {}).get("line"), "error_line_regen": (regen["error"] or {}).get("line"),
        "unsupported": orig["unsupported"],
    }
    if prog.group in ("own_program", "own_project", "template") and orig["status"] in ("ok", "error"):
        cp = run_cpython(prog.files, prog.entry)
        row["cpython_returncode"] = cp["returncode"]
        row["interp_equals_cpython_stdout"] = cp["stdout"] == orig["stdout"]
    return row


# ============================================================================ эталонные пары

def reference_pairs() -> list[dict[str, Any]]:
    from .common import FIXTURES

    rows = []
    for js in sorted(FIXTURES.glob("*.json")):
        py = js.with_suffix(".py")
        if not py.exists():
            continue
        ws = json.loads(js.read_text(encoding="utf-8"))
        gen = blocks_to_python(ws)
        expected = py.read_text(encoding="utf-8")
        try:
            ast_eq = ast.dump(ast.parse(gen.code)) == ast.dump(ast.parse(expected))
        except SyntaxError:
            ast_eq = False
        rows.append({"pair": js.stem, "identical_text": gen.code == expected, "roundtrip_ast": ast_eq,
                     "warnings": len(gen.warnings)})
    return rows


# ============================================================================ запуск

def run() -> dict[str, Any]:
    programs = all_programs()
    file_rows: list[dict[str, Any]] = []
    map_rows: list[dict[str, Any]] = []
    exec_rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for prog in programs:
        regenerated: dict[str, str] = {}
        for path, code in sorted(prog.files.items()):
            conv = convert(code, path)
            regenerated[path] = conv["generated"].code
            if code in seen:
                continue
            seen.add(code)
            m = conversion_metrics(code, path, conv)
            file_rows.append({"program": prog.id, "group": prog.group, **m})
            mm = mapping_metrics(code, path, conv)
            if mm is not None:
                map_rows.append({"program": prog.id, "group": prog.group, **mm})
        if prog.entry:
            exec_rows.append(execution_equivalence(prog, regenerated))

    def agg(rows: list[dict[str, Any]], group: str | None = None) -> dict[str, Any]:
        rs = [r for r in rows if group is None or r["group"] == group]
        stm = sum(r["statements"] for r in rs)
        blocks = sum(r["statement_blocks"] for r in rs)
        return {
            "files": len(rs), "lines": sum(r["lines"] for r in rs),
            "roundtrip_ast": sum(r["roundtrip_ast"] for r in rs),
            "identical_text": sum(r["identical_text"] for r in rs),
            "statements": stm, "statements_in_blocks": sum(r["statements_in_blocks"] for r in rs),
            "coverage": ratio(sum(r["statements_in_blocks"] for r in rs), stm),
            "statement_blocks": blocks, "raw_blocks": sum(r["raw_blocks"] for r in rs),
            "raw_share": ratio(sum(r["raw_blocks"] for r in rs), blocks),
        }

    groups = sorted({r["group"] for r in file_rows})
    constructs = Counter(c for r in file_rows for c in r["unsupported_constructs"])
    pairs = reference_pairs()

    def magg(rows: list[dict[str, Any]]) -> dict[str, Any]:
        s = {k: sum(r[k] for r in rows) for k in (
            "truth_statements", "predicted_blocks", "pairs_correct", "statements_nested_in_raw",
            "src_lines_in_statements", "src_line_correct", "gen_lines_in_statements", "gen_line_correct",
            "upg_ids", "upg_ids_correct", "upg_nodes_expected", "upg_nodes_with_block", "same_start_line",
            "elif_merged")}
        s["files"] = len(rows)
        s["precision"] = ratio(s["pairs_correct"], s["predicted_blocks"])
        s["recall"] = ratio(s["pairs_correct"], s["truth_statements"])
        s["recall_excluding_raw_nested"] = ratio(s["pairs_correct"],
                                                 s["truth_statements"] - s["statements_nested_in_raw"])
        s["code_to_block_src_accuracy"] = ratio(s["src_line_correct"], s["src_lines_in_statements"])
        s["code_to_block_gen_accuracy"] = ratio(s["gen_line_correct"], s["gen_lines_in_statements"])
        s["upg_id_precision"] = ratio(s["upg_ids_correct"], s["upg_ids"])
        s["upg_id_recall"] = ratio(s["upg_nodes_with_block"], s["upg_nodes_expected"])
        s["same_start_line_ratio"] = ratio(s["same_start_line"], s["pairs_correct"])
        return s

    informative = [r for r in exec_rows if r["informative"]]
    cpy = [r for r in exec_rows if "interp_equals_cpython_stdout" in r]
    codegen = {
        "experiment": "1. Корректность генерации Python из блоков",
        "summary": {"all": agg(file_rows), **{g: agg(file_rows, g) for g in groups}},
        "unsupported_constructs_frequency": dict(constructs.most_common()),
        "reference_pairs": {"pairs": len(pairs), "identical_text": sum(p["identical_text"] for p in pairs),
                            "roundtrip_ast": sum(p["roundtrip_ast"] for p in pairs), "rows": pairs},
        "execution": {
            "programs": len(exec_rows), "equivalent": sum(r["equivalent"] for r in exec_rows),
            "informative": len(informative), "informative_equivalent": sum(r["equivalent"] for r in informative),
            "status_counts": dict(Counter(r["status"] for r in exec_rows)),
            "error_line_shifted": sum(1 for r in exec_rows if r["error_line_orig"] != r["error_line_regen"]),
            "cpython_compared": len(cpy), "interp_equals_cpython": sum(r["interp_equals_cpython_stdout"] for r in cpy),
            "rows": exec_rows,
        },
        "files": file_rows,
        "notes": ["Тексты, совпадающие побайтно у нескольких программ, учитываются один раз.",
                  f"Лимиты исполнения: {EXEC_LIMITS.model_dump()}",
                  f"Каталог backend: {BACKEND.name}"],
    }
    mapping = {
        "experiment": "2. Точность Source Mapping",
        "summary": {"all": magg(map_rows), **{g: magg([r for r in map_rows if r["group"] == g]) for g in groups}},
        "files": map_rows,
    }
    save_json("exp1_codegen.json", codegen)
    save_csv("exp1_codegen_files.csv", [{k: v for k, v in r.items() if k != "unsupported_constructs"}
                                        | {"unsupported_constructs": ";".join(r["unsupported_constructs"])}
                                        for r in file_rows])
    save_csv("exp1_execution.csv", exec_rows)
    save_json("exp2_source_mapping.json", mapping)
    save_csv("exp2_source_mapping_files.csv", map_rows)
    return {"codegen": codegen["summary"]["all"], "execution": {k: v for k, v in codegen["execution"].items()
                                                                 if k != "rows"},
            "mapping": mapping["summary"]["all"]}


if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False, indent=2))
