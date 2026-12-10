"""Метрики качества синхронизации (для тестов и исследования, BC-TC-012).

* ``roundtrip`` — ``ast.dump`` кода после Python → блоки → Python совпадает с исходным;
* ``statement_map_accuracy`` — доля блоков-инструкций, у которых фрагмент исходника по карте импорта
  (``line..end_line``) и фрагмент сгенерированного кода по карте генератора AST-эквивалентны;
* ``line_map_accuracy`` — доля непустых строк исходника (не только комментарий), для которых самый
  вложенный блок-инструкция, покрывающий строку, сопоставлен верно (по критерию выше).
"""

from __future__ import annotations

import ast
import textwrap
from typing import Any

from .blocks2py import blocks_to_python, iter_blocks
from .py2blocks import python_to_blocks


def _fragment(lines: list[str], start: int, end: int) -> ast.Module | None:
    chunk = lines[start - 1:end]
    if not chunk:
        return None
    indent = chunk[0][:len(chunk[0]) - len(chunk[0].lstrip())]
    text = "\n".join(ln[len(indent):] if ln.startswith(indent) else ln for ln in chunk)
    try:
        return ast.parse(textwrap.dedent(text) if not indent else text)
    except SyntaxError:
        return None


def fragments_match(src_lines: list[str], src_range: tuple[int, int], gen_lines: list[str],
                    gen_range: tuple[int, int]) -> bool:
    """Фрагменты эквивалентны; если в строке исходника несколько инструкций (``a = 1; b = 2``) —
    сгенерированная инструкция должна совпасть с одной из них."""
    a = _fragment(src_lines, *src_range)
    b = _fragment(gen_lines, *gen_range)
    if a is None or b is None:
        return False
    if ast.dump(a) == ast.dump(b):
        return True
    return len(b.body) == 1 and len(a.body) > 1 and ast.dump(b.body[0]) in {ast.dump(x) for x in a.body}


def roundtrip_report(code: str, path: str = "main.py") -> dict[str, Any]:
    imported = python_to_blocks(code, path)
    generated = blocks_to_python(imported.workspace)
    try:
        ast_equal = ast.dump(ast.parse(code)) == ast.dump(ast.parse(generated.code))
    except SyntaxError:
        ast_equal = code.rstrip("\n") == generated.code.rstrip("\n")
    src_lines = code.splitlines()
    gen_lines = generated.code.splitlines()
    imp_map = {e["block_id"]: e for e in imported.source_map}
    gen_map = {e["block_id"]: e for e in generated.source_map}
    statements: list[tuple[int, int, bool]] = []
    same_line = 0
    for block, _parent, is_stmt in iter_blocks(imported.workspace):
        bid = block.get("id")
        if not is_stmt or block.get("type") == "bc_comment" or bid not in imp_map or bid not in gen_map:
            continue
        a, b = imp_map[bid], gen_map[bid]
        ok = fragments_match(src_lines, (a["line"], a["end_line"]), gen_lines, (b["line"], b["end_line"]))
        statements.append((a["line"], a["end_line"], ok))
        same_line += a["line"] == b["line"]
    correct_stmt = sum(1 for *_, ok in statements if ok)
    code_lines = [i + 1 for i, ln in enumerate(src_lines) if ln.strip() and not ln.strip().startswith("#")]
    correct_lines = 0
    for ln in code_lines:
        covering = [s for s in statements if s[0] <= ln <= s[1]]
        if covering:
            innermost = min(covering, key=lambda s: s[1] - s[0])
            correct_lines += innermost[2]
    return {
        "roundtrip": ast_equal,
        "identical_text": generated.code == code,
        "coverage": imported.coverage,
        "unsupported": len(imported.unsupported),
        "statement_blocks": len(statements),
        "statement_map_accuracy": round(correct_stmt / len(statements), 4) if statements else 1.0,
        "same_line_ratio": round(same_line / len(statements), 4) if statements else 1.0,
        "code_lines": len(code_lines),
        "line_map_accuracy": round(correct_lines / len(code_lines), 4) if code_lines else 1.0,
    }
