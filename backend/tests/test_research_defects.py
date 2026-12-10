"""Регрессионные тесты дефектов, найденных исследованием (docs/RESEARCH/RESEARCH_REPORT.md, раздел «Дефекты»).

* D1 — ``iter_blocks`` относил блок-значение во входе ``ELSE`` блока ``logic_ternary`` к инструкциям;
* D2 — разрешение ``self.method()`` через несколько уровней наследования зависело от порядка файлов;
* D3 — квадратичное время ``analyze_project`` на больших проектах;
* D4 — квадратичное время ``python_to_blocks`` на больших файлах (``ast.get_source_segment``).
"""

from __future__ import annotations

import ast
import time

import pytest

from blockcode.blocks import python_to_blocks
from blockcode.blocks.blocks2py import iter_blocks
from blockcode.blocks.py2blocks import _Converter
from blockcode.blocks.sync import build_block_contribution
from blockcode.core.analyzer import analyze_project


def test_d1_ternary_else_value_is_not_a_statement_block() -> None:
    code = "label = 'да' if flag else 'нет'\nresult = a + b if ok else c - d\n"
    imported = python_to_blocks(code, "main.py", "d1")
    stmt = [b["type"] for b, _p, is_stmt in iter_blocks(imported.workspace) if is_stmt]
    assert stmt == ["variables_set", "variables_set"]
    # во вкладе блоков в UPG нет лишних узлов Block для выражений
    contribution = build_block_contribution("d1", "main.py", imported.workspace, imported.source_map, code, None)
    blocks = [n.attrs["block_type"] for n in contribution.nodes if n.kind.value == "Block"]
    assert blocks == ["variables_set", "variables_set"]


def test_d1_controls_if_else_is_still_a_statement_input() -> None:
    imported = python_to_blocks("if x:\n    a = 1\nelse:\n    b = 2\n", "main.py", "d1")
    stmt = sorted(b["type"] for b, _p, is_stmt in iter_blocks(imported.workspace) if is_stmt)
    assert stmt == ["controls_if", "variables_set", "variables_set"]


@pytest.mark.parametrize("names", [("a_child", "m_mid", "z_base"), ("z_child", "m_mid", "a_base")])
def test_d2_inherited_self_call_independent_of_file_order(names: tuple[str, str, str]) -> None:
    child, mid, base = names
    files = {
        f"{child}.py": f"from {mid} import Mid\n\n\nclass Child(Mid):\n    def run(self):\n"
                       f"        return self.base_method() + self.mid_method()\n",
        f"{mid}.py": f"from {base} import Base\n\n\nclass Mid(Base):\n    def mid_method(self):\n        return 2\n",
        f"{base}.py": "class Base:\n    def base_method(self):\n        return 1\n",
    }
    result = analyze_project(files, "d2")
    nodes = {n.id: n.qualname for n in result.graph.nodes}
    calls = {(nodes[e.source], nodes[e.target]) for e in result.graph.edges if e.kind.value == "CALLS"}
    assert calls == {(f"{child}.Child.run", f"{base}.Base.base_method"),
                     (f"{child}.Child.run", f"{mid}.Mid.mid_method")}
    assert not result.unresolved_calls


def _synthetic(n: int) -> dict[str, str]:
    files = {}
    for i in range(n):
        imp = f"from m{i - 1} import f{i - 1}, C{i - 1}\n" if i else ""
        body = "".join(f"def g{i}_{j}(x):\n    return f{i}(x + {j})\n" for j in range(10))
        base = f"C{i - 1}" if i else ""
        files[f"m{i}.py"] = (imp + f"def f{i}(x):\n    return {f'f{i - 1}(x)' if i else 'x'}\n" + body
                             + f"class C{i}({base}):\n    def a(self):\n        return self.b()\n"
                             + f"    def b{i}(self):\n        return 1\n    def b(self):\n        return self.b{i}()\n")
    return files


def test_d3_analyzer_scales_near_linearly() -> None:
    small, large = _synthetic(100), _synthetic(400)
    analyze_project(small, "d3")  # прогрев
    t0 = time.perf_counter()
    analyze_project(small, "d3")
    t_small = time.perf_counter() - t0
    t0 = time.perf_counter()
    res = analyze_project(large, "d3")
    t_large = time.perf_counter() - t0
    assert res.metrics["files"] == 400
    # До исправления: 400 файлов ≈ 23 с, отношение времён 400/100 ≈ 19 (квадратичный рост).
    assert t_large < 15
    assert t_large / max(t_small, 1e-3) < 10


def test_d4_segment_matches_stdlib_and_import_scales() -> None:
    code = "".join(f"def f{i}(a, b):\n    x = a[{i}:b] + 'строка {i}'\n    return x if a else -b\n\n\n"
                   for i in range(1500))
    tree = ast.parse(code)
    conv = _Converter(code, tree, {})
    for node in ast.walk(tree):
        if hasattr(node, "lineno"):
            assert conv._segment(node) == (ast.get_source_segment(code, node) or "")
    t0 = time.perf_counter()
    python_to_blocks(code, "big.py", "d4")
    # До исправления импорт файла такого размера (7500 строк) занимал десятки секунд
    assert time.perf_counter() - t0 < 20
