"""Python → блоки (py2blocks): поддерживаемые конструкции, вложенность, код-блоки без потери текста,
детерминированные id, карта строк и round-trip (BC-TC-008, BC-TC-012, BC-TC-026)."""

from __future__ import annotations

import ast
import textwrap
from pathlib import Path
from typing import Any

import pytest

from blockcode.blocks.blocks2py import blocks_to_python, iter_blocks
from blockcode.blocks.metrics import roundtrip_report
from blockcode.blocks.py2blocks import python_to_blocks
from blockcode.blocks.vocabulary import BLOCK_TYPES
from blockcode.storage import templates

FIXTURES = Path(__file__).parent / "fixtures" / "blocks"


def roundtrip(code: str) -> tuple[dict[str, Any], str]:
    code = textwrap.dedent(code)
    result = python_to_blocks(code)
    generated = blocks_to_python(result.workspace).code
    assert ast.dump(ast.parse(generated)) == ast.dump(ast.parse(code)), generated
    return result.workspace, generated


def types_of(workspace: dict[str, Any]) -> list[str]:
    return [b["type"] for b, _, _ in iter_blocks(workspace)]


def first_top(workspace: dict[str, Any]) -> dict[str, Any]:
    return workspace["blocks"]["blocks"][0]


@pytest.mark.parametrize(("code", "expected"), [
    ("x = 1\n", {"variables_set", "math_number"}),
    ("x = 'a'\ny = x\n", {"variables_set", "text", "variables_get"}),
    ("x = True\ny = None\n", {"logic_boolean", "logic_null"}),
    ("x = 1 + 2 * 3 ** 4 - 5 / 6\n", {"math_arithmetic"}),
    ("x = 7 % 3\ny = 7 // 3 | 1\n", {"math_modulo", "bc_binop"}),
    ("x = -y\nz = -1\n", {"math_single", "math_number"}),
    ("x = 1\nx += 2\nx -= 1\n", {"math_change", "bc_augassign"}),
    ("a = b < c\nd = e in f\ng = 1 < h < 3\n", {"logic_compare", "bc_compare", "bc_compare_chain"}),
    ("a = b and c or not d\n", {"logic_operation", "logic_negate"}),
    ("a = b if c else d\n", {"logic_ternary"}),
    ("a = [1, 2]\nb = (1, 2)\nc = {'k': 1}\n", {"lists_create_with", "bc_tuple", "bc_dict"}),
    ("a = b[1]\nc = b[1:2:3]\nd = b.attr\n", {"bc_subscript", "bc_slice", "bc_attribute"}),
    ("print(x)\nprint(x, y, sep='')\n", {"text_print", "bc_expr_statement", "bc_call"}),
    ("name = input('> ')\n", {"bc_input"}),
    ("s = f'{a!r:>4} b'\n", {"bc_fstring"}),
    ("import math\nfrom os import path as p\n", {"bc_import", "bc_from_import"}),
    ("x: int = 0\n", {"bc_annassign"}),
    ("assert x, 'm'\nraise ValueError('e')\n", {"bc_assert", "bc_raise"}),
    ("x = 0.0\ny = 1e9\nz = 0xFF\n", {"bc_literal"}),
])
def test_supported_constructs_map_to_expected_blocks(code: str, expected: set[str]) -> None:
    workspace, _ = roundtrip(code)
    assert expected <= set(types_of(workspace))
    assert python_to_blocks(code).unsupported == []
    assert all(t in BLOCK_TYPES for t in types_of(workspace))


def test_if_elif_else_uses_controls_if_mutation() -> None:
    workspace, _ = roundtrip("""
        if a:
            x = 1
        elif b:
            x = 2
        elif c:
            x = 3
        else:
            x = 4
    """)
    block = first_top(workspace)
    assert block["type"] == "controls_if"
    assert block["extraState"] == {"elseIfCount": 2, "hasElse": True}
    assert {"IF0", "DO0", "IF1", "DO1", "IF2", "DO2", "ELSE"} == set(block["inputs"])


def test_nested_else_if_is_not_merged_into_elif() -> None:
    workspace, generated = roundtrip("""
        if a:
            pass
        else:
            if b:
                pass
    """)
    block = first_top(workspace)
    assert block["extraState"] == {"hasElse": True}
    assert block["inputs"]["ELSE"]["block"]["type"] == "controls_if"
    assert "elif" not in generated


def test_loops_use_standard_blocks() -> None:
    workspace, generated = roundtrip("""
        for i in range(1, 10, 2):
            continue
        for j in range(5):
            break
        for x in items:
            pass
        for k, v in d.items():
            pass
        while n > 0:
            n -= 1
    """)
    types = types_of(workspace)
    assert types.count("controls_for") == 1  # range(a, b[, c]) → controls_for
    assert types.count("controls_forEach") == 2  # range(n) и коллекция
    assert "bc_for" in types and "controls_whileUntil" in types
    assert "for i in range(1, 10, 2):" in generated


def test_simple_top_level_functions_become_procedures() -> None:
    workspace, _ = roundtrip("""
        def add(a, b):
            return a + b


        def log(msg):
            print(msg)


        log(add(1, 2))
    """)
    tops = workspace["blocks"]["blocks"]
    assert [t["type"] for t in tops][:2] == ["procedures_defreturn", "procedures_defnoreturn"]
    assert tops[0]["extraState"] == {"params": [{"name": "a", "id": "v-a"}, {"name": "b", "id": "v-b"}]}
    call = tops[2]
    assert call["type"] == "procedures_callnoreturn" and call["extraState"] == {"name": "log", "params": ["msg"]}
    assert call["inputs"]["ARG0"]["block"]["type"] == "procedures_callreturn"
    assert {v["name"] for v in workspace["variables"]} >= {"a", "b", "msg"}


def test_complex_functions_and_methods_use_bc_blocks() -> None:
    workspace, generated = roundtrip('''
        @decorator(1)
        def f(a, b=2, *args, key: str = "x", **kw) -> int:
            """Doc."""
            return a


        class A(Base, Mixin):
            attr = 1

            def m(self, x=None):
                return self.attr
    ''')
    types = types_of(workspace)
    assert {"bc_function", "bc_class", "bc_method", "bc_docstring"} <= set(types)
    fn = first_top(workspace)
    assert fn["fields"]["PARAMS"] == 'a, b=2, *args, key: str = "x", **kw'
    assert fn["fields"]["DECORATORS"] == "decorator(1)"
    assert fn["fields"]["RETURNS"] == "int"
    assert 'def f(a, b=2, *args, key: str = "x", **kw) -> int:' in generated


def test_try_except_else_finally() -> None:
    workspace, _ = roundtrip("""
        try:
            x = 1
        except (KeyError, ValueError) as err:
            raise RuntimeError('x') from err
        except Exception:
            raise
        else:
            pass
        finally:
            done = True
    """)
    block = first_top(workspace)
    assert block["type"] == "bc_try_except"
    assert block["extraState"] == {"handlers": 2, "hasElse": True, "hasFinally": True}
    assert block["fields"] == {"NAME0": "err", "NAME1": ""}


def test_deep_nesting_is_preserved_bc_tc_008() -> None:
    """BC-TC-008: вложенность 6 уровней (класс → метод → цикл → условие → try → цикл)."""
    workspace, generated = roundtrip("""
        class Machine:
            def run(self, program):
                for step in program:
                    if step.kind == "loop":
                        try:
                            while step.count > 0:
                                step.count -= 1
                                if step.count == 3:
                                    break
                        except ValueError:
                            continue
                    elif step.kind == "print":
                        print(step.value)
                return len(program)
    """)
    # Путь вложенности: bc_class → bc_method → controls_forEach → controls_if → bc_try_except → while → if
    cls = first_top(workspace)
    method = cls["inputs"]["BODY"]["block"]
    loop = method["inputs"]["STACK"]["block"]
    cond = loop["inputs"]["DO"]["block"]
    trial = cond["inputs"]["DO0"]["block"]
    inner = trial["inputs"]["BODY"]["block"]
    innermost = inner["inputs"]["DO"]["block"]["next"]["block"]
    assert [b["type"] for b in (cls, method, loop, cond, trial, inner, innermost)] == [
        "bc_class", "bc_method", "controls_forEach", "controls_if", "bc_try_except", "controls_whileUntil",
        "controls_if"]
    assert innermost["inputs"]["DO0"]["block"]["type"] == "controls_flow_statements"
    assert "                        break" in generated  # 6 уровней отступа сохранены


def test_unsupported_statements_become_raw_blocks_without_text_loss_bc_tc_026() -> None:
    """BC-TC-026: неподдерживаемое → bc_raw_python с точным текстом, остальное — блоки."""
    code = textwrap.dedent('''\
        def process(path):
            total = 0
            with open(path) as fh:  # файл
                text = """строка 1
          строка 2 с отступом"""
                total = len(text)
            squares = [x * x for x in range(total)]
            key = lambda item: item[1]
            return total
    ''')
    result = python_to_blocks(code)
    raws = [b for b, _, _ in iter_blocks(result.workspace) if b["type"] == "bc_raw_python"]
    assert [r["extraState"]["construct"] for r in raws] == ["with", "listcomp", "lambda"]
    assert raws[0]["fields"]["CODE"] == ('with open(path) as fh:  # файл\n    text = """строка 1\n'
                                         '  строка 2 с отступом"""\n    total = len(text)')
    assert raws[0]["extraState"]["verbatim_lines"] == [2]
    assert [(u["line"], u["end_line"], u["construct"]) for u in result.unsupported] == [
        (3, 6, "with"), (7, 7, "listcomp"), (8, 8, "lambda")]
    assert all(u["message"] for u in result.unsupported)
    generated = blocks_to_python(result.workspace).code
    assert generated == code  # текст сохранён полностью, включая отступ внутри строкового литерала
    assert result.coverage == {"supported_statements": 3, "total_statements": 8, "ratio": 0.375}


def test_raw_block_text_survives_regeneration_at_other_depth() -> None:
    raw_code = 'with a:\n    s = """x\n  y"""'
    workspace = {"blocks": {"languageVersion": 0, "blocks": [{
        "type": "bc_class", "id": "c", "fields": {"NAME": "K", "DECORATORS": ""}, "extraState": {"bases": 0},
        "inputs": {"BODY": {"block": {"type": "bc_raw_python", "id": "r", "fields": {"CODE": raw_code},
                                      "extraState": {"construct": "with", "verbatim_lines": [2]}}}}}]}}
    code = blocks_to_python(workspace).code
    assert code == 'class K:\n    with a:\n        s = """x\n  y"""\n'
    assert ast.parse(code).body[0].body[0].body[0].value.value == "x\n  y"  # type: ignore[attr-defined]


def test_comments_are_kept_as_blocks_and_block_comments() -> None:
    code = textwrap.dedent("""\
        # заголовок
        x = 1  # единица


        def f(a):
            # внутри
            return a  # возврат
            # хвост тела


        # конец
    """)
    result = python_to_blocks(code)
    comments = [b["fields"]["TEXT"] for b, _, _ in iter_blocks(result.workspace) if b["type"] == "bc_comment"]
    assert comments == ["заголовок", "внутри", "хвост тела", "конец"]
    icons = [b["icons"]["comment"]["text"] for b, _, _ in iter_blocks(result.workspace) if "icons" in b]
    assert icons == ["единица", "возврат"]
    assert blocks_to_python(result.workspace).code == code


def test_comment_inside_multiline_statement_forces_raw_block() -> None:
    code = "data = {\n    'a': 1,  # пояснение\n}\nx = 2\n"
    result = python_to_blocks(code)
    assert result.unsupported[0]["construct"] == "comment_inside_statement"
    assert blocks_to_python(result.workspace).code.startswith("data = {\n    'a': 1,  # пояснение\n}\n")


def test_syntax_error_keeps_whole_file_in_one_raw_block() -> None:
    code = "def f(:\n    return 1\n  odd indent\n"
    result = python_to_blocks(code)
    assert result.unsupported[0]["construct"] == "syntax_error"
    assert result.coverage["supported_statements"] == 0
    assert blocks_to_python(result.workspace).code == code


def test_block_ids_are_deterministic_and_unique() -> None:
    code = templates.CALC_PARSER
    a = python_to_blocks(code)
    b = python_to_blocks(code)
    assert a.workspace == b.workspace and a.source_map == b.source_map
    ids = [blk["id"] for blk, _, _ in iter_blocks(a.workspace)]
    assert len(ids) == len(set(ids))
    assert all(i.startswith("b-") and len(i.split("-")) == 4 for i in ids)
    assert {e["block_id"] for e in a.source_map} == set(ids)


def test_calc_engine_evaluator_mapping() -> None:
    """Демо calc_engine: evaluator.py целиком в блоках; ``left = …`` (стр. 11) — variables_set."""
    result = python_to_blocks(templates.CALC_EVALUATOR, "calculator/evaluator.py", "calc_engine")
    assert result.unsupported == [] and result.coverage["ratio"] == 1.0
    by_id = {e["block_id"]: e for e in result.source_map}
    assign = by_id["b-11-8-0"]
    assert (assign["line"], assign["end_line"]) == (11, 11)
    left = next(b for b, _, _ in iter_blocks(result.workspace) if b["id"] == "b-11-8-0")
    assert left["type"] == "variables_set" and left["fields"]["VAR"] == {"id": "v-left"}
    method = next(e for e in result.source_map if e.get("upg_id", "").startswith("method:"))
    assert method["upg_id"] == "method:calc_engine:calculator.evaluator::Evaluator.evaluate"
    assert (method["line"], method["end_line"]) == (8, 16)
    cls = next(e for e in result.source_map if e.get("upg_id", "").startswith("class:"))
    assert cls["upg_id"] == "class:calc_engine:calculator.evaluator::Evaluator"
    _, generated = roundtrip(templates.CALC_EVALUATOR)
    assert generated == templates.CALC_EVALUATOR


def test_variable_names_differing_only_in_case_do_not_collide() -> None:
    workspace, _ = roundtrip("value = 1\nVALUE = 2\nprint(value + VALUE)\n")
    assert [v["name"] for v in workspace["variables"]] == ["value"]
    assert "bc_name" in types_of(workspace)


def test_upg_id_for_module_variables_and_functions() -> None:
    result = python_to_blocks("LIMIT = 3\n\n\ndef f(x):\n    y = x\n    return y\n", "pkg/mod.py", "demo")
    upg = {e["line"]: e.get("upg_id") for e in result.source_map if e.get("upg_id")}
    assert upg == {1: "variable:demo:pkg.mod::LIMIT", 4: "function:demo:pkg.mod::f"}


def control_programs() -> dict[str, str]:
    progs = {p.name: p.read_text(encoding="utf-8") for p in sorted(FIXTURES.glob("*.py"))}
    progs.update({f"control/{p.name}": p.read_text(encoding="utf-8") for p in sorted((FIXTURES / "control").glob("*.py"))})
    for name in ("CALC_EVALUATOR", "CALC_PARSER", "CALC_TOKENIZER", "CALC_MAIN", "CALC_OPS", "SIMPLE_CALC",
                 "ALGO_SORTING", "ALGO_SEARCH", "ALGO_MAIN", "INV_MODELS", "INV_MAIN", "API_REPO", "HELPER_AGENT",
                 "WEB_STORE"):
        progs[f"template/{name}"] = getattr(templates, name)
    return progs


@pytest.mark.parametrize("name", sorted(control_programs()))
def test_roundtrip_and_source_map_on_control_programs_bc_tc_012(name: str) -> None:
    """BC-TC-012: round-trip по AST и точность карты строк на контрольных программах."""
    report = roundtrip_report(control_programs()[name])
    assert report["roundtrip"] is True
    assert report["statement_map_accuracy"] == 1.0
    assert report["line_map_accuracy"] == 1.0


def test_control_set_summary_metrics() -> None:
    """Сводные метрики набора (используются в исследовании)."""
    reports = [roundtrip_report(code) for code in control_programs().values()]
    blocks = sum(r["statement_blocks"] for r in reports)
    same = sum(r["same_line_ratio"] * r["statement_blocks"] for r in reports)
    supported = sum(r["coverage"]["supported_statements"] for r in reports)
    total = sum(r["coverage"]["total_statements"] for r in reports)
    assert all(r["roundtrip"] for r in reports)
    assert blocks > 400 and supported / total > 0.85
    assert same / blocks > 0.75  # сдвиг строк — только из-за нормализации пустых строк и переносов


def test_backend_sources_roundtrip_without_losing_comments() -> None:
    """Стресс: все модули backend (реальный код с comprehension, async, with, декораторами) — round-trip по AST,
    ни один комментарий не потерян."""
    import io
    import tokenize

    def comments(text: str) -> list[str]:
        return sorted(t.string.lstrip("#").strip() for t in tokenize.generate_tokens(io.StringIO(text).readline)
                      if t.type == tokenize.COMMENT)

    root = Path(__file__).parent.parent / "blockcode"
    files = sorted(root.rglob("*.py"))
    assert len(files) > 50
    for path in files:
        code = path.read_text(encoding="utf-8")
        generated = blocks_to_python(python_to_blocks(code, "x.py", "stress").workspace).code
        assert ast.dump(ast.parse(generated)) == ast.dump(ast.parse(code)), path
        assert comments(generated) == comments(code), path
