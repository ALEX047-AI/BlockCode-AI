"""Эталонный генератор Python из рабочего пространства Blockly (сериализация ``workspace.save``).

Frontend генерирует код сам (генератор Blockly с теми же правилами, см. docs/OPE/BLOCK_CODE_SYNC.md);
этот модуль — эталон для тестов корректности, проверки расхождений и исследования. Оба генератора
обязаны давать одинаковый текст на эталонных парах ``backend/tests/fixtures/blocks/*.json → *.py``.

Правила оформления (общие для обоих генераторов):

* отступ — 4 пробела; пустое тело — ``pass``;
* верхние блоки упорядочиваются по ``y + 0.2588·x`` (как ``getTopBlocks(true)`` в Blockly), без координат —
  в порядке массива;
* на уровне модуля — 2 пустые строки вокруг def/class, 1 — после docstring модуля и после группы импортов;
  в теле класса — 1 пустая строка вокруг методов; комментарии перед def/class «прилипают» к нему;
* строки — в двойных кавычках, если в тексте нет ``"`` (иначе — в одинарных), экранирование по правилам
  ``repr`` (\\\\, кавычка, \\n, \\r, \\t, непечатаемые — \\xNN/\\uNNNN/\\UNNNNNNNN);
* скобки расставляются только по приоритетам операций Python (левоассоциативность, ``**`` — правая).
"""

from __future__ import annotations

import math
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

# Приоритеты операций Python (чем больше, тем сильнее связывает).
TUPLE, TERNARY, OR, AND, NOT, CMP, BOR, BXOR, BAND, SHIFT, ADD, MUL, UNARY, POW, ATOM = range(15)

ARITH = {"ADD": ("+", ADD), "MINUS": ("-", ADD), "MULTIPLY": ("*", MUL), "DIVIDE": ("/", MUL),
         "POWER": ("**", POW)}
BINOPS = {"FLOORDIV": ("//", MUL), "MODULO": ("%", MUL), "MATMUL": ("@", MUL), "LSHIFT": ("<<", SHIFT),
          "RSHIFT": (">>", SHIFT), "BITOR": ("|", BOR), "BITXOR": ("^", BXOR), "BITAND": ("&", BAND)}
CMP_OPS = {"EQ": "==", "NEQ": "!=", "LT": "<", "LTE": "<=", "GT": ">", "GTE": ">=", "IN": "in",
           "NOT_IN": "not in", "IS": "is", "IS_NOT": "is not"}
AUG_OPS = {k: v[0] + "=" for k, v in {**ARITH, **BINOPS}.items()}
MATH_SINGLE = {"ROOT": "math.sqrt", "LN": "math.log", "LOG10": "math.log10", "EXP": "math.exp"}
TOP_SORT_OFFSET = math.sin(math.radians(15))  # Blockly SNAP_ANGLE

DEF_TYPES = {"procedures_defnoreturn", "procedures_defreturn", "bc_function", "bc_method", "bc_class"}
VALUE_TYPES = {
    "variables_get", "bc_name", "logic_boolean", "logic_null", "logic_negate", "logic_operation", "logic_compare",
    "bc_compare", "bc_compare_chain", "math_number", "bc_literal", "math_arithmetic", "math_modulo", "bc_binop",
    "math_single", "text", "bc_text_multiline", "text_join", "bc_fstring", "lists_create_with", "bc_subscript", "bc_slice", "bc_dict",
    "bc_tuple", "logic_ternary", "procedures_callreturn", "bc_call", "bc_input", "bc_attribute", "bc_ai_prompt",
    "bc_api_request",
}


def py_escape(s: str, quote: str) -> str:
    out = []
    for ch in s:
        if ch == "\\":
            out.append("\\\\")
        elif ch == quote:
            out.append("\\" + quote)
        elif ch == "\n":
            out.append("\\n")
        elif ch == "\r":
            out.append("\\r")
        elif ch == "\t":
            out.append("\\t")
        elif not ch.isprintable():
            code = ord(ch)
            out.append(f"\\x{code:02x}" if code < 0x100 else f"\\u{code:04x}" if code < 0x10000
                       else f"\\U{code:08x}")
        else:
            out.append(ch)
    return "".join(out)


def py_str(s: str) -> str:
    """Строковый литерал: двойные кавычки, если в тексте нет ``"`` или есть оба вида кавычек."""
    q = "'" if ('"' in s and "'" not in s) else '"'
    return q + py_escape(s, q) + q


def format_number(value: Any) -> str:
    if isinstance(value, bool):
        return "True" if value else "False"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        try:
            value = float(value) if any(c in value for c in ".eE") else int(value)
        except ValueError:
            return "0"
        return format_number(value)
    if isinstance(value, float):
        if math.isfinite(value) and value.is_integer() and abs(value) < 2 ** 53:
            return str(int(value))
        if math.isnan(value):
            return 'float("nan")'
        if math.isinf(value):
            return 'float("inf")' if value > 0 else '-float("inf")'
        return repr(value)
    return "0"


def comment_line(text: str) -> str:
    if text == "":
        return "#"
    if text[0] in "!:#":
        return "#" + text
    return "# " + text


def docstring_literal(text: str) -> str:
    """Docstring в тройных кавычках, если текст это позволяет, иначе — обычный литерал."""
    unsafe = ('"""' in text or text.endswith('"') or "\\" in text or "\r" in text
              or any((not ch.isprintable()) and ch not in "\n\t" for ch in text))
    return py_str(text) if unsafe else '"""' + text + '"""'


@dataclass
class GenResult:
    code: str
    source_map: list[dict[str, Any]]
    warnings: list[dict[str, Any]] = field(default_factory=list)
    requires: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {"code": self.code, "source_map": self.source_map, "warnings": self.warnings,
                "requires": self.requires}


def top_blocks(workspace: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not workspace:
        return []
    container = workspace.get("blocks") or {}
    blocks = container.get("blocks") if isinstance(container, dict) else container
    blocks = [b for b in (blocks or []) if isinstance(b, dict)]
    if blocks and all(isinstance(b.get("x"), int | float) and isinstance(b.get("y"), int | float)
                      for b in blocks):
        order = {id(b): i for i, b in enumerate(blocks)}
        blocks = sorted(blocks, key=lambda b: (b["y"] + TOP_SORT_OFFSET * b["x"], order[id(b)]))
    return blocks


def chain(block: dict[str, Any] | None) -> list[dict[str, Any]]:
    out = []
    while isinstance(block, dict):
        out.append(block)
        block = (block.get("next") or {}).get("block")
    return out


def iter_blocks(workspace: dict[str, Any] | None) -> Iterator[tuple[dict[str, Any], dict[str, Any] | None, bool]]:
    """Все блоки рабочего пространства: (блок, родитель | None, statement: bool)."""
    stack: list[tuple[dict[str, Any], dict[str, Any] | None, bool]] = []
    for top in top_blocks(workspace):
        for b in chain(top):
            stack.append((b, None, b.get("type") not in VALUE_TYPES))
    while stack:
        b, parent, is_stmt = stack.pop(0)
        yield b, parent, is_stmt
        children = []
        for name, inp in (b.get("inputs") or {}).items():
            child = (inp or {}).get("block")
            if not isinstance(child, dict):
                continue
            if child.get("type") in VALUE_TYPES and not _is_statement_input(b, name):
                children.append((child, b, False))
            else:
                children.extend((c, b, True) for c in chain(child))
        stack[0:0] = children


def _is_statement_input(block: dict[str, Any], name: str) -> bool:
    # У блоков-выражений входов-инструкций нет: ELSE у logic_ternary — вход-значение
    # (ошибка найдена исследованием, docs/RESEARCH/RESEARCH_REPORT.md, дефект D1).
    if block.get("type") in VALUE_TYPES:
        return False
    return name in {"DO", "ELSE", "STACK", "BODY", "FINALLY"} or (
        name[:2] == "DO" and name[2:].isdigit()) or (name.startswith("HANDLER") and name[7:].isdigit())


class _Gen:
    def __init__(self, workspace: dict[str, Any]) -> None:
        self.vars = {v.get("id"): v.get("name") for v in (workspace.get("variables") or [])
                     if isinstance(v, dict)}
        self.workspace = workspace
        self.lines: list[str] = []
        self.smap: list[dict[str, Any]] = []
        self.warnings: list[dict[str, Any]] = []
        self.requires: set[str] = set()

    # ---------------------------------------------------------------- helpers
    def warn(self, block: dict[str, Any] | None, code: str, message: str) -> None:
        self.warnings.append({"block_id": (block or {}).get("id"), "code": code, "message": message})

    def next_line(self) -> int:
        return len(self.lines) + 1

    def emit(self, text: str, level: int) -> int:
        """Добавляет строку с отступом; продолжения многострочных литералов добавляются как есть."""
        first, *rest = text.split("\n")
        self.lines.append(("    " * level + first) if first else "")
        self.lines.extend(rest)
        return len(self.lines)

    @staticmethod
    def field(block: dict[str, Any], name: str, default: Any = "") -> Any:
        return (block.get("fields") or {}).get(name, default)

    @staticmethod
    def extra(block: dict[str, Any]) -> dict[str, Any]:
        es = block.get("extraState")
        return es if isinstance(es, dict) else {}

    @staticmethod
    def child(block: dict[str, Any], name: str) -> dict[str, Any] | None:
        inp = (block.get("inputs") or {}).get(name)
        b = inp.get("block") if isinstance(inp, dict) else None
        return b if isinstance(b, dict) else None

    def var_name(self, block: dict[str, Any], name: str = "VAR") -> str:
        f = self.field(block, name, None)
        if isinstance(f, dict):
            if f.get("id") in self.vars:
                return str(self.vars[f["id"]])
            if f.get("name"):
                return str(f["name"])
        elif isinstance(f, str):
            return str(self.vars.get(f) or f)
        self.warn(block, "unknown_variable", "Переменная блока не найдена в рабочем пространстве")
        return "_"

    # ---------------------------------------------------------------- expressions
    def sub(self, block: dict[str, Any], name: str, min_prec: int, line: int, default: str = "None") -> str:
        child = self.child(block, name)
        if child is None:
            self.warn(block, "empty_input", f"Пустой вход {name}: подставлено {default}")
            return default
        code, prec = self.expr(child, line)
        return f"({code})" if prec < min_prec else code

    def opt(self, block: dict[str, Any], name: str, min_prec: int, line: int) -> str | None:
        return self.sub(block, name, min_prec, line) if self.child(block, name) is not None else None

    def expr(self, block: dict[str, Any], line: int) -> tuple[str, int]:
        self.smap.append({"block_id": block.get("id"), "line": line, "end_line": line})
        t = block.get("type", "")
        fn = getattr(self, "_e_" + t, None)
        if fn is None:
            self.warn(block, "unknown_block", f"Неизвестный блок-выражение {t}")
            return "None", ATOM
        return fn(block, line)

    def _e_variables_get(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return self.var_name(b), ATOM

    def _e_bc_name(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return str(self.field(b, "NAME", "_")) or "_", ATOM

    def _e_logic_boolean(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return ("False" if self.field(b, "BOOL") == "FALSE" else "True"), ATOM

    def _e_logic_null(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return "None", ATOM

    def _e_logic_negate(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return "not " + self.sub(b, "BOOL", NOT, line, "True"), NOT

    def _e_logic_operation(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        op, prec = ("or", OR) if self.field(b, "OP") == "OR" else ("and", AND)
        return f"{self.sub(b, 'A', prec, line, 'False')} {op} {self.sub(b, 'B', prec + 1, line, 'False')}", prec

    def _e_logic_compare(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        op = CMP_OPS.get(str(self.field(b, "OP", "EQ")), "==")
        return f"{self.sub(b, 'A', CMP + 1, line)} {op} {self.sub(b, 'B', CMP + 1, line)}", CMP

    _e_bc_compare = _e_logic_compare

    def _e_bc_compare_chain(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        ops = list(self.extra(b).get("ops") or [])
        parts = [self.sub(b, "A0", CMP + 1, line)]
        for i, op in enumerate(ops):
            parts.append(CMP_OPS.get(op, "=="))
            parts.append(self.sub(b, f"A{i + 1}", CMP + 1, line))
        return " ".join(parts), CMP

    def _e_logic_ternary(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return (f"{self.sub(b, 'THEN', OR, line)} if {self.sub(b, 'IF', OR, line, 'False')} "
                f"else {self.sub(b, 'ELSE', TERNARY, line)}"), TERNARY

    def _e_math_number(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        code = format_number(self.field(b, "NUM", 0))
        return code, (UNARY if code.startswith("-") else ATOM)

    def _e_bc_literal(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        code = str(self.field(b, "CODE", "None")) or "None"
        return code, (UNARY if code.startswith("-") else ATOM)

    def _binary(self, b: dict[str, Any], op: str, prec: int, line: int, a: str = "A", c: str = "B"
                ) -> tuple[str, int]:
        if prec == POW:
            return f"{self.sub(b, a, POW + 1, line, '0')} ** {self.sub(b, c, UNARY, line, '0')}", POW
        return f"{self.sub(b, a, prec, line, '0')} {op} {self.sub(b, c, prec + 1, line, '0')}", prec

    def _e_math_arithmetic(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        op, prec = ARITH.get(str(self.field(b, "OP", "ADD")), ARITH["ADD"])
        return self._binary(b, op, prec, line)

    def _e_math_modulo(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return self._binary(b, "%", MUL, line, "DIVIDEND", "DIVISOR")

    def _e_bc_binop(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        op, prec = BINOPS.get(str(self.field(b, "OP", "FLOORDIV")), BINOPS["FLOORDIV"])
        return self._binary(b, op, prec, line)

    def _e_math_single(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        op = str(self.field(b, "OP", "NEG"))
        if op == "NEG":
            return "-" + self.sub(b, "NUM", UNARY, line, "0"), UNARY
        if op == "ABS":
            return f"abs({self.sub(b, 'NUM', TERNARY, line, '0')})", ATOM
        if op == "POW10":
            return "10 ** " + self.sub(b, "NUM", UNARY, line, "0"), POW
        self.requires.add("math")
        return f"{MATH_SINGLE.get(op, 'math.sqrt')}({self.sub(b, 'NUM', TERNARY, line, '0')})", ATOM

    def _e_text(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return py_str(str(self.field(b, "TEXT", ""))), ATOM

    def _e_bc_text_multiline(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return docstring_literal(str(self.field(b, "TEXT", ""))), ATOM

    def _e_text_join(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        n = int(self.extra(b).get("itemCount", 0) or 0)
        items = [f"str({self.sub(b, f'ADD{i}', TERNARY, line, py_str(''))})" for i in range(n)]
        if not items:
            return '""', ATOM
        return " + ".join(items), (ATOM if len(items) == 1 else ADD)

    def _e_bc_fstring(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        parts = list(self.extra(b).get("parts") or [])
        rendered: list[tuple[bool, str, dict[str, Any]]] = []
        for i, part in enumerate(parts):
            if isinstance(part, dict) and part.get("expr"):
                code = self.sub(b, f"EXPR{i}", TERNARY, line)
                rendered.append((True, code, part))
            else:
                text = part.get("text", "") if isinstance(part, dict) else str(part)
                rendered.append((False, str(text), {}))
        q = "'" if any(is_e and '"' in code for is_e, code, _ in rendered) else '"'
        out = ["f", q]
        for is_e, code, part in rendered:
            if not is_e:
                out.append(py_escape(code, q).replace("{", "{{").replace("}", "}}"))
                continue
            inner = (" " + code) if code.startswith("{") else code
            conv = part.get("conversion")
            spec = part.get("format_spec")
            out.append("{" + inner + (f"!{conv}" if conv in ("r", "s", "a") else "")
                       + (f":{spec}" if spec is not None else "") + "}")
        out.append(q)
        return "".join(out), ATOM

    def _items(self, b: dict[str, Any], line: int, prefix: str = "ADD") -> list[str]:
        n = int(self.extra(b).get("itemCount", 0) or 0)
        return [self.sub(b, f"{prefix}{i}", TERNARY, line) for i in range(n)]

    def _e_lists_create_with(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return "[" + ", ".join(self._items(b, line)) + "]", ATOM

    def _e_bc_tuple(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        items = self._items(b, line)
        body = items[0] + "," if len(items) == 1 else ", ".join(items)
        if self.extra(b).get("bare") and items:
            return body, TUPLE
        return "(" + body + ")", ATOM

    def _e_bc_dict(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        n = int(self.extra(b).get("itemCount", 0) or 0)
        pairs = [f"{self.sub(b, f'KEY{i}', TERNARY, line)}: {self.sub(b, f'VALUE{i}', TERNARY, line)}"
                 for i in range(n)]
        return "{" + ", ".join(pairs) + "}", ATOM

    def _e_bc_subscript(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        return f"{self.sub(b, 'OBJ', ATOM, line)}[{self.sub(b, 'INDEX', TUPLE, line)}]", ATOM

    def _e_bc_slice(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        lo = self.opt(b, "LOWER", TERNARY, line) or ""
        hi = self.opt(b, "UPPER", TERNARY, line) or ""
        st = self.opt(b, "STEP", TERNARY, line)
        code = f"{lo}:{hi}"
        if st is not None:
            code += ":" + st
        elif self.extra(b).get("step"):
            code += ":"
        return code, ATOM

    def _e_bc_attribute(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        obj = self.sub(b, "OBJ", ATOM, line)
        if obj.lstrip("-").isdigit():
            obj = f"({obj})"
        return f"{obj}.{self.field(b, 'ATTR', '_')}", ATOM

    def _args(self, b: dict[str, Any], line: int, n: int, keywords: list[str]) -> str:
        args = [self.sub(b, f"ARG{i}", TERNARY, line) for i in range(n)]
        args += [f"{k}={self.sub(b, f'KW{j}', TERNARY, line)}" for j, k in enumerate(keywords)]
        return ", ".join(args)

    def _e_bc_call(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        es = self.extra(b)
        mode = es.get("mode", "name")
        if mode == "method":
            func = f"{self.sub(b, 'OBJ', ATOM, line)}.{self.field(b, 'NAME', '_')}"
        elif mode == "expr":
            func = self.sub(b, "FUNC", ATOM, line)
        else:
            func = str(self.field(b, "NAME", "_")) or "_"
        kws = [str(k) for k in (es.get("keywords") or [])]
        return f"{func}({self._args(b, line, int(es.get('args', 0) or 0), kws)})", ATOM

    def _e_procedures_callreturn(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        es = self.extra(b)
        name = es.get("name") or self.field(b, "NAME", "_")
        return f"{name}({self._args(b, line, len(es.get('params') or []), [])})", ATOM

    def _e_bc_input(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        prompt = self.opt(b, "PROMPT", TERNARY, line)
        return f"input({prompt or ''})", ATOM

    def _e_bc_ai_prompt(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        self.requires.update(("httpx", "os"))
        base = py_str(str(self.field(b, "BASE_URL", "http://127.0.0.1:11434/v1")))
        model = py_str(str(self.field(b, "MODEL", "")))
        prompt = self.sub(b, "PROMPT", TERNARY, line, '""')
        return (f'httpx.post({base} + "/chat/completions", json={{"model": {model}, "messages": '
                f'[{{"role": "user", "content": {prompt}}}]}}, headers={{"Authorization": "Bearer " + '
                f'os.environ.get("BLOCKCODE_AI_KEY", "")}}, timeout=60).json()'
                f'["choices"][0]["message"]["content"]'), ATOM

    def _e_bc_api_request(self, b: dict[str, Any], line: int) -> tuple[str, int]:
        self.requires.add("httpx")
        method = py_str(str(self.field(b, "METHOD", "GET")))
        url = self.sub(b, "URL", TERNARY, line, '""')
        body = self.opt(b, "BODY", TERNARY, line)
        payload = f", json={body}" if body is not None else ""
        return f"httpx.request({method}, {url}{payload}, timeout=30).json()", ATOM

    # ---------------------------------------------------------------- statements
    def body(self, first: dict[str, Any] | None, level: int, kind: str = "block") -> None:
        blocks = chain(first)
        if not any(b.get("type") != "bc_comment" for b in blocks):
            for b in blocks:
                self.stmt(b, level)
            self.emit("pass", level)
            return
        self.sequence(blocks, level, kind)

    def sequence(self, blocks: list[dict[str, Any]], level: int, kind: str) -> None:
        blank = {"module": 2, "class": 1}.get(kind, 0)
        units: list[list[dict[str, Any]]] = []
        pending: list[dict[str, Any]] = []
        for b in blocks:
            pending.append(b)
            if b.get("type") != "bc_comment":
                units.append(pending)
                pending = []
        if pending:
            units.append(pending)
        prev: dict[str, Any] | None = None
        for unit in units:
            main = unit[-1]
            if prev is not None and blank:
                n = 0
                if _is_def(main) or _is_def(prev):
                    n = blank
                elif kind == "module" and (prev.get("type") == "bc_docstring" or (
                        _is_import(prev) and not _is_import(main) and main.get("type") != "bc_comment")):
                    n = 1
                for _ in range(n):
                    self.emit("", 0)
            for b in unit:
                self.stmt(b, level, kind)
            prev = main

    def stmt(self, b: dict[str, Any], level: int, kind: str = "block") -> None:
        t = b.get("type", "")
        comment = ((b.get("icons") or {}).get("comment") or {}).get("text")
        if isinstance(comment, str) and "\n" in comment:
            for ln in comment.split("\n"):
                self.emit(comment_line(ln), level)
            comment = None
        idx = len(self.smap)
        self.smap.append({})
        start = self.next_line()
        fn = getattr(self, "_s_" + t, None)
        if fn is not None:
            fn(b, level, kind) if t in ("bc_function", "bc_method", "bc_class") else fn(b, level)
        elif t in VALUE_TYPES:
            code, _ = self.expr(b, start)
            self.emit(code, level)
        else:
            self.warn(b, "unknown_block", f"Неизвестный блок {t}")
            self.emit(f"# блок {t} не поддерживается генератором", level)
        if isinstance(comment, str) and comment != "" and start <= len(self.lines):
            self.lines[start - 1] += "  " + comment_line(comment)
        self.smap[idx] = {"block_id": b.get("id"), "line": start, "end_line": max(start, len(self.lines))}

    def simple(self, b: dict[str, Any], level: int, build: Any) -> None:
        line = self.next_line()
        self.emit(build(line), level)

    def _s_variables_set(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: f"{self.var_name(b)} = {self.sub(b, 'VALUE', TUPLE, ln)}")

    def _s_bc_assign(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: f"{self.sub(b, 'TARGET', TUPLE, ln, '_')} = "
                                         f"{self.sub(b, 'VALUE', TUPLE, ln)}")

    def _s_bc_augassign(self, b: dict[str, Any], level: int) -> None:
        op = AUG_OPS.get(str(self.field(b, "OP", "ADD")), "+=")
        self.simple(b, level, lambda ln: f"{self.sub(b, 'TARGET', ATOM, ln, '_')} {op} "
                                         f"{self.sub(b, 'VALUE', TUPLE, ln, '0')}")

    def _s_bc_annassign(self, b: dict[str, Any], level: int) -> None:
        def build(ln: int) -> str:
            code = f"{self.sub(b, 'TARGET', ATOM, ln, '_')}: {self.field(b, 'ANNOTATION', 'object')}"
            value = self.opt(b, "VALUE", TUPLE, ln)
            return code + (f" = {value}" if value is not None else "")
        self.simple(b, level, build)

    def _s_math_change(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: f"{self.var_name(b)} += {self.sub(b, 'DELTA', TUPLE, ln, '1')}")

    def _s_text_print(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: f"print({self.sub(b, 'TEXT', TERNARY, ln, py_str(''))})")

    def _s_bc_expr_statement(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: self.sub(b, "VALUE", TUPLE, ln))

    def _s_bc_pass(self, b: dict[str, Any], level: int) -> None:
        self.emit("pass", level)

    def _s_bc_return(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: "return" + (
            f" {v}" if (v := self.opt(b, "VALUE", TUPLE, ln)) is not None else ""))

    def _s_controls_flow_statements(self, b: dict[str, Any], level: int) -> None:
        self.emit("continue" if self.field(b, "FLOW") == "CONTINUE" else "break", level)

    def _s_controls_if(self, b: dict[str, Any], level: int) -> None:
        es = self.extra(b)
        n = int(es.get("elseIfCount", 0) or 0)
        for i in range(n + 1):
            ln = self.next_line()
            kw = "if" if i == 0 else "elif"
            self.emit(f"{kw} {self.sub(b, f'IF{i}', TERNARY, ln, 'False')}:", level)
            self.body(self.child(b, f"DO{i}"), level + 1)
        if es.get("hasElse") or self.child(b, "ELSE") is not None:
            self.emit("else:", level)
            self.body(self.child(b, "ELSE"), level + 1)

    def _s_controls_whileUntil(self, b: dict[str, Any], level: int) -> None:
        ln = self.next_line()
        if self.field(b, "MODE") == "UNTIL":
            self.emit(f"while not {self.sub(b, 'BOOL', NOT, ln, 'False')}:", level)
        else:
            self.emit(f"while {self.sub(b, 'BOOL', TERNARY, ln, 'False')}:", level)
        self.body(self.child(b, "DO"), level + 1)

    def _s_controls_for(self, b: dict[str, Any], level: int) -> None:
        ln = self.next_line()
        args = [self.sub(b, "FROM", TERNARY, ln, "0"), self.sub(b, "TO", TERNARY, ln, "0")]
        if (by := self.opt(b, "BY", TERNARY, ln)) is not None:
            args.append(by)
        self.emit(f"for {self.var_name(b)} in range({', '.join(args)}):", level)
        self.body(self.child(b, "DO"), level + 1)

    def _s_controls_forEach(self, b: dict[str, Any], level: int) -> None:
        ln = self.next_line()
        self.emit(f"for {self.var_name(b)} in {self.sub(b, 'LIST', TUPLE, ln, '[]')}:", level)
        self.body(self.child(b, "DO"), level + 1)

    def _s_bc_for(self, b: dict[str, Any], level: int) -> None:
        ln = self.next_line()
        self.emit(f"for {self.sub(b, 'TARGET', TUPLE, ln, '_')} in {self.sub(b, 'ITER', TUPLE, ln, '[]')}:",
                  level)
        self.body(self.child(b, "DO"), level + 1)

    def _procedure(self, b: dict[str, Any], level: int) -> None:
        params = [str(p.get("name")) for p in (self.extra(b).get("params") or []) if isinstance(p, dict)]
        self.emit(f"def {self.field(b, 'NAME', 'procedure')}({', '.join(params)}):", level)
        ret = self.child(b, "RETURN")
        stack = self.child(b, "STACK")
        if ret is None:
            self.body(stack, level + 1, "function")
            return
        if stack is not None:
            self.sequence(chain(stack), level + 1, "function")
        ln = self.next_line()
        self.emit("return " + self.sub(b, "RETURN", TUPLE, ln), level + 1)

    _s_procedures_defnoreturn = _procedure
    _s_procedures_defreturn = _procedure

    def _s_procedures_callnoreturn(self, b: dict[str, Any], level: int) -> None:
        self.simple(b, level, lambda ln: self._e_procedures_callreturn(b, ln)[0])

    def _decorators(self, b: dict[str, Any], level: int) -> None:
        for dec in str(self.field(b, "DECORATORS", "") or "").splitlines():
            if dec.strip():
                self.emit("@" + dec.strip().lstrip("@"), level)

    def _s_bc_function(self, b: dict[str, Any], level: int, kind: str = "block") -> None:
        self._decorators(b, level)
        returns = str(self.field(b, "RETURNS", "") or "").strip()
        self.emit(f"def {self.field(b, 'NAME', 'f')}({self.field(b, 'PARAMS', '')})"
                  + (f" -> {returns}" if returns else "") + ":", level)
        self.body(self.child(b, "STACK"), level + 1, "function")

    _s_bc_method = _s_bc_function

    def _s_bc_class(self, b: dict[str, Any], level: int, kind: str = "block") -> None:
        self._decorators(b, level)
        ln = self.next_line()
        n = int(self.extra(b).get("bases", 0) or 0)
        bases = [self.sub(b, f"BASE{i}", TERNARY, ln, "object") for i in range(n)]
        self.emit(f"class {self.field(b, 'NAME', 'C')}" + (f"({', '.join(bases)})" if bases else "") + ":",
                  level)
        self.body(self.child(b, "BODY"), level + 1, "class")

    def _s_bc_try_except(self, b: dict[str, Any], level: int) -> None:
        es = self.extra(b)
        self.emit("try:", level)
        self.body(self.child(b, "BODY"), level + 1)
        for i in range(int(es.get("handlers", 0) or 0)):
            ln = self.next_line()
            typ = self.opt(b, f"TYPE{i}", TERNARY, ln)
            name = str(self.field(b, f"NAME{i}", "") or "").strip()
            head = "except" + (f" {typ}" if typ is not None else "") + (
                f" as {name}" if name and typ is not None else "")
            self.emit(head + ":", level)
            self.body(self.child(b, f"HANDLER{i}"), level + 1)
        if es.get("hasElse"):
            self.emit("else:", level)
            self.body(self.child(b, "ELSE"), level + 1)
        if es.get("hasFinally") or not es.get("handlers"):
            self.emit("finally:", level)
            self.body(self.child(b, "FINALLY"), level + 1)

    def _s_bc_raise(self, b: dict[str, Any], level: int) -> None:
        def build(ln: int) -> str:
            exc = self.opt(b, "EXC", TERNARY, ln)
            cause = self.opt(b, "CAUSE", TERNARY, ln)
            return "raise" + (f" {exc}" if exc is not None else "") + (
                f" from {cause}" if cause is not None and exc is not None else "")
        self.simple(b, level, build)

    def _s_bc_assert(self, b: dict[str, Any], level: int) -> None:
        def build(ln: int) -> str:
            msg = self.opt(b, "MSG", TERNARY, ln)
            return f"assert {self.sub(b, 'TEST', TERNARY, ln, 'True')}" + (f", {msg}" if msg is not None else "")
        self.simple(b, level, build)

    def _s_bc_import(self, b: dict[str, Any], level: int) -> None:
        self.emit(f"import {self.field(b, 'NAMES', '')}", level)

    def _s_bc_from_import(self, b: dict[str, Any], level: int) -> None:
        self.emit(f"from {self.field(b, 'MODULE', '.')} import {self.field(b, 'NAMES', '*')}", level)

    def _s_bc_comment(self, b: dict[str, Any], level: int) -> None:
        for ln in str(self.field(b, "TEXT", "")).split("\n"):
            self.emit(comment_line(ln), level)

    def _s_bc_docstring(self, b: dict[str, Any], level: int) -> None:
        self.emit(docstring_literal(str(self.field(b, "TEXT", ""))), level)

    def _s_bc_raw_python(self, b: dict[str, Any], level: int) -> None:
        verbatim = {int(i) for i in (self.extra(b).get("verbatim_lines") or [])}
        self.raw_lines(str(self.field(b, "CODE", "") or "pass"), level, verbatim=verbatim)

    def raw_lines(self, text: str, level: int, *, verbatim: set[int] | None = None) -> None:
        for i, ln in enumerate(text.split("\n")):
            if i > 0 and i in (verbatim or set()):
                self.lines.append(ln)
            else:
                self.emit(ln.rstrip() if not ln.strip() else ln, level)

    # ---------------------------------------------------------------- module
    def generate(self) -> GenResult:
        blocks: list[dict[str, Any]] = []
        for top in top_blocks(self.workspace):
            blocks.extend(chain(top))
        if blocks:
            self.sequence(blocks, 0, "module")
        self._add_requires(blocks)
        code = "\n".join(self.lines)
        if code:
            code += "\n"
        smap = [e for e in self.smap if e.get("block_id")]
        return GenResult(code=code, source_map=smap, warnings=self.warnings, requires=sorted(self.requires))

    def _add_requires(self, blocks: list[dict[str, Any]]) -> None:
        present: set[str] = set()
        for b in blocks:
            if b.get("type") == "bc_import":
                present.update(p.strip().split(" ")[0] for p in str(self.field(b, "NAMES", "")).split(","))
        missing = sorted(self.requires - present)
        if not missing:
            return
        at = 0
        if blocks and blocks[0].get("type") == "bc_docstring":
            at = next((e["end_line"] for e in self.smap if e.get("block_id") == blocks[0].get("id")), 0)
        new = [f"import {m}" for m in missing]
        if at > 0:
            new.insert(0, "")
        rest = self.lines[at:]
        if rest and rest[0].strip() and not rest[0].startswith(("import ", "from ")):
            new.append("")
        self.lines[at:at] = new
        for e in self.smap:
            if e and e["line"] > at:
                e["line"] += len(new)
                e["end_line"] += len(new)


def _is_def(b: dict[str, Any]) -> bool:
    if b.get("type") in DEF_TYPES:
        return True
    if b.get("type") == "bc_raw_python":
        first = str((b.get("fields") or {}).get("CODE", "")).lstrip()
        return first.startswith(("def ", "class ", "@", "async def "))
    return False


def _is_import(b: dict[str, Any]) -> bool:
    return b.get("type") in ("bc_import", "bc_from_import")


def blocks_to_python(workspace: dict[str, Any] | None) -> GenResult:
    """Python-код рабочего пространства Blockly + карта строк (block_id ↔ строки)."""
    if not workspace:
        return GenResult(code="", source_map=[])
    return _Gen(workspace).generate()
