"""LogicSpec — ограниченный язык логики функций сервисов (Backend Designer).

Формат: ``{"steps": [шаг, ...]}``. Шаги выполняются по порядку; переменные — параметры функции
и имена из ``into``. Ссылка на значение: строка ``"$имя"`` (переменная), ``"$now"`` (UTC ISO-время),
``"$uuid"`` (новый UUID); прочие JSON-значения — литералы (объекты и списки — рекурсивно).

Поддерживаемые операции:

* ``validate_non_empty {param, message?}`` — 422, если строка пустая/None; значение обрезается (strip);
* ``validate_max_length {param, max}`` — 422, если длина больше ``max``;
* ``validate_range {param, min?, max?}`` — 422, если число вне диапазона;
* ``validate_pattern {param, pattern, message?}`` — 422, если строка не соответствует регулярному выражению
  целиком (``re.fullmatch``; выражение до 200 символов, проверяется при валидации модели);
* ``arith_eval {param, into, error_into?}`` — безопасное вычисление арифметики (+ - * / // % **, скобки)
  без eval: разбор AST с белым списком; при ``error_into`` ошибка вычисления записывается в переменную,
  иначе — 422;
* ``insert {entity, values: {поле: значение}, into?}`` — вставка строки, в ``into`` — созданная запись;
* ``list {entity, order_by?, desc?, limit?, into}`` — список записей;
* ``get {entity, key, into}`` — запись по первичному ключу (404, если нет);
* ``delete {entity, key, into?}`` — удаление по первичному ключу (404, если нет);
* ``db_health {into}`` — проверка доступности БД (``True``/``False``);
* ``return {value}`` — вернуть значение;
* ``return_expression {expression}`` — вернуть выражение Python из белого списка: литералы, переменные,
  арифметика, сравнения, and/or/not, ``x if c else y``, индексация константой, словари/списки и вызовы
  ``len str int float round abs min max bool``.

Шаг ``return``/``return_expression`` завершает функцию; без него функция возвращает ``None``.
"""

from __future__ import annotations

import ast
import re
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .model import AppModel, ServiceFunction

LOGIC_OPS = ("validate_non_empty", "validate_max_length", "validate_range", "validate_pattern", "arith_eval", "insert", "list", "get",
             "delete", "db_health", "return", "return_expression")
RESERVED_NAMES = ("db", "safe_arith", "ArithError", "ServiceError", "exc", "models", "services", "re")
MAX_PATTERN_LEN = 200
SAFE_CALLS = ("len", "str", "int", "float", "round", "abs", "min", "max", "bool")
_EXPR_NODES = (ast.Expression, ast.BoolOp, ast.BinOp, ast.UnaryOp, ast.Compare, ast.IfExp, ast.Name, ast.Load,
               ast.Constant, ast.Dict, ast.List, ast.Tuple, ast.Call, ast.Subscript, ast.And, ast.Or, ast.Not,
               ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow, ast.USub, ast.UAdd, ast.Eq,
               ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Is, ast.IsNot)


def _is_ident(name: Any) -> bool:
    from .model import is_py_ident

    return isinstance(name, str) and is_py_ident(name)


def _refs(value: Any) -> list[str]:
    if isinstance(value, str) and value.startswith("$") and value not in ("$now", "$uuid"):
        return [value[1:]]
    if isinstance(value, dict):
        return [r for v in value.values() for r in _refs(v)]
    if isinstance(value, list):
        return [r for v in value for r in _refs(v)]
    return []


def check_expression(expression: str, variables: set[str]) -> str | None:
    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError as exc:
        return f"синтаксическая ошибка в выражении: {exc.msg}"
    for node in ast.walk(tree):
        if not isinstance(node, _EXPR_NODES):
            return f"конструкция {type(node).__name__} не разрешена в выражении"
        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in SAFE_CALLS or node.keywords:
                return "разрешены только вызовы " + ", ".join(SAFE_CALLS)
        if isinstance(node, ast.Subscript) and not isinstance(node.slice, ast.Constant):
            return "индексация разрешена только константой"
        if isinstance(node, ast.Name) and node.id not in variables and node.id not in SAFE_CALLS \
                and node.id not in ("True", "False", "None"):
            return f"неизвестная переменная {node.id}"
    return None


def validate_logic(fn: ServiceFunction, model: AppModel) -> list[str]:
    problems: list[str] = []
    steps = fn.logic.get("steps")
    if steps is None:
        return ["logic.steps не задан"]
    if not isinstance(steps, list):
        return ["logic.steps должен быть списком"]
    variables = {p.name for p in fn.params}
    for name in variables & set(RESERVED_NAMES):
        problems.append(f"параметр {name} совпадает с зарезервированным именем")
    for i, step in enumerate(steps, 1):
        if not isinstance(step, dict) or step.get("op") not in LOGIC_OPS:
            problems.append(f"шаг {i}: операция не поддерживается (допустимы: {', '.join(LOGIC_OPS)})")
            continue
        op = step["op"]
        for ref in _refs({k: v for k, v in step.items() if k not in ("op", "into", "error_into")}):
            if ref not in variables:
                problems.append(f"шаг {i} ({op}): неизвестная переменная ${ref}")
        if op in ("validate_non_empty", "validate_max_length", "validate_range", "validate_pattern", "arith_eval"):
            if step.get("param") not in variables:
                problems.append(f"шаг {i} ({op}): param «{step.get('param')}» не является переменной")
        if op == "validate_max_length" and not isinstance(step.get("max"), int):
            problems.append(f"шаг {i}: max должен быть целым")
        if op == "validate_pattern":
            pattern = step.get("pattern")
            if not isinstance(pattern, str) or not pattern or len(pattern) > MAX_PATTERN_LEN:
                problems.append(f"шаг {i}: pattern должен быть непустой строкой до {MAX_PATTERN_LEN} символов")
            else:
                try:
                    re.compile(pattern)
                except re.error as exc:
                    problems.append(f"шаг {i}: некорректное регулярное выражение: {exc}")
        if op == "validate_range":
            for k in ("min", "max"):
                if k in step and (not isinstance(step[k], int | float) or isinstance(step[k], bool)):
                    problems.append(f"шаг {i}: {k} должен быть числом")
        if op in ("insert", "list", "get", "delete"):
            ent = model.entity(str(step.get("entity", "")))
            if ent is None:
                problems.append(f"шаг {i} ({op}): сущность «{step.get('entity')}» не найдена")
            elif op == "insert":
                values = step.get("values")
                if not isinstance(values, dict):
                    problems.append(f"шаг {i}: values должен быть объектом")
                else:
                    for k in values:
                        if ent.field(k) is None:
                            problems.append(f"шаг {i}: поля {k} нет в {ent.name}")
            elif op == "list" and step.get("order_by") and ent.field(str(step["order_by"])) is None:
                problems.append(f"шаг {i}: поля сортировки {step['order_by']} нет в {ent.name}")
            if op in ("get", "delete") and "key" not in step:
                problems.append(f"шаг {i} ({op}): не задан key")
            if op == "list" and "limit" in step and not isinstance(step["limit"], int):
                problems.append(f"шаг {i}: limit должен быть целым")
        if op == "return_expression":
            msg = check_expression(str(step.get("expression", "")), variables)
            if msg:
                problems.append(f"шаг {i}: {msg}")
        for key in ("into", "error_into"):
            if key in step:
                if not _is_ident(step[key]) or str(step[key]).startswith("_") or step[key] in RESERVED_NAMES:
                    problems.append(f"шаг {i}: {key} должен быть идентификатором")
                else:
                    variables.add(step[key])
        if op in ("arith_eval", "list", "get", "db_health") and "into" not in step:
            problems.append(f"шаг {i} ({op}): не задан into")
    return problems


# --------------------------------------------------------------- codegen

def ref_code(value: Any) -> str:
    """Python-код значения ссылки/литерала (идентификаторы уже проверены валидацией)."""
    if isinstance(value, str) and value.startswith("$"):
        if value == "$now":
            return "_now()"
        if value == "$uuid":
            return "_uuid()"
        return value[1:]
    if isinstance(value, dict):
        return "{" + ", ".join(f"{k!r}: {ref_code(v)}" for k, v in value.items()) + "}"
    if isinstance(value, list):
        return "[" + ", ".join(ref_code(v) for v in value) + "]"
    return repr(value)


def function_body(fn: ServiceFunction, model: AppModel) -> list[str]:
    """Строки тела функции (без отступа)."""
    lines: list[str] = []
    for step in fn.logic.get("steps", []):
        op = step["op"]
        if op == "validate_non_empty":
            p = step["param"]
            msg = step.get("message") or f"Поле {p} не должно быть пустым"
            lines += [f"if {p} is None or (isinstance({p}, str) and not {p}.strip()):",
                      f"    raise ServiceError(422, {msg!r})",
                      f"if isinstance({p}, str):", f"    {p} = {p}.strip()"]
        elif op == "validate_max_length":
            p, mx = step["param"], int(step["max"])
            lines += [f"if {p} is not None and len(str({p})) > {mx}:",
                      f"    raise ServiceError(422, {f'Поле {p} длиннее {mx} символов'!r})"]
        elif op == "validate_range":
            p = step["param"]
            if "min" in step:
                lines += [f"if {p} is not None and {p} < {step['min']!r}:",
                          f"    raise ServiceError(422, {f'Поле {p} меньше {step['min']}'!r})"]
            if "max" in step:
                lines += [f"if {p} is not None and {p} > {step['max']!r}:",
                          f"    raise ServiceError(422, {f'Поле {p} больше {step['max']}'!r})"]
        elif op == "validate_pattern":
            p = step["param"]
            msg = step.get("message") or f"Поле {p} имеет недопустимый формат"
            lines += [f"if {p} is not None and re.fullmatch({str(step['pattern'])!r}, str({p})) is None:",
                      f"    raise ServiceError(422, {msg!r})"]
        elif op == "arith_eval":
            p, into = step["param"], step["into"]
            if step.get("error_into"):
                ei = step["error_into"]
                lines += ["try:", f"    {into} = safe_arith(str({p}))", f"    {ei} = None",
                          "except ArithError as exc:", f"    {into} = None", f"    {ei} = str(exc)"]
            else:
                lines += ["try:", f"    {into} = safe_arith(str({p}))", "except ArithError as exc:",
                          "    raise ServiceError(422, str(exc)) from exc"]
        elif op == "insert":
            ent = model.entity(step["entity"])
            assert ent is not None
            target = step.get("into") or "_inserted"
            lines.append(f"{target} = db.insert({ent.table!r}, {ref_code(step.get('values', {}))})")
        elif op == "list":
            ent = model.entity(step["entity"])
            assert ent is not None
            lines.append(f"{step['into']} = db.list_rows({ent.table!r}, order_by={step.get('order_by')!r}, "
                         f"desc={bool(step.get('desc', False))!r}, limit={int(step.get('limit', 100))})")
        elif op == "get":
            ent = model.entity(step["entity"])
            assert ent is not None
            into = step["into"]
            lines += [f"{into} = db.get_row({ent.table!r}, {ref_code(step['key'])})",
                      f"if {into} is None:", f"    raise ServiceError(404, {f'{ent.name} не найден(а)'!r})"]
        elif op == "delete":
            ent = model.entity(step["entity"])
            assert ent is not None
            target = step.get("into") or "_deleted"
            lines += [f"{target} = db.delete_row({ent.table!r}, {ref_code(step['key'])})",
                      f"if not {target}:", f"    raise ServiceError(404, {f'{ent.name} не найден(а)'!r})"]
        elif op == "db_health":
            lines.append(f"{step['into']} = db.health()")
        elif op == "return":
            lines.append(f"return {ref_code(step.get('value'))}")
            break
        elif op == "return_expression":
            lines.append(f"return ({step['expression']})")
            break
    else:
        lines.append("return None")
    return lines
