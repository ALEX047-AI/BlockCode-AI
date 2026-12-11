"""Аудит Block Studio (OPE-005): эталонные примеры и автоматические проверки для каждого из 60 типов блоков.

Используется тестами (``tests/test_block_capabilities.py``), frontend-тестом
(``frontend/src/studios/blocks/capabilities.test.ts`` через фикстуру ``fixtures/block_capabilities.json``)
и генератором таблицы ``scripts/blocks_capabilities.py`` → ``docs/OPE/BLOCKLY_CAPABILITIES.md``.

Проверки backend на тип:
* ``vocabulary`` — тип есть в словаре;
* ``generate`` — блоки → Python без предупреждений, код разбирается ``ast``;
* ``reverse`` — Python → блоки создаёт этот тип и код сохраняется (``ast.dump`` совпадает); для блоков,
  которые создаются только в Block Studio, — «код не теряется»: повторный импорт сгенерированного кода даёт
  тот же код (тип блока при этом другой — это свойство словаря, ``from_python = false``);
* ``nesting`` — то же внутри вложенных конструкций (функция → цикл / класс);
* ``storage`` — сохранение и восстановление BlockState через хранилище проекта (SQLite);
* ``source_map`` — у каждого блока-инструкции есть строки в карте, диапазон внутри кода; для блоков-значений —
  через ближайшую инструкцию.
"""

from __future__ import annotations

import ast
import json
from pathlib import Path
from typing import Any

from blockcode.blocks.blocks2py import blocks_to_python, iter_blocks
from blockcode.blocks.py2blocks import python_to_blocks
from blockcode.blocks.vocabulary import vocabulary_document

VOCABULARY = vocabulary_document()

FIXTURE = Path(__file__).with_name("fixtures") / "block_capabilities.json"

SAMPLES: dict[str, str] = {
    "variables_get": "x = 1\nprint(x)\n",
    "variables_set": "x = 1\n",
    "bc_name": "print(unknown_name)\n",
    "bc_assign": "obj.attr = 1\n",
    "bc_augassign": "obj.count += 1\n",
    "bc_annassign": "x: int = 1\n",
    "logic_boolean": "flag = True\n",
    "logic_null": "value = None\n",
    "logic_negate": "ok = not True\n",
    "logic_operation": "ok = True and False\n",
    "logic_compare": "ok = 1 < 2\n",
    "bc_compare": "ok = 1 in [1, 2]\n",
    "bc_compare_chain": "ok = 1 < 2 < 3\n",
    "math_number": "n = 42\n",
    "bc_literal": "n = 0x1F\n",
    "math_arithmetic": "n = 1 + 2\n",
    "math_modulo": "n = 7 % 3\n",
    "bc_binop": "n = 7 // 2\n",
    "math_single": "m = 3\nn = -m\n",
    "math_change": "x = 1\nx += 2\n",
    "text": 's = "hello"\n',
    "bc_text_multiline": 's = """a\nb"""\n',
    "text_join": "",  # только Block Studio — см. HANDMADE
    "bc_fstring": 'name = "a"\ns = f"hi {name}"\n',
    "bc_docstring": '"""Модуль."""\n',
    "bc_comment": "# комментарий\nx = 1\n",
    "lists_create_with": "items = [1, 2]\n",
    "bc_subscript": "items = [1, 2]\nfirst = items[0]\n",
    "bc_slice": "items = [1, 2]\npart = items[0:1]\n",
    "bc_dict": 'd = {"a": 1}\n',
    "bc_tuple": "t = (1, 2)\n",
    "controls_whileUntil": "n = 3\nwhile n > 0:\n    n -= 1\n",
    "controls_for": "for i in range(0, 3):\n    print(i)\n",
    "controls_forEach": "for item in [1, 2]:\n    print(item)\n",
    "bc_for": "for a, b in [(1, 2)]:\n    print(a)\n",
    "controls_flow_statements": "for i in range(0, 3):\n    break\n",
    "controls_if": "x = 1\nif x > 0:\n    print(x)\nelif x < 0:\n    pass\nelse:\n    pass\n",
    "logic_ternary": "x = 1\ny = 1 if x else 2\n",
    "procedures_defnoreturn": "def greet(name):\n    print(name)\n",
    "procedures_defreturn": "def double(x):\n    return x * 2\n",
    "procedures_callnoreturn": "def greet(name):\n    print(name)\n\n\ngreet(1)\n",
    "procedures_callreturn": "def double(x):\n    return x * 2\n\n\ny = double(2)\n",
    "bc_function": "def f(a=1):\n    return a\n",
    "bc_return": "def f(a=1):\n    return a\n",
    "bc_call": "n = len([1])\n",
    "bc_expr_statement": "obj.run(1)\n",
    "bc_pass": "pass\n",
    "text_print": 'print("hi")\n',
    "bc_input": 'name = input("?")\n',
    "bc_try_except": "try:\n    pass\nexcept ValueError as e:\n    pass\nfinally:\n    pass\n",
    "bc_raise": 'raise ValueError("x")\n',
    "bc_assert": 'assert 1 == 1, "msg"\n',
    "bc_class": "class A(Base):\n    pass\n",
    "bc_method": "class A:\n    def m(self):\n        return 1\n",
    "bc_attribute": "v = obj.value\n",
    "bc_import": "import math\n",
    "bc_from_import": "from math import sqrt\n",
    "bc_raw_python": "with open_ctx() as f:\n    pass\n",
    "bc_ai_prompt": "",
    "bc_api_request": "",
}

# Вложенные варианты (по умолчанию пример помещается в тело цикла внутри функции)
NESTED: dict[str, str] = {
    "bc_docstring": 'class _N:\n    """Класс."""\n',
    "procedures_defnoreturn": "def greet(name):\n    for i in range(0, 2):\n        if i > 0:\n            print(name)\n",
    "procedures_defreturn": "def double(x):\n    if x > 0:\n        for i in range(0, 1):\n            x += 1\n"
                            "    return x * 2\n",
    "procedures_callnoreturn": "def greet(name):\n    print(name)\n\n\nfor i in range(0, 1):\n    if True:\n"
                               "        greet(1)\n",
    "procedures_callreturn": "def double(x):\n    return x * 2\n\n\nfor i in range(0, 1):\n    if True:\n"
                             "        y = double(2)\n",
}


def _v(id_: str, name: str) -> dict[str, Any]:
    return {"type": "variables_get", "id": f"g-{id_}", "fields": {"VAR": {"id": f"v-{name}"}}}


def _ws(block: dict[str, Any], variables: list[str]) -> dict[str, Any]:
    return {"blocks": {"languageVersion": 0, "blocks": [{**block, "x": 0, "y": 0}]},
            "variables": [{"name": n, "id": f"v-{n}"} for n in variables]}


def _set(var: str, value: dict[str, Any], id_: str = "set") -> dict[str, Any]:
    return {"type": "variables_set", "id": id_, "fields": {"VAR": {"id": f"v-{var}"}},
            "inputs": {"VALUE": {"block": value}}}


def _text(id_: str, text: str) -> dict[str, Any]:
    return {"type": "text", "id": id_, "fields": {"TEXT": text}}


HANDMADE: dict[str, dict[str, Any]] = {
    "text_join": _ws(_set("s", {"type": "text_join", "id": "join", "extraState": {"itemCount": 2},
                                "inputs": {"ADD0": {"block": _text("t1", "a")}, "ADD1": {"block": _v("n", "n")}}}),
                     ["s", "n"]),
    "bc_ai_prompt": _ws(_set("answer", {"type": "bc_ai_prompt", "id": "ai",
                                        "fields": {"MODEL": "llama3.1", "BASE_URL": "http://127.0.0.1:11434/v1"},
                                        "inputs": {"PROMPT": {"block": _text("q", "Привет")}}}), ["answer"]),
    "bc_api_request": _ws(_set("todos", {"type": "bc_api_request", "id": "api", "fields": {"METHOD": "GET"},
                                         "inputs": {"URL": {"block": _text("u", "https://example.org/api")}}}),
                          ["todos"]),
}


def nested_code(t: str) -> str:
    if t in NESTED:
        return NESTED[t]
    body = "".join(("        " + ln if ln else "") + "\n" for ln in SAMPLES[t].splitlines())
    return "def _nested():\n    for _i in range(0, 1):\n" + body


def _nest_handmade(t: str) -> dict[str, Any]:
    """Блок только для Block Studio внутри функции → цикла."""
    ws = json.loads(json.dumps(HANDMADE[t]))
    inner = ws["blocks"]["blocks"][0]
    inner.pop("x")
    inner.pop("y")
    loop = {"type": "controls_forEach", "id": "loop", "fields": {"VAR": {"id": "v-_i"}},
            "inputs": {"LIST": {"block": {"type": "lists_create_with", "id": "lst", "extraState": {"itemCount": 1},
                                          "inputs": {"ADD0": {"block": {"type": "math_number", "id": "one",
                                                                        "fields": {"NUM": 1}}}}}},
                       "DO": {"block": inner}}}
    fn = {"type": "bc_function", "id": "fn", "x": 0, "y": 0,
          "fields": {"NAME": "_nested", "PARAMS": "", "RETURNS": "", "DECORATORS": ""},
          "inputs": {"STACK": {"block": loop}}}
    ws["blocks"]["blocks"] = [fn]
    ws["variables"].append({"name": "_i", "id": "v-_i"})
    return ws


def _types(ws: dict[str, Any]) -> list[dict[str, Any]]:
    return [b for b, _p, _s in iter_blocks(ws)]


def _same_ast(a: str, b: str) -> bool:
    try:
        return ast.dump(ast.parse(a)) == ast.dump(ast.parse(b))
    except SyntaxError:
        return False


def _source_map_ok(t: str, ws: dict[str, Any], code: str, smap: list[dict[str, Any]]) -> tuple[bool, str]:
    lines = code.splitlines()
    by_id = {e["block_id"]: e for e in smap}
    statements = [b for b, _p, is_stmt in iter_blocks(ws) if is_stmt]
    for b in statements:
        e = by_id.get(str(b.get("id")))
        if e is None:
            return False, f"нет строк для блока {b.get('type')} ({b.get('id')})"
        if not (1 <= e["line"] <= e["end_line"] <= len(lines)):
            return False, f"строки {e['line']}–{e['end_line']} вне кода ({len(lines)} строк)"
    mine = [b for b, _p, _s in iter_blocks(ws) if b.get("type") == t]
    if not mine:
        return False, "блок не найден"
    stmt = [b for b, _p, s in iter_blocks(ws) if s and b.get("type") == t]
    return True, "строки блока" if stmt else "через инструкцию-владельца"


def workspace_for(t: str, nested: bool = False) -> tuple[dict[str, Any], str | None]:
    """(workspace, исходный Python или None для блоков только Block Studio)."""
    if t in HANDMADE:
        return (_nest_handmade(t) if nested else HANDMADE[t]), None
    code = nested_code(t) if nested else SAMPLES[t]
    return python_to_blocks(code, "main.py", "capabilities").workspace, code


def check_type(t: str) -> dict[str, tuple[bool, str]]:
    """Результаты проверок backend для типа блока: {проверка: (успех, пояснение)}."""
    spec = next((b for b in VOCABULARY["blocks"] if b["type"] == t), None)
    out: dict[str, tuple[bool, str]] = {"vocabulary": (spec is not None, "в словаре" if spec else "нет в словаре")}
    for nested in (False, True):
        key = "nesting" if nested else "reverse"
        ws, source = workspace_for(t, nested)
        present = any(b.get("type") == t for b in _types(ws))
        gen = blocks_to_python(ws)
        ok_gen = not gen.warnings and _same_ast(gen.code, gen.code)
        if not nested:
            out["generate"] = (ok_gen, "без предупреждений" if ok_gen else f"предупреждения: {gen.warnings}")
        if source is not None:
            same = _same_ast(gen.code, source)
            ok = present and same
            detail = "тип создаётся, код совпадает (ast)" if ok else \
                ("блок не создан" if not present else "код изменился при обратном преобразовании")
        else:
            again = python_to_blocks(gen.code, "main.py", "capabilities")
            regen = blocks_to_python(again.workspace).code
            ok = present and _same_ast(regen, gen.code) and not again.unsupported
            detail = ("только Block Studio: код сохраняется при импорте (другие типы блоков)" if ok
                      else "код теряется при импорте сгенерированного кода")
        out[key] = (ok and ok_gen, detail if ok_gen else f"генерация: {gen.warnings}")
        if not nested:
            out["source_map"] = _source_map_ok(t, ws, gen.code, gen.source_map)
    return out


def build_fixture() -> list[dict[str, Any]]:
    """Фикстура для frontend: рабочие пространства и эталонный код backend (плоский и вложенный вариант)."""
    items = []
    for spec in VOCABULARY["blocks"]:
        t = spec["type"]
        entry: dict[str, Any] = {"type": t}
        for nested in (False, True):
            ws, _src = workspace_for(t, nested)
            gen = blocks_to_python(ws)
            entry["nested" if nested else "flat"] = {"workspace": ws, "code": gen.code,
                                                    "source_map": gen.source_map}
        items.append(entry)
    return items


def fixture_text() -> str:
    return json.dumps(build_fixture(), ensure_ascii=False, indent=1, sort_keys=True) + "\n"
