"""Словарь блоков Block Studio (единый для backend и frontend).

Источник истины — этот модуль; ``vocabulary.json`` рядом с ним — его машиночитаемая копия
(``python -m blockcode.blocks.vocabulary`` перезаписывает файл, тест проверяет совпадение).

Формат записи (``BlockSpec``):

* ``type`` — тип блока Blockly (стандартный или собственный с префиксом ``bc_``);
* ``category`` — категория панели инструментов;
* ``standard`` — стандартный блок Blockly (``blockly/blocks``) или собственный;
* ``shape`` — ``value`` (есть выход), ``statement`` (previous/next), ``top`` (только верхний уровень,
  без соединений, как ``procedures_def*``);
* ``fields`` / ``inputs`` — имена и виды полей и входов в сериализации ``workspace.save``;
* ``extra_state`` — описание ``extraState`` (мутации) или ``null``;
* ``python`` — шаблон генерируемого Python (``{ИМЯ}`` — код поля/входа);
* ``executable`` + ``executable_reason`` — исполняет ли результат ограниченный интерпретатор
  ``blockcode.core.interpreter``;
* ``from_python`` — создаёт ли блок импорт Python → блоки (``py2blocks``) и из каких узлов AST;
* ``read_only`` — блок только для чтения в Block Studio (код-блок).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

VOCABULARY_VERSION = "bc-blocks/1"
VOCABULARY_PATH = Path(__file__).with_name("vocabulary.json")

CATEGORIES = ("Variables", "Logic", "Mathematics", "Text", "Lists", "Collections", "Loops", "Conditions",
              "Functions", "Input/Output", "Exceptions", "Classes", "Modules", "AI", "API")

_EXEC_OK = "Конструкция входит в подмножество ограниченного интерпретатора."


def _f(name: str, kind: str, **extra: Any) -> dict[str, Any]:
    return {"name": name, "kind": kind, **extra}


def _v(name: str, optional: bool = False) -> dict[str, Any]:
    return {"name": name, "kind": "value", "optional": optional}


def _s(name: str) -> dict[str, Any]:
    return {"name": name, "kind": "statement", "optional": True}


def _b(type_: str, category: str, shape: str, python: str, *, fields: list[dict[str, Any]] | None = None,
       inputs: list[dict[str, Any]] | None = None, extra_state: dict[str, Any] | None = None,
       standard: bool = False, executable: bool = True, reason: str = _EXEC_OK,
       ast_nodes: tuple[str, ...] = (), read_only: bool = False, title: str = "") -> dict[str, Any]:
    assert category in CATEGORIES, category
    return {"type": type_, "category": category, "standard": standard, "shape": shape, "title": title,
            "fields": fields or [], "inputs": inputs or [], "extra_state": extra_state, "python": python,
            "executable": executable, "executable_reason": reason,
            "from_python": bool(ast_nodes), "python_ast": list(ast_nodes), "read_only": read_only}


_CMP_OPS = [["=", "EQ"], ["≠", "NEQ"], ["<", "LT"], ["≤", "LTE"], [">", "GT"], ["≥", "GTE"]]
_EXT_CMP_OPS = [["in", "IN"], ["not in", "NOT_IN"], ["is", "IS"], ["is not", "IS_NOT"]]
_ARITH_OPS = [["+", "ADD"], ["-", "MINUS"], ["×", "MULTIPLY"], ["÷", "DIVIDE"], ["^", "POWER"]]
_BINOPS = [["//", "FLOORDIV"], ["%", "MODULO"], ["<<", "LSHIFT"], [">>", "RSHIFT"], ["|", "BITOR"],
           ["^", "BITXOR"], ["&", "BITAND"], ["@", "MATMUL"]]
_AUG_OPS = [["+=", "ADD"], ["-=", "MINUS"], ["*=", "MULTIPLY"], ["/=", "DIVIDE"], ["**=", "POWER"]] + \
    [[s + "=", k] for s, k in _BINOPS]
_HTTP = [[m, m] for m in ("GET", "POST", "PUT", "PATCH", "DELETE")]

BLOCKS: list[dict[str, Any]] = [
    # ------------------------------------------------------------------ Variables
    _b("variables_get", "Variables", "value", "{VAR}", standard=True, title="значение переменной",
       fields=[_f("VAR", "field_variable")], ast_nodes=("Name (переменная, связанная в файле)",)),
    _b("variables_set", "Variables", "statement", "{VAR} = {VALUE}", standard=True, title="присвоить",
       fields=[_f("VAR", "field_variable")], inputs=[_v("VALUE")], ast_nodes=("Assign (одна цель-имя)",)),
    _b("bc_name", "Variables", "value", "{NAME}", title="имя (встроенная функция, импорт, функция, класс)",
       fields=[_f("NAME", "field_input")], ast_nodes=("Name (не связанное присваиванием в файле)",)),
    _b("bc_assign", "Variables", "statement", "{TARGET} = {VALUE}", title="присвоить цели",
       inputs=[_v("TARGET"), _v("VALUE")],
       ast_nodes=("Assign (цель — атрибут, индекс, кортеж/список имён)",)),
    _b("bc_augassign", "Variables", "statement", "{TARGET} {OP}= {VALUE}", title="изменить на",
       fields=[_f("OP", "field_dropdown", options=_AUG_OPS)], inputs=[_v("TARGET"), _v("VALUE")],
       ast_nodes=("AugAssign (кроме «имя += …»)",)),
    _b("bc_annassign", "Variables", "statement", "{TARGET}: {ANNOTATION} = {VALUE}",
       title="объявить с аннотацией типа", fields=[_f("ANNOTATION", "field_input")],
       inputs=[_v("TARGET"), _v("VALUE", optional=True)], ast_nodes=("AnnAssign",)),
    # ------------------------------------------------------------------ Logic
    _b("logic_boolean", "Logic", "value", "True | False", standard=True,
       fields=[_f("BOOL", "field_dropdown", options=[["истина", "TRUE"], ["ложь", "FALSE"]])],
       ast_nodes=("Constant(True/False)",)),
    _b("logic_null", "Logic", "value", "None", standard=True, ast_nodes=("Constant(None)",)),
    _b("logic_negate", "Logic", "value", "not {BOOL}", standard=True, inputs=[_v("BOOL")],
       ast_nodes=("UnaryOp(Not)",)),
    _b("logic_operation", "Logic", "value", "{A} and|or {B}", standard=True,
       fields=[_f("OP", "field_dropdown", options=[["и", "AND"], ["или", "OR"]])], inputs=[_v("A"), _v("B")],
       ast_nodes=("BoolOp (n значений → левая цепочка)",)),
    _b("logic_compare", "Logic", "value", "{A} == != < <= > >= {B}", standard=True,
       fields=[_f("OP", "field_dropdown", options=_CMP_OPS)], inputs=[_v("A"), _v("B")],
       ast_nodes=("Compare (одна операция ==, !=, <, <=, >, >=)",)),
    _b("bc_compare", "Logic", "value", "{A} in|not in|is|is not {B}",
       fields=[_f("OP", "field_dropdown", options=_EXT_CMP_OPS)], inputs=[_v("A"), _v("B")],
       ast_nodes=("Compare (одна операция in, not in, is, is not)",)),
    _b("bc_compare_chain", "Logic", "value", "{A0} op0 {A1} op1 {A2} …",
       extra_state={"ops": "список кодов операций (EQ, NEQ, LT, LTE, GT, GTE, IN, NOT_IN, IS, IS_NOT); "
                           "входы A0…An, n = len(ops)"},
       inputs=[_v("A0"), _v("A1"), _v("A…")], ast_nodes=("Compare (цепочка: a < b < c)",)),
    # ------------------------------------------------------------------ Mathematics
    _b("math_number", "Mathematics", "value", "{NUM}", standard=True, fields=[_f("NUM", "field_number")],
       ast_nodes=("Constant(int |x| < 2^53, float без экспоненты)",)),
    _b("bc_literal", "Mathematics", "value", "{CODE}", title="литерал как в исходнике (0.0, 1e9, 0xFF, 1_000)",
       fields=[_f("CODE", "field_input")], ast_nodes=("Constant (число в особой записи, bytes, complex, ...)",)),
    _b("math_arithmetic", "Mathematics", "value", "{A} + - * / ** {B}", standard=True,
       fields=[_f("OP", "field_dropdown", options=_ARITH_OPS)], inputs=[_v("A"), _v("B")],
       ast_nodes=("BinOp(+, -, *, /, **)",)),
    _b("math_modulo", "Mathematics", "value", "{DIVIDEND} % {DIVISOR}", standard=True,
       inputs=[_v("DIVIDEND"), _v("DIVISOR")], ast_nodes=("BinOp(%)",)),
    _b("bc_binop", "Mathematics", "value", "{A} // << >> | ^ & @ {B}",
       fields=[_f("OP", "field_dropdown", options=[o for o in _BINOPS if o[1] != "MODULO"])],
       inputs=[_v("A"), _v("B")], ast_nodes=("BinOp(//, <<, >>, |, ^, &, @)",)),
    _b("math_single", "Mathematics", "value",
       "-{NUM} | abs({NUM}) | math.sqrt/log/log10/exp({NUM}) | 10 ** {NUM}", standard=True,
       fields=[_f("OP", "field_dropdown", options=[[k, k] for k in
                                                   ("NEG", "ABS", "ROOT", "LN", "LOG10", "EXP", "POW10")])],
       inputs=[_v("NUM")], ast_nodes=("UnaryOp(USub) → OP=NEG",),
       reason="Исполняется; ROOT/LN/LOG10/EXP добавляют «import math» (math разрешён интерпретатором)."),
    _b("math_change", "Mathematics", "statement", "{VAR} += {DELTA}", standard=True,
       fields=[_f("VAR", "field_variable")], inputs=[_v("DELTA")], ast_nodes=("AugAssign(имя += …)",)),
    # ------------------------------------------------------------------ Text
    _b("text", "Text", "value", '"{TEXT}"', standard=True, fields=[_f("TEXT", "field_input")],
       ast_nodes=("Constant(str)",)),
    _b("bc_text_multiline", "Text", "value", '"""{TEXT}"""', title="многострочный текст",
       fields=[_f("TEXT", "field_multilinetext")],
       ast_nodes=("Constant(str), записанная в тройных кавычках на нескольких строках",)),
    _b("text_join", "Text", "value", "str({ADD0}) + str({ADD1}) + …", standard=True,
       extra_state={"itemCount": "число входов ADD0…"}, inputs=[_v("ADD0"), _v("ADD…")]),
    _b("bc_fstring", "Text", "value", 'f"…{EXPRi!conv:spec}…"', title="f-строка",
       extra_state={"parts": "[{text: str} | {expr: true, conversion: 'r'|'s'|'a'|null, "
                             "format_spec: str|null}]; вход EXPRi для части-выражения с индексом i"},
       inputs=[_v("EXPR…")], ast_nodes=("JoinedStr", "FormattedValue")),
    _b("bc_docstring", "Text", "statement", '"""{TEXT}"""', title="строка документации",
       fields=[_f("TEXT", "field_multilinetext")],
       ast_nodes=("Expr(Constant(str)) первой инструкцией модуля/функции/класса",)),
    _b("bc_comment", "Text", "statement", "# {TEXT}", title="комментарий",
       fields=[_f("TEXT", "field_input")], reason="Комментарий не исполняется и ни на что не влияет.",
       ast_nodes=("комментарий на отдельной строке (tokenize)",)),
    # ------------------------------------------------------------------ Lists
    _b("lists_create_with", "Lists", "value", "[{ADD0}, {ADD1}, …]", standard=True,
       extra_state={"itemCount": "число входов ADD0…"}, inputs=[_v("ADD0"), _v("ADD…")],
       ast_nodes=("List",)),
    _b("bc_subscript", "Lists", "value", "{OBJ}[{INDEX}]", title="элемент по индексу/ключу",
       inputs=[_v("OBJ"), _v("INDEX")], ast_nodes=("Subscript",)),
    _b("bc_slice", "Lists", "value", "{LOWER}:{UPPER}:{STEP}", title="срез (внутри bc_subscript)",
       inputs=[_v("LOWER", True), _v("UPPER", True), _v("STEP", True)],
       extra_state={"step": "true — записан второй «:» (a[::2])"}, ast_nodes=("Slice",)),
    # ------------------------------------------------------------------ Collections
    _b("bc_dict", "Collections", "value", "{{KEY0}: {VALUE0}, …}", title="словарь",
       extra_state={"itemCount": "число пар KEYi/VALUEi"}, inputs=[_v("KEY0"), _v("VALUE0"), _v("KEY…")],
       ast_nodes=("Dict (без **распаковки)",)),
    _b("bc_tuple", "Collections", "value", "({ADD0}, {ADD1}, …)", title="кортеж",
       extra_state={"itemCount": "число элементов", "bare": "true — без скобок (return a, b; a, b = …)"},
       inputs=[_v("ADD0"), _v("ADD…")], ast_nodes=("Tuple",)),
    # ------------------------------------------------------------------ Loops
    _b("controls_whileUntil", "Loops", "statement", "while {BOOL}: | while not {BOOL}:", standard=True,
       fields=[_f("MODE", "field_dropdown", options=[["пока", "WHILE"], ["до", "UNTIL"]])],
       inputs=[_v("BOOL"), _s("DO")], ast_nodes=("While (без else)",)),
    _b("controls_for", "Loops", "statement", "for {VAR} in range({FROM}, {TO}[, {BY}]):", standard=True,
       title="считать (TO не включается — семантика range Python)", fields=[_f("VAR", "field_variable")],
       inputs=[_v("FROM"), _v("TO"), _v("BY", True), _s("DO")],
       ast_nodes=("For(имя in range(a, b[, c])) без else",)),
    _b("controls_forEach", "Loops", "statement", "for {VAR} in {LIST}:", standard=True,
       fields=[_f("VAR", "field_variable")], inputs=[_v("LIST"), _s("DO")],
       ast_nodes=("For(имя in …) без else",)),
    _b("bc_for", "Loops", "statement", "for {TARGET} in {ITER}:", title="для каждого (распаковка)",
       inputs=[_v("TARGET"), _v("ITER"), _s("DO")], ast_nodes=("For(кортеж/атрибут in …) без else",)),
    _b("controls_flow_statements", "Loops", "statement", "break | continue", standard=True,
       fields=[_f("FLOW", "field_dropdown", options=[["прервать", "BREAK"], ["продолжить", "CONTINUE"]])],
       ast_nodes=("Break", "Continue")),
    # ------------------------------------------------------------------ Conditions
    _b("controls_if", "Conditions", "statement", "if {IF0}: … elif {IFn}: … else: …", standard=True,
       extra_state={"elseIfCount": "число веток elif (IF1…/DO1…)", "hasElse": "есть ветка ELSE"},
       inputs=[_v("IF0"), _s("DO0"), _v("IF…"), _s("DO…"), _s("ELSE")], ast_nodes=("If / elif / else",)),
    _b("logic_ternary", "Conditions", "value", "{THEN} if {IF} else {ELSE}", standard=True,
       inputs=[_v("IF"), _v("THEN"), _v("ELSE")], ast_nodes=("IfExp",)),
    # ------------------------------------------------------------------ Functions
    _b("procedures_defnoreturn", "Functions", "top", "def {NAME}(p1, p2):\n    {STACK}", standard=True,
       fields=[_f("NAME", "field_input")], inputs=[_s("STACK")],
       extra_state={"params": "[{name, id (id переменной)}]"},
       ast_nodes=("FunctionDef верхнего уровня: только позиционные параметры, без декораторов/аннотаций, "
                  "без return значения",)),
    _b("procedures_defreturn", "Functions", "top", "def {NAME}(p1, p2):\n    {STACK}\n    return {RETURN}",
       standard=True, fields=[_f("NAME", "field_input")], inputs=[_s("STACK"), _v("RETURN", True)],
       extra_state={"params": "[{name, id}]"},
       ast_nodes=("FunctionDef верхнего уровня с return значения (return остаются в STACK как bc_return)",)),
    _b("procedures_callnoreturn", "Functions", "statement", "{name}({ARG0}, …)", standard=True,
       extra_state={"name": "имя процедуры", "params": "[имена параметров]"}, inputs=[_v("ARG…")],
       ast_nodes=("Expr(Call) процедуры этого файла",)),
    _b("procedures_callreturn", "Functions", "value", "{name}({ARG0}, …)", standard=True,
       extra_state={"name": "имя процедуры", "params": "[имена параметров]"}, inputs=[_v("ARG…")],
       ast_nodes=("Call процедуры этого файла (совпадает число позиционных аргументов)",)),
    _b("bc_function", "Functions", "statement", "@{DECORATORS}\ndef {NAME}({PARAMS}) -> {RETURNS}:\n    {STACK}",
       title="функция (полная сигнатура)",
       fields=[_f("NAME", "field_input"), _f("PARAMS", "field_input"), _f("RETURNS", "field_input"),
               _f("DECORATORS", "field_multilinetext")], inputs=[_s("STACK")],
       reason="Исполняется, если DECORATORS пусто: декораторы интерпретатор не поддерживает.",
       ast_nodes=("FunctionDef (вложенная, со значениями по умолчанию, *args, аннотациями, декораторами)",)),
    _b("bc_return", "Functions", "statement", "return {VALUE}", inputs=[_v("VALUE", True)],
       ast_nodes=("Return",)),
    _b("bc_call", "Functions", "value", "{NAME}(…) | {OBJ}.{NAME}(…) | {FUNC}(…)",
       title="вызов функции или метода",
       fields=[_f("NAME", "field_input")], inputs=[_v("OBJ", True), _v("FUNC", True), _v("ARG…"), _v("KW…")],
       extra_state={"mode": "name | method | expr", "args": "число позиционных ARGi",
                    "keywords": "[имена именованных аргументов KWj]"},
       ast_nodes=("Call (без *args/**kwargs)",)),
    _b("bc_expr_statement", "Functions", "statement", "{VALUE}", title="выражение как инструкция",
       inputs=[_v("VALUE")], ast_nodes=("Expr",)),
    _b("bc_pass", "Functions", "statement", "pass", ast_nodes=("Pass",)),
    # ------------------------------------------------------------------ Input/Output
    _b("text_print", "Input/Output", "statement", "print({TEXT})", standard=True, inputs=[_v("TEXT")],
       ast_nodes=("Expr(Call print с одним аргументом)",)),
    _b("bc_input", "Input/Output", "value", "input({PROMPT})", inputs=[_v("PROMPT", True)],
       reason="Исполняется: input читает строки stdin запуска (RunRequest.stdin).",
       ast_nodes=("Call input(…) с ≤ 1 аргументом",)),
    # ------------------------------------------------------------------ Exceptions
    _b("bc_try_except", "Exceptions", "statement",
       "try: {BODY} except {TYPEi} as {NAMEi}: {HANDLERi} else: {ELSE} finally: {FINALLY}",
       fields=[_f("NAME…", "field_input")],
       inputs=[_s("BODY"), _v("TYPE…", True), _s("HANDLER…"), _s("ELSE"), _s("FINALLY")],
       extra_state={"handlers": "число веток except", "hasElse": "bool", "hasFinally": "bool"},
       ast_nodes=("Try",)),
    _b("bc_raise", "Exceptions", "statement", "raise {EXC} from {CAUSE}",
       inputs=[_v("EXC", True), _v("CAUSE", True)], ast_nodes=("Raise",)),
    _b("bc_assert", "Exceptions", "statement", "assert {TEST}, {MSG}", inputs=[_v("TEST"), _v("MSG", True)],
       ast_nodes=("Assert",)),
    # ------------------------------------------------------------------ Classes
    _b("bc_class", "Classes", "statement", "@{DECORATORS}\nclass {NAME}({BASE0}, …):\n    {BODY}",
       fields=[_f("NAME", "field_input"), _f("DECORATORS", "field_multilinetext")],
       inputs=[_v("BASE…"), _s("BODY")], extra_state={"bases": "число входов BASEi"},
       reason="Исполняется, если DECORATORS пусто и базовые классы доступны интерпретатору.",
       ast_nodes=("ClassDef (без keywords/metaclass)",)),
    _b("bc_method", "Classes", "statement", "@{DECORATORS}\ndef {NAME}({PARAMS}) -> {RETURNS}:\n    {STACK}",
       title="метод класса",
       fields=[_f("NAME", "field_input"), _f("PARAMS", "field_input"), _f("RETURNS", "field_input"),
               _f("DECORATORS", "field_multilinetext")], inputs=[_s("STACK")],
       reason="Исполняется, если DECORATORS пусто: декораторы интерпретатор не поддерживает.",
       ast_nodes=("FunctionDef в теле класса",)),
    _b("bc_attribute", "Classes", "value", "{OBJ}.{ATTR}", fields=[_f("ATTR", "field_input")],
       inputs=[_v("OBJ")], ast_nodes=("Attribute",),
       reason="Исполняется; служебные атрибуты «__x__» запрещены песочницей."),
    # ------------------------------------------------------------------ Modules
    _b("bc_import", "Modules", "statement", "import {NAMES}", fields=[_f("NAMES", "field_input")],
       reason="Исполняется для math, random, statistics, string и модулей проекта.", ast_nodes=("Import",)),
    _b("bc_from_import", "Modules", "statement", "from {MODULE} import {NAMES}",
       fields=[_f("MODULE", "field_input"), _f("NAMES", "field_input")],
       reason="Исполняется для math, random, statistics, string и модулей проекта.",
       ast_nodes=("ImportFrom",)),
    _b("bc_raw_python", "Modules", "statement", "{CODE}", title="код-блок (только чтение)",
       fields=[_f("CODE", "field_multilinetext")], read_only=True,
       extra_state={"construct": "имя неподдерживаемой конструкции", "message": "пояснение",
                    "verbatim_lines": "индексы строк CODE внутри многострочных строковых литералов "
                                      "(не переотступаются)"},
       reason="Текст сохраняется как есть; исполняется, если входит в подмножество интерпретатора "
              "(например, list comprehension — да, with/async/match — нет).",
       ast_nodes=("любая неподдерживаемая инструкция",)),
    # ------------------------------------------------------------------ AI / API
    _b("bc_ai_prompt", "AI", "value",
       'httpx.post({BASE_URL} + "/chat/completions", json={"model": {MODEL}, "messages": '
       '[{"role": "user", "content": {PROMPT}}]}, headers={...BLOCKCODE_AI_KEY...}, timeout=60)'
       '.json()["choices"][0]["message"]["content"]',
       title="запрос к языковой модели (OpenAI-совместимый API)",
       fields=[_f("MODEL", "field_input"), _f("BASE_URL", "field_input")], inputs=[_v("PROMPT")],
       executable=False,
       reason="Не исполняется ограниченным интерпретатором: нужен сетевой доступ и модуль httpx, а песочница "
              "работает без сети. Код предназначен для экспорта проекта или узла Restricted Code агентов "
              "с разрешением allow_llm; в Block Studio используйте Agent Studio (узел LLM)."),
    _b("bc_api_request", "API", "value",
       "httpx.request({METHOD}, {URL}, json={BODY}, timeout=30).json()", title="HTTP-запрос к API",
       fields=[_f("METHOD", "field_dropdown", options=_HTTP)], inputs=[_v("URL"), _v("BODY", True)],
       executable=False,
       reason="Не исполняется ограниченным интерпретатором: песочница без сети, httpx недоступен. Код работает "
              "после экспорта проекта; в агентах используйте узел API Request с разрешёнными api_hosts."),
]

BLOCK_TYPES: dict[str, dict[str, Any]] = {b["type"]: b for b in BLOCKS}

# Таблица для GET /blocks/supported: какие конструкции Python импортируются в блоки (ADR-003).
SUPPORTED_CONSTRUCTS: list[dict[str, str]] = [
    {"construct": "присваивание имени", "example": "x = 1", "block": "variables_set", "status": "supported"},
    {"construct": "присваивание атрибуту/элементу/распаковка", "example": "self.x = 1; a, b = b, a",
     "block": "bc_assign", "status": "supported"},
    {"construct": "составное присваивание", "example": "x += 1; d[k] -= 2", "block": "math_change / bc_augassign",
     "status": "supported"},
    {"construct": "аннотированное присваивание", "example": "name: str = ''", "block": "bc_annassign",
     "status": "supported"},
    {"construct": "цепочка присваиваний", "example": "a = b = 0", "block": "bc_raw_python", "status": "raw"},
    {"construct": "if / elif / else", "example": "if a: … elif b: … else: …", "block": "controls_if",
     "status": "supported"},
    {"construct": "while", "example": "while i < n: …", "block": "controls_whileUntil", "status": "supported"},
    {"construct": "for по range(a, b[, c])", "example": "for i in range(1, n):", "block": "controls_for",
     "status": "supported"},
    {"construct": "for по коллекции", "example": "for x in items:", "block": "controls_forEach / bc_for",
     "status": "supported"},
    {"construct": "while/for … else", "example": "for x in y: … else: …", "block": "bc_raw_python",
     "status": "raw"},
    {"construct": "break / continue / pass", "example": "break", "block": "controls_flow_statements / bc_pass",
     "status": "supported"},
    {"construct": "функция верхнего уровня (простая сигнатура)", "example": "def add(a, b): …",
     "block": "procedures_defnoreturn / procedures_defreturn", "status": "supported"},
    {"construct": "функция с полной сигнатурой / вложенная / с декораторами",
     "example": "def f(a, b=2, *args) -> int:", "block": "bc_function", "status": "supported"},
    {"construct": "return", "example": "return x", "block": "bc_return", "status": "supported"},
    {"construct": "вызов функции/метода (позиционные и именованные аргументы)", "example": "obj.m(1, k=2)",
     "block": "bc_call / procedures_call*", "status": "supported"},
    {"construct": "print(x) / input(p)", "example": "print(x)", "block": "text_print / bc_input",
     "status": "supported"},
    {"construct": "класс (базовые классы, методы, атрибуты класса)", "example": "class A(B): …",
     "block": "bc_class / bc_method", "status": "supported"},
    {"construct": "класс с metaclass/keywords", "example": "class A(metaclass=M):", "block": "bc_raw_python",
     "status": "raw"},
    {"construct": "try / except / else / finally", "example": "try: … except E as e: …",
     "block": "bc_try_except", "status": "supported"},
    {"construct": "raise / assert", "example": "raise E('x') from err", "block": "bc_raise / bc_assert",
     "status": "supported"},
    {"construct": "import / from … import", "example": "from a.b import c as d",
     "block": "bc_import / bc_from_import", "status": "supported"},
    {"construct": "литералы: числа, строки, True/False/None", "example": "1, 2.5, 'a', None",
     "block": "math_number / bc_literal / text / logic_*", "status": "supported"},
    {"construct": "f-строки", "example": "f'{x!r:>8}'", "block": "bc_fstring", "status": "supported"},
    {"construct": "f-строка с вложенным выражением в формате", "example": "f'{x:{w}}'",
     "block": "bc_raw_python", "status": "raw"},
    {"construct": "арифметика, сравнения, and/or/not, тернарный оператор", "example": "a + b * c if p else -d",
     "block": "math_* / bc_binop / logic_* / bc_compare*", "status": "supported"},
    {"construct": "список, кортеж, словарь, индекс, срез, атрибут", "example": "[1, 2], (a, b), {k: v}, a[1:2]",
     "block": "lists_create_with / bc_tuple / bc_dict / bc_subscript / bc_slice / bc_attribute",
     "status": "supported"},
    {"construct": "множество, comprehension, lambda, генераторы, :=, *распаковка",
     "example": "[x for x in y], lambda x: x", "block": "bc_raw_python", "status": "raw"},
    {"construct": "with, async/await, yield, match, global/nonlocal, del, type",
     "example": "with open(p) as f:", "block": "bc_raw_python", "status": "raw"},
    {"construct": "комментарии на отдельной строке", "example": "# заметка", "block": "bc_comment",
     "status": "supported"},
    {"construct": "комментарий в конце строки инструкции/заголовка", "example": "x = 1  # note",
     "block": "комментарий блока (icons.comment)", "status": "supported"},
    {"construct": "комментарий внутри многострочного выражения", "example": "f(\n  a,  # c\n)",
     "block": "bc_raw_python", "status": "raw"},
]


def vocabulary_document() -> dict[str, Any]:
    return {"version": VOCABULARY_VERSION, "categories": list(CATEGORIES), "blocks": BLOCKS,
            "supported_constructs": SUPPORTED_CONSTRUCTS}


def dump_json() -> str:
    return json.dumps(vocabulary_document(), ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":  # pragma: no cover
    VOCABULARY_PATH.write_text(dump_json(), encoding="utf-8")
    print(f"written {VOCABULARY_PATH} ({len(BLOCKS)} block types)")
