"""Исследование UPG-Sync: согласование Blockly и Python при создании и редактировании (протокол
``docs/RESEARCH/UPG_SYNC_PROTOCOL.md``).

Раннер вызывает функции продукта (``python_to_blocks``, ``blocks_to_python``, ``detect_divergence``,
``build_block_contribution``, ``analyze_project``, ``run_isolated``) и сравнивает их результаты с независимыми
эталонами: AST CPython, оракулом правок (те же правки над AST эталона) и исполнением в CPython.

Запуск из каталога ``backend``::

    ../.venv/bin/python -m research.exp_upg_sync                 # полный прогон
    ../.venv/bin/python -m research.exp_upg_sync --manifest      # только пересобрать манифест датасета
    ../.venv/bin/python -m research.exp_upg_sync --tag before    # суффикс файлов результатов (_before)
    ../.venv/bin/python -m research.exp_upg_sync --limit 5       # первые 5 программ (отладка)

Результаты — ``backend/research/results/upg_sync_*.json|csv``.
"""

from __future__ import annotations

import argparse
import ast
import builtins
import copy
import difflib
import hashlib
import io
import json
import os
import random
import statistics
import subprocess
import sys
import tempfile
import time
import tokenize
from collections import Counter
from pathlib import Path
from typing import Any

from blockcode.blocks import blocks_to_python, python_to_blocks
from blockcode.blocks.blocks2py import iter_blocks
from blockcode.blocks.sync import build_block_contribution, detect_divergence
from blockcode.core.analyzer import analyze_project
from blockcode.core.interpreter import Limits
from blockcode.core.sandbox import run_isolated
from blockcode.core.upg import EdgeKind, Origin, file_version, merge_contribution, validate_graph

from .common import DATASETS, RESEARCH, Program, all_programs, environment
from .exp_codegen import mapping_metrics

SEED = 20261221
CYCLES = 3
KINDS = ("rename", "literal", "insert", "delete", "move")
UPG_DS = DATASETS / "upg_sync"
MANIFEST = UPG_DS / "manifest.json"
OUT = RESEARCH / "results"
PID = "research"  # тот же id проекта, что в research.exp_codegen.mapping_metrics (upg_id)
EXEC_LIMITS = Limits(timeout_s=30, max_steps=5_000_000, max_events=200)
CPYTHON_TIMEOUT = 30.0
INCLUSION_TIMEOUT = 10.0
COMPOUND = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.If, ast.For, ast.AsyncFor, ast.While,
            ast.Try, ast.TryStar, ast.With, ast.AsyncWith, ast.Match)
EDIT_OWNERS = (ast.Module, ast.FunctionDef, ast.If, ast.For, ast.While, ast.Try, ast.ExceptHandler)

Files = dict[str, str]
StmtPath = tuple[tuple[tuple[str, int], ...], str, int]


# ============================================================================ уровни и датасет

def _depth(node: ast.AST, d: int = 0) -> int:
    m = d
    for c in ast.iter_child_nodes(node):
        if isinstance(c, ast.stmt):
            m = max(m, _depth(c, d + 1 if isinstance(c, COMPOUND) else d))
        elif isinstance(c, ast.ExceptHandler | ast.match_case):
            m = max(m, _depth(c, d))
    return m


def program_metrics(files: Files) -> dict[str, Any]:
    s = d = f = c = 0
    constructs: set[str] = set()
    for code in files.values():
        t = ast.parse(code)
        nodes = list(ast.walk(t))
        s += sum(isinstance(n, ast.stmt) for n in nodes)
        f += sum(isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef) for n in nodes)
        c += sum(isinstance(n, ast.ClassDef) for n in nodes)
        d = max(d, _depth(t))
        constructs |= {type(n).__name__ for n in nodes if isinstance(n, ast.stmt | ast.expr)}
    return {"M": len(files), "S": s, "D": d, "F": f, "C": c, "constructs": sorted(constructs)}


def level_of(m: dict[str, Any]) -> str:
    if m["M"] == 1 and m["C"] == 0 and m["F"] == 0 and m["D"] <= 2 and m["S"] <= 25:
        return "L1"
    if m["M"] == 1 and m["C"] == 0 and m["D"] <= 4 and m["S"] <= 60:
        return "L2"
    return "L3"


def new_programs() -> list[Program]:
    out = []
    for p in sorted((UPG_DS / "programs").rglob("*.py")):
        out.append(Program(f"upg/{p.parent.name}/{p.stem}", "upg_sync_new",
                           {"main.py": p.read_text(encoding="utf-8")}, "main.py",
                           {"path": p.relative_to(RESEARCH).as_posix()}))
    return out


def candidates() -> list[Program]:
    return all_programs() + new_programs()


def run_cpython(files: Files, entry: str = "main.py", *, hashseed: str = "0",
                timeout: float = CPYTHON_TIMEOUT) -> dict[str, Any]:
    """CPython в отдельном процессе (временный каталог, без site, UTF-8)."""
    with tempfile.TemporaryDirectory(prefix="bc-upgsync-") as tmp:
        for p, c in files.items():
            dest = Path(tmp) / p
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(c, encoding="utf-8")
        env = {"PYTHONHASHSEED": hashseed, "PATH": os.environ.get("PATH", ""), "PYTHONDONTWRITEBYTECODE": "1"}
        if os.name == "nt" and "SYSTEMROOT" in os.environ:
            env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]
        t0 = time.perf_counter()
        try:
            cp = subprocess.run([sys.executable, "-E", "-s", "-X", "utf8", entry], cwd=tmp, capture_output=True,
                                text=True, encoding="utf-8", errors="replace", env=env, timeout=timeout,
                                stdin=subprocess.DEVNULL)
        except subprocess.TimeoutExpired as e:
            out = e.stdout if isinstance(e.stdout, str) else ""
            return {"outcome": "timeout", "stdout": out, "returncode": None,
                    "ms": round((time.perf_counter() - t0) * 1000, 1)}
        ms = round((time.perf_counter() - t0) * 1000, 1)
    if cp.returncode == 0:
        outcome = "ok"
    else:
        last = [ln for ln in cp.stderr.splitlines() if ln.strip()]
        etype = last[-1].split(":", 1)[0].strip() if last else "?"
        outcome = "error:" + etype.rsplit(".", 1)[-1]
    return {"outcome": outcome, "stdout": cp.stdout, "returncode": cp.returncode, "ms": ms,
            "stderr_tail": cp.stderr[-300:] if cp.returncode else ""}


def run_sandbox(files: Files, entry: str = "main.py") -> dict[str, Any]:
    t0 = time.perf_counter()
    r = run_isolated(files, entry, limits=EXEC_LIMITS)
    ms = round((time.perf_counter() - t0) * 1000, 1)
    if r.status == "ok":
        outcome = "ok"
    elif r.status == "error" and r.error is not None:
        outcome = "error:" + r.error.type.rsplit(".", 1)[-1]
    else:
        outcome = str(r.status)
    return {"outcome": outcome, "stdout": r.stdout, "ms": ms,
            "error": None if r.error is None else f"{r.error.type}: {r.error.message}"[:200],
            "unsupported": sorted({u.construct for u in r.unsupported})}


def inclusion_check(prog: Program) -> tuple[bool, str | None]:
    if prog.entry != "main.py" or "main.py" not in prog.files:
        return False, "нет точки входа main.py (только анализ)"
    a = run_cpython(prog.files, hashseed="0", timeout=INCLUSION_TIMEOUT)
    if a["outcome"] == "timeout":
        return False, "CPython: превышено 10 с"
    if a["outcome"] != "ok":
        return False, f"CPython: код возврата {a['returncode']} ({a['outcome']})"
    if not a["stdout"].strip():
        return False, "CPython: пустой stdout"
    b = run_cpython(prog.files, hashseed="12345", timeout=INCLUSION_TIMEOUT)
    if b["stdout"] != a["stdout"] or b["outcome"] != a["outcome"]:
        return False, "недетерминированный вывод (PYTHONHASHSEED 0 и 12345)"
    return True, None


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def build_manifest() -> dict[str, Any]:
    entries = []
    for prog in candidates():
        m = program_metrics(prog.files)
        ok, reason = inclusion_check(prog)
        raw = sorted({u["construct"] for path, code in prog.files.items()
                      for u in python_to_blocks(code, path).unsupported})
        entries.append({
            "id": prog.id, "source": prog.group, "level": level_of(m), "included": ok, "exclude_reason": reason,
            "raw_python": bool(raw), "raw_constructs": raw,
            **{k: m[k] for k in ("M", "S", "D", "F", "C")}, "constructs": m["constructs"],
            "files": {p: sha256(c) for p, c in sorted(prog.files.items())}, **({"meta": prog.meta} if prog.meta else {}),
        })
    inc = [e for e in entries if e["included"]]
    manifest = {
        "protocol": "docs/RESEARCH/UPG_SYNC_PROTOCOL.md",
        "levels": {"L1": "M=1, C=0, F=0, D<=2, S<=25", "L2": "M=1, C=0, не L1, D<=4, S<=60",
                   "L3": "M>=2 или C>=1 или D>=5 или S>60"},
        "counts": {"candidates": len(entries), "included": len(inc),
                   "by_level": dict(sorted(Counter(e["level"] for e in inc).items())),
                   "raw_python_by_level": dict(sorted(Counter(e["level"] for e in inc if e["raw_python"]).items()))},
        "programs": entries,
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return manifest


def load_dataset() -> list[tuple[Program, dict[str, Any]]]:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    by_id = {p.id: p for p in candidates()}
    out = []
    for e in manifest["programs"]:
        if not e["included"]:
            continue
        prog = by_id[e["id"]]
        got = {p: sha256(c) for p, c in sorted(prog.files.items())}
        if got != e["files"]:
            raise RuntimeError(f"SHA-256 файлов {e['id']} не совпадает с манифестом")
        out.append((prog, e))
    return out


# ============================================================================ оракул: цели правок по AST

def _stmt_positions(tree: ast.Module) -> list[tuple[StmtPath, ast.stmt, ast.AST, bool]]:
    """(путь, инструкция, владелец списка, внутри_класса) в детерминированном порядке."""
    out: list[tuple[StmtPath, ast.stmt, ast.AST, bool]] = []

    def visit(node: ast.AST, steps: tuple[tuple[str, int], ...], in_class: bool) -> None:
        for field in ("body", "orelse", "finalbody", "handlers"):
            lst = getattr(node, field, None)
            if not isinstance(lst, list):
                continue
            for i, ch in enumerate(lst):
                if isinstance(ch, ast.ExceptHandler):
                    visit(ch, steps + ((field, i),), in_class)
                elif isinstance(ch, ast.stmt):
                    out.append(((steps, field, i), ch, node, in_class))
                    visit(ch, steps + ((field, i),), in_class or isinstance(ch, ast.ClassDef))

    visit(tree, (), False)
    return out


def _resolve(tree: ast.AST, path: StmtPath) -> tuple[list[Any], int] | None:
    steps, field, idx = path
    node: Any = tree
    try:
        for f, i in steps:
            node = getattr(node, f)[i]
        lst = getattr(node, field)
    except (AttributeError, IndexError, TypeError):
        return None
    if not isinstance(lst, list) or not (0 <= idx < len(lst)):
        return None
    return lst, idx


def _is_elif(stmt: ast.stmt, owner: ast.AST, path: StmtPath) -> bool:
    return (isinstance(stmt, ast.If) and isinstance(owner, ast.If) and path[1] == "orelse"
            and len(owner.orelse) == 1)


def _editable(stmt: ast.stmt, owner: ast.AST, path: StmtPath, in_class: bool) -> bool:
    return (isinstance(owner, EDIT_OWNERS) and not in_class and not _is_elif(stmt, owner, path))


def _int_constants(tree: ast.AST) -> list[ast.Constant]:
    excluded: set[int] = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.UnaryOp) and isinstance(n.operand, ast.Constant):
            excluded.add(id(n.operand))
        if isinstance(n, ast.JoinedStr | ast.arguments):
            excluded |= {id(x) for x in ast.walk(n)}
        if isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            for dec in n.decorator_list:
                excluded |= {id(x) for x in ast.walk(dec)}
            if isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef) and n.returns is not None:
                excluded |= {id(x) for x in ast.walk(n.returns)}
        if isinstance(n, ast.AnnAssign):
            excluded |= {id(x) for x in ast.walk(n.annotation)}
    return [n for n in ast.walk(tree) if isinstance(n, ast.Constant) and type(n.value) is int
            and id(n) not in excluded]


def _module_scope_names(tree: ast.Module) -> set[str]:
    names: set[str] = set()

    def visit(stmts: list[ast.stmt]) -> None:
        for st in stmts:
            if isinstance(st, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                continue
            if isinstance(st, ast.Assign | ast.AugAssign | ast.AnnAssign | ast.For):
                tgts = st.targets if isinstance(st, ast.Assign) else [st.target]
                for t in tgts:
                    names.update(n.id for n in ast.walk(t) if isinstance(n, ast.Name))
            for field in ("body", "orelse", "finalbody"):
                sub = getattr(st, field, None)
                if isinstance(sub, list):
                    visit([s for s in sub if isinstance(s, ast.stmt)])
            for h in getattr(st, "handlers", []) or []:
                visit(h.body)

    visit(tree.body)
    return names


def _forbidden_names(tree: ast.AST) -> set[str]:
    out: set[str] = set(dir(builtins))
    for n in ast.walk(tree):
        if isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            out.add(n.name)
        elif isinstance(n, ast.arg):
            out.add(n.arg)
        elif isinstance(n, ast.Attribute):
            out.add(n.attr)
        elif isinstance(n, ast.keyword) and n.arg:
            out.add(n.arg)
        elif isinstance(n, ast.Global | ast.Nonlocal):
            out |= set(n.names)
        elif isinstance(n, ast.alias):
            out.add((n.asname or n.name).split(".")[0])
            out.add(n.name.split(".")[-1])
        elif isinstance(n, ast.ExceptHandler) and n.name:
            out.add(n.name)
        elif isinstance(n, ast.MatchAs | ast.MatchStar) and n.name:
            out.add(n.name)
    return out


def _all_identifiers(tree: ast.AST) -> set[str]:
    out = _forbidden_names(tree) - set(dir(builtins))
    out |= {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
    return out


def edit_candidates(ref: dict[str, ast.Module], kind: str) -> list[tuple[Any, ...]]:
    out: list[tuple[Any, ...]] = []
    for path in sorted(ref):
        tree = ref[path]
        if kind == "rename":
            others: set[str] = set()
            for p2, t2 in ref.items():
                if p2 != path:
                    others |= _all_identifiers(t2)
            bad = _forbidden_names(tree) | others
            out += [(path, name) for name in sorted(_module_scope_names(tree) - bad)]
        elif kind == "literal":
            out += [(path, i, c.value) for i, c in enumerate(_int_constants(tree))]
        else:
            for sp, st, owner, in_class in _stmt_positions(tree):
                if not _editable(st, owner, sp, in_class):
                    continue
                if kind == "insert":
                    out.append((path, sp))
                elif kind == "delete" and isinstance(st, ast.Expr) and isinstance(st.value, ast.Call):
                    out.append((path, sp))
                elif kind == "move" and sp[2] >= 1:
                    resolved = _resolve(tree, sp)
                    assert resolved is not None
                    lst, idx = resolved
                    prev = lst[idx - 1]
                    top = not sp[0] and sp[1] == "body"
                    defs = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
                    if isinstance(prev, ast.stmt) and not (top and (isinstance(st, defs) or isinstance(prev, defs))):
                        out.append((path, sp))
    return out


def choose_edit(ref: dict[str, ast.Module], program: str, cycle: int, side: str) -> dict[str, Any]:
    rng = random.Random(f"{SEED}|{program}|{cycle}|{side}")
    order = rng.sample(KINDS, len(KINDS))
    for kind in order:
        cands = edit_candidates(ref, kind)
        if cands:
            target = rng.choice(cands)
            spec: dict[str, Any] = {"kind": kind, "file": target[0], "order": order, "candidates": len(cands)}
            if kind == "rename":
                spec |= {"old": target[1], "new": f"{target[1]}_e{cycle}{side[0]}"}
            elif kind == "literal":
                spec |= {"ordinal": target[1], "old": target[2], "new": target[2] + 1}
            else:
                spec["path"] = target[1]
                if kind == "insert":
                    spec["marker"] = f"edit-{cycle}-{side}"
            return spec
    return {"kind": None, "file": None, "order": order, "candidates": 0}


def _print_stmt(marker: str) -> ast.stmt:
    return ast.Expr(ast.Call(ast.Name("print", ast.Load()), [ast.Constant(marker)], []))


def oracle_apply(ref: dict[str, ast.Module], spec: dict[str, Any]) -> None:
    """Применяет правку к эталонному AST (на месте)."""
    if spec["kind"] is None:
        return
    tree = ref[spec["file"]]
    kind = spec["kind"]
    if kind == "rename":
        for n in ast.walk(tree):
            if isinstance(n, ast.Name) and n.id == spec["old"]:
                n.id = spec["new"]
    elif kind == "literal":
        _int_constants(tree)[spec["ordinal"]].value = spec["new"]
    else:
        resolved = _resolve(tree, spec["path"])
        assert resolved is not None
        lst, idx = resolved
        if kind == "insert":
            lst.insert(idx + 1, _print_stmt(spec["marker"]))
        elif kind == "delete":
            del lst[idx]
            if not lst:
                lst.append(ast.Pass())
        elif kind == "move":
            lst[idx - 1], lst[idx] = lst[idx], lst[idx - 1]
    ast.fix_missing_locations(tree)


# ============================================================================ правки в блоках (как пользователь Blockly)

def _links(ws: dict[str, Any]) -> dict[str, tuple[dict[str, Any], tuple[Any, ...]]]:
    tops = ws["blocks"]["blocks"]
    links: dict[str, tuple[dict[str, Any], tuple[Any, ...]]] = {}
    stack: list[tuple[dict[str, Any], tuple[Any, ...]]] = [(t, ("top", tops, i)) for i, t in enumerate(tops)]
    while stack:
        b, link = stack.pop()
        links[str(b.get("id"))] = (b, link)
        for name, inp in (b.get("inputs") or {}).items():
            c = (inp or {}).get("block")
            if isinstance(c, dict):
                stack.append((c, ("input", b, name)))
        n = (b.get("next") or {}).get("block")
        if isinstance(n, dict):
            stack.append((n, ("next", b)))
    return links


def _set_link(link: tuple[Any, ...], block: dict[str, Any] | None, old: dict[str, Any]) -> None:
    if link[0] == "top":
        tops, i = link[1], link[2]
        if block is None:
            tops.pop(i)
        else:
            for k in ("x", "y"):
                if k in old:
                    block[k] = old.pop(k)
            tops[i] = block
    elif link[0] == "next":
        if block is None:
            link[1].pop("next", None)
        else:
            link[1]["next"] = {"block": block}
    else:
        if block is None:
            link[1]["inputs"].pop(link[2], None)
        else:
            link[1]["inputs"][link[2]] = {"block": block}


def _detach(ws: dict[str, Any], bid: str) -> dict[str, Any]:
    b, link = _links(ws)[bid]
    nxt = (b.pop("next", None) or {}).get("block")
    _set_link(link, nxt, b)
    return b


def _insert_before(ws: dict[str, Any], target_id: str, new: dict[str, Any]) -> None:
    t, link = _links(ws)[target_id]
    _set_link(link, new, t)
    new["next"] = {"block": t}


def _insert_after(ws: dict[str, Any], anchor_id: str, new: dict[str, Any]) -> None:
    a, _link = _links(ws)[anchor_id]
    if a.get("type", "").startswith("procedures_def"):  # у определения процедуры нет соединения next
        new["x"] = a.get("x", 20)
        new["y"] = a.get("y", 0) + 1
        ws["blocks"]["blocks"].append(new)
        return
    if a.get("next"):
        new["next"] = a["next"]
    a["next"] = {"block": new}


def _stmt_block_id(ws: dict[str, Any], stmt: ast.stmt) -> str | None:
    starts = {stmt.lineno} | {d.lineno for d in getattr(stmt, "decorator_list", []) or []}
    prefixes = tuple(f"b-{ln}-{stmt.col_offset}-" for ln in sorted(starts))
    for b, _p, is_stmt in iter_blocks(ws):
        # код-блок целой инструкции перемещается и удаляется в Blockly как любой блок-инструкция
        if is_stmt and str(b.get("id", "")).startswith(prefixes) and b.get("type") != "bc_comment":
            return str(b["id"])
    return None


def _safe_tokens(code: str) -> list[tokenize.TokenInfo]:
    try:
        return list(tokenize.generate_tokens(io.StringIO(code).readline))
    except (tokenize.TokenError, SyntaxError):
        return []


def blocks_apply(ws: dict[str, Any], src_tree: ast.Module, spec: dict[str, Any]) -> str:
    """Правка рабочего пространства блоков файла; ``src_tree`` — AST текста, из которого импортированы блоки.

    Возвращает исход: ``applied`` | ``edit_not_located`` | ``edit_in_raw``.
    """
    kind = spec["kind"]
    raw_lines: set[int] = set()
    for b, _p, _s in iter_blocks(ws):
        if b.get("type") == "bc_raw_python":
            parts = str(b.get("id", "")).split("-")
            if len(parts) > 1 and parts[1].isdigit():
                raw_lines.add(int(parts[1]))

    def in_raw(node: ast.AST) -> bool:
        line = getattr(node, "lineno", None)
        return line is not None and any(
            isinstance(s, ast.stmt) and s.lineno in raw_lines and s.lineno <= line <= (s.end_lineno or s.lineno)
            for s in ast.walk(src_tree))

    if kind == "rename":
        hits = [v for v in ws.get("variables", []) if v.get("name") == spec["old"]]
        if not hits:
            in_code_block = any(b.get("type") == "bc_raw_python" and any(
                t.type == tokenize.NAME and t.string == spec["old"] for t in _safe_tokens(b["fields"]["CODE"]))
                for b, _p, _s in iter_blocks(ws))
            return "edit_in_raw" if in_code_block else "edit_not_located"
        for v in hits:
            v["name"] = spec["new"]
        return "applied"
    if kind == "literal":
        consts = _int_constants(src_tree)
        if spec["ordinal"] >= len(consts) or consts[spec["ordinal"]].value != spec["old"]:
            return "edit_not_located"
        c = consts[spec["ordinal"]]
        prefix = f"b-{c.lineno}-{c.col_offset}-"
        for b, _p, _s in iter_blocks(ws):
            if str(b.get("id", "")).startswith(prefix):
                if b.get("type") == "math_number":
                    b["fields"]["NUM"] = spec["new"]
                    return "applied"
                if b.get("type") == "bc_literal":
                    b["fields"]["CODE"] = str(spec["new"])
                    return "applied"
        return "edit_in_raw" if in_raw(c) else "edit_not_located"
    resolved = _resolve(src_tree, spec["path"])
    if resolved is None:
        return "edit_not_located"
    lst, idx = resolved
    stmt = lst[idx]
    bid = _stmt_block_id(ws, stmt)
    if bid is None:
        return "edit_in_raw" if in_raw(stmt) else "edit_not_located"
    if kind == "insert":
        marker = spec["marker"]
        _insert_after(ws, bid, {"type": "text_print", "id": f"edit-{marker}",
                                "inputs": {"TEXT": {"block": {"type": "text", "id": f"edit-{marker}-t",
                                                              "fields": {"TEXT": marker}}}}})
    elif kind == "delete":
        _detach(ws, bid)
    elif kind == "move":
        prev_id = _stmt_block_id(ws, lst[idx - 1])
        if prev_id is None:
            return "edit_in_raw" if in_raw(lst[idx - 1]) else "edit_not_located"
        moved = _detach(ws, bid)
        _insert_before(ws, prev_id, moved)
    return "applied"


# ============================================================================ правки в тексте (как пользователь редактора)

def _stmt_lines(stmt: ast.stmt) -> tuple[int, int]:
    decs = getattr(stmt, "decorator_list", None) or []
    return min([stmt.lineno] + [d.lineno for d in decs]), stmt.end_lineno or stmt.lineno


def _shares_lines(tree: ast.AST, stmt: ast.stmt) -> bool:
    """Делит ли инструкция строки с другой инструкцией, кроме своих предков и потомков (``a; b``)."""
    lo, hi = _stmt_lines(stmt)
    inner = {id(n) for n in ast.walk(stmt)}
    ancestors: set[int] = set()

    def find(node: ast.AST, chain: list[int]) -> bool:
        if node is stmt:
            ancestors.update(chain)
            return True
        return any(find(c, chain + [id(node)]) for c in ast.iter_child_nodes(node))

    find(tree, [])
    for n in ast.walk(tree):
        if not isinstance(n, ast.stmt) or id(n) in inner or id(n) in ancestors:
            continue
        nlo, nhi = _stmt_lines(n)
        if nlo <= hi and lo <= nhi:
            return True
    return False


def text_apply(code: str, spec: dict[str, Any]) -> tuple[str, str]:
    """Текстовая правка ``code``; возвращает (новый текст, исход)."""
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return code, "edit_not_located"
    kind = spec["kind"]
    lines = code.splitlines(keepends=True)
    if kind == "rename":
        toks = [t for t in tokenize.generate_tokens(io.StringIO(code).readline)
                if t.type == tokenize.NAME and t.string == spec["old"]]
        if not toks:
            return code, "edit_not_located"
        for t in sorted(toks, key=lambda t: t.start, reverse=True):
            (ln, col), (_l2, col2) = t.start, t.end
            s = lines[ln - 1]
            lines[ln - 1] = s[:col] + spec["new"] + s[col2:]
        return "".join(lines), "applied"
    if kind == "literal":
        consts = _int_constants(tree)
        if spec["ordinal"] >= len(consts) or consts[spec["ordinal"]].value != spec["old"]:
            return code, "edit_not_located"
        c = consts[spec["ordinal"]]
        if c.end_lineno != c.lineno or c.end_col_offset is None:
            return code, "edit_not_located"
        raw = lines[c.lineno - 1].encode("utf-8")
        lines[c.lineno - 1] = (raw[:c.col_offset] + str(spec["new"]).encode() + raw[c.end_col_offset:]).decode("utf-8")
        return "".join(lines), "applied"
    resolved = _resolve(tree, spec["path"])
    if resolved is None:
        return code, "edit_not_located"
    lst, idx = resolved
    stmt = lst[idx]
    if _shares_lines(tree, stmt):
        return code, "edit_not_located"
    lo, hi = _stmt_lines(stmt)
    indent = " " * stmt.col_offset
    if kind == "insert":
        lines.insert(hi, f'{indent}print("{spec["marker"]}")\n')
    elif kind == "delete":
        lines[lo - 1:hi] = [f"{indent}pass\n"] if len(lst) == 1 else []
    elif kind == "move":
        prev = lst[idx - 1]
        if _shares_lines(tree, prev):
            return code, "edit_not_located"
        plo, phi = _stmt_lines(prev)
        lines[plo - 1:hi] = lines[lo - 1:hi] + lines[phi:lo - 1] + lines[plo - 1:phi]
    if lines and not lines[-1].endswith("\n"):
        lines[-1] += "\n"
    return "".join(lines), "applied"


# ============================================================================ сравнения

def _dump(code: str) -> str | None:
    try:
        return ast.dump(ast.parse(code))
    except SyntaxError:
        return None


def ast_diff_lines(a: str | None, b: str | None) -> int:
    if a is None or b is None:
        return -1
    da = ast.dump(ast.parse(a), indent=1).splitlines()
    db = ast.dump(ast.parse(b), indent=1).splitlines()
    return sum(1 for ln in difflib.unified_diff(da, db, lineterm="", n=0)
               if ln[:1] in "+-" and not ln.startswith(("+++", "---")))


def _norm_diff(ref: str, prod: str) -> str:
    """Разница нормализованных текстов (``ast.unparse``) эталона и продукта."""
    def norm(x: str) -> list[str]:
        try:
            return ast.unparse(ast.parse(x)).splitlines(keepends=True)
        except SyntaxError:
            return x.splitlines(keepends=True)

    return "".join(list(difflib.unified_diff(norm(ref), norm(prod), "reference", "product", n=0))[:20])[:1500]


def files_ast_equal(a: Files, b: Files) -> bool:
    return set(a) == set(b) and all(_dump(a[p]) is not None and _dump(a[p]) == _dump(b[p]) for p in a)


def upg_signature(files: Files) -> tuple[set[tuple[str, str]], set[tuple[str, str, str]]]:
    g = analyze_project(files, PID).graph
    names = {n.id: n.qualname for n in g.nodes}
    nodes = {(n.kind.value, n.qualname) for n in g.nodes}
    edges = {(e.kind.value, names.get(e.source, e.source), names.get(e.target, e.target)) for e in g.edges}
    return nodes, edges


def jaccard(a: set[Any], b: set[Any]) -> float:
    return 1.0 if not a and not b else round(len(a & b) / len(a | b), 4)


def same_exec(x: dict[str, Any], y: dict[str, Any]) -> bool:
    return x["outcome"] == y["outcome"] and x["stdout"] == y["stdout"]


# ============================================================================ статистика

def wilson(k: int, n: int, z: float = 1.959964) -> dict[str, Any]:
    if n == 0:
        return {"k": 0, "n": 0, "p": None, "lo": None, "hi": None}
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / den
    return {"k": k, "n": n, "p": round(p, 4), "lo": round(max(0.0, centre - half), 4),
            "hi": round(min(1.0, centre + half), 4)}


def bootstrap_ratio(nums: list[int], dens: list[int], reps: int = 2000) -> dict[str, Any]:
    n = len(nums)
    if n == 0 or sum(dens) == 0:
        return {"value": None, "lo": None, "hi": None, "programs": n}
    rng = random.Random(SEED)
    vals = []
    for _ in range(reps):
        idx = [rng.randrange(n) for _ in range(n)]
        d = sum(dens[i] for i in idx)
        if d:
            vals.append(sum(nums[i] for i in idx) / d)
    vals.sort()
    return {"value": round(sum(nums) / sum(dens), 4), "lo": round(vals[int(0.025 * len(vals))], 4),
            "hi": round(vals[min(len(vals) - 1, int(0.975 * len(vals)))], 4), "programs": n}


def p95(xs: list[float]) -> float:
    s = sorted(xs)
    return round(s[min(len(s) - 1, max(0, int(round(0.95 * (len(s) - 1)))))], 3)


# ============================================================================ одна программа

class Timer:
    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []

    def call(self, op: str, program: str, level: str, path: str, fn: Any, *args: Any, **kw: Any) -> Any:
        t0 = time.perf_counter()
        r = fn(*args, **kw)
        self.rows.append({"program": program, "level": level, "op": op, "file": path,
                          "ms": round((time.perf_counter() - t0) * 1000, 3)})
        return r


def _convert_all(files: Files, prog_id: str, level: str, timer: Timer) -> dict[str, Any]:
    """Импорт всех файлов (с графом проекта, как маршрут продукта) и генерация без правок."""
    out: dict[str, Any] = {"imported": {}, "generated": {}, "errors": [], "graph": None}
    try:
        out["graph"] = analyze_project(files, PID).graph
    except Exception as e:  # noqa: BLE001
        out["errors"].append({"stage": "analyze", "error": f"{type(e).__name__}: {e}"[:200]})
    for path, code in sorted(files.items()):
        try:
            imp = timer.call("python_to_blocks", prog_id, level, path, python_to_blocks, code, path, PID,
                             graph=out["graph"])
            gen = timer.call("blocks_to_python", prog_id, level, path, blocks_to_python, imp.workspace)
        except Exception as e:  # noqa: BLE001
            out["errors"].append({"stage": "convert", "file": path, "error": f"{type(e).__name__}: {e}"[:200]})
            continue
        out["imported"][path] = imp
        out["generated"][path] = gen
    return out


def _conversion_stats(conv: dict[str, Any], files: Files) -> dict[str, Any]:
    stmt_blocks = raw = 0
    unsupported: set[str] = set()
    m = Counter()
    mapping_ok = True
    for path, imp in conv["imported"].items():
        for b, _p, is_stmt in iter_blocks(imp.workspace):
            if is_stmt and b.get("type") != "bc_comment":
                stmt_blocks += 1
                raw += b.get("type") == "bc_raw_python"
        unsupported |= {u["construct"] for u in imp.unsupported}
        mm = mapping_metrics(files[path], path, {"imported": imp, "generated": conv["generated"][path]})
        if mm is None:
            mapping_ok = False
            continue
        for k in ("truth_statements", "predicted_blocks", "pairs_correct", "upg_ids", "upg_ids_correct",
                  "upg_nodes_expected", "upg_nodes_with_block"):
            m[k] += mm[k]
    # вклад блоков в UPG (как маршрут импорта продукта)
    maps = exact = dangling = issues = 0
    graph = conv["graph"]
    if graph is not None:
        node_ids = {n.id for n in graph.nodes}
        merged = graph
        for path, imp in conv["imported"].items():
            contrib = build_block_contribution(PID, path, imp.workspace, imp.source_map, files[path], merged)
            for e in contrib.edges:
                if e.kind == EdgeKind.MAPS_TO and e.file_version == file_version(files[path]):
                    maps += 1
                    exact += e.attrs.get("match") == "exact"
                    dangling += e.target not in node_ids
            merged = merge_contribution(merged, contrib, Origin.BLOCKS)
        issues = len(validate_graph(merged))
    return {"stmt_blocks": stmt_blocks, "raw_blocks": raw, "unsupported": sorted(unsupported),
            "mapping_computed": mapping_ok, **dict(m), "maps_to": maps, "maps_to_exact": exact,
            "maps_to_dangling": dangling, "upg_issues": issues}


def run_program(prog: Program, entry: dict[str, Any], timer: Timer) -> dict[str, Any]:
    pid, level = prog.id, entry["level"]
    T: Files = dict(prog.files)
    ref: dict[str, ast.Module] = {p: ast.parse(c) for p, c in T.items()}
    cpy0 = run_cpython(T)
    cycles: list[dict[str, Any]] = []
    edits: list[dict[str, Any]] = []

    for k in range(0, CYCLES + 1):
        row: dict[str, Any] = {"program": pid, "level": level, "raw_python": entry["raw_python"], "cycle": k}
        conv = _convert_all(T, pid, level, timer)
        regen: Files = {p: g.code for p, g in conv["generated"].items()}
        row["conversion_errors"] = conv["errors"]
        row["conversion_ok"] = not conv["errors"] and all(_dump(c) is not None for c in regen.values())
        row |= _conversion_stats(conv, T)
        row["ast_roundtrip"] = row["conversion_ok"] and files_ast_equal(regen, T)
        if k == 0:
            # «сразу после конвертации»: программа после одного преобразования против исходной
            ref_files = dict(prog.files)
            row["ast_e2e"] = row["ast_roundtrip"]
            row["ast_diff_lines"] = sum(ast_diff_lines(regen.get(p), ref_files[p]) for p in ref_files)
            prod_files = regen if row["conversion_ok"] else T
            row["after_block_edit_ast"] = None
            row["idempotent"] = None
        else:
            # ---- правка в блоках
            spec_b = choose_edit(ref, pid, k, "blocks")
            ws_edit = {p: copy.deepcopy(imp.workspace) for p, imp in conv["imported"].items()}
            status_b = "not_applicable"
            if spec_b["kind"] is not None:
                f = spec_b["file"]
                if f in ws_edit:
                    status_b = blocks_apply(ws_edit[f], ast.parse(T[f]), spec_b)
                else:
                    status_b = "edit_not_located"
            oracle_apply(ref, spec_b)
            ref_after_b = {p: ast.unparse(t) for p, t in ref.items()}
            t_prime: Files = {}
            for p in T:
                if p in ws_edit:
                    try:
                        t_prime[p] = timer.call("blocks_to_python", pid, level, p, blocks_to_python, ws_edit[p]).code
                    except Exception as e:  # noqa: BLE001
                        row["conversion_errors"].append({"stage": "generate_after_edit", "file": p,
                                                         "error": f"{type(e).__name__}: {e}"[:200]})
                        row["conversion_ok"] = False
                        t_prime[p] = T[p]
                else:
                    t_prime[p] = T[p]
            row["after_block_edit_ast"] = files_ast_equal(t_prime, ref_after_b)
            # модель согласования: после правки блоков файл должен быть blocks_edited (или in_sync, если AST не изменился)
            sync_ok = True
            sync_states: dict[str, str] = {}
            for p in conv["imported"]:
                gen0 = conv["generated"][p].code
                st = detect_divergence(T[p], {"workspace": ws_edit[p], "code_version": file_version(T[p]),
                                              "generated_hash": file_version(gen0), "last_source": "code"},
                                       base_code=T[p], path=p)["state"]
                sync_states[p] = st
                changed = _dump(t_prime[p]) != _dump(gen0)
                sync_ok &= st == ("blocks_edited" if changed else "in_sync")
            row["sync_after_block_edit_ok"] = sync_ok
            row["sync_after_block_edit_states"] = sync_states
            # ---- правка в тексте
            spec_t = choose_edit(ref, pid, k, "text")
            new_T = dict(t_prime)
            status_t = "not_applicable"
            if spec_t["kind"] is not None:
                f = spec_t["file"]
                new_T[f], status_t = text_apply(t_prime[f], spec_t)
            oracle_apply(ref, spec_t)
            # модель согласования: после правки текста — code_edited/unsupported для файла правки, иначе in_sync
            sync_ok = True
            for p in new_T:
                if p not in ws_edit:
                    continue
                st = detect_divergence(new_T[p], {"workspace": ws_edit[p], "code_version": file_version(t_prime[p]),
                                                  "generated_hash": file_version(t_prime[p]),
                                                  "last_source": "blocks"}, base_code=t_prime[p], path=p)["state"]
                changed = _dump(new_T[p]) != _dump(t_prime[p])
                sync_ok &= (st in ("code_edited", "unsupported")) if changed else st == "in_sync"
            row["sync_after_text_edit_ok"] = sync_ok
            # идемпотентность генератора на T'
            idem = True
            for p, code in t_prime.items():
                try:
                    idem &= blocks_to_python(python_to_blocks(code, p).workspace).code == code
                except Exception:  # noqa: BLE001
                    idem = False
            row["idempotent"] = idem
            for side, spec, status in (("blocks", spec_b, status_b), ("text", spec_t, status_t)):
                edits.append({"program": pid, "level": level, "raw_python": entry["raw_python"], "cycle": k,
                              "side": side, "kind": spec["kind"], "file": spec["file"], "status": status,
                              "candidates": spec["candidates"],
                              "target": {kk: (list(map(str, v)) if kk == "path" else v) for kk, v in spec.items()
                                         if kk in ("old", "new", "path", "ordinal", "marker")}})
            row["edit_blocks"] = f"{spec_b['kind']}:{status_b}"
            row["edit_text"] = f"{spec_t['kind']}:{status_t}"
            T = new_T
            ref_files = {p: ast.unparse(t) for p, t in ref.items()}
            row["ast_e2e"] = files_ast_equal(T, ref_files)
            row["ast_diff_lines"] = sum(ast_diff_lines(T.get(p), ref_files[p]) for p in ref_files)
            prod_files = T
        # ---- UPG продукта против UPG эталона
        try:
            pn, pe = upg_signature(prod_files)
            rn, re_ = upg_signature(ref_files)
            row["upg_nodes_equal"] = pn == rn
            row["upg_edges_equal"] = pe == re_
            row["upg_nodes_jaccard"] = jaccard(pn, rn)
            row["upg_edges_jaccard"] = jaccard(pe, re_)
        except Exception as e:  # noqa: BLE001
            row["upg_error"] = f"{type(e).__name__}: {e}"[:200]
            row["upg_nodes_equal"] = row["upg_edges_equal"] = False
        # ---- исполнение
        cp_ref = cpy0 if k == 0 else run_cpython(ref_files)
        cp_prod = run_cpython(prod_files)
        sb_prod = run_sandbox(prod_files)
        row |= {"cpython_ref": cp_ref["outcome"], "cpython_prod": cp_prod["outcome"], "sandbox_prod": sb_prod["outcome"],
                "sandbox_error": sb_prod["error"], "sandbox_unsupported": sb_prod["unsupported"],
                "exec_conv_equal": same_exec(cp_prod, cp_ref), "exec_e2e_equal": same_exec(sb_prod, cp_ref),
                "exec_interp_equal": same_exec(sb_prod, cp_prod),
                "stdout_ref_chars": len(cp_ref["stdout"]), "sandbox_ms": sb_prod["ms"], "cpython_ms": cp_prod["ms"]}
        if not row["exec_conv_equal"] or not row["exec_e2e_equal"]:
            row["stdout_diff"] = "".join(list(difflib.unified_diff(
                cp_ref["stdout"].splitlines(keepends=True), sb_prod["stdout"].splitlines(keepends=True),
                "cpython_ref", "sandbox_prod", n=0))[:12])[:1500]
        if row["ast_e2e"] is False:
            row["text_diff"] = {p: _norm_diff(ref_files[p], prod_files.get(p, "")) for p in ref_files
                                if _dump(prod_files.get(p, "")) != _dump(ref_files[p])}
        cycles.append(row)

    # ---- контроль: три цикла чистого преобразования без правок
    C = dict(prog.files)
    ctrl: dict[str, Any] = {"program": pid, "level": level, "raw_python": entry["raw_python"]}
    texts = []
    for j in range(1, CYCLES + 1):
        nxt: Files = {}
        for p, code in sorted(C.items()):
            try:
                nxt[p] = blocks_to_python(python_to_blocks(code, p, PID).workspace).code
            except Exception:  # noqa: BLE001
                nxt[p] = code
                ctrl.setdefault("errors", []).append(j)
        C = nxt
        texts.append(C)
        ctrl[f"ast_equal_c{j}"] = files_ast_equal(C, prog.files)
    ctrl["text_fixpoint_from_c1"] = texts[0] == texts[1] == texts[2]
    ctrl["identical_to_source_c3"] = texts[2] == prog.files
    sb = run_sandbox(C)
    cp = run_cpython(C)
    ctrl["exec_conv_equal_c3"] = same_exec(cp, cpy0)
    ctrl["exec_e2e_equal_c3"] = same_exec(sb, cpy0)
    return {"cycles": cycles, "edits": edits, "control": ctrl}


# ============================================================================ агрегаты

def aggregate(cycles: list[dict[str, Any]], edits: list[dict[str, Any]], controls: list[dict[str, Any]],
              timings: list[dict[str, Any]]) -> dict[str, Any]:
    levels = ["L1", "L2", "L3"]
    groups: dict[str, Any] = {"all": lambda r: True, **{lv: (lambda r, lv=lv: r["level"] == lv) for lv in levels},
                              "raw": lambda r: r["raw_python"], "blocks_only": lambda r: not r["raw_python"]}
    bool_metrics = ("conversion_ok", "ast_roundtrip", "after_block_edit_ast", "ast_e2e", "idempotent",
                    "sync_after_block_edit_ok", "sync_after_text_edit_ok", "upg_nodes_equal", "upg_edges_equal",
                    "exec_conv_equal", "exec_e2e_equal", "exec_interp_equal")
    by_cycle: dict[str, Any] = {}
    for g, pred in groups.items():
        by_cycle[g] = {}
        for k in range(0, CYCLES + 1):
            rs = [r for r in cycles if r["cycle"] == k and pred(r)]
            entry: dict[str, Any] = {"programs": len(rs)}
            for m in bool_metrics:
                vals = [r[m] for r in rs if r.get(m) is not None]
                entry[m] = wilson(sum(bool(v) for v in vals), len(vals))
            stmt = sum(r["stmt_blocks"] for r in rs)
            entry["raw_share"] = round(sum(r["raw_blocks"] for r in rs) / stmt, 4) if stmt else None
            mrs = [r for r in rs if r.get("mapping_computed")]
            entry["mapping_precision"] = bootstrap_ratio([r.get("pairs_correct", 0) for r in mrs],
                                                         [r.get("predicted_blocks", 0) for r in mrs])
            entry["mapping_recall"] = bootstrap_ratio([r.get("pairs_correct", 0) for r in mrs],
                                                      [r.get("truth_statements", 0) for r in mrs])
            entry["mapping_not_computed"] = len(rs) - len(mrs)
            entry["upg_id_precision"] = bootstrap_ratio([r.get("upg_ids_correct", 0) for r in mrs],
                                                        [r.get("upg_ids", 0) for r in mrs])
            entry["upg_id_recall"] = bootstrap_ratio([r.get("upg_nodes_with_block", 0) for r in mrs],
                                                     [r.get("upg_nodes_expected", 0) for r in mrs])
            entry["maps_to"] = sum(r["maps_to"] for r in rs)
            entry["maps_to_exact"] = sum(r["maps_to_exact"] for r in rs)
            entry["maps_to_dangling"] = sum(r["maps_to_dangling"] for r in rs)
            entry["upg_issues"] = sum(r["upg_issues"] for r in rs)
            diffs = [r["ast_diff_lines"] for r in rs if r["ast_diff_lines"] >= 0]
            entry["ast_diff_lines_mean"] = round(statistics.mean(diffs), 3) if diffs else None
            entry["ast_diff_lines_max"] = max(diffs) if diffs else None
            by_cycle[g][str(k)] = entry
    # дополнительный (post hoc) срез: циклы, до которых включительно все правки применены в продукте
    blocked = {(e["program"], e["cycle"]) for e in edits if e["status"] in ("edit_in_raw", "edit_not_located")}
    clean_rows = [r for r in cycles if not any((r["program"], c) in blocked for c in range(1, r["cycle"] + 1))]
    by_cycle_clean: dict[str, Any] = {}
    for g, pred in groups.items():
        by_cycle_clean[g] = {}
        for k in range(0, CYCLES + 1):
            rs = [r for r in clean_rows if r["cycle"] == k and pred(r)]
            by_cycle_clean[g][str(k)] = {"programs": len(rs), **{m: wilson(sum(bool(r[m]) for r in rs), len(rs))
                                                                 for m in ("ast_e2e", "exec_conv_equal",
                                                                           "exec_e2e_equal")}}
    # дрейф: цикл первого расхождения и сохранение расхождения
    drift = []
    for pid in sorted({r["program"] for r in cycles}):
        rs = sorted((r for r in cycles if r["program"] == pid), key=lambda r: r["cycle"])
        bad = [r["cycle"] for r in rs if not r["ast_e2e"]]
        drift.append({"program": pid, "level": rs[0]["level"], "first_divergence_cycle": bad[0] if bad else None,
                      "divergent_cycles": bad, "persistent": bool(bad) and bad == list(range(bad[0], CYCLES + 1))})
    edit_stats = {}
    for side in ("blocks", "text"):
        es = [e for e in edits if e["side"] == side]
        edit_stats[side] = {"by_kind": dict(Counter(str(e["kind"]) for e in es)),
                            "by_status": dict(Counter(e["status"] for e in es)),
                            "by_kind_status": dict(Counter(f"{e['kind']}:{e['status']}" for e in es))}
    ctrl = {}
    for g, pred in groups.items():
        cs = [c for c in controls if pred(c)]
        ctrl[g] = {m: wilson(sum(bool(c[m]) for c in cs), len(cs)) for m in
                   ("ast_equal_c1", "ast_equal_c3", "text_fixpoint_from_c1", "identical_to_source_c3",
                    "exec_conv_equal_c3", "exec_e2e_equal_c3")}
    perf = {}
    for op in ("python_to_blocks", "blocks_to_python"):
        perf[op] = {}
        for lv in ["all", *levels]:
            xs = [t["ms"] for t in timings if t["op"] == op and (lv == "all" or t["level"] == lv)]
            if xs:
                perf[op][lv] = {"n": len(xs), "median_ms": round(statistics.median(xs), 3), "p95_ms": p95(xs),
                                "max_ms": round(max(xs), 3)}
    sb = [r["sandbox_ms"] for r in cycles]
    perf["sandbox_run_ms"] = {"n": len(sb), "median_ms": round(statistics.median(sb), 1), "p95_ms": p95(sb)}
    # границы подмножества
    first = [r for r in cycles if r["cycle"] == 0]
    construct_programs = Counter(c for r in first for c in r["unsupported"])
    bounds = {}
    for c, n in construct_programs.most_common():
        progs = {r["program"] for r in first if c in r["unsupported"]}
        rs = [r for r in cycles if r["program"] in progs and r["cycle"] > 0]
        bounds[c] = {"programs": n, "cycles_ast_e2e_fail": sum(not r["ast_e2e"] for r in rs),
                     "cycles_exec_conv_fail": sum(not r["exec_conv_equal"] for r in rs),
                     "cycles_exec_e2e_fail": sum(not r["exec_e2e_equal"] for r in rs), "cycles": len(rs)}
    return {"by_cycle": by_cycle, "by_cycle_edits_applied": by_cycle_clean, "drift": drift, "edits": edit_stats, "control": ctrl, "performance": perf,
            "boundaries": bounds}


def run(tag: str = "", limit: int | None = None) -> dict[str, Any]:
    dataset = load_dataset()
    if limit:
        dataset = dataset[:limit]
    timer = Timer()
    cycles: list[dict[str, Any]] = []
    edits: list[dict[str, Any]] = []
    controls: list[dict[str, Any]] = []
    t0 = time.perf_counter()
    for i, (prog, entry) in enumerate(dataset, 1):
        res = run_program(prog, entry, timer)
        cycles += res["cycles"]
        edits += res["edits"]
        controls.append(res["control"])
        bad = [r["cycle"] for r in res["cycles"] if not (r["ast_e2e"] and r["exec_conv_equal"])]
        print(f"[{i}/{len(dataset)}] {prog.id} {entry['level']} расхождения в циклах: {bad}", flush=True)
    summary = aggregate(cycles, edits, controls, timer.rows)
    sfx = f"_{tag}" if tag else ""
    OUT.mkdir(parents=True, exist_ok=True)
    env = environment()
    meta = {"protocol": "docs/RESEARCH/UPG_SYNC_PROTOCOL.md", "seed": SEED, "cycles": CYCLES,
            "programs": len(dataset), "limits": EXEC_LIMITS.model_dump(), "cpython_timeout_s": CPYTHON_TIMEOUT,
            "wall_s": round(time.perf_counter() - t0, 1), "environment": env}
    (OUT / f"upg_sync_summary{sfx}.json").write_text(
        json.dumps({"meta": meta, **summary}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (OUT / f"upg_sync_raw{sfx}.json").write_text(
        json.dumps({"meta": {k: v for k, v in meta.items() if k != "environment"}, "cycles": cycles,
                    "edits": edits, "control": controls}, ensure_ascii=False, indent=1, default=str) + "\n",
        encoding="utf-8")
    flat = [{k: (";".join(v) if isinstance(v, list) and all(isinstance(x, str) for x in v) else v)
             for k, v in r.items() if k not in ("text_diff", "stdout_diff", "conversion_errors",
                                                 "sync_after_block_edit_states")} for r in cycles]
    _save_csv(OUT / f"upg_sync_cycles{sfx}.csv", flat)
    _save_csv(OUT / f"upg_sync_edits{sfx}.csv", edits)
    _save_csv(OUT / f"upg_sync_control{sfx}.csv", controls)
    _save_csv(OUT / f"upg_sync_timings{sfx}.csv", timer.rows)
    return {"programs": len(dataset), "wall_s": meta["wall_s"],
            "ast_e2e_cycle3": summary["by_cycle"]["all"][str(CYCLES)]["ast_e2e"],
            "exec_conv_cycle3": summary["by_cycle"]["all"][str(CYCLES)]["exec_conv_equal"]}


def _save_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    # common.save_csv пишет в docs/RESEARCH/results; здесь — каталог backend/research/results
    import csv

    fields: list[str] = []
    for r in rows:
        for k in r:
            if k not in fields:
                fields.append(k)
    with path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, lineterminator="\n")  # LF, как в git (контрольные суммы)
        w.writeheader()
        for r in rows:
            w.writerow({k: (json.dumps(v, ensure_ascii=False) if isinstance(v, list | dict) else v)
                        for k, v in r.items()})



def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--manifest", action="store_true", help="пересобрать манифест датасета и выйти")
    ap.add_argument("--tag", default="", help="суффикс файлов результатов")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args(argv)
    if args.manifest:
        m = build_manifest()
        print(json.dumps(m["counts"], ensure_ascii=False, indent=1))
        for e in m["programs"]:
            if not e["included"]:
                print("исключено:", e["id"], "—", e["exclude_reason"])
        return 0
    print(json.dumps(run(args.tag, args.limit), ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
