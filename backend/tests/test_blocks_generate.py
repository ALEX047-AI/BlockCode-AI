"""Блоки → Python (эталонный генератор) и словарь блоков; эталонные пары fixtures/blocks/*.json → *.py."""

from __future__ import annotations

import ast
import json
from pathlib import Path
from typing import Any

import pytest

from blockcode.blocks import vocabulary
from blockcode.blocks.blocks2py import blocks_to_python, iter_blocks, py_str
from blockcode.blocks.py2blocks import python_to_blocks

FIXTURES = Path(__file__).parent / "fixtures" / "blocks"
PAIRS = sorted(p.stem for p in FIXTURES.glob("*.json"))


def ws(*tops: dict[str, Any], variables: list[dict[str, str]] | None = None) -> dict[str, Any]:
    return {"blocks": {"languageVersion": 0, "blocks": list(tops)}, "variables": variables or []}


def num(value: Any, bid: str = "n") -> dict[str, Any]:
    return {"type": "math_number", "id": bid, "fields": {"NUM": value}}


def var(name: str, bid: str = "g") -> dict[str, Any]:
    return {"type": "variables_get", "id": bid, "fields": {"VAR": {"id": "v-" + name}}}


def arith(op: str, a: dict[str, Any], b: dict[str, Any], bid: str = "op") -> dict[str, Any]:
    return {"type": "math_arithmetic", "id": bid, "fields": {"OP": op}, "inputs": {"A": {"block": a}, "B": {"block": b}}}


def test_fixture_pairs_exist() -> None:
    assert len(PAIRS) >= 12
    for stem in PAIRS:
        assert (FIXTURES / f"{stem}.py").exists(), stem


@pytest.mark.parametrize("stem", PAIRS)
def test_fixture_pair_generates_expected_python(stem: str) -> None:
    """Эталонные пары для frontend (vitest): генератор Blockly обязан дать тот же текст."""
    workspace = json.loads((FIXTURES / f"{stem}.json").read_text(encoding="utf-8"))
    expected = (FIXTURES / f"{stem}.py").read_text(encoding="utf-8")
    result = blocks_to_python(workspace)
    assert result.code == expected
    assert result.warnings == []
    ast.parse(result.code)


@pytest.mark.parametrize("stem", [s for s in PAIRS if s != "generator_only"])
def test_fixture_pair_import_is_stable(stem: str) -> None:
    """Импорт эталонного .py даёт ровно сохранённый JSON (детерминизм)."""
    expected = json.loads((FIXTURES / f"{stem}.json").read_text(encoding="utf-8"))
    assert python_to_blocks((FIXTURES / f"{stem}.py").read_text(encoding="utf-8"), f"{stem}.py").workspace == expected


def test_precedence_parentheses() -> None:
    # (1 + 2) * 3, 1 - (2 - 3), (2 ** 3) ** 2, 2 ** 3 ** 2, -(1 + 2), (-2) ** 2
    cases = [
        (arith("MULTIPLY", arith("ADD", num(1), num(2)), num(3)), "(1 + 2) * 3"),
        (arith("MINUS", num(1), arith("MINUS", num(2), num(3))), "1 - (2 - 3)"),
        (arith("MINUS", arith("MINUS", num(1), num(2)), num(3)), "1 - 2 - 3"),
        (arith("POWER", arith("POWER", num(2), num(3)), num(2)), "(2 ** 3) ** 2"),
        (arith("POWER", num(2), arith("POWER", num(3), num(2))), "2 ** 3 ** 2"),
        ({"type": "math_single", "id": "s", "fields": {"OP": "NEG"},
          "inputs": {"NUM": {"block": arith("ADD", num(1), num(2))}}}, "-(1 + 2)"),
        (arith("POWER", num(-2), num(2)), "(-2) ** 2"),
    ]
    for block, expected in cases:
        stmt = {"type": "variables_set", "id": "s0", "fields": {"VAR": {"id": "v-x"}},
                "inputs": {"VALUE": {"block": block}}}
        code = blocks_to_python(ws(stmt, variables=[{"name": "x", "id": "v-x"}])).code
        assert code == f"x = {expected}\n"


def test_string_literal_quoting_rules() -> None:
    assert py_str("abc") == '"abc"'
    assert py_str('say "hi"') == "'say \"hi\"'"
    assert py_str("both ' and \"") == '"both \' and \\""'
    assert py_str("кириллица\tтаб\n") == '"кириллица\\tтаб\\n"'
    assert py_str("\x00\u200b") == '"\\x00\\u200b"'
    for s in ("abc", 'q"', "both ' \"", "\\", "\x00\n\r\t", "😀"):
        assert ast.literal_eval(py_str(s)) == s


def test_empty_bodies_and_missing_inputs_generate_valid_code() -> None:
    block = {"type": "controls_if", "id": "if", "extraState": {"hasElse": True}}
    result = blocks_to_python(ws(block))
    assert result.code == "if False:\n    pass\nelse:\n    pass\n"
    assert any(w["code"] == "empty_input" for w in result.warnings)


def test_top_blocks_sorted_by_position() -> None:
    first = {"type": "bc_pass", "id": "a", "x": 0, "y": 200}
    second = {"type": "controls_flow_statements", "id": "b", "x": 0, "y": 10, "fields": {"FLOW": "BREAK"}}
    assert blocks_to_python(ws(first, second)).code == "break\npass\n"


def test_source_map_lines_point_to_generated_statements() -> None:
    code = "def f(a):\n    if a:\n        return 1\n    return 2\n"
    imported = python_to_blocks(code)
    generated = blocks_to_python(imported.workspace)
    lines = {e["block_id"]: (e["line"], e["end_line"]) for e in generated.source_map}
    stmt = {b["type"]: lines[b["id"]] for b, _, s in iter_blocks(imported.workspace) if s}
    assert stmt["procedures_defreturn"] == (1, 4) and stmt["controls_if"] == (2, 3)
    returns = [lines[b["id"]] for b, _, _ in iter_blocks(imported.workspace) if b["type"] == "bc_return"]
    assert returns == [(3, 3), (4, 4)]


def test_unknown_block_type_produces_warning_not_crash() -> None:
    result = blocks_to_python(ws({"type": "custom_unknown", "id": "u"}))
    assert result.warnings[0]["code"] == "unknown_block"
    ast.parse(result.code)


def test_vocabulary_json_in_sync_with_module() -> None:
    assert vocabulary.VOCABULARY_PATH.read_text(encoding="utf-8") == vocabulary.dump_json()


def test_vocabulary_covers_categories_and_flags() -> None:
    blocks = vocabulary.BLOCKS
    assert len(blocks) >= 55
    assert {b["category"] for b in blocks} == set(vocabulary.CATEGORIES)
    types = {b["type"] for b in blocks}
    for required in ("variables_set", "variables_get", "math_number", "math_arithmetic", "math_change", "logic_compare",
                     "logic_operation", "logic_negate", "logic_boolean", "logic_null", "logic_ternary", "controls_if",
                     "controls_whileUntil", "controls_for", "controls_forEach", "controls_flow_statements", "text",
                     "text_print", "text_join", "lists_create_with", "procedures_defnoreturn", "procedures_defreturn",
                     "procedures_callnoreturn", "procedures_callreturn", "bc_return", "bc_expr_statement", "bc_call",
                     "bc_attribute", "bc_subscript", "bc_dict", "bc_tuple", "bc_try_except", "bc_raise", "bc_class",
                     "bc_method", "bc_import", "bc_from_import", "bc_input", "bc_fstring", "bc_compare_chain",
                     "bc_ai_prompt", "bc_api_request", "bc_raw_python"):
        assert required in types, required
    custom = [b for b in blocks if not b["standard"]]
    assert all(b["type"].startswith("bc_") for b in custom)
    assert not vocabulary.BLOCK_TYPES["bc_ai_prompt"]["executable"]
    assert not vocabulary.BLOCK_TYPES["bc_api_request"]["executable"]
    assert vocabulary.BLOCK_TYPES["bc_raw_python"]["read_only"]
    assert all(b["executable_reason"] for b in blocks)


def test_every_imported_block_type_is_in_vocabulary_and_generator() -> None:
    seen: set[str] = set()
    for p in FIXTURES.rglob("*.py"):
        seen.update(b["type"] for b, _, _ in iter_blocks(python_to_blocks(p.read_text(encoding="utf-8")).workspace))
    assert seen <= set(vocabulary.BLOCK_TYPES)
    produced = {b["type"] for b in vocabulary.BLOCKS if b["from_python"]}
    assert len(seen & produced) >= 40


def test_ai_and_api_blocks_generate_calls_but_are_not_executable() -> None:
    code = (FIXTURES / "generator_only.py").read_text(encoding="utf-8")
    assert "import httpx" in code and "/chat/completions" in code and "httpx.request(" in code
    from blockcode.core.sandbox import run_isolated

    result = run_isolated({"main.py": code}, "main.py")
    assert result.status == "unsupported"
    assert any("httpx" in u.message for u in result.unsupported)


def test_generated_supported_code_executes_in_interpreter() -> None:
    """Код, сгенерированный из блоков калькулятора, исполняется ограниченным интерпретатором."""
    from blockcode.core.sandbox import run_isolated
    from blockcode.storage import templates

    files = {"main.py": templates.SIMPLE_CALC}
    regenerated = {"main.py": blocks_to_python(python_to_blocks(templates.SIMPLE_CALC).workspace).code}
    a = run_isolated(files, "main.py")
    b = run_isolated(regenerated, "main.py")
    assert a.status == b.status == "ok"
    assert a.stdout == b.stdout and "Деление на ноль" in b.stdout
