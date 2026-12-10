"""Импорт Python → блоки Blockly (подмножество ADR-003, см. docs/BLOCKS_VOCABULARY.md).

Гарантии:

* **без потери текста** — каждая неподдерживаемая инструкция становится ``bc_raw_python`` с точным исходным
  текстом (вместе с комментариями внутри неё); комментарии на отдельных строках — ``bc_comment``,
  комментарий в конце строки инструкции — комментарий блока (``icons.comment``);
* **детерминизм** — id блока ``b-<line>-<col>-<n>`` (позиция узла AST, ``n`` — порядковый номер среди блоков
  с той же позицией), id переменной ``v-<имя>``;
* **round-trip** — для поддерживаемого подмножества ``blocks_to_python(python_to_blocks(code))`` даёт код с тем
  же ``ast.dump``;
* **карта строк** — ``source_map[{block_id, line, end_line, upg_id?}]``; ``upg_id`` — узел анализатора
  (Function/Method/Class/Variable), объявленный на строке инструкции.
"""

from __future__ import annotations

import ast
import bisect
import io
import re
import tokenize
from dataclasses import dataclass, field
from typing import Any

from ..core.analyzer import analyze_code
from ..core.upg import NodeKind, UPGGraph, file_version

UNSUPPORTED_MESSAGES = {
    "listcomp": "List comprehension пока не имеет блочного представления",
    "setcomp": "Set comprehension пока не имеет блочного представления",
    "dictcomp": "Dict comprehension пока не имеет блочного представления",
    "generatorexp": "Генераторное выражение пока не имеет блочного представления",
    "lambda": "lambda-выражения не представлены блоками",
    "namedexpr": "Оператор «:=» не представлен блоками",
    "await": "async/await не поддерживается блоками и интерпретатором",
    "yield": "Генераторы (yield) не представлены блоками",
    "yieldfrom": "Генераторы (yield from) не представлены блоками",
    "starred": "*/** распаковка не представлена блоками",
    "set": "Литерал множества не представлен блоками",
    "with": "Оператор with не поддерживается блоками и интерпретатором",
    "asyncwith": "async with не поддерживается",
    "asyncfor": "async for не поддерживается",
    "asyncfunctiondef": "async def не поддерживается блоками и интерпретатором",
    "match": "match/case не поддерживается блоками и интерпретатором",
    "global": "global не представлен блоками",
    "nonlocal": "nonlocal не представлен блоками",
    "delete": "del не представлен блоками",
    "trystar": "except* не поддерживается",
    "typealias": "Оператор type не поддерживается",
    "type_params": "Параметры типа (PEP 695) не поддерживаются",
    "for_else": "Ветка else у for не представлена блоками",
    "while_else": "Ветка else у while не представлена блоками",
    "chained_assignment": "Цепочка присваиваний (a = b = …) не представлена блоками",
    "class_keywords": "Ключевые аргументы класса (metaclass=…) не представлены блоками",
    "kwargs_unpack": "Распаковка **kwargs в вызове не представлена блоками",
    "dict_unpack": "Распаковка ** в словаре не представлена блоками",
    "fstring_nested_format": "f-строка с выражением внутри спецификации формата не представлена блоками",
    "comment_inside_statement": "Комментарий внутри многострочной инструкции сохраняется только в код-блоке",
    "syntax_error": "Синтаксическая ошибка: файл сохранён одним код-блоком",
    "slice_context": "Срез вне индекса не представлен блоками",
    "annassign_complex": "Аннотация выражения в скобках не представлена блоками",
    "unary_op": "Унарные операции + и ~ не представлены блоками",
}

_ARITH = {ast.Add: "ADD", ast.Sub: "MINUS", ast.Mult: "MULTIPLY", ast.Div: "DIVIDE", ast.Pow: "POWER"}
_BINOP = {ast.FloorDiv: "FLOORDIV", ast.Mod: "MODULO", ast.MatMult: "MATMUL", ast.LShift: "LSHIFT",
          ast.RShift: "RSHIFT", ast.BitOr: "BITOR", ast.BitXor: "BITXOR", ast.BitAnd: "BITAND"}
_CMP = {ast.Eq: "EQ", ast.NotEq: "NEQ", ast.Lt: "LT", ast.LtE: "LTE", ast.Gt: "GT", ast.GtE: "GTE",
        ast.In: "IN", ast.NotIn: "NOT_IN", ast.Is: "IS", ast.IsNot: "IS_NOT"}
_STD_CMP = {"EQ", "NEQ", "LT", "LTE", "GT", "GTE"}
_CONVERSION = {115: "s", 114: "r", 97: "a"}
_UPG_KINDS = (NodeKind.FUNCTION, NodeKind.METHOD, NodeKind.CLASS, NodeKind.VARIABLE)
_UPG_STMTS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Assign, ast.AnnAssign, ast.AugAssign)
TOP_Y_STEP = 24
# Разбиение на строки так же, как в ast.get_source_segment (без учёта \f и прочих разделителей)
_SEGMENT_LINES = re.compile(r"(.*?(?:\r\n|\n|\r|$))")


class _Unsupported(Exception):
    def __init__(self, construct: str, message: str | None = None) -> None:
        super().__init__(construct)
        self.construct = construct
        self.message = message or UNSUPPORTED_MESSAGES.get(construct, f"Конструкция {construct} не "
                                                                      f"представлена блоками")


@dataclass
class ImportResult:
    workspace: dict[str, Any]
    source_map: list[dict[str, Any]]
    unsupported: list[dict[str, Any]] = field(default_factory=list)
    coverage: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {"workspace": self.workspace, "source_map": self.source_map, "unsupported": self.unsupported,
                "coverage": self.coverage}


@dataclass
class _Ctx:
    kind: str  # module | function | class | block
    top: bool = False


def _unsupported_name(node: ast.AST) -> str:
    return type(node).__name__.lower()


class _Converter:
    def __init__(self, code: str, tree: ast.Module, upg_lines: dict[int, str]) -> None:
        self.code = code
        self.tree = tree
        self.lines = code.splitlines(keepends=True)
        # Строки для _segment: ast.get_source_segment разбивает весь исходник при каждом вызове, что даёт
        # квадратичное время на больших файлах (дефект D4 в docs/RESEARCH/RESEARCH_REPORT.md)
        self._seg_lines = [m[0] for m in _SEGMENT_LINES.finditer(code)]
        self.upg_lines = upg_lines
        self.idcount: dict[tuple[int, int], int] = {}
        self.source_map: list[dict[str, Any]] = []
        self.unsupported: list[dict[str, Any]] = []
        self.variables: dict[str, str] = {}
        self.supported = 0
        self.comments: dict[int, tuple[int, str, bool]] = {}  # line -> (char col, text, standalone)
        self.string_lines: set[int] = set()
        self.consumed: set[int] = set()
        self._log: list[tuple[str, Any]] = []  # журнал отмены: ("id", (line, col)) | ("c", line) | ("v", name)
        self._scan_tokens()
        self.standalone = sorted(ln for ln, c in self.comments.items() if c[2])
        self.var_names = self._collect_vars()
        self.procedures = self._collect_procedures()

    # ---------------------------------------------------------------- pre-scan
    def _scan_tokens(self) -> None:
        fstring_starts: list[int] = []
        for tok in tokenize.generate_tokens(io.StringIO(self.code).readline):
            if tok.type == tokenize.COMMENT:
                line = tok.start[0]
                before = self.lines[line - 1][:tok.start[1]] if line - 1 < len(self.lines) else ""
                self.comments[line] = (tok.start[1], tok.string, before.strip() == "")
            elif tok.type == tokenize.STRING and tok.end[0] > tok.start[0]:
                self.string_lines.update(range(tok.start[0] + 1, tok.end[0] + 1))
            elif tok.type == getattr(tokenize, "FSTRING_START", -1):
                fstring_starts.append(tok.start[0])
            elif tok.type == getattr(tokenize, "FSTRING_END", -1) and fstring_starts:
                start = fstring_starts.pop()
                if tok.end[0] > start:
                    self.string_lines.update(range(start + 1, tok.end[0] + 1))

    def _collect_vars(self) -> set[str]:
        names: list[str] = []
        for n in ast.walk(self.tree):
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store | ast.Del):
                names.append(n.id)
            elif isinstance(n, ast.arg):
                names.append(n.arg)
            elif isinstance(n, ast.ExceptHandler) and n.name:
                names.append(n.name)
        # Имена переменных Blockly нечувствительны к регистру: второе имя, отличающееся только регистром,
        # представляется блоком bc_name (код при этом не меняется).
        seen: dict[str, str] = {}
        for name in sorted(set(names), key=lambda s: (names.index(s), s)):
            seen.setdefault(name.lower(), name)
        return set(seen.values())

    def _collect_procedures(self) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        counts: dict[str, int] = {}
        for st in self.tree.body:
            if isinstance(st, ast.FunctionDef):
                counts[st.name] = counts.get(st.name, 0) + 1
        for st in self.tree.body:
            if not isinstance(st, ast.FunctionDef) or counts[st.name] > 1:
                continue
            a = st.args
            simple = (not st.decorator_list and st.returns is None and not getattr(st, "type_params", None)
                      and not a.posonlyargs and not a.kwonlyargs and a.vararg is None and a.kwarg is None
                      and not a.defaults and all(x.annotation is None and x.arg in self.var_names
                                                 for x in a.args)
                      and len({x.arg.lower() for x in a.args}) == len(a.args))
            if simple:
                out[st.name] = {"params": [x.arg for x in a.args], "returns": _returns_value(st)}
        return out

    # ---------------------------------------------------------------- blocks
    def _new(self, type_: str, node: ast.AST, *, fields: dict[str, Any] | None = None,
             inputs: dict[str, dict[str, Any] | None] | None = None, extra: dict[str, Any] | None = None,
             line: int | None = None, end_line: int | None = None) -> dict[str, Any]:
        ln = line if line is not None else getattr(node, "lineno", 1)
        col = getattr(node, "col_offset", 0)
        key = (ln, col)
        n = self.idcount.get(key, 0)
        self.idcount[key] = n + 1
        self._log.append(("id", key))
        bid = f"b-{ln}-{col}-{n}"
        block: dict[str, Any] = {"type": type_, "id": bid}
        if extra is not None:
            block["extraState"] = extra
        if fields:
            block["fields"] = fields
        real_inputs = {k: {"block": v} for k, v in (inputs or {}).items() if v is not None}
        if real_inputs:
            block["inputs"] = real_inputs
        self.source_map.append({"block_id": bid, "line": ln,
                                "end_line": end_line if end_line is not None else getattr(node, "end_lineno", ln)
                                or ln})
        return block

    def _var(self, name: str) -> dict[str, str]:
        vid = "v-" + name
        if name not in self.variables:
            self.variables[name] = vid
            self._log.append(("v", name))
        return {"id": vid}

    def _consume(self, line: int) -> None:
        if line not in self.consumed:
            self.consumed.add(line)
            self._log.append(("c", line))

    def _rollback(self, mark: int) -> None:
        while len(self._log) > mark:
            kind, value = self._log.pop()
            if kind == "id":
                self.idcount[value] -= 1
            elif kind == "c":
                self.consumed.discard(value)
            else:
                self.variables.pop(value, None)

    # ---------------------------------------------------------------- expressions
    def expr(self, node: ast.expr) -> dict[str, Any]:
        fn = getattr(self, "_e_" + type(node).__name__, None)
        if fn is None:
            raise _Unsupported(_unsupported_name(node))
        return fn(node)

    def _e_Name(self, n: ast.Name) -> dict[str, Any]:
        if n.id in self.var_names:
            return self._new("variables_get", n, fields={"VAR": self._var(n.id)})
        return self._new("bc_name", n, fields={"NAME": n.id})

    def _segment(self, n: ast.AST) -> str:
        """То же, что ``ast.get_source_segment(self.code, n) or ""``, но по заранее разбитым строкам."""
        end_lineno = getattr(n, "end_lineno", None)
        end_col = getattr(n, "end_col_offset", None)
        if end_lineno is None or end_col is None:
            return ""
        lo, hi = n.lineno - 1, end_lineno - 1  # type: ignore[attr-defined]
        lines = self._seg_lines
        if hi >= len(lines):
            return ast.get_source_segment(self.code, n) or ""
        col = n.col_offset  # type: ignore[attr-defined]
        if lo == hi:
            return lines[lo].encode()[col:end_col].decode()
        first = lines[lo].encode()[col:].decode()
        last = lines[hi].encode()[:end_col].decode()
        return "".join([first, *lines[lo + 1:hi], last])

    def _text(self, n: ast.AST) -> str:
        """Исходный текст однострочного выражения (иначе — нормализованный ast.unparse)."""
        seg = self._segment(n)
        return seg if seg and "\n" not in seg and "#" not in seg else ast.unparse(n)

    def _params_text(self, fn: ast.FunctionDef) -> str:
        """Текст параметров между скобками заголовка def (как в исходнике, если он однострочный)."""
        normalized = ast.unparse(fn.args)
        src = iter(self.lines[fn.lineno - 1:])
        depth = 0
        start: tuple[int, int] | None = None
        try:
            for tok in tokenize.generate_tokens(lambda: next(src, "")):
                if tok.type == tokenize.COMMENT:
                    return normalized
                if tok.type != tokenize.OP:
                    continue
                if tok.string in "([{":
                    depth += 1
                    if start is None and tok.string == "(":
                        start = tok.end
                elif tok.string in ")]}":
                    depth -= 1
                    if depth == 0 and start is not None:
                        if tok.start[0] != start[0]:
                            return normalized
                        text = self.lines[fn.lineno - 2 + start[0]][start[1]:tok.start[1]]
                        probe = ast.parse(f"def _({text}): pass").body[0]
                        assert isinstance(probe, ast.FunctionDef)
                        return text if ast.dump(probe.args) == ast.dump(fn.args) else normalized
        except (tokenize.TokenError, SyntaxError, IndentationError, AssertionError):
            return normalized
        return normalized

    def _e_Constant(self, n: ast.Constant) -> dict[str, Any]:
        v = n.value
        if isinstance(v, bool):
            return self._new("logic_boolean", n, fields={"BOOL": "TRUE" if v else "FALSE"})
        if v is None:
            return self._new("logic_null", n)
        if isinstance(v, str):
            seg = self._segment(n)
            if "\n" in v and seg[:3] in ('"""', "'''") and seg[3:-3] == v and not _triple_unsafe(v):
                return self._new("bc_text_multiline", n, fields={"TEXT": v})
            return self._new("text", n, fields={"TEXT": v})
        seg = self._segment(n)
        if isinstance(v, int) and abs(v) < 2 ** 53 and seg == str(v):
            return self._new("math_number", n, fields={"NUM": v})
        if (isinstance(v, float) and not v.is_integer() and "e" not in repr(v) and "n" not in repr(v)
                and seg == repr(v)):
            return self._new("math_number", n, fields={"NUM": v})
        code = seg if seg and "\n" not in seg and "#" not in seg else ast.unparse(n)
        return self._new("bc_literal", n, fields={"CODE": code})

    def _e_UnaryOp(self, n: ast.UnaryOp) -> dict[str, Any]:
        if isinstance(n.op, ast.Not):
            return self._new("logic_negate", n, inputs={"BOOL": self.expr(n.operand)})
        if isinstance(n.op, ast.USub):
            o = n.operand
            if isinstance(o, ast.Constant) and isinstance(o.value, int | float) and not isinstance(o.value, bool):
                inner = self._e_Constant(o)
                if inner["type"] == "math_number" and self._segment(n) == "-" + self._segment(o):
                    self._drop(inner)
                    return self._new("math_number", n, fields={"NUM": -o.value})
                self._drop(inner)
            return self._new("math_single", n, fields={"OP": "NEG"}, inputs={"NUM": self.expr(n.operand)})
        raise _Unsupported("unary_op")

    def _drop(self, block: dict[str, Any]) -> None:
        """Отменяет только что созданный блок (id и запись карты)."""
        entry = self.source_map.pop()
        assert entry["block_id"] == block["id"] and self._log[-1][0] == "id"
        self._rollback(len(self._log) - 1)

    def _e_BoolOp(self, n: ast.BoolOp) -> dict[str, Any]:
        op = "AND" if isinstance(n.op, ast.And) else "OR"
        acc = self.expr(n.values[0])
        for v in n.values[1:]:
            acc = self._new("logic_operation", n, fields={"OP": op}, inputs={"A": acc, "B": self.expr(v)})
        return acc

    def _e_BinOp(self, n: ast.BinOp) -> dict[str, Any]:
        op_t = type(n.op)
        if op_t in _ARITH:
            return self._new("math_arithmetic", n, fields={"OP": _ARITH[op_t]},
                             inputs={"A": self.expr(n.left), "B": self.expr(n.right)})
        if op_t is ast.Mod:
            return self._new("math_modulo", n, inputs={"DIVIDEND": self.expr(n.left),
                                                       "DIVISOR": self.expr(n.right)})
        return self._new("bc_binop", n, fields={"OP": _BINOP[op_t]},
                         inputs={"A": self.expr(n.left), "B": self.expr(n.right)})

    def _e_Compare(self, n: ast.Compare) -> dict[str, Any]:
        ops = [_CMP[type(o)] for o in n.ops]
        if len(ops) == 1:
            t = "logic_compare" if ops[0] in _STD_CMP else "bc_compare"
            return self._new(t, n, fields={"OP": ops[0]},
                             inputs={"A": self.expr(n.left), "B": self.expr(n.comparators[0])})
        inputs: dict[str, dict[str, Any] | None] = {"A0": self.expr(n.left)}
        for i, c in enumerate(n.comparators):
            inputs[f"A{i + 1}"] = self.expr(c)
        return self._new("bc_compare_chain", n, extra={"ops": ops}, inputs=inputs)

    def _e_IfExp(self, n: ast.IfExp) -> dict[str, Any]:
        return self._new("logic_ternary", n, inputs={"IF": self.expr(n.test), "THEN": self.expr(n.body),
                                                     "ELSE": self.expr(n.orelse)})

    def _e_List(self, n: ast.List) -> dict[str, Any]:
        return self._new("lists_create_with", n, extra={"itemCount": len(n.elts)},
                         inputs={f"ADD{i}": self.expr(e) for i, e in enumerate(n.elts)})

    def _e_Tuple(self, n: ast.Tuple) -> dict[str, Any]:
        extra: dict[str, Any] = {"itemCount": len(n.elts)}
        if n.elts and not self._segment(n).startswith("("):
            extra["bare"] = True
        return self._new("bc_tuple", n, extra=extra, inputs={f"ADD{i}": self.expr(e) for i, e in enumerate(n.elts)})

    def _e_Dict(self, n: ast.Dict) -> dict[str, Any]:
        if any(k is None for k in n.keys):
            raise _Unsupported("dict_unpack")
        inputs: dict[str, dict[str, Any] | None] = {}
        for i, (k, v) in enumerate(zip(n.keys, n.values, strict=True)):
            assert k is not None
            inputs[f"KEY{i}"] = self.expr(k)
            inputs[f"VALUE{i}"] = self.expr(v)
        return self._new("bc_dict", n, extra={"itemCount": len(n.keys)}, inputs=inputs)

    def _e_Attribute(self, n: ast.Attribute) -> dict[str, Any]:
        return self._new("bc_attribute", n, fields={"ATTR": n.attr}, inputs={"OBJ": self.expr(n.value)})

    def _e_Subscript(self, n: ast.Subscript) -> dict[str, Any]:
        obj = self.expr(n.value)
        index = self._slice(n.slice)
        return self._new("bc_subscript", n, inputs={"OBJ": obj, "INDEX": index})

    def _slice(self, s: ast.expr) -> dict[str, Any]:
        if isinstance(s, ast.Slice):
            extra = None
            if s.step is None and self._segment(s).count(":") >= 2:
                extra = {"step": True}
            return self._new("bc_slice", s, extra=extra, inputs={
                "LOWER": self.expr(s.lower) if s.lower else None,
                "UPPER": self.expr(s.upper) if s.upper else None,
                "STEP": self.expr(s.step) if s.step else None})
        if isinstance(s, ast.Tuple) and any(isinstance(e, ast.Slice) for e in s.elts):
            extra2: dict[str, Any] = {"itemCount": len(s.elts), "bare": True}
            return self._new("bc_tuple", s, extra=extra2,
                             inputs={f"ADD{i}": self._slice(e) for i, e in enumerate(s.elts)})
        return self.expr(s)

    def _e_Slice(self, n: ast.Slice) -> dict[str, Any]:
        raise _Unsupported("slice_context")

    def _e_JoinedStr(self, n: ast.JoinedStr) -> dict[str, Any]:
        parts: list[dict[str, Any]] = []
        inputs: dict[str, dict[str, Any] | None] = {}
        for i, v in enumerate(n.values):
            if isinstance(v, ast.Constant):
                parts.append({"text": v.value})
                continue
            assert isinstance(v, ast.FormattedValue)
            spec: str | None = None
            if v.format_spec is not None:
                fs = v.format_spec
                if not isinstance(fs, ast.JoinedStr) or not all(isinstance(x, ast.Constant) for x in fs.values):
                    raise _Unsupported("fstring_nested_format")
                spec = "".join(str(x.value) for x in fs.values if isinstance(x, ast.Constant))
                if any(c in spec for c in "{}'\"\\\n"):
                    raise _Unsupported("fstring_nested_format")
            parts.append({"expr": True, "conversion": _CONVERSION.get(v.conversion), "format_spec": spec})
            inputs[f"EXPR{i}"] = self.expr(v.value)
        return self._new("bc_fstring", n, extra={"parts": parts}, inputs=inputs)

    def _e_Call(self, n: ast.Call) -> dict[str, Any]:
        if any(isinstance(a, ast.Starred) for a in n.args):
            raise _Unsupported("starred")
        if any(k.arg is None for k in n.keywords):
            raise _Unsupported("kwargs_unpack")
        f = n.func
        if isinstance(f, ast.Name):
            if f.id == "input" and len(n.args) <= 1 and not n.keywords:
                return self._new("bc_input", n, inputs={"PROMPT": self.expr(n.args[0]) if n.args else None})
            proc = self.procedures.get(f.id)
            if proc is not None and not n.keywords and len(n.args) == len(proc["params"]):
                return self._new("procedures_callreturn", n, extra=_call_state(f.id, proc["params"]),
                                 inputs={f"ARG{i}": self.expr(a) for i, a in enumerate(n.args)})
        inputs: dict[str, dict[str, Any] | None] = {}
        fields: dict[str, Any] = {}
        if isinstance(f, ast.Name) and f.id not in self.var_names:
            mode = "name"
            fields["NAME"] = f.id
        elif isinstance(f, ast.Attribute):
            mode = "method"
            fields["NAME"] = f.attr
            inputs["OBJ"] = self.expr(f.value)
        else:
            mode = "expr"
            inputs["FUNC"] = self.expr(f)
        for i, a in enumerate(n.args):
            inputs[f"ARG{i}"] = self.expr(a)
        for j, k in enumerate(n.keywords):
            inputs[f"KW{j}"] = self.expr(k.value)
        extra = {"mode": mode, "args": len(n.args), "keywords": [k.arg for k in n.keywords]}
        return self._new("bc_call", n, fields=fields or None, extra=extra, inputs=inputs)

    # ---------------------------------------------------------------- statements
    def _start_line(self, st: ast.stmt) -> int:
        decs = getattr(st, "decorator_list", None) or []
        return min([st.lineno] + [d.lineno for d in decs])

    def body(self, stmts: list[ast.stmt], lo: int, ctx: _Ctx) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for i, st in enumerate(stmts):
            out.extend(self._comments_between(lo, self._start_line(st)))
            out.append(self.statement(st, ctx, first=(i == 0)))
            lo = st.end_lineno or st.lineno
        if stmts and ctx.kind != "module":
            # Комментарии сразу после тела с отступом не меньше отступа тела принадлежат этому телу.
            first = self.lines[stmts[0].lineno - 1]
            col = _char_col(first, stmts[0].col_offset)
            ln = lo + 1
            claimed = lo
            while ln <= len(self.lines):
                text = self.lines[ln - 1]
                if not text.strip():
                    ln += 1
                    continue
                c = self.comments.get(ln)
                if c is None or not c[2] or c[0] < col:
                    break
                claimed = ln
                ln += 1
            if claimed > lo:
                out.extend(self._comments_between(lo, claimed + 1))
        return out

    def _comments_between(self, lo: int, hi: int) -> list[dict[str, Any]]:
        out = []
        i = bisect.bisect_right(self.standalone, lo)
        while i < len(self.standalone) and self.standalone[i] < hi:
            ln = self.standalone[i]
            if ln not in self.consumed:
                self._consume(ln)
                col, text, _ = self.comments[ln]
                node = ast.Pass(lineno=ln, col_offset=col, end_lineno=ln, end_col_offset=col)
                out.append(self._new("bc_comment", node, fields={"TEXT": _comment_text(text)}))
            i += 1
        return out

    def statement(self, st: ast.stmt, ctx: _Ctx, first: bool = False) -> dict[str, Any]:
        snapshot = (len(self.source_map), len(self._log), self.supported, len(self.unsupported))
        try:
            block = self._statement(st, ctx, first)
            self._attach_trailing_comment(st, block)
            start, end = self._start_line(st), st.end_lineno or st.lineno
            lost = [ln for ln in self.comments if start <= ln <= end and ln not in self.consumed]
            if lost:
                raise _Unsupported("comment_inside_statement")
            self.supported += 1
            upg = self.upg_lines.get(st.lineno)
            entry = self.source_map[-1]
            assert entry["block_id"] == block["id"]
            entry["line"] = start
            if upg and isinstance(st, _UPG_STMTS):
                entry["upg_id"] = upg
            return block
        except _Unsupported as exc:
            n_map, mark, sup, n_uns = snapshot
            del self.source_map[n_map:]
            self._rollback(mark)
            self.supported = sup
            del self.unsupported[n_uns:]
            return self.raw(st, exc)

    def _attach_trailing_comment(self, st: ast.stmt, block: dict[str, Any]) -> None:
        compound = hasattr(st, "body")
        line = st.lineno if compound else (st.end_lineno or st.lineno)
        c = self.comments.get(line)
        if c is None or c[2] or line in self.consumed:
            return
        if compound:
            first_body = st.body[0]  # type: ignore[attr-defined]
            if first_body.lineno == st.lineno:
                return
        else:
            src = self.lines[line - 1]
            end_char = _char_col(src, st.end_col_offset or 0)
            if src[end_char:c[0]].strip():
                return
        self._consume(line)
        block["icons"] = {"comment": {"text": _comment_text(c[1]), "pinned": False, "height": 80, "width": 160}}

    def raw(self, st: ast.stmt, exc: _Unsupported) -> dict[str, Any]:
        start = self._start_line(st)
        end = st.end_lineno or st.lineno
        first = self.lines[start - 1]
        last = self.lines[end - 1]
        start_col = _char_col(first, st.col_offset) if start == st.lineno else len(first) - len(first.lstrip())
        indent = first[:len(first) - len(first.lstrip())]
        if first[:start_col].strip():
            begin = start_col
        else:
            begin = 0
        end_char = _char_col(last, st.end_col_offset or len(last))
        tail = last[end_char:]
        c = self.comments.get(end)
        if not tail.strip() or (c is not None and not tail[:max(0, c[0] - end_char)].strip()):
            end_char = len(last.rstrip("\r\n"))
        segment_lines = [ln.rstrip("\r\n") for ln in self.lines[start - 1:end]]
        segment_lines[-1] = segment_lines[-1][:end_char]
        segment_lines[0] = segment_lines[0][begin:]
        verbatim: list[int] = []
        out_lines = []
        for i, text in enumerate(segment_lines):
            absolute = start + i
            if i == 0:
                out_lines.append(text.lstrip() if begin == 0 else text)
            elif absolute in self.string_lines:
                verbatim.append(i)
                out_lines.append(text)
            elif text.startswith(indent):
                out_lines.append(text[len(indent):])
            else:
                out_lines.append(text.lstrip() if not text.strip() else text)
        for ln in range(start, end + 1):
            c = self.comments.get(ln)
            if c is None:
                continue
            if ln == end and c[0] >= end_char and end_char < len(last.rstrip("\r\n")):
                continue
            self._consume(ln)
        extra: dict[str, Any] = {"construct": exc.construct, "message": exc.message}
        if verbatim:
            extra["verbatim_lines"] = verbatim
        self.unsupported.append({"line": start, "end_line": end, "construct": exc.construct,
                                 "message": exc.message})
        block = self._new("bc_raw_python", st, fields={"CODE": "\n".join(out_lines)}, extra=extra,
                          line=st.lineno, end_line=end)
        self.source_map[-1]["line"] = start
        upg = self.upg_lines.get(st.lineno)
        if upg and isinstance(st, _UPG_STMTS):
            self.source_map[-1]["upg_id"] = upg
        return block

    def _stmts(self, stmts: list[ast.stmt], lo: int, ctx: _Ctx) -> dict[str, Any] | None:
        return _chain(self.body(stmts, lo, ctx))

    def _statement(self, st: ast.stmt, ctx: _Ctx, first: bool) -> dict[str, Any]:
        fn = getattr(self, "_s_" + type(st).__name__, None)
        if fn is None:
            raise _Unsupported(_unsupported_name(st))
        return fn(st, ctx, first)

    def _s_Expr(self, st: ast.Expr, ctx: _Ctx, first: bool) -> dict[str, Any]:
        v = st.value
        if first and ctx.kind in ("module", "function", "class") and isinstance(v, ast.Constant) \
                and isinstance(v.value, str):
            return self._new("bc_docstring", st, fields={"TEXT": v.value})
        if isinstance(v, ast.Call) and isinstance(v.func, ast.Name) and not v.keywords \
                and not any(isinstance(a, ast.Starred) for a in v.args):
            if v.func.id == "print" and len(v.args) == 1 and "print" not in self.var_names:
                return self._new("text_print", st, inputs={"TEXT": self.expr(v.args[0])})
            proc = self.procedures.get(v.func.id)
            if proc is not None and not proc["returns"] and len(v.args) == len(proc["params"]):
                return self._new("procedures_callnoreturn", st, extra=_call_state(v.func.id, proc["params"]),
                                 inputs={f"ARG{i}": self.expr(a) for i, a in enumerate(v.args)})
        return self._new("bc_expr_statement", st, inputs={"VALUE": self.expr(v)})

    def _target(self, t: ast.expr) -> dict[str, Any]:
        if isinstance(t, ast.Starred):
            raise _Unsupported("starred")
        return self.expr(t)

    def _s_Assign(self, st: ast.Assign, ctx: _Ctx, first: bool) -> dict[str, Any]:
        if len(st.targets) != 1:
            raise _Unsupported("chained_assignment")
        t = st.targets[0]
        if isinstance(t, ast.Name) and t.id in self.var_names:
            return self._new("variables_set", st, fields={"VAR": self._var(t.id)},
                             inputs={"VALUE": self.expr(st.value)})
        if isinstance(t, ast.Tuple | ast.List) and any(isinstance(e, ast.Starred) for e in t.elts):
            raise _Unsupported("starred")
        return self._new("bc_assign", st, inputs={"TARGET": self._target(t), "VALUE": self.expr(st.value)})

    def _s_AugAssign(self, st: ast.AugAssign, ctx: _Ctx, first: bool) -> dict[str, Any]:
        t = st.target
        if isinstance(st.op, ast.Add) and isinstance(t, ast.Name) and t.id in self.var_names:
            return self._new("math_change", st, fields={"VAR": self._var(t.id)},
                             inputs={"DELTA": self.expr(st.value)})
        op = _ARITH.get(type(st.op)) or _BINOP[type(st.op)]
        return self._new("bc_augassign", st, fields={"OP": op},
                         inputs={"TARGET": self.expr(t), "VALUE": self.expr(st.value)})

    def _s_AnnAssign(self, st: ast.AnnAssign, ctx: _Ctx, first: bool) -> dict[str, Any]:
        if isinstance(st.target, ast.Name) and not st.simple:
            raise _Unsupported("annassign_complex")
        return self._new("bc_annassign", st, fields={"ANNOTATION": self._text(st.annotation)},
                         inputs={"TARGET": self.expr(st.target),
                                 "VALUE": self.expr(st.value) if st.value is not None else None})

    def _s_If(self, st: ast.If, ctx: _Ctx, first: bool) -> dict[str, Any]:
        branches: list[tuple[ast.expr, list[ast.stmt], int]] = [(st.test, st.body, st.lineno)]
        orelse = st.orelse
        cur = st
        while len(orelse) == 1 and isinstance(orelse[0], ast.If) and self._is_elif(orelse[0]):
            cur = orelse[0]
            branches.append((cur.test, cur.body, cur.lineno))
            orelse = cur.orelse
        inputs: dict[str, dict[str, Any] | None] = {}
        lo = st.lineno
        for i, (test, body, line) in enumerate(branches):
            inputs[f"IF{i}"] = self.expr(test)
            if i > 0:
                self.supported += 1  # инструкция elif (вложенный ast.If) представлена веткой блока
                lo = max(lo, line)
            inputs[f"DO{i}"] = self._stmts(body, lo, _Ctx("block"))
            lo = body[-1].end_lineno or lo
        if orelse:
            inputs["ELSE"] = self._stmts(orelse, lo, _Ctx("block"))
        extra = None
        if len(branches) > 1 or orelse:
            extra = {}
            if len(branches) > 1:
                extra["elseIfCount"] = len(branches) - 1
            if orelse:
                extra["hasElse"] = True
        return self._new("controls_if", st, extra=extra, inputs=inputs)

    def _is_elif(self, st: ast.If) -> bool:
        text = self.lines[st.lineno - 1]
        return text[_char_col(text, st.col_offset):].startswith("elif") or \
            text.lstrip().startswith("elif")

    def _s_While(self, st: ast.While, ctx: _Ctx, first: bool) -> dict[str, Any]:
        if st.orelse:
            raise _Unsupported("while_else")
        return self._new("controls_whileUntil", st, fields={"MODE": "WHILE"},
                         inputs={"BOOL": self.expr(st.test), "DO": self._stmts(st.body, st.lineno, _Ctx("block"))})

    def _s_For(self, st: ast.For, ctx: _Ctx, first: bool) -> dict[str, Any]:
        if st.orelse:
            raise _Unsupported("for_else")
        t, it = st.target, st.iter
        if isinstance(t, ast.Name) and t.id in self.var_names:
            if (isinstance(it, ast.Call) and isinstance(it.func, ast.Name) and it.func.id == "range"
                    and "range" not in self.var_names and 2 <= len(it.args) <= 3 and not it.keywords
                    and not any(isinstance(a, ast.Starred) for a in it.args)):
                # Блок controls_for представляет сам вызов range (у него нет отдельного блока).
                inputs = {"FROM": self.expr(it.args[0]), "TO": self.expr(it.args[1]),
                          "BY": self.expr(it.args[2]) if len(it.args) == 3 else None,
                          "DO": self._stmts(st.body, st.lineno, _Ctx("block"))}
                return self._new("controls_for", st, fields={"VAR": self._var(t.id)}, inputs=inputs)
            return self._new("controls_forEach", st, fields={"VAR": self._var(t.id)},
                             inputs={"LIST": self.expr(it), "DO": self._stmts(st.body, st.lineno, _Ctx("block"))})
        if isinstance(t, ast.Tuple | ast.List) and any(isinstance(e, ast.Starred) for e in t.elts):
            raise _Unsupported("starred")
        return self._new("bc_for", st, inputs={"TARGET": self.expr(t), "ITER": self.expr(it),
                                               "DO": self._stmts(st.body, st.lineno, _Ctx("block"))})

    def _s_Break(self, st: ast.Break, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("controls_flow_statements", st, fields={"FLOW": "BREAK"})

    def _s_Continue(self, st: ast.Continue, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("controls_flow_statements", st, fields={"FLOW": "CONTINUE"})

    def _s_Pass(self, st: ast.Pass, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("bc_pass", st)

    def _s_Return(self, st: ast.Return, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("bc_return", st, inputs={"VALUE": self.expr(st.value) if st.value is not None else None})

    def _s_FunctionDef(self, st: ast.FunctionDef, ctx: _Ctx, first: bool) -> dict[str, Any]:
        if getattr(st, "type_params", None):
            raise _Unsupported("type_params")
        proc = self.procedures.get(st.name) if ctx.top else None
        if proc is not None:
            params = [{"name": p, "id": self._var(p)["id"]} for p in proc["params"]]
            block_type = "procedures_defreturn" if proc["returns"] else "procedures_defnoreturn"
            stack = self._stmts(st.body, st.lineno, _Ctx("function"))
            return self._new(block_type, st, fields={"NAME": st.name},
                             extra={"params": params} if params else None, inputs={"STACK": stack})
        for a in st.args.posonlyargs + st.args.args + st.args.kwonlyargs:
            if a.arg in self.var_names:
                self._var(a.arg)
        fields = {"NAME": st.name, "PARAMS": self._params_text(st),
                  "RETURNS": self._text(st.returns) if st.returns is not None else "",
                  "DECORATORS": "\n".join(self._text(d) for d in st.decorator_list)}
        stack = self._stmts(st.body, st.lineno, _Ctx("function"))
        return self._new("bc_method" if ctx.kind == "class" else "bc_function", st, fields=fields,
                         inputs={"STACK": stack})

    def _s_ClassDef(self, st: ast.ClassDef, ctx: _Ctx, first: bool) -> dict[str, Any]:
        if st.keywords:
            raise _Unsupported("class_keywords")
        if getattr(st, "type_params", None):
            raise _Unsupported("type_params")
        if any(isinstance(b, ast.Starred) for b in st.bases):
            raise _Unsupported("starred")
        inputs: dict[str, dict[str, Any] | None] = {f"BASE{i}": self.expr(b) for i, b in enumerate(st.bases)}
        inputs["BODY"] = self._stmts(st.body, st.lineno, _Ctx("class"))
        return self._new("bc_class", st, fields={"NAME": st.name, "DECORATORS": "\n".join(
            self._text(d) for d in st.decorator_list)}, extra={"bases": len(st.bases)}, inputs=inputs)

    def _s_Try(self, st: ast.Try, ctx: _Ctx, first: bool) -> dict[str, Any]:
        inputs: dict[str, dict[str, Any] | None] = {"BODY": self._stmts(st.body, st.lineno, _Ctx("block"))}
        fields: dict[str, Any] = {}
        lo = st.body[-1].end_lineno or st.lineno
        for i, h in enumerate(st.handlers):
            inputs[f"TYPE{i}"] = self.expr(h.type) if h.type is not None else None
            fields[f"NAME{i}"] = h.name or ""
            inputs[f"HANDLER{i}"] = self._stmts(h.body, max(lo, h.lineno), _Ctx("block"))
            lo = h.body[-1].end_lineno or lo
        if st.orelse:
            inputs["ELSE"] = self._stmts(st.orelse, lo, _Ctx("block"))
            lo = st.orelse[-1].end_lineno or lo
        if st.finalbody:
            inputs["FINALLY"] = self._stmts(st.finalbody, lo, _Ctx("block"))
        extra = {"handlers": len(st.handlers), "hasElse": bool(st.orelse), "hasFinally": bool(st.finalbody)}
        return self._new("bc_try_except", st, fields=fields or None, extra=extra, inputs=inputs)

    def _s_Raise(self, st: ast.Raise, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("bc_raise", st, inputs={"EXC": self.expr(st.exc) if st.exc else None,
                                                 "CAUSE": self.expr(st.cause) if st.cause else None})

    def _s_Assert(self, st: ast.Assert, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("bc_assert", st, inputs={"TEST": self.expr(st.test),
                                                  "MSG": self.expr(st.msg) if st.msg else None})

    def _s_Import(self, st: ast.Import, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("bc_import", st, fields={"NAMES": _alias_list(st.names)})

    def _s_ImportFrom(self, st: ast.ImportFrom, ctx: _Ctx, first: bool) -> dict[str, Any]:
        return self._new("bc_from_import", st, fields={"MODULE": "." * st.level + (st.module or ""),
                                                       "NAMES": _alias_list(st.names)})

    # ---------------------------------------------------------------- module
    def convert(self) -> dict[str, Any]:
        blocks = self.body(self.tree.body, 0, _Ctx("module", top=True))
        last = self.tree.body[-1].end_lineno if self.tree.body else 0
        blocks.extend(self._comments_between(last or 0, 10 ** 9))
        lines = {e["block_id"]: e["line"] for e in self.source_map}
        tops: list[dict[str, Any]] = []
        run: list[dict[str, Any]] = []

        def flush() -> None:
            if run:
                head = _chain(run)
                assert head is not None
                tops.append(head)
                run.clear()

        for b in blocks:
            if b["type"] in ("procedures_defnoreturn", "procedures_defreturn"):
                flush()
                tops.append(b)
            else:
                run.append(b)
        flush()
        for top in tops:
            top["x"] = 20
            top["y"] = (lines.get(top["id"], 1) - 1) * TOP_Y_STEP
        variables = [{"name": name, "id": vid} for name, vid in self.variables.items()]
        return {"blocks": {"languageVersion": 0, "blocks": tops}, "variables": variables}


def _chain(blocks: list[dict[str, Any]]) -> dict[str, Any] | None:
    head: dict[str, Any] | None = None
    for b in reversed(blocks):
        if head is not None:
            b["next"] = {"block": head}
        head = b
    return head


def _call_state(name: str, params: list[str]) -> dict[str, Any]:
    return {"name": name, "params": params} if params else {"name": name}


def _triple_unsafe(text: str) -> bool:
    return ('"""' in text or "'''" in text or text.endswith(('"', "'")) or "\\" in text or "\r" in text
            or any((not ch.isprintable()) and ch not in "\n\t" for ch in text))


def _alias_list(names: list[ast.alias]) -> str:
    return ", ".join(a.name + (f" as {a.asname}" if a.asname else "") for a in names)


def _comment_text(token: str) -> str:
    text = token[1:]
    return text[1:] if text.startswith(" ") else text


def _char_col(line: str, byte_col: int) -> int:
    return len(line.encode("utf-8")[:byte_col].decode("utf-8", errors="ignore"))


def _returns_value(fn: ast.FunctionDef) -> bool:
    stack: list[ast.AST] = list(fn.body)
    while stack:
        n = stack.pop()
        if isinstance(n, ast.Return) and n.value is not None:
            return True
        if isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef | ast.Lambda):
            continue
        stack.extend(ast.iter_child_nodes(n))
    return False


def _count_statements(tree: ast.AST) -> int:
    return sum(1 for n in ast.walk(tree) if isinstance(n, ast.stmt))


def upg_line_index(code: str, path: str, project_id: str, graph: UPGGraph | None = None) -> dict[int, str]:
    """{строка объявления: id узла UPG} для Function/Method/Class/Variable файла.

    ``graph`` — актуальный граф проекта (файл проанализирован в этой версии); иначе файл анализируется заново.
    """
    if graph is None or graph.file_versions.get(path) != file_version(code):
        try:
            graph = analyze_code(code, path, project_id).graph
        except Exception:  # noqa: BLE001 — анализ не должен ломать импорт блоков
            return {}
    out: dict[int, str] = {}
    priority = {NodeKind.FUNCTION: 0, NodeKind.METHOD: 0, NodeKind.CLASS: 0, NodeKind.VARIABLE: 1}
    best: dict[int, int] = {}
    for n in graph.nodes:
        if n.kind in _UPG_KINDS and n.file == path and n.range is not None:
            p = priority[n.kind]
            if n.range.line not in best or p < best[n.range.line]:
                best[n.range.line] = p
                out[n.range.line] = n.id
    return out


def _raw_whole_file(code: str, construct: str, message: str, line: int = 1) -> ImportResult:
    n_lines = max(1, code.count("\n") + (0 if code.endswith("\n") else 1))
    block = {"type": "bc_raw_python", "id": "b-1-0-0", "x": 20, "y": 0,
             "fields": {"CODE": code[:-1] if code.endswith("\n") else code},
             "extraState": {"construct": construct, "message": message,
                            "verbatim_lines": list(range(1, n_lines))}}
    return ImportResult(
        workspace={"blocks": {"languageVersion": 0, "blocks": [block]}, "variables": []},
        source_map=[{"block_id": "b-1-0-0", "line": 1, "end_line": n_lines}],
        unsupported=[{"line": line, "end_line": n_lines, "construct": construct, "message": message}],
        coverage={"supported_statements": 0, "total_statements": 0, "ratio": 0.0})


def python_to_blocks(code: str, path: str = "main.py", project_id: str | None = None, *,
                     graph: UPGGraph | None = None) -> ImportResult:
    """Python → рабочее пространство Blockly + карта строк + неподдерживаемые конструкции.

    ``graph`` — UPG проекта: если файл в нём проанализирован в текущей версии, ``upg_id`` берутся из него.
    """
    code = code.replace("\r\n", "\n")
    try:
        tree = ast.parse(code, filename=path)
    except SyntaxError as exc:
        return _raw_whole_file(code, "syntax_error", f"{UNSUPPORTED_MESSAGES['syntax_error']} ({exc.msg})",
                               exc.lineno or 1)
    upg = upg_line_index(code, path, project_id or "default", graph)
    try:
        conv = _Converter(code, tree, upg)
    except (tokenize.TokenError, SyntaxError) as exc:  # pragma: no cover — ast уже разобрал файл
        return _raw_whole_file(code, "syntax_error", str(exc))
    workspace = conv.convert()
    total = _count_statements(tree)
    supported = min(conv.supported, total)
    return ImportResult(workspace=workspace, source_map=conv.source_map, unsupported=conv.unsupported,
                        coverage={"supported_statements": supported, "total_statements": total,
                                  "ratio": round(supported / total, 4) if total else 1.0})
