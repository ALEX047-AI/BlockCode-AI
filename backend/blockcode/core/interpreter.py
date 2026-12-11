"""Ограниченный AST-интерпретатор Python для BlockCode AI 2.0.

Исходный код пользователя НЕ передаётся в ``exec``/``eval``/``compile``: он только разбирается
модулем ``ast`` и исполняется обходом дерева. Пользовательский код видит лишь то, что явно
выдаёт интерпретатор: белый список встроенных функций, методов встроенных типов и модулей
(``math``, ``random``, ``statistics``, ``string``), а также модули самого проекта.

Основные части:

* :class:`Preflight` — предварительная проверка AST (неподдерживаемые конструкции, запрещённые
  имена и импорты) и разрешение модулей проекта до запуска;
* :class:`Interpreter` — исполнение с трассировкой (события ``ExecEvent``), учётом вызовов
  (динамические рёбра UPG) и лимитами (шаги, время, вывод, глубина, размеры данных);
* :func:`run_program` — точка входа, возвращает :class:`RunResult` по контракту API.

Модели :class:`Limits` и :class:`RunResult` реэкспортируются модулем ``blockcode.core.sandbox``.
"""

from __future__ import annotations

import ast
import builtins as _py_builtins
import math
import operator
import random
import re
import statistics
import string
import sys
import threading
import time
import types
import uuid
import warnings
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from .analyzer import module_name_for
from .upg import file_version

# ============================================================================ модели


class Limits(BaseModel):
    """Лимиты исполнения (контракт §8)."""

    timeout_s: float = Field(default=5, gt=0, le=120)
    max_steps: int = Field(default=200_000, ge=1, le=20_000_000)
    max_events: int = Field(default=5000, ge=10, le=200_000)
    max_output_chars: int = Field(default=65536, ge=1, le=10_000_000)
    max_depth: int = Field(default=64, ge=1, le=200)
    max_collection: int = Field(default=100_000, ge=1, le=10_000_000)
    memory_mb: int = Field(default=512, ge=64, le=8192)
    # Суммарная длительность пауз одного запуска; превышение → статус timeout, ошибка PauseLimit
    max_pause_s: float = Field(default=120, gt=0, le=3600)


class TraceFrame(BaseModel):
    file: str
    line: int
    func: str


class RunError(BaseModel):
    type: str
    message: str
    file: str | None = None
    line: int | None = None
    traceback: list[TraceFrame] = Field(default_factory=list)


with warnings.catch_warnings():
    # Имя поля «construct» задано контрактом API и совпадает с устаревшим методом BaseModel
    warnings.simplefilter("ignore", UserWarning)

    class UnsupportedItem(BaseModel):
        file: str
        line: int
        construct: str  # type: ignore[assignment]
        message: str


class ExecEvent(BaseModel):
    seq: int
    kind: Literal["start", "line", "call", "return", "assign", "branch", "loop", "stdout",
                  "exception", "except", "end"]
    file: str
    line: int
    func: str
    stack: list[str] = Field(default_factory=list)
    vars: dict[str, str] = Field(default_factory=dict)
    text: str | None = None
    t_ms: float = 0.0


RunStatus = Literal["ok", "error", "unsupported", "syntax_error", "timeout", "limit", "cancelled"]


class RunResult(BaseModel):
    run_id: str
    project_id: str | None = None
    mode: Literal["live", "recorded"] = "recorded"
    status: RunStatus
    entry: str
    stdout: str = ""
    error: RunError | None = None
    events: list[ExecEvent] = Field(default_factory=list)
    events_truncated: bool = False
    steps: int = 0
    duration_ms: float = 0.0
    unsupported: list[UnsupportedItem] = Field(default_factory=list)
    file_versions: dict[str, str] = Field(default_factory=dict)
    revision: int | None = None
    calls: list[tuple[str, str, int]] = Field(default_factory=list)
    final_vars: dict[str, str] = Field(default_factory=dict)
    limits: Limits = Field(default_factory=Limits)
    started_at: str = ""
    paused_ms: float = 0.0
    pauses: int = 0


# ============================================================================ константы

ALLOWED_STD_MODULES = ("math", "random", "statistics", "string")
MAX_INT_BITS = 100_000          # предельный размер целого (бит), проверяется ДО вычисления
MAX_SPEC_NUMBER = 10_000        # предельная ширина/точность в format_spec и %-форматировании
SAMPLE_AFTER = 2000             # после стольких событий шаги в циклах пишутся выборочно
SAMPLE_EVERY = 10
VAR_REPR_LIMIT = 200
MAX_VARS = 50
DEFAULT_SEED = 42

FORBIDDEN_NAMES = frozenset({
    "open", "exec", "eval", "compile", "__import__", "getattr", "setattr", "delattr", "hasattr",
    "globals", "locals", "vars", "dir", "breakpoint", "help", "exit", "quit", "memoryview",
    "classmethod", "staticmethod", "property", "input_raw", "__build_class__", "aiter", "anext",
})
ALLOWED_DUNDER_ATTRS = frozenset({"__init__", "__name__"})

_EXCEPTION_TYPES: tuple[type[BaseException], ...] = (
    Exception, ArithmeticError, AssertionError, AttributeError, EOFError, ImportError, IndexError,
    KeyError, LookupError, ModuleNotFoundError, NameError, NotImplementedError, OverflowError,
    RuntimeError, StopIteration, TypeError, UnboundLocalError, ValueError, ZeroDivisionError,
    statistics.StatisticsError,
)

# Встроенные, потребляющие итерируемое целиком (итераторы/range считаются по шагам), и ленивые
_CONSUMER_IDS = frozenset(id(f) for f in (list, tuple, set, frozenset, dict, sorted, sum, min, max, any, all))
_LAZY_IDS = frozenset(id(f) for f in (map, filter, zip, enumerate, reversed, iter))

_LOOP_SAMPLED_KINDS = frozenset({"line", "assign", "branch", "loop"})

_BINOPS: dict[type[ast.operator], Callable[[Any, Any], Any]] = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow,
    ast.LShift: operator.lshift, ast.RShift: operator.rshift, ast.BitOr: operator.or_,
    ast.BitXor: operator.xor, ast.BitAnd: operator.and_, ast.MatMult: operator.matmul,
}
_INPLACE: dict[type[ast.operator], Callable[[Any, Any], Any]] = {
    ast.Add: operator.iadd, ast.Sub: operator.isub, ast.Mult: operator.imul,
    ast.Div: operator.itruediv, ast.FloorDiv: operator.ifloordiv, ast.Mod: operator.imod,
    ast.Pow: operator.ipow, ast.LShift: operator.ilshift, ast.RShift: operator.irshift,
    ast.BitOr: operator.ior, ast.BitXor: operator.ixor, ast.BitAnd: operator.iand,
    ast.MatMult: operator.imatmul,
}
_CMPOPS: dict[type[ast.cmpop], Callable[[Any, Any], Any]] = {
    ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt, ast.LtE: operator.le,
    ast.Gt: operator.gt, ast.GtE: operator.ge, ast.Is: operator.is_, ast.IsNot: operator.is_not,
    ast.In: lambda a, b: a in b, ast.NotIn: lambda a, b: a not in b,
}

# Методы встроенных типов, доступные пользователю (без dunder и без str.format)
_STR_METHODS = frozenset({
    "capitalize", "casefold", "center", "count", "endswith", "find", "index", "isalnum", "isalpha",
    "isascii", "isdecimal", "isdigit", "isidentifier", "islower", "isnumeric", "isspace", "istitle",
    "isupper", "join", "ljust", "lower", "lstrip", "partition", "removeprefix", "removesuffix",
    "replace", "rfind", "rindex", "rjust", "rpartition", "rsplit", "rstrip", "split", "splitlines",
    "startswith", "strip", "swapcase", "title", "upper", "zfill",
})
_LIST_METHODS = frozenset({"append", "extend", "insert", "remove", "pop", "clear", "index", "count",
                           "sort", "reverse", "copy"})
_DICT_METHODS = frozenset({"keys", "values", "items", "get", "pop", "popitem", "setdefault", "update",
                           "clear", "copy"})
_SET_METHODS = frozenset({"add", "remove", "discard", "pop", "clear", "union", "intersection",
                          "difference", "symmetric_difference", "issubset", "issuperset", "isdisjoint",
                          "update", "copy", "intersection_update", "difference_update",
                          "symmetric_difference_update"})
_FROZENSET_METHODS = frozenset({"union", "intersection", "difference", "symmetric_difference",
                                "issubset", "issuperset", "isdisjoint", "copy"})
_TUPLE_METHODS = frozenset({"index", "count"})
_INT_METHODS = frozenset({"bit_length"})
_FLOAT_METHODS = frozenset({"is_integer"})
_RANGE_ATTRS = frozenset({"start", "stop", "step", "index", "count"})
_METHOD_WHITELIST: dict[type, frozenset[str]] = {
    str: _STR_METHODS, list: _LIST_METHODS, dict: _DICT_METHODS, set: _SET_METHODS,
    frozenset: _FROZENSET_METHODS, tuple: _TUPLE_METHODS, int: _INT_METHODS, bool: _INT_METHODS,
    float: _FLOAT_METHODS, range: _RANGE_ATTRS,
}
# Доступ к методам через сам тип (str.upper для map и т.п.) — только «безопасные по размеру»
_TYPE_ATTR_WHITELIST: dict[type, frozenset[str]] = {
    str: _STR_METHODS - {"center", "ljust", "rjust", "zfill", "replace", "join"},
    list: frozenset({"copy", "count", "index"}),
    dict: frozenset({"fromkeys", "get", "keys", "values", "items"}),
    set: frozenset(), tuple: frozenset({"count", "index"}), int: frozenset({"bit_length"}),
    float: frozenset({"is_integer"}),
}
_SAFE_TYPES_FOR_TYPE: tuple[type, ...] = (int, float, str, bool, list, dict, tuple, set, frozenset,
                                          type(None), range, complex)
_ISINSTANCE_TYPES: tuple[type, ...] = (int, float, str, bool, list, dict, tuple, set, frozenset,
                                       type(None), range, complex, object) + _EXCEPTION_TYPES


# ============================================================================ сигналы


class _Abort(BaseException):
    """Нарушение лимита / тайм-аут / отмена. Не перехватывается пользовательским try."""

    def __init__(self, status: str, message: str, err_type: str,
                 tb: list[tuple[str, int, str]] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.err_type = err_type
        self.tb = tb or []


class _Return(BaseException):
    def __init__(self, value: Any) -> None:
        super().__init__()
        self.value = value


class _Break(BaseException):
    pass


class _Continue(BaseException):
    pass


class UserRaise(Exception):
    """Обёртка для исключения — экземпляра пользовательского класса."""

    def __init__(self, value: Instance) -> None:
        super().__init__(value.cls.name)
        self.value = value


_BREAK = _Break()
_CONTINUE = _Continue()
_MISSING = object()


# ============================================================================ объекты времени исполнения


class Scope:
    """Область видимости: module / function / class / comp (comprehension)."""

    __slots__ = ("vars", "kind", "parent", "local_names", "globals_decl", "nonlocal_decl", "module", "qual")

    def __init__(self, kind: str, vars_: dict[str, Any], parent: Scope | None, module: ModuleObj, qual: str,
                 local_names: frozenset[str] = frozenset(), globals_decl: frozenset[str] = frozenset(),
                 nonlocal_decl: frozenset[str] = frozenset()) -> None:
        self.kind = kind
        self.vars = vars_
        self.parent = parent
        self.module = module
        self.qual = qual
        self.local_names = local_names
        self.globals_decl = globals_decl
        self.nonlocal_decl = nonlocal_decl


class ModuleObj:
    """Модуль проекта, исполненный интерпретатором."""

    def __init__(self, name: str, path: str, is_package: bool) -> None:
        self.name = name
        self.path = path
        self.is_package = is_package
        self.ns: dict[str, Any] = {}

    def __repr__(self) -> str:
        return f"<module '{self.name}'>"


class NativeModule:
    """Разрешённый стандартный модуль с белым списком атрибутов."""

    def __init__(self, name: str, attrs: dict[str, Any]) -> None:
        self.name = name
        self.attrs = attrs

    def __repr__(self) -> str:
        return f"<module '{self.name}'>"


class Function:
    """Пользовательская функция или lambda."""

    __slots__ = ("name", "qualname", "display", "node", "defaults", "kw_defaults", "closure", "module",
                 "cls", "info")

    def __init__(self, name: str, qualname: str, display: str, node: ast.FunctionDef | ast.Lambda,
                 defaults: list[Any], kw_defaults: dict[str, Any], closure: Scope, module: ModuleObj,
                 info: _ScopeInfo) -> None:
        self.name = name
        self.qualname = qualname
        self.display = display
        self.node = node
        self.defaults = defaults
        self.kw_defaults = kw_defaults
        self.closure = closure
        self.module = module
        self.cls: ClassObj | None = None
        self.info = info

    def __repr__(self) -> str:
        return f"<function {self.display}>"


class BoundMethod:
    __slots__ = ("fn", "obj")

    def __init__(self, fn: Function, obj: Any) -> None:
        self.fn = fn
        self.obj = obj

    def __repr__(self) -> str:
        return f"<bound method {self.fn.display}>"


class NativeMethod:
    """Метод встроенного типа из белого списка, привязанный к объекту."""

    __slots__ = ("obj", "name", "fn")

    def __init__(self, obj: Any, name: str, fn: Callable[..., Any]) -> None:
        self.obj = obj
        self.name = name
        self.fn = fn

    def __repr__(self) -> str:
        return f"<method {type(self.obj).__name__}.{self.name}>"


class TypeName:
    """Результат type() для объектов, тип которых не выдаётся пользователю напрямую."""

    def __init__(self, name: str) -> None:
        self.name = name

    def __eq__(self, other: object) -> bool:
        return isinstance(other, TypeName) and other.name == self.name

    def __hash__(self) -> int:
        return hash(("TypeName", self.name))

    def __repr__(self) -> str:
        return f"<class '{self.name}'>"


class _SuperMarker:
    def __repr__(self) -> str:
        return "<built-in super>"


_SUPER = _SuperMarker()


class SuperObj:
    def __init__(self, cls: ClassObj, obj: Instance) -> None:
        self.cls = cls
        self.obj = obj

    def __repr__(self) -> str:
        return f"<super {self.cls.name}>"


class ClassObj:
    """Пользовательский класс."""

    def __init__(self, name: str, qualname: str, module: ModuleObj, bases: list[Any], ns: dict[str, Any],
                 interp: Interpreter) -> None:
        self.name = name
        self.qualname = qualname
        self.module = module
        self.bases = bases
        self.ns = ns
        self.interp = interp
        self.native_base: type[BaseException] | None = None
        user_bases: list[ClassObj] = []
        for b in bases:
            if isinstance(b, ClassObj):
                user_bases.append(b)
                if self.native_base is None and b.native_base is not None:
                    self.native_base = b.native_base
            elif b is object:
                continue
            elif isinstance(b, type) and issubclass(b, BaseException) and b in _EXCEPTION_TYPES:
                if self.native_base is None:
                    self.native_base = b
            else:
                bname = getattr(b, "__name__", type(b).__name__)
                raise TypeError(f"Наследование от «{bname}» не поддерживается: допустимы пользовательские "
                                f"классы, object и встроенные исключения")
        self.mro: list[ClassObj] = [self, *_c3_merge([list(b.mro) for b in user_bases] + [list(user_bases)])]

    def lookup(self, name: str) -> tuple[bool, Any]:
        for c in self.mro:
            if name in c.ns:
                return True, c.ns[name]
        return False, None

    def __repr__(self) -> str:
        return f"<class '{self.qualname}'>"


def _c3_merge(seqs: list[list[ClassObj]]) -> list[ClassObj]:
    """Линеаризация C3 (MRO) для пользовательских классов."""
    result: list[ClassObj] = []
    seqs = [s for s in seqs if s]
    while seqs:
        for seq in seqs:
            head = seq[0]
            if not any(head in s[1:] for s in seqs):
                break
        else:
            raise TypeError("Невозможно построить порядок наследования (MRO) для этих базовых классов")
        result.append(head)
        seqs = [[c for c in s if c is not head] for s in seqs]
        seqs = [s for s in seqs if s]
    return result


class Instance:
    """Экземпляр пользовательского класса.

    Python-уровневые dunder-методы диспетчеризуются в пользовательские методы класса через
    интерпретатор, поэтому встроенные операции (``+``, ``<``, ``sorted``, ``str``, ``in``...)
    работают с пользовательскими объектами естественно и с учётом лимитов.
    """

    __slots__ = ("cls", "attrs", "__weakref__")

    def __init__(self, cls: ClassObj) -> None:
        self.cls = cls
        self.attrs: dict[str, Any] = {}

    def _ud(self, name: str, *args: Any) -> Any:
        found, fn = self.cls.lookup(name)
        if not found or fn is None:
            return _MISSING
        return self.cls.interp.call(fn, [self, *args], {})

    def _is_exc(self) -> bool:
        return self.cls.native_base is not None

    def __str__(self) -> str:
        r = self._ud("__str__")
        if r is _MISSING:
            r = self._ud("__repr__")
        if r is _MISSING:
            if self._is_exc():
                a = self.attrs.get("args", ())
                return str(a[0]) if isinstance(a, tuple) and len(a) == 1 else ("" if not a else str(a))
            return f"<{self.cls.qualname} object>"
        if not isinstance(r, str):
            raise TypeError("__str__ returned non-string")
        return r

    def __repr__(self) -> str:
        r = self._ud("__repr__")
        if r is _MISSING:
            if self._is_exc():
                a = self.attrs.get("args", ())
                inner = ", ".join(repr(x) for x in a) if isinstance(a, tuple) else ""
                return f"{self.cls.name}({inner})"
            return f"<{self.cls.qualname} object>"
        if not isinstance(r, str):
            raise TypeError("__repr__ returned non-string")
        return r

    def __format__(self, spec: str) -> str:
        if spec:
            raise TypeError("format_spec поддерживается только для чисел и строк")
        return str(self)

    def __eq__(self, other: object) -> Any:
        r = self._ud("__eq__", other)
        return NotImplemented if r is _MISSING else r

    def __ne__(self, other: object) -> Any:
        r = self._ud("__ne__", other)
        if r is not _MISSING:
            return r
        r = self.__eq__(other)
        return r if r is NotImplemented else not r

    def __hash__(self) -> int:
        r = self._ud("__hash__")
        if r is not _MISSING:
            if not isinstance(r, int):
                raise TypeError("__hash__ method should return an integer")
            return hash(r)
        if self.cls.lookup("__eq__")[0]:
            raise TypeError(f"unhashable type: '{self.cls.name}'")
        return object.__hash__(self)

    def __bool__(self) -> bool:
        r = self._ud("__bool__")
        if r is not _MISSING:
            return bool(r)
        r = self._ud("__len__")
        if r is not _MISSING:
            return bool(r)
        return True

    def __len__(self) -> int:
        r = self._ud("__len__")
        if r is _MISSING:
            raise TypeError(f"object of type '{self.cls.name}' has no len()")
        if not isinstance(r, int) or r < 0:
            raise ValueError("__len__() should return >= 0")
        return r

    def __iter__(self) -> Any:
        r = self._ud("__iter__")
        if r is _MISSING:
            raise TypeError(f"'{self.cls.name}' object is not iterable")
        return iter(r)

    def __next__(self) -> Any:
        r = self._ud("__next__")
        if r is _MISSING:
            raise TypeError(f"'{self.cls.name}' object is not an iterator")
        return r

    def __contains__(self, item: object) -> bool:
        r = self._ud("__contains__", item)
        if r is not _MISSING:
            return bool(r)
        return any(x is item or x == item for x in self)

    def __getitem__(self, key: Any) -> Any:
        r = self._ud("__getitem__", key)
        if r is _MISSING:
            raise TypeError(f"'{self.cls.name}' object is not subscriptable")
        return r

    def __setitem__(self, key: Any, value: Any) -> None:
        if self._ud("__setitem__", key, value) is _MISSING:
            raise TypeError(f"'{self.cls.name}' object does not support item assignment")

    def __delitem__(self, key: Any) -> None:
        if self._ud("__delitem__", key) is _MISSING:
            raise TypeError(f"'{self.cls.name}' object does not support item deletion")

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        found, fn = self.cls.lookup("__call__")
        if not found:
            raise TypeError(f"'{self.cls.name}' object is not callable")
        return self.cls.interp.call(fn, [self, *args], kwargs)

    def _unary(self, name: str) -> Any:
        r = self._ud(name)
        if r is _MISSING:
            raise TypeError(f"bad operand type for unary operation: '{self.cls.name}'")
        return r

    def __neg__(self) -> Any:
        return self._unary("__neg__")

    def __pos__(self) -> Any:
        return self._unary("__pos__")

    def __abs__(self) -> Any:
        return self._unary("__abs__")

    def __int__(self) -> int:
        r = self._unary("__int__")
        if not isinstance(r, int):
            raise TypeError("__int__ returned non-int")
        return r

    def __float__(self) -> float:
        r = self._unary("__float__")
        if not isinstance(r, float | int):
            raise TypeError("__float__ returned non-float")
        return float(r)


def _make_binary(name: str) -> Callable[[Instance, Any], Any]:
    def method(self: Instance, other: Any) -> Any:
        r = self._ud(name, other)
        return NotImplemented if r is _MISSING else r
    method.__name__ = name
    return method


for _op in ("add", "sub", "mul", "truediv", "floordiv", "mod", "pow", "matmul", "and", "or", "xor",
            "lshift", "rshift"):
    for _n in (f"__{_op}__", f"__r{_op}__"):
        setattr(Instance, _n, _make_binary(_n))
for _n in ("__lt__", "__le__", "__gt__", "__ge__"):
    setattr(Instance, _n, _make_binary(_n))


class CountingIter:
    """Итератор-обёртка: каждый элемент, потребляемый встроенным кодом, считается шагом."""

    __slots__ = ("it", "interp")

    def __init__(self, it: Iterator[Any], interp: Interpreter) -> None:
        self.it = it
        self.interp = interp

    def __iter__(self) -> CountingIter:
        return self

    def __next__(self) -> Any:
        self.interp.tick()
        return next(self.it)

    def __repr__(self) -> str:
        return "<iterator>"


class Frame:
    __slots__ = ("file", "func", "qual", "scope", "line", "loop_depth", "fn", "self_arg", "module")

    def __init__(self, file: str, func: str, qual: str, scope: Scope, module: ModuleObj,
                 fn: Function | None = None, self_arg: Any = _MISSING, line: int = 0) -> None:
        self.file = file
        self.func = func
        self.qual = qual
        self.scope = scope
        self.module = module
        self.fn = fn
        self.self_arg = self_arg
        self.line = line
        self.loop_depth = 0


# ============================================================================ безопасный repr


def safe_repr(value: Any, limit: int = VAR_REPR_LIMIT) -> str:
    """repr без вызова пользовательского кода, ограниченный ``limit`` символами."""
    out: list[str] = []
    budget = [limit + 2]
    _repr_into(value, out, budget, 0)
    s = "".join(out)
    return s if len(s) <= limit else s[: limit - 1] + "…"


def _repr_into(v: Any, out: list[str], budget: list[int], depth: int) -> None:
    def put(s: str) -> None:
        out.append(s)
        budget[0] -= len(s)

    if budget[0] <= 0:
        return
    if v is None or isinstance(v, bool | float | complex):
        put(repr(v))
    elif isinstance(v, int):
        put(repr(v) if v.bit_length() <= 600 else f"<целое, {v.bit_length()} бит>")
    elif isinstance(v, str):
        put(repr(v[: budget[0] + 2]) if len(v) > budget[0] else repr(v))
    elif isinstance(v, list | tuple | set | frozenset | dict):
        if isinstance(v, dict):
            opener, closer = "{", "}"
        elif isinstance(v, list):
            opener, closer = "[", "]"
        elif isinstance(v, tuple):
            opener, closer = "(", ",)" if len(v) == 1 else ")"
        elif isinstance(v, frozenset):
            opener, closer = "frozenset({", "})"
        else:
            if not v:
                put("set()")
                return
            opener, closer = "{", "}"
        if depth > 3:
            put(opener + "…" + closer)
            return
        put(opener)
        first = True
        items: Any = v.items() if isinstance(v, dict) else v
        for item in items:
            if budget[0] <= 0:
                put("…")
                break
            if not first:
                put(", ")
            first = False
            if isinstance(v, dict):
                _repr_into(item[0], out, budget, depth + 1)
                put(": ")
                _repr_into(item[1], out, budget, depth + 1)
            else:
                _repr_into(item, out, budget, depth + 1)
        put(closer)
    elif isinstance(v, Instance):
        if v.cls.native_base is not None and set(v.attrs) <= {"args"}:
            put(f"{v.cls.name}(")
            _repr_into(v.attrs.get("args", ()), out, budget, depth + 1)
            put(")")
            return
        put(f"{v.cls.name}(")
        if depth > 3:
            put("…)")
            return
        first = True
        for k, val in v.attrs.items():
            if budget[0] <= 0:
                put("…")
                break
            if not first:
                put(", ")
            first = False
            put(f"{k}=")
            _repr_into(val, out, budget, depth + 1)
        put(")")
    elif isinstance(v, BaseException):
        put(f"{type(v).__name__}(")
        _repr_into(v.args, out, budget, depth + 1)
        put(")")
    elif isinstance(v, Function | BoundMethod | ClassObj | ModuleObj | NativeModule | NativeMethod
                    | TypeName | CountingIter | SuperObj | range):
        put(repr(v))
    elif isinstance(v, type):
        put(f"<class '{v.__name__}'>")
    elif callable(v):
        put(f"<built-in {getattr(v, '__name__', 'function')}>")
    else:
        put(f"<{type(v).__name__}>")


def _is_hidden_value(v: Any) -> bool:
    return isinstance(v, Function | BoundMethod | ClassObj | ModuleObj | NativeModule | NativeMethod
                      | type | _SuperMarker) or (callable(v) and not isinstance(v, Instance))


def vars_snapshot(ns: dict[str, Any]) -> dict[str, str]:
    """Переменные кадра для события: без функций/модулей/классов, ≤ 50 штук, repr ≤ 200."""
    out: dict[str, str] = {}
    for k, v in ns.items():
        if k.startswith("__") or _is_hidden_value(v):
            continue
        out[k] = safe_repr(v)
        if len(out) >= MAX_VARS:
            break
    return out


# ============================================================================ анализ областей видимости


class _ScopeInfo:
    __slots__ = ("local_names", "globals_decl", "nonlocal_decl")

    def __init__(self, local_names: frozenset[str], globals_decl: frozenset[str],
                 nonlocal_decl: frozenset[str]) -> None:
        self.local_names = local_names
        self.globals_decl = globals_decl
        self.nonlocal_decl = nonlocal_decl


def _scope_info(node: ast.FunctionDef | ast.Lambda) -> _ScopeInfo:
    """Локальные имена функции (как у CPython: присваиваемые в теле имена, кроме global/nonlocal)."""
    args = node.args
    names: set[str] = {a.arg for a in args.posonlyargs + args.args + args.kwonlyargs}
    if args.vararg:
        names.add(args.vararg.arg)
    if args.kwarg:
        names.add(args.kwarg.arg)
    gl: set[str] = set()
    nl: set[str] = set()
    body: list[ast.AST] = list(node.body) if isinstance(node, ast.FunctionDef) else [node.body]
    stack = body
    while stack:
        n = stack.pop()
        if isinstance(n, ast.Global):
            gl.update(n.names)
            continue
        if isinstance(n, ast.Nonlocal):
            nl.update(n.names)
            continue
        if isinstance(n, ast.FunctionDef | ast.ClassDef | ast.AsyncFunctionDef):
            names.add(n.name)
            # аргументы по умолчанию и базы вычисляются в текущей области
            if isinstance(n, ast.ClassDef):
                stack.extend(n.bases)
            else:
                stack.extend(n.args.defaults)
                stack.extend(d for d in n.args.kw_defaults if d is not None)
            continue
        if isinstance(n, ast.Lambda):
            stack.extend(n.args.defaults)
            continue
        if isinstance(n, ast.ListComp | ast.SetComp | ast.GeneratorExp | ast.DictComp):
            stack.append(n.generators[0].iter)
            continue
        if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store | ast.Del):
            names.add(n.id)
        elif isinstance(n, ast.Import | ast.ImportFrom):
            for a in n.names:
                names.add((a.asname or a.name).split(".")[0])
        elif isinstance(n, ast.ExceptHandler) and n.name:
            names.add(n.name)
        elif isinstance(n, ast.NamedExpr) and isinstance(n.target, ast.Name):
            names.add(n.target.id)
        stack.extend(ast.iter_child_nodes(n))
    return _ScopeInfo(frozenset(names - gl - nl), frozenset(gl), frozenset(nl))


# ============================================================================ разрешение модулей


def _norm_files(files: dict[str, str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in files.items():
        p = k.replace("\\", "/")
        while p.startswith("./"):
            p = p[2:]
        out[p] = v
    return out


def find_module_path(files: dict[str, str], name: str) -> str | None:
    """Путь файла модуля проекта по имени ``a.b`` (``a/b.py`` или ``a/b/__init__.py``)."""
    base = name.replace(".", "/")
    for cand in (f"{base}.py", f"{base}/__init__.py"):
        if cand in files:
            return cand
    return None


def resolve_relative(current_module: str, is_package: bool, module: str | None, level: int) -> str:
    """Абсолютное имя модуля для ``from <level точек><module> import ...``."""
    if level == 0:
        return module or ""
    pkg_parts = current_module.split(".") if is_package else current_module.split(".")[:-1]
    if level - 1 >= len(pkg_parts):
        raise ImportError("attempted relative import beyond top-level package")
    base = pkg_parts[: len(pkg_parts) - (level - 1)]
    if module:
        base = [*base, *module.split(".")]
    return ".".join(base)


# ============================================================================ предварительная проверка

_MSG = {
    "with": "Конструкция with (менеджеры контекста) не поддерживается: в песочнице нет файлов и ресурсов.",
    "async": "Асинхронный код (async/await) не поддерживается.",
    "yield": "Генераторы (yield) не поддерживаются; используйте списки или генераторные выражения.",
    "match": "Оператор match/case не поддерживается; используйте if/elif/else.",
    "decorator": "Декораторы не поддерживаются.",
    "metaclass": "Параметры класса (metaclass=... и т.п.) не поддерживаются.",
    "except_star": "Группы исключений (except*) не поддерживаются.",
    "type_alias": "Объявления type/обобщённые параметры не поддерживаются.",
}


class Preflight:
    """Проверка AST всех модулей, достижимых из точки входа, без исполнения."""

    def __init__(self, files: dict[str, str]) -> None:
        self.files = files
        self.trees: dict[str, ast.Module] = {}
        self.unsupported: list[UnsupportedItem] = []
        self.syntax_error: RunError | None = None
        self._seen_items: set[tuple[str, int, str]] = set()

    def run(self, entry: str) -> None:
        queue = [entry]
        while queue:
            path = queue.pop(0)
            if path in self.trees:
                continue
            try:
                tree = ast.parse(self.files[path], filename=path)
            except SyntaxError as e:
                self.syntax_error = RunError(
                    type=type(e).__name__, message=e.msg or "invalid syntax", file=path, line=e.lineno or 0,
                    traceback=[TraceFrame(file=path, line=e.lineno or 0, func="<module>")])
                return
            except (ValueError, RecursionError, MemoryError) as e:
                self.syntax_error = RunError(type="SyntaxError", message=str(e) or "invalid source",
                                             file=path, line=0)
                return
            self.trees[path] = tree
            for dep in self._check_module(path, tree):
                if dep not in self.trees:
                    queue.append(dep)

    def _add(self, path: str, node: ast.AST, construct: str, message: str) -> None:
        line = getattr(node, "lineno", 0)
        key = (path, line, construct)
        if key not in self._seen_items:
            self._seen_items.add(key)
            self.unsupported.append(UnsupportedItem(file=path, line=line, construct=construct, message=message))

    def _module_deps(self, absolute: str) -> list[str]:
        """Файлы модуля и всех его родительских пакетов."""
        parts = absolute.split(".")
        out: list[str] = []
        for i in range(1, len(parts) + 1):
            p = find_module_path(self.files, ".".join(parts[:i]))
            if p is None:
                return []
            out.append(p)
        return out

    def _check_module(self, path: str, tree: ast.Module) -> list[str]:
        deps: list[str] = []
        modname = module_name_for(path)
        is_pkg = path.endswith("__init__.py")
        defined: set[str] = set()
        for n in ast.walk(tree):
            if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                defined.add(n.id)
            elif isinstance(n, ast.FunctionDef | ast.ClassDef | ast.AsyncFunctionDef):
                defined.add(n.name)
            elif isinstance(n, ast.arg):
                defined.add(n.arg)
            elif isinstance(n, ast.Import | ast.ImportFrom):
                for a in n.names:
                    defined.add((a.asname or a.name).split(".")[0])
        for n in ast.walk(tree):
            if isinstance(n, ast.With | ast.AsyncWith):
                self._add(path, n, "with", _MSG["with"])
            elif isinstance(n, ast.AsyncFunctionDef | ast.Await | ast.AsyncFor):
                self._add(path, n, "async", _MSG["async"])
            elif isinstance(n, ast.comprehension) and n.is_async:
                self._add(path, n.target, "async", _MSG["async"])
            elif isinstance(n, ast.Yield | ast.YieldFrom):
                self._add(path, n, "yield", _MSG["yield"])
            elif isinstance(n, ast.Match):
                self._add(path, n, "match", _MSG["match"])
            elif isinstance(n, ast.TryStar):
                self._add(path, n, "except_star", _MSG["except_star"])
            elif isinstance(n, ast.TypeAlias):
                self._add(path, n, "type_alias", _MSG["type_alias"])
            elif isinstance(n, ast.FunctionDef | ast.ClassDef):
                if n.decorator_list:
                    self._add(path, n.decorator_list[0], "decorator",
                              f"Декораторы не поддерживаются (@{ast.unparse(n.decorator_list[0])}).")
                if getattr(n, "type_params", None):
                    self._add(path, n, "type_alias", _MSG["type_alias"])
                if isinstance(n, ast.ClassDef) and n.keywords:
                    self._add(path, n, "metaclass", _MSG["metaclass"])
            elif isinstance(n, ast.Attribute):
                if n.attr.startswith("__") and n.attr not in ALLOWED_DUNDER_ATTRS:
                    self._add(path, n, "dunder_attribute",
                              f"Доступ к служебному атрибуту «{n.attr}» запрещён в песочнице.")
            elif isinstance(n, ast.Name):
                if n.id in FORBIDDEN_NAMES and n.id not in defined:
                    self._add(path, n, "forbidden_builtin",
                              f"Функция «{n.id}» недоступна в песочнице: нет доступа к файлам, системе "
                              f"и интроспекции.")
                elif n.id.startswith("__") and n.id != "__name__":
                    self._add(path, n, "dunder_name", f"Служебное имя «{n.id}» недоступно в песочнице.")
            elif isinstance(n, ast.Import):
                for a in n.names:
                    deps.extend(self._check_import(path, n, a.name))
            elif isinstance(n, ast.ImportFrom):
                try:
                    absolute = resolve_relative(modname, is_pkg, n.module, n.level)
                except ImportError:
                    self._add(path, n, "import", "Относительный импорт выходит за пределы пакета проекта.")
                    continue
                mod_deps = self._check_import(path, n, absolute)
                deps.extend(mod_deps)
                if mod_deps:
                    for a in n.names:
                        sub = find_module_path(self.files, f"{absolute}.{a.name}")
                        if sub is not None:
                            deps.append(sub)
        return deps

    def _check_import(self, path: str, node: ast.AST, absolute: str) -> list[str]:
        top = absolute.split(".")[0]
        if absolute in ALLOWED_STD_MODULES:
            return []
        deps = self._module_deps(absolute) if absolute else []
        if deps:
            return deps
        if top in ALLOWED_STD_MODULES:
            msg = f"Подмодуль «{absolute}» недоступен в песочнице."
        else:
            msg = (f"Модуль «{absolute}» недоступен в песочнице. Разрешены: "
                   f"{', '.join(ALLOWED_STD_MODULES)} и модули проекта.")
        self._add(path, node, "import", msg)
        return []


# ============================================================================ интерпретатор


class PauseControl:
    """Пауза исполнения между шагами (живой режим, RQ-022-02).

    Флаг ``requested`` проверяется интерпретатором на каждом шаге (``tick``); пока он установлен,
    интерпретатор блокируется в :meth:`wait_resumed` и не выполняет шагов и не порождает событий.
    В изолированном процессе флаг меняет поток, читающий канал управления (``core/sandbox.py``).
    """

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self.requested = False

    def request_pause(self) -> None:
        with self._cond:
            self.requested = True

    def resume(self) -> None:
        with self._cond:
            self.requested = False
            self._cond.notify_all()

    def wait_resumed(self, timeout: float) -> bool:
        """Ждёт снятия паузы не дольше ``timeout`` секунд; ``True`` — пауза снята."""
        with self._cond:
            return self._cond.wait_for(lambda: not self.requested, timeout=max(timeout, 0.0))


class Interpreter:
    """Исполнитель AST с трассировкой и лимитами (один запуск = один экземпляр)."""

    def __init__(self, files: dict[str, str], entry: str, *, stdin: list[str] | None = None,
                 limits: Limits | None = None, on_event: Callable[[dict[str, Any]], None] | None = None,
                 should_cancel: Callable[[], bool] | None = None, seed: int = DEFAULT_SEED,
                 pause: PauseControl | None = None,
                 on_control: Callable[[dict[str, Any]], None] | None = None) -> None:
        self.files = _norm_files(files)
        self.pause = pause
        self.on_control = on_control
        self.paused_s = 0.0
        self.pauses = 0
        self.entry = _norm_files({entry: ""}).popitem()[0]
        self.stdin = list(stdin or [])
        self._stdin_pos = 0
        self.limits = limits or Limits()
        self.on_event = on_event
        self.should_cancel = should_cancel
        self.max_str = max(1_000_000, self.limits.max_collection)
        self.events: list[dict[str, Any]] = []
        self.events_truncated = False
        self._events_full = False
        self._sample_i = 0
        self.steps = 0
        self.stdout_parts: list[str] = []
        self.stdout_len = 0
        self.frames: list[Frame] = []
        self.depth = 0
        self.calls: dict[tuple[str, str], int] = {}
        self.modules: dict[str, ModuleObj] = {}
        self._native_modules: dict[str, NativeModule] = {}
        self._exc_stack: list[BaseException] = []
        self._abort: _Abort | None = None
        self._t0 = time.monotonic()
        self._deadline = self._t0 + self.limits.timeout_s
        self._unparse_cache: dict[int, str] = {}
        self._scope_cache: dict[int, _ScopeInfo] = {}
        self.trees: dict[str, ast.Module] = {}
        self.rng = random.Random(seed)
        self.builtins = self._make_builtins()
        self._internal_ids = frozenset(id(v) for v in self.builtins.values() if isinstance(v, types.MethodType))
        self._stmt: dict[type, Callable[[Any], None]] = {
            ast.Expr: self._s_expr, ast.Assign: self._s_assign, ast.AugAssign: self._s_augassign,
            ast.AnnAssign: self._s_annassign, ast.If: self._s_if, ast.While: self._s_while,
            ast.For: self._s_for, ast.Break: self._s_break, ast.Continue: self._s_continue,
            ast.Pass: self._s_pass, ast.FunctionDef: self._s_functiondef, ast.Return: self._s_return,
            ast.ClassDef: self._s_classdef, ast.Try: self._s_try, ast.Raise: self._s_raise,
            ast.Assert: self._s_assert, ast.Delete: self._s_delete, ast.Import: self._s_import,
            ast.ImportFrom: self._s_importfrom, ast.Global: self._s_pass, ast.Nonlocal: self._s_pass,
        }
        self._expr: dict[type, Callable[[Any], Any]] = {
            ast.Constant: self._e_constant, ast.Name: self._e_name, ast.Attribute: self._e_attribute,
            ast.Subscript: self._e_subscript, ast.BinOp: self._e_binop, ast.UnaryOp: self._e_unaryop,
            ast.BoolOp: self._e_boolop, ast.Compare: self._e_compare, ast.Call: self._e_call,
            ast.IfExp: self._e_ifexp, ast.Lambda: self._e_lambda, ast.List: self._e_list,
            ast.Tuple: self._e_tuple, ast.Set: self._e_set, ast.Dict: self._e_dict,
            ast.ListComp: self._e_listcomp, ast.SetComp: self._e_setcomp, ast.DictComp: self._e_dictcomp,
            ast.GeneratorExp: self._e_genexp, ast.JoinedStr: self._e_joinedstr,
            ast.FormattedValue: self._e_formatted, ast.NamedExpr: self._e_namedexpr, ast.Slice: self._e_slice,
        }

    # ------------------------------------------------------------------ лимиты

    def _fail(self, status: str, message: str, err_type: str = "LimitExceeded") -> None:
        tb = [(f.file, f.line, f.func) for f in self.frames]
        self._abort = _Abort(status, message, err_type, tb)
        raise self._abort

    def tick(self) -> None:
        """Один шаг исполнения: проверка шагов, времени и отмены."""
        self.steps += 1
        if self._abort is not None:
            a = self._abort
            raise _Abort(a.status, a.message, a.err_type, a.tb)
        if self.pause is not None and self.pause.requested:
            self._pause_here()
        if self.steps > self.limits.max_steps:
            self._fail("limit", f"Превышен лимит шагов исполнения ({self.limits.max_steps}). "
                                f"Возможно, в программе бесконечный цикл.")
        if self.steps & 63 == 0:
            if time.monotonic() > self._deadline:
                self._fail("timeout", f"Превышено время выполнения ({self.limits.timeout_s:g} с). "
                                      f"Возможно, в программе бесконечный цикл.", "Timeout")
            if self.should_cancel is not None and self.should_cancel():
                self._fail("cancelled", "Исполнение отменено пользователем.", "Cancelled")

    def _pause_here(self) -> None:
        """Пауза между шагами: время паузы не входит в тайм-аут исполнения, но суммарно ограничено
        ``limits.max_pause_s`` — пауза не позволяет обойти лимиты."""
        assert self.pause is not None
        remaining = self.limits.max_pause_s - self.paused_s
        frame = self.frames[-1] if self.frames else None
        where = {"steps": self.steps, "file": frame.file if frame else self.entry, "line": frame.line if frame else 0,
                 "events": len(self.events)}
        self.pauses += 1
        if self.on_control is not None:
            self.on_control({"state": "paused", **where, "paused_ms": round(self.paused_s * 1000, 3)})
        t = time.monotonic()
        resumed = remaining > 0 and self.pause.wait_resumed(remaining)
        dt = time.monotonic() - t
        self.paused_s += dt
        self._deadline += dt
        self._t0 += dt
        if not resumed:
            self._fail("timeout", f"Пауза длилась дольше допустимого ({self.limits.max_pause_s:g} с суммарно): "
                                  f"исполнение остановлено.", "PauseLimit")
        if self.on_control is not None:
            self.on_control({"state": "running", **where, "paused_ms": round(self.paused_s * 1000, 3)})

    def _limit_collection(self, n: int) -> None:
        self._fail("limit", f"Коллекция из {n} элементов превышает допустимый размер "
                            f"({self.limits.max_collection}).")

    def _check_size(self, v: Any) -> None:
        if isinstance(v, list | tuple | dict | set | frozenset):
            if len(v) > self.limits.max_collection:
                self._limit_collection(len(v))
        elif isinstance(v, str) and len(v) > self.max_str:
            self._fail("limit", f"Строка длиной {len(v)} превышает допустимую длину ({self.max_str}).")

    def _int_limit(self, bits: int) -> None:
        if bits > MAX_INT_BITS:
            self._fail("limit", f"Слишком большое целое число: результат занял бы около {bits} бит "
                                f"(допустимо не более {MAX_INT_BITS}).")

    def _check_binop(self, op: type[ast.operator], a: Any, b: Any) -> None:
        """Проверки размера ДО вычисления (без выделения памяти)."""
        a_int = isinstance(a, int)
        b_int = isinstance(b, int)
        if op is ast.Pow:
            if a_int and b_int and b > 0 and abs(a) > 1:
                self._int_limit(a.bit_length() * b)
        elif op is ast.Mult:
            if a_int and b_int:
                self._int_limit(a.bit_length() + b.bit_length())
            elif b_int and isinstance(a, str | list | tuple):
                self._check_repeat(a, b)
            elif a_int and isinstance(b, str | list | tuple):
                self._check_repeat(b, a)
        elif op is ast.LShift:
            if a_int and b_int and b > 0:
                self._int_limit(a.bit_length() + b)
        elif op is ast.Add:
            if isinstance(a, str) and isinstance(b, str):
                if len(a) + len(b) > self.max_str:
                    self._fail("limit", f"Строка превысила бы допустимую длину ({self.max_str}).")
            elif isinstance(a, list | tuple) and isinstance(b, list | tuple):
                if len(a) + len(b) > self.limits.max_collection:
                    self._limit_collection(len(a) + len(b))
        elif op is ast.Mod and isinstance(a, str):
            self._check_percent_format(a)

    def _check_repeat(self, seq: Any, n: int) -> None:
        total = len(seq) * n if n > 0 else 0
        if isinstance(seq, str):
            if total > self.max_str:
                self._fail("limit", f"Строка длиной {total} превысила бы допустимую длину ({self.max_str}).")
        elif total > self.limits.max_collection:
            self._limit_collection(total)

    def _check_spec_numbers(self, spec: str) -> None:
        for num in re.findall(r"\d+", spec):
            if len(num) > 5 or int(num) > MAX_SPEC_NUMBER:
                self._fail("limit", f"Слишком большая ширина/точность форматирования ({num}).")

    def _check_percent_format(self, fmt: str) -> None:
        if "%*" in fmt or re.search(r"%[-+ #0]*\d*\.\*", fmt):
            raise ValueError("Форматирование с '*' не поддерживается")
        for m in re.finditer(r"%[-+ #0]*(\d*)(?:\.(\d*))?", fmt):
            self._check_spec_numbers(m.group(0))

    # ------------------------------------------------------------------ события

    def _t_ms(self) -> float:
        return round((time.monotonic() - self._t0) * 1000, 3)

    def emit(self, kind: str, text: str | None = None, line: int | None = None) -> None:
        if self._events_full:
            if kind != "end":
                self.events_truncated = True
                return
        f = self.frames[-1] if self.frames else None
        if (len(self.events) >= SAMPLE_AFTER and kind in _LOOP_SAMPLED_KINDS and f is not None
                and f.loop_depth > 0):
            self._sample_i += 1
            if self._sample_i % SAMPLE_EVERY != 0:
                self.events_truncated = True
                return
        if kind != "end" and len(self.events) >= self.limits.max_events - 1:
            self._events_full = True
            self.events_truncated = True
            return
        if f is not None:
            file, ln, func = f.file, (line if line is not None else f.line), f.func
            stack = [fr.func for fr in self.frames]
            snapshot = vars_snapshot(f.scope.vars)
        else:
            file, ln, func, stack, snapshot = self.entry, line or 0, "<module>", [], {}
        ev: dict[str, Any] = {"seq": len(self.events), "kind": kind, "file": file, "line": ln, "func": func,
                              "stack": stack, "vars": snapshot, "text": text, "t_ms": self._t_ms()}
        self.events.append(ev)
        if self.on_event is not None:
            self.on_event(ev)

    def _src(self, node: ast.AST) -> str:
        key = id(node)
        s = self._unparse_cache.get(key)
        if s is None:
            try:
                s = ast.unparse(node)
            except Exception:  # pragma: no cover - защитный путь
                s = "?"
            if len(s) > 60:
                s = s[:59] + "…"
            self._unparse_cache[key] = s
        return s

    # ------------------------------------------------------------------ вывод/ввод

    def write(self, text: str) -> None:
        if not text:
            return
        room = self.limits.max_output_chars - self.stdout_len
        if len(text) > room:
            if room > 0:
                self.stdout_parts.append(text[:room])
                self.stdout_len += room
            self._fail("limit", f"Превышен объём вывода ({self.limits.max_output_chars} символов).")
        self.stdout_parts.append(text)
        self.stdout_len += len(text)
        self.emit("stdout", text if len(text) <= 2000 else text[:2000] + "…")

    def _bi_print(self, *args: Any, sep: Any = " ", end: Any = "\n", file: Any = None,
                  flush: bool = False) -> None:
        if file is not None:
            raise TypeError("print(file=...) недоступен в песочнице")
        if sep is None:
            sep = " "
        if end is None:
            end = "\n"
        if not isinstance(sep, str) or not isinstance(end, str):
            raise TypeError("sep и end должны быть строками")
        parts: list[str] = []
        total = 0
        for a in args:
            s = str(a)
            total += len(s)
            if total > self.limits.max_output_chars + 1:
                parts.append(s)
                break
            parts.append(s)
        self.write(sep.join(parts) + end)

    def _bi_input(self, prompt: Any = "") -> str:
        if prompt:
            self.write(str(prompt))
        if self._stdin_pos >= len(self.stdin):
            raise EOFError("EOF when reading a line (входные данные stdin закончились)")
        line = self.stdin[self._stdin_pos]
        self._stdin_pos += 1
        return line.rstrip("\n")

    # ------------------------------------------------------------------ встроенные

    def _guard_consume(self, fn: Callable[..., Any]) -> Callable[..., Any]:
        """Встроенные функции, потребляющие итерируемое: итераторы/range считаются по шагам."""
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            args2 = [self._counting(a) for a in args]
            res = fn(*args2, **kwargs)
            self._check_size(res)
            return res
        wrapped.__name__ = getattr(fn, "__name__", "builtin")
        return wrapped

    def _counting(self, v: Any) -> Any:
        if isinstance(v, Instance):
            return v
        if isinstance(v, range | CountingIter) or hasattr(v, "__next__"):
            return v if isinstance(v, CountingIter) else CountingIter(iter(v), self)
        if isinstance(v, dict | set | frozenset | list | tuple | str):
            return v
        if hasattr(v, "__iter__") and not isinstance(v, str):
            return CountingIter(iter(v), self)
        return v

    def _bi_pow(self, base: Any, exp: Any, mod: Any = None) -> Any:
        if mod is None:
            self._check_binop(ast.Pow, base, exp)
            return pow(base, exp)
        return pow(base, exp, mod)

    def _bi_isinstance(self, obj: Any, cls: Any) -> bool:
        if isinstance(cls, tuple):
            return any(self._bi_isinstance(obj, c) for c in cls)
        if isinstance(cls, ClassObj):
            return isinstance(obj, Instance) and cls in obj.cls.mro
        if isinstance(cls, TypeName):
            return self._bi_type(obj) == cls
        if isinstance(cls, type) and cls in _ISINSTANCE_TYPES:
            if isinstance(obj, Instance):
                return cls is object or (obj.cls.native_base is not None and issubclass(obj.cls.native_base, cls))
            return isinstance(obj, cls)
        raise TypeError("isinstance() arg 2 must be a supported type, a class, or a tuple of them")

    def _bi_type(self, obj: Any, *rest: Any) -> Any:
        if rest:
            raise TypeError("type() с тремя аргументами не поддерживается")
        if isinstance(obj, Instance):
            return obj.cls
        t = type(obj)
        if t in _SAFE_TYPES_FOR_TYPE or (issubclass(t, BaseException) and t in _EXCEPTION_TYPES):
            return t
        if isinstance(obj, Function):
            return TypeName("function")
        if isinstance(obj, ClassObj | type | TypeName):
            return TypeName("type")
        if isinstance(obj, ModuleObj | NativeModule):
            return TypeName("module")
        return TypeName(t.__name__)

    def _bi_callable(self, obj: Any) -> bool:
        if isinstance(obj, Instance):
            return obj.cls.lookup("__call__")[0]
        return isinstance(obj, Function | BoundMethod | ClassObj | NativeMethod | type) or callable(obj)

    def _bi_repr(self, obj: Any) -> str:
        return repr(obj)

    def _make_builtins(self) -> dict[str, Any]:
        b: dict[str, Any] = {
            "print": self._bi_print, "input": self._bi_input, "len": len, "range": range,
            "min": min, "max": max, "sum": sum, "abs": abs, "round": round,
            "int": int, "float": float, "str": str, "bool": bool, "list": list, "dict": dict,
            "tuple": tuple, "set": set, "frozenset": frozenset,
            "sorted": sorted, "reversed": reversed, "enumerate": enumerate,
            "zip": zip, "map": map, "filter": filter,
            "iter": iter, "next": next, "any": any, "all": all,
            "isinstance": self._bi_isinstance, "divmod": divmod, "pow": self._bi_pow, "chr": chr, "ord": ord,
            "type": self._bi_type, "super": _SUPER, "repr": self._bi_repr, "hash": hash, "bin": bin,
            "hex": hex, "oct": oct, "callable": self._bi_callable, "object": object,
            "NotImplemented": NotImplemented, "complex": complex,
        }
        for exc in _EXCEPTION_TYPES:
            if exc is not statistics.StatisticsError:
                b[exc.__name__] = exc
        return b

    def _native_module(self, name: str) -> NativeModule:
        mod = self._native_modules.get(name)
        if mod is not None:
            return mod
        attrs: dict[str, Any] = {}
        if name == "math":
            for n in dir(math):
                if not n.startswith("_"):
                    attrs[n] = getattr(math, n)
            attrs["factorial"] = self._math_factorial
            attrs["comb"] = self._math_combperm(math.comb)
            attrs["perm"] = self._math_combperm(math.perm)
            attrs["prod"] = self._guard_consume(math.prod)
            attrs["fsum"] = self._guard_consume(math.fsum)
        elif name == "random":
            rng = self.rng
            for n in ("random", "randint", "randrange", "choice", "shuffle", "uniform", "gauss",
                      "normalvariate", "triangular", "expovariate", "betavariate", "seed"):
                attrs[n] = getattr(rng, n)
            attrs["choices"] = self._random_choices
            attrs["sample"] = self._random_sample
            attrs["getrandbits"] = self._random_getrandbits
        elif name == "statistics":
            for n in ("mean", "fmean", "geometric_mean", "harmonic_mean", "median", "median_low",
                      "median_high", "median_grouped", "mode", "multimode", "pstdev", "pvariance", "stdev",
                      "variance", "quantiles"):
                attrs[n] = self._guard_consume(getattr(statistics, n))
            attrs["StatisticsError"] = statistics.StatisticsError
        elif name == "string":
            for n in ("ascii_letters", "ascii_lowercase", "ascii_uppercase", "digits", "hexdigits",
                      "octdigits", "punctuation", "printable", "whitespace", "capwords"):
                attrs[n] = getattr(string, n)
        mod = NativeModule(name, attrs)
        self._native_modules[name] = mod
        return mod

    def _math_factorial(self, n: Any) -> Any:
        if isinstance(n, int) and n > 5000:
            self._fail("limit", f"math.factorial({n}) слишком велик (допустимо n ≤ 5000).")
        return math.factorial(n)

    def _math_combperm(self, fn: Callable[..., int]) -> Callable[..., int]:
        def wrapped(n: Any, k: Any = None) -> int:
            if isinstance(n, int) and n > 20_000:
                self._fail("limit", f"Слишком большой аргумент n={n} (допустимо n ≤ 20000).")
            return fn(n) if k is None else fn(n, k)
        wrapped.__name__ = fn.__name__
        return wrapped

    def _random_choices(self, population: Any, weights: Any = None, *, cum_weights: Any = None,
                        k: int = 1) -> list[Any]:
        if isinstance(k, int) and k > self.limits.max_collection:
            self._limit_collection(k)
        return self.rng.choices(population, weights, cum_weights=cum_weights, k=k)

    def _random_sample(self, population: Any, k: int, *, counts: Any = None) -> list[Any]:
        if isinstance(k, int) and k > self.limits.max_collection:
            self._limit_collection(k)
        return self.rng.sample(population, k, counts=counts)

    def _random_getrandbits(self, k: int) -> int:
        self._int_limit(k)
        return self.rng.getrandbits(k)

    # ------------------------------------------------------------------ имена

    def load_name(self, name: str, scope: Scope) -> Any:
        s = scope
        if s.kind == "function":
            if name in s.globals_decl:
                return self._load_global(name, s.module)
            if name in s.local_names:
                try:
                    return s.vars[name]
                except KeyError:
                    raise UnboundLocalError(
                        f"cannot access local variable '{name}' where it is not associated with a value"
                    ) from None
        elif s.kind == "module":
            return self._load_global(name, s.module)
        elif name in s.vars:
            return s.vars[name]
        p = s.parent
        while p is not None:
            if p.kind == "module":
                break
            if p.kind == "function":
                if name in p.vars:
                    return p.vars[name]
                if name in p.local_names:
                    raise NameError(f"cannot access free variable '{name}' where it is not associated with "
                                    f"a value in enclosing scope")
            elif p.kind == "comp" and name in p.vars:
                return p.vars[name]
            p = p.parent
        return self._load_global(name, s.module)

    def _load_global(self, name: str, module: ModuleObj) -> Any:
        try:
            return module.ns[name]
        except KeyError:
            pass
        try:
            return self.builtins[name]
        except KeyError:
            pass
        if hasattr(_py_builtins, name):
            raise NameError(f"Встроенная функция «{name}» не поддерживается в песочнице")
        raise NameError(f"name '{name}' is not defined")

    def store_name(self, name: str, value: Any, scope: Scope) -> None:
        if scope.kind == "function":
            if name in scope.globals_decl:
                scope.module.ns[name] = value
                return
            if name in scope.nonlocal_decl:
                p = scope.parent
                while p is not None:
                    if p.kind == "function" and (name in p.local_names or name in p.vars):
                        p.vars[name] = value
                        return
                    p = p.parent
                raise SyntaxError(f"no binding for nonlocal '{name}' found")
        scope.vars[name] = value

    def delete_name(self, name: str, scope: Scope) -> None:
        target = scope.vars
        if scope.kind == "function" and name in scope.globals_decl:
            target = scope.module.ns
        if name not in target:
            raise NameError(f"name '{name}' is not defined")
        del target[name]

    # ------------------------------------------------------------------ атрибуты

    def getattr(self, obj: Any, name: str) -> Any:
        if isinstance(obj, Instance):
            if name in obj.attrs:
                return obj.attrs[name]
            found, v = obj.cls.lookup(name)
            if found:
                return BoundMethod(v, obj) if isinstance(v, Function) else v
            if name == "__init__":
                return self._native_init(obj)
            raise AttributeError(f"'{obj.cls.name}' object has no attribute '{name}'")
        if isinstance(obj, ClassObj):
            if name == "__name__":
                return obj.name
            found, v = obj.lookup(name)
            if found:
                return v
            raise AttributeError(f"type object '{obj.name}' has no attribute '{name}'")
        if isinstance(obj, ModuleObj):
            if name == "__name__":
                return obj.name
            try:
                return obj.ns[name]
            except KeyError:
                raise AttributeError(f"module '{obj.name}' has no attribute '{name}'") from None
        if isinstance(obj, NativeModule):
            if name == "__name__":
                return obj.name
            try:
                return obj.attrs[name]
            except KeyError:
                raise AttributeError(f"Атрибут «{name}» модуля {obj.name} недоступен в песочнице") from None
        if isinstance(obj, SuperObj):
            mro = obj.obj.cls.mro
            idx = mro.index(obj.cls) if obj.cls in mro else len(mro)
            for c in mro[idx + 1:]:
                if name in c.ns:
                    v = c.ns[name]
                    return BoundMethod(v, obj.obj) if isinstance(v, Function) else v
            if name == "__init__":
                return self._native_init(obj.obj)
            raise AttributeError(f"'super' object has no attribute '{name}'")
        if isinstance(obj, Function):
            if name == "__name__":
                return obj.name
            raise AttributeError(f"Атрибут функции «{name}» недоступен")
        if isinstance(obj, BaseException) and type(obj) in _EXCEPTION_TYPES:
            if name == "args":
                return obj.args
            raise AttributeError(f"'{type(obj).__name__}' object has no attribute '{name}'")
        if isinstance(obj, type):
            t = obj
            allowed = _TYPE_ATTR_WHITELIST.get(t)
            if name == "__name__" and (t in _SAFE_TYPES_FOR_TYPE or t in _EXCEPTION_TYPES):
                return t.__name__
            if allowed is not None and name in allowed:
                return getattr(t, name)
            raise AttributeError(f"Атрибут «{name}» типа {getattr(t, '__name__', '?')} недоступен в песочнице")
        if name == "__name__" and isinstance(obj, NativeMethod):
            return obj.name
        if name == "__name__" and callable(obj) and hasattr(obj, "__name__"):
            return obj.__name__
        allowed = _METHOD_WHITELIST.get(type(obj))
        if allowed is not None and name in allowed:
            v = getattr(obj, name)
            return NativeMethod(obj, name, v) if callable(v) else v
        raise AttributeError(f"'{type(obj).__name__}' object has no attribute '{name}' "
                             f"(или атрибут недоступен в песочнице)")

    def _native_init(self, obj: Instance) -> Callable[..., None]:
        """__init__ встроенной базы (object / исключения) для super().__init__(...)."""
        def init(*args: Any, **kwargs: Any) -> None:
            if obj.cls.native_base is not None:
                obj.attrs["args"] = tuple(args)
            elif args or kwargs:
                raise TypeError("object.__init__() takes exactly one argument (the instance to initialize)")
        init.__name__ = "__init__"
        return init

    def setattr(self, obj: Any, name: str, value: Any) -> None:
        if name.startswith("__"):
            raise AttributeError(f"Присваивание служебному атрибуту «{name}» запрещено")
        if isinstance(obj, Instance):
            obj.attrs[name] = value
        elif isinstance(obj, ClassObj):
            obj.ns[name] = value
        elif isinstance(obj, ModuleObj):
            obj.ns[name] = value
        else:
            raise AttributeError(f"'{type(obj).__name__}' object attribute '{name}' is read-only")

    def delattr(self, obj: Any, name: str) -> None:
        if isinstance(obj, Instance) and name in obj.attrs:
            del obj.attrs[name]
        elif isinstance(obj, ClassObj | ModuleObj) and name in obj.ns:
            del obj.ns[name]
        else:
            raise AttributeError(name)

    # ------------------------------------------------------------------ вызовы

    def call(self, f: Any, args: list[Any], kwargs: dict[str, Any]) -> Any:
        if isinstance(f, Function):
            return self._call_function(f, args, kwargs)
        if isinstance(f, BoundMethod):
            return self._call_function(f.fn, [f.obj, *args], kwargs)
        if isinstance(f, ClassObj):
            return self._instantiate(f, args, kwargs)
        if isinstance(f, NativeMethod):
            return self._call_native_method(f, args, kwargs)
        if f is _SUPER:
            return self._make_super(args)
        if isinstance(f, Instance):
            return f(*args, **kwargs)
        if isinstance(f, ModuleObj | NativeModule | TypeName):
            raise TypeError(f"'{type(f).__name__}' object is not callable")
        if not callable(f):
            raise TypeError(f"'{type(f).__name__}' object is not callable")
        fid = id(f)
        if fid in self._internal_ids:  # собственные встроенные интерпретатора принимают объекты как есть
            return f(*args, **kwargs)
        nargs = [self._to_native(a) for a in args]
        nkw = {k: self._to_native(v) for k, v in kwargs.items()} if kwargs else {}
        if fid in _CONSUMER_IDS:
            nargs = [self._counting(a) for a in nargs]
        res = f(*nargs, **nkw)
        if fid in _LAZY_IDS:
            return CountingIter(iter(res), self)
        if isinstance(res, list | dict | set | tuple | str | frozenset):
            self._check_size(res)
        return res

    def _to_native(self, v: Any) -> Any:
        """Пользовательские вызываемые объекты для встроенного кода оборачиваются в вызов интерпретатора."""
        if isinstance(v, Function | BoundMethod | ClassObj | NativeMethod) or v is _SUPER:
            target = v

            def cb(*a: Any, **k: Any) -> Any:
                return self.call(target, list(a), dict(k))
            return cb
        return v

    def _call_native_method(self, m: NativeMethod, args: list[Any], kwargs: dict[str, Any]) -> Any:
        obj, name = m.obj, m.name
        args = [self._to_native(a) for a in args]
        kwargs = {k: self._to_native(v) for k, v in kwargs.items()}
        if isinstance(obj, str):
            if name in ("center", "ljust", "rjust", "zfill") and args and isinstance(args[0], int):
                if args[0] > self.max_str:
                    self._fail("limit", f"Строка длиной {args[0]} превысила бы допустимую длину ({self.max_str}).")
            elif name == "replace" and len(args) >= 2 and isinstance(args[0], str) and isinstance(args[1], str):
                cnt = obj.count(args[0]) if args[0] else len(obj) + 1
                if len(args) > 2 and isinstance(args[2], int) and args[2] >= 0:
                    cnt = min(cnt, args[2])
                if len(obj) + cnt * (len(args[1]) - len(args[0])) > self.max_str:
                    self._fail("limit", f"Результат replace превысил бы допустимую длину ({self.max_str}).")
            elif name == "join" and args:
                items = self._materialize(args[0])
                total = sum(len(x) for x in items if isinstance(x, str)) + len(obj) * max(0, len(items) - 1)
                if total > self.max_str:
                    self._fail("limit", f"Результат join превысил бы допустимую длину ({self.max_str}).")
                args = [items]
        elif isinstance(obj, list | dict | set):
            args = [self._counting(a) if isinstance(a, range | CountingIter) or hasattr(a, "__next__") else a
                    for a in args]
        res = m.fn(*args, **kwargs)
        if isinstance(obj, list | dict | set):
            self._check_size(obj)
        if isinstance(res, list | dict | set | tuple | str | frozenset):
            self._check_size(res)
        return res

    def _materialize(self, value: Any, need: int | None = None) -> list[Any]:
        if isinstance(value, list | tuple):
            return list(value)
        if isinstance(value, dict | set | frozenset | str) and len(value) <= self.limits.max_collection:
            return list(value)
        out: list[Any] = []
        for x in value:
            self.tick()
            out.append(x)
            if len(out) > self.limits.max_collection:
                self._limit_collection(len(out))
            if need is not None and len(out) > need:
                break
        return out

    def _make_super(self, args: list[Any]) -> SuperObj:
        if args:
            raise TypeError("super() с аргументами не поддерживается; используйте super() без аргументов")
        f = self.frames[-1] if self.frames else None
        if f is None or f.fn is None or f.fn.cls is None or not isinstance(f.self_arg, Instance):
            raise RuntimeError("super(): no arguments")
        return SuperObj(f.fn.cls, f.self_arg)

    def _record_call(self, callee: str) -> None:
        caller = self.frames[-1].qual if self.frames else "<host>"
        key = (caller, callee)
        self.calls[key] = self.calls.get(key, 0) + 1

    def _instantiate(self, cls: ClassObj, args: list[Any], kwargs: dict[str, Any]) -> Instance:
        self._record_call(cls.qualname)
        inst = Instance(cls)
        if cls.native_base is not None:
            inst.attrs["args"] = tuple(args)
        found, init = cls.lookup("__init__")
        if found and init is not None:
            res = self.call(init, [inst, *args], kwargs)
            if res is not None:
                raise TypeError("__init__() should return None")
        elif cls.native_base is None and (args or kwargs):
            raise TypeError(f"{cls.name}() takes no arguments")
        return inst

    def _bind_args(self, fn: Function, args: list[Any], kwargs: dict[str, Any]) -> dict[str, Any]:
        a = fn.node.args
        params = [p.arg for p in a.posonlyargs + a.args]
        posonly = {p.arg for p in a.posonlyargs}
        n_pos = len(params)
        loc: dict[str, Any] = {}
        if len(args) > n_pos:
            if a.vararg is None:
                raise TypeError(f"{fn.name}() takes {n_pos} positional argument{'s' if n_pos != 1 else ''} "
                                f"but {len(args)} were given")
            loc[a.vararg.arg] = tuple(args[n_pos:])
        elif a.vararg is not None:
            loc[a.vararg.arg] = ()
        for i, v in enumerate(args[:n_pos]):
            loc[params[i]] = v
        kwonly = [p.arg for p in a.kwonlyargs]
        extra: dict[str, Any] = {}
        for k, v in kwargs.items():
            if (k in params and k not in posonly) or k in kwonly:
                if k in loc:
                    raise TypeError(f"{fn.name}() got multiple values for argument '{k}'")
                loc[k] = v
            elif a.kwarg is not None:
                extra[k] = v
            else:
                raise TypeError(f"{fn.name}() got an unexpected keyword argument '{k}'")
        if a.kwarg is not None:
            loc[a.kwarg.arg] = extra
        missing: list[str] = []
        first_def = n_pos - len(fn.defaults)
        for i, p in enumerate(params):
            if p not in loc:
                if i >= first_def:
                    loc[p] = fn.defaults[i - first_def]
                else:
                    missing.append(p)
        for p in kwonly:
            if p not in loc:
                if p in fn.kw_defaults:
                    loc[p] = fn.kw_defaults[p]
                else:
                    missing.append(p)
        if missing:
            names = ", ".join(f"'{m}'" for m in missing)
            raise TypeError(f"{fn.name}() missing {len(missing)} required argument"
                            f"{'s' if len(missing) > 1 else ''}: {names}")
        return loc

    def _call_function(self, fn: Function, args: list[Any], kwargs: dict[str, Any]) -> Any:
        self.tick()
        if self.depth >= self.limits.max_depth:
            self._fail("limit", f"Превышена допустимая глубина вызовов ({self.limits.max_depth}). "
                                f"Проверьте условие выхода из рекурсии.")
        loc = self._bind_args(fn, args, kwargs)
        info = fn.info
        scope = Scope("function", loc, fn.closure, fn.module, fn.qualname, info.local_names, info.globals_decl,
                      info.nonlocal_decl)
        node = fn.node
        first = node.args.posonlyargs + node.args.args
        self_arg = loc.get(first[0].arg, _MISSING) if first else _MISSING
        self._record_call(fn.qualname)
        frame = Frame(fn.module.path, fn.display, fn.qualname, scope, fn.module, fn, self_arg, node.lineno)
        self.frames.append(frame)
        self.depth += 1
        try:
            if not self._events_full:
                shown = ", ".join(f"{k}={safe_repr(v, 60)}" for k, v in list(loc.items())[:8])
                self.emit("call", f"{fn.display}({shown})")
            if isinstance(node, ast.Lambda):
                value = self.eval(node.body)
            else:
                value = None
                try:
                    self.exec_block(node.body)
                except _Return as r:
                    value = r.value
            if not self._events_full:
                self.emit("return", f"{fn.display} → {safe_repr(value, 120)}")
            return value
        finally:
            self.depth -= 1
            self.frames.pop()

    # ------------------------------------------------------------------ исключения

    def _annotate(self, e: BaseException) -> None:
        if getattr(e, "_bc_tb", None) is not None:
            return
        tb = [(f.file, f.line, f.func) for f in self.frames]
        try:
            e._bc_tb = tb  # type: ignore[attr-defined]
        except (AttributeError, TypeError):
            return
        self.emit("exception", f"{self._exc_type_name(e)}: {safe_repr(self._exc_message(e), 160)}")

    @staticmethod
    def _exc_type_name(e: BaseException) -> str:
        if isinstance(e, UserRaise):
            return e.value.cls.name
        return type(e).__name__

    def _exc_message(self, e: BaseException) -> str:
        if isinstance(e, UserRaise):
            try:
                return str(e.value)
            except Exception:
                a = e.value.attrs.get("args", ())
                return str(a[0]) if isinstance(a, tuple) and len(a) == 1 else ""
        if isinstance(e, KeyError) and len(e.args) == 1:
            return repr(e.args[0])
        return str(e)

    def _exc_matches(self, value: Any, t: Any) -> bool:
        if isinstance(t, tuple):
            return any(self._exc_matches(value, x) for x in t)
        if isinstance(t, ClassObj):
            return isinstance(value, Instance) and t in value.cls.mro
        if isinstance(t, type) and issubclass(t, BaseException):
            if isinstance(value, Instance):
                return value.cls.native_base is not None and issubclass(value.cls.native_base, t)
            return isinstance(value, t)
        raise TypeError("catching classes that do not inherit from BaseException is not allowed")

    # ------------------------------------------------------------------ исполнение операторов

    def exec_block(self, body: list[ast.stmt]) -> None:
        for stmt in body:
            self.exec_stmt(stmt)

    def exec_stmt(self, stmt: ast.stmt) -> None:
        f = self.frames[-1]
        f.line = stmt.lineno
        self.tick()
        if not self._events_full:
            self.emit("line")
        try:
            self._stmt[type(stmt)](stmt)
        except KeyError as e:
            if type(stmt) not in self._stmt:
                raise NotImplementedError(f"Конструкция {type(stmt).__name__} не поддерживается") from e
            self._annotate(e)
            raise
        except Exception as e:
            self._annotate(e)
            raise

    def _s_expr(self, node: ast.Expr) -> None:
        self.eval(node.value)

    def _emit_assign(self, target: ast.expr, value: Any) -> None:
        if not self._events_full:
            self.emit("assign", f"{self._src(target)} = {safe_repr(value, 120)}")

    def _s_assign(self, node: ast.Assign) -> None:
        value = self.eval(node.value)
        for t in node.targets:
            self.assign(t, value)
            self._emit_assign(t, value)

    def _s_annassign(self, node: ast.AnnAssign) -> None:
        if node.value is not None:
            value = self.eval(node.value)
            self.assign(node.target, value)
            self._emit_assign(node.target, value)

    def _s_augassign(self, node: ast.AugAssign) -> None:
        t = node.target
        op = type(node.op)
        rhs: Any
        if isinstance(t, ast.Name):
            scope = self.frames[-1].scope
            cur = self.load_name(t.id, scope)
            rhs = self.eval(node.value)
            new = self._inplace(op, cur, rhs)
            self.store_name(t.id, new, scope)
        elif isinstance(t, ast.Attribute):
            obj = self.eval(t.value)
            cur = self.getattr(obj, t.attr)
            rhs = self.eval(node.value)
            new = self._inplace(op, cur, rhs)
            self.setattr(obj, t.attr, new)
        elif isinstance(t, ast.Subscript):
            obj = self.eval(t.value)
            key = self.eval(t.slice)
            cur = obj[key]
            rhs = self.eval(node.value)
            new = self._inplace(op, cur, rhs)
            obj[key] = new
        else:
            raise SyntaxError("illegal expression for augmented assignment")
        self._emit_assign(t, new)

    def _inplace(self, op: type[ast.operator], a: Any, b: Any) -> Any:
        self._check_binop(op, a, b)
        if op is ast.Add and isinstance(a, list) and not isinstance(b, list | tuple):
            b = self._materialize(b)
            if len(a) + len(b) > self.limits.max_collection:
                self._limit_collection(len(a) + len(b))
        res = _INPLACE[op](a, b)
        self._check_size(res)
        return res

    def _s_if(self, node: ast.If) -> None:
        cond = bool(self.eval(node.test))
        if not self._events_full:
            self.emit("branch", f"if {self._src(node.test)} → {'истина' if cond else 'ложь'}")
        if cond:
            self.exec_block(node.body)
        elif node.orelse:
            self.exec_block(node.orelse)

    def _s_while(self, node: ast.While) -> None:
        f = self.frames[-1]
        f.loop_depth += 1
        broke = False
        n = 0
        try:
            while True:
                self.tick()
                f.line = node.lineno
                cond = bool(self.eval(node.test))
                if not self._events_full:
                    self.emit("loop", f"while {self._src(node.test)} → {'истина' if cond else 'ложь'}"
                                      + (f", итерация {n + 1}" if cond else ""), node.lineno)
                if not cond:
                    break
                n += 1
                try:
                    self.exec_block(node.body)
                except _Break:
                    broke = True
                    break
                except _Continue:
                    continue
        finally:
            f.loop_depth -= 1
        if not broke and node.orelse:
            self.exec_block(node.orelse)

    def _s_for(self, node: ast.For) -> None:
        iterable = self.eval(node.iter)
        it = iter(iterable)
        f = self.frames[-1]
        f.loop_depth += 1
        broke = False
        try:
            while True:
                self.tick()
                try:
                    item = next(it)
                except StopIteration:
                    break
                f.line = node.lineno
                self.assign(node.target, item)
                if not self._events_full:
                    self.emit("loop", f"for {self._src(node.target)} = {safe_repr(item, 120)}", node.lineno)
                try:
                    self.exec_block(node.body)
                except _Break:
                    broke = True
                    break
                except _Continue:
                    continue
        finally:
            f.loop_depth -= 1
        if not broke and node.orelse:
            self.exec_block(node.orelse)

    def _s_break(self, node: ast.Break) -> None:
        raise _BREAK

    def _s_continue(self, node: ast.Continue) -> None:
        raise _CONTINUE

    def _s_pass(self, node: ast.stmt) -> None:
        return None

    def _s_return(self, node: ast.Return) -> None:
        raise _Return(self.eval(node.value) if node.value is not None else None)

    def _info(self, node: ast.FunctionDef | ast.Lambda) -> _ScopeInfo:
        key = id(node)
        info = self._scope_cache.get(key)
        if info is None:
            info = _scope_info(node)
            self._scope_cache[key] = info
        return info

    def _make_function(self, node: ast.FunctionDef | ast.Lambda, name: str) -> Function:
        frame = self.frames[-1]
        scope = frame.scope
        defaults = [self.eval(d) for d in node.args.defaults]
        kw_defaults = {a.arg: self.eval(d) for a, d in zip(node.args.kwonlyargs, node.args.kw_defaults, strict=True)
                       if d is not None}
        closure = scope
        while closure.kind == "class" and closure.parent is not None:
            closure = closure.parent
        qual = f"{scope.qual}.{name}"
        mod = frame.module
        display = qual[len(mod.name) + 1:] if qual.startswith(mod.name + ".") else qual
        return Function(name, qual, display, node, defaults, kw_defaults, closure, mod, self._info(node))

    def _s_functiondef(self, node: ast.FunctionDef) -> None:
        fn = self._make_function(node, node.name)
        self.store_name(node.name, fn, self.frames[-1].scope)

    def _s_classdef(self, node: ast.ClassDef) -> None:
        frame = self.frames[-1]
        outer = frame.scope
        bases = [self.eval(b) for b in node.bases]
        qual = f"{outer.qual}.{node.name}"
        ns: dict[str, Any] = {}
        cscope = Scope("class", ns, outer, frame.module, qual)
        frame.scope = cscope
        try:
            self.exec_block(node.body)
        finally:
            frame.scope = outer
        cls = ClassObj(node.name, qual, frame.module, bases, ns, self)
        for v in ns.values():
            if isinstance(v, Function) and v.cls is None:
                v.cls = cls
        self.store_name(node.name, cls, outer)

    def _s_try(self, node: ast.Try) -> None:
        try:
            try:
                self.exec_block(node.body)
            except Exception as exc:
                if isinstance(exc, RecursionError | MemoryError):
                    raise
                value: Any = exc.value if isinstance(exc, UserRaise) else exc
                handler = None
                for h in node.handlers:
                    if h.type is None or self._exc_matches(value, self.eval(h.type)):
                        handler = h
                        break
                if handler is None:
                    raise
                frame = self.frames[-1]
                frame.line = handler.lineno
                if not self._events_full:
                    self.emit("except", f"перехвачено {self._exc_type_name(exc)}: "
                                        f"{safe_repr(self._exc_message(exc), 120)}")
                if handler.name:
                    self.store_name(handler.name, value, frame.scope)
                self._exc_stack.append(exc)
                try:
                    self.exec_block(handler.body)
                finally:
                    self._exc_stack.pop()
                    if handler.name and handler.name in frame.scope.vars:
                        del frame.scope.vars[handler.name]
            else:
                if node.orelse:
                    self.exec_block(node.orelse)
        finally:
            if node.finalbody:
                self.exec_block(node.finalbody)

    def _s_raise(self, node: ast.Raise) -> None:
        if node.exc is None:
            if not self._exc_stack:
                raise RuntimeError("No active exception to reraise")
            raise self._exc_stack[-1]
        v = self.eval(node.exc)
        cause = self.eval(node.cause) if node.cause is not None else None
        if isinstance(v, ClassObj) or (isinstance(v, type) and issubclass(v, BaseException)):
            v = self.call(v, [], {})
        if isinstance(v, Instance) and v.cls.native_base is not None:
            raise UserRaise(v)
        if isinstance(v, BaseException) and type(v) in _EXCEPTION_TYPES:
            if isinstance(cause, BaseException):
                raise v from cause
            raise v
        raise TypeError("exceptions must derive from BaseException")

    def _s_assert(self, node: ast.Assert) -> None:
        if not self.eval(node.test):
            if node.msg is not None:
                raise AssertionError(self.eval(node.msg))
            raise AssertionError()

    def _s_delete(self, node: ast.Delete) -> None:
        for t in node.targets:
            self._delete(t)

    def _delete(self, t: ast.expr) -> None:
        if isinstance(t, ast.Name):
            self.delete_name(t.id, self.frames[-1].scope)
        elif isinstance(t, ast.Subscript):
            obj = self.eval(t.value)
            del obj[self.eval(t.slice)]
        elif isinstance(t, ast.Attribute):
            self.delattr(self.eval(t.value), t.attr)
        elif isinstance(t, ast.Tuple | ast.List):
            for e in t.elts:
                self._delete(e)
        else:
            raise SyntaxError("cannot delete expression")

    # ------------------------------------------------------------------ импорт

    def _import_absolute(self, name: str) -> ModuleObj | NativeModule:
        if name in ALLOWED_STD_MODULES:
            return self._native_module(name)
        parts = name.split(".")
        mod: ModuleObj | None = None
        for i in range(1, len(parts) + 1):
            sub = ".".join(parts[:i])
            child = self._load_project_module(sub)
            if mod is not None:
                mod.ns.setdefault(parts[i - 1], child)
            mod = child
        assert mod is not None
        return mod

    def _load_project_module(self, name: str) -> ModuleObj:
        cached = self.modules.get(name)
        if cached is not None:
            return cached
        path = find_module_path(self.files, name)
        if path is None:
            raise ModuleNotFoundError(f"No module named '{name}'")
        mod = ModuleObj(name, path, path.endswith("__init__.py"))
        mod.ns["__name__"] = name
        self.modules[name] = mod
        self._exec_module(mod)
        return mod

    def _exec_module(self, mod: ModuleObj) -> None:
        tree = self.trees.get(mod.path)
        if tree is None:  # модуль не проходил предварительную проверку — не исполняем
            raise ImportError(f"Модуль {mod.name} не прошёл проверку перед запуском")
        scope = Scope("module", mod.ns, None, mod, mod.name)
        frame = Frame(mod.path, "<module>", mod.name, scope, mod)
        self.frames.append(frame)
        self.depth += 1
        try:
            if self.depth > self.limits.max_depth:
                self._fail("limit", f"Превышена допустимая глубина вызовов ({self.limits.max_depth}).")
            if len(self.frames) > 1 and not self._events_full:
                self.emit("call", f"import {mod.name}", 0)
            self.exec_block(tree.body)
            if len(self.frames) > 1 and not self._events_full:
                self.emit("return", f"модуль {mod.name} загружен")
        finally:
            self.depth -= 1
            self.frames.pop()

    def _current_module(self) -> ModuleObj:
        return self.frames[-1].module

    def _s_import(self, node: ast.Import) -> None:
        scope = self.frames[-1].scope
        for a in node.names:
            mod = self._import_absolute(a.name)
            if a.asname:
                self.store_name(a.asname, mod, scope)
            else:
                top = a.name.split(".")[0]
                self.store_name(top, self._import_absolute(top), scope)

    def _s_importfrom(self, node: ast.ImportFrom) -> None:
        cur = self._current_module()
        absolute = resolve_relative(cur.name, cur.is_package, node.module, node.level)
        mod = self._import_absolute(absolute)
        scope = self.frames[-1].scope
        for a in node.names:
            if a.name == "*":
                src = mod.attrs if isinstance(mod, NativeModule) else mod.ns
                for k, v in list(src.items()):
                    if not k.startswith("_"):
                        self.store_name(k, v, scope)
                continue
            value: Any = _MISSING
            if isinstance(mod, NativeModule):
                value = mod.attrs.get(a.name, _MISSING)
            else:
                value = mod.ns.get(a.name, _MISSING)
                if value is _MISSING and find_module_path(self.files, f"{absolute}.{a.name}"):
                    value = self._import_absolute(f"{absolute}.{a.name}")
            if value is _MISSING:
                raise ImportError(f"cannot import name '{a.name}' from '{absolute}'")
            self.store_name(a.asname or a.name, value, scope)

    # ------------------------------------------------------------------ присваивание

    def assign(self, target: ast.expr, value: Any) -> None:
        if isinstance(target, ast.Name):
            self.store_name(target.id, value, self.frames[-1].scope)
        elif isinstance(target, ast.Tuple | ast.List):
            elts = target.elts
            star = next((i for i, e in enumerate(elts) if isinstance(e, ast.Starred)), None)
            if star is None:
                items = self._materialize(value, need=len(elts))
                if len(items) != len(elts):
                    if len(items) > len(elts):
                        raise ValueError(f"too many values to unpack (expected {len(elts)})")
                    raise ValueError(f"not enough values to unpack (expected {len(elts)}, got {len(items)})")
                for e, v in zip(elts, items, strict=True):
                    self.assign(e, v)
            else:
                items = self._materialize(value)
                after = len(elts) - star - 1
                if len(items) < len(elts) - 1:
                    raise ValueError(f"not enough values to unpack (expected at least {len(elts) - 1}, "
                                     f"got {len(items)})")
                for e, v in zip(elts[:star], items[:star], strict=True):
                    self.assign(e, v)
                starred = elts[star]
                assert isinstance(starred, ast.Starred)
                self.assign(starred.value, items[star: len(items) - after])
                for e, v in zip(elts[star + 1:], items[len(items) - after:], strict=True):
                    self.assign(e, v)
        elif isinstance(target, ast.Subscript):
            obj = self.eval(target.value)
            key = self.eval(target.slice)
            if isinstance(obj, list) and isinstance(key, slice):
                value = self._materialize(value)
            obj[key] = value
            if isinstance(obj, list | dict):
                self._check_size(obj)
        elif isinstance(target, ast.Attribute):
            self.setattr(self.eval(target.value), target.attr, value)
        else:
            raise SyntaxError(f"cannot assign to {type(target).__name__}")

    # ------------------------------------------------------------------ выражения

    def eval(self, node: ast.expr) -> Any:
        try:
            fn = self._expr[type(node)]
        except KeyError:
            raise NotImplementedError(f"Выражение {type(node).__name__} не поддерживается") from None
        return fn(node)

    def _e_constant(self, node: ast.Constant) -> Any:
        return node.value

    def _e_name(self, node: ast.Name) -> Any:
        return self.load_name(node.id, self.frames[-1].scope)

    def _e_attribute(self, node: ast.Attribute) -> Any:
        return self.getattr(self.eval(node.value), node.attr)

    def _e_subscript(self, node: ast.Subscript) -> Any:
        obj = self.eval(node.value)
        key = self.eval(node.slice)
        return obj[key]

    def _e_slice(self, node: ast.Slice) -> slice:
        lo = self.eval(node.lower) if node.lower is not None else None
        hi = self.eval(node.upper) if node.upper is not None else None
        st = self.eval(node.step) if node.step is not None else None
        return slice(lo, hi, st)

    def _e_binop(self, node: ast.BinOp) -> Any:
        a = self.eval(node.left)
        b = self.eval(node.right)
        op = type(node.op)
        self._check_binop(op, a, b)
        return _BINOPS[op](a, b)

    def _e_unaryop(self, node: ast.UnaryOp) -> Any:
        v = self.eval(node.operand)
        if isinstance(node.op, ast.Not):
            return not v
        if isinstance(node.op, ast.USub):
            return -v
        if isinstance(node.op, ast.UAdd):
            return +v
        return ~v

    def _e_boolop(self, node: ast.BoolOp) -> Any:
        is_and = isinstance(node.op, ast.And)
        v: Any = None
        for e in node.values:
            v = self.eval(e)
            if is_and and not v:
                return v
            if not is_and and v:
                return v
        return v

    def _e_compare(self, node: ast.Compare) -> Any:
        left = self.eval(node.left)
        for op, comp in zip(node.ops, node.comparators, strict=True):
            right = self.eval(comp)
            r = _CMPOPS[type(op)](left, right)
            if not r:
                return r
            left = right
        return True

    def _e_ifexp(self, node: ast.IfExp) -> Any:
        return self.eval(node.body) if self.eval(node.test) else self.eval(node.orelse)

    def _e_call(self, node: ast.Call) -> Any:
        f = self.eval(node.func)
        args: list[Any] = []
        for a in node.args:
            if isinstance(a, ast.Starred):
                args.extend(self._materialize(self.eval(a.value)))
            else:
                args.append(self.eval(a))
        kwargs: dict[str, Any] = {}
        for kw in node.keywords:
            if kw.arg is None:
                m = self.eval(kw.value)
                if not isinstance(m, dict):
                    raise TypeError("argument after ** must be a dict")
                for k, v in m.items():
                    if not isinstance(k, str):
                        raise TypeError("keywords must be strings")
                    if k in kwargs:
                        raise TypeError(f"got multiple values for keyword argument '{k}'")
                    kwargs[k] = v
            else:
                kwargs[kw.arg] = self.eval(kw.value)
        if len(args) > self.limits.max_collection:
            self._limit_collection(len(args))
        return self.call(f, args, kwargs)

    def _e_lambda(self, node: ast.Lambda) -> Function:
        return self._make_function(node, "<lambda>")

    def _elements(self, elts: list[ast.expr]) -> list[Any]:
        out: list[Any] = []
        for e in elts:
            if isinstance(e, ast.Starred):
                out.extend(self._materialize(self.eval(e.value)))
            else:
                out.append(self.eval(e))
            if len(out) > self.limits.max_collection:
                self._limit_collection(len(out))
        return out

    def _e_list(self, node: ast.List) -> list[Any]:
        return self._elements(node.elts)

    def _e_tuple(self, node: ast.Tuple) -> tuple[Any, ...]:
        return tuple(self._elements(node.elts))

    def _e_set(self, node: ast.Set) -> set[Any]:
        return set(self._elements(node.elts))

    def _e_dict(self, node: ast.Dict) -> dict[Any, Any]:
        d: dict[Any, Any] = {}
        for k, v in zip(node.keys, node.values, strict=True):
            if k is None:
                m = self.eval(v)
                if not isinstance(m, dict):
                    raise TypeError("'**' в словаре требует dict")
                d.update(m)
            else:
                key = self.eval(k)
                d[key] = self.eval(v)
            if len(d) > self.limits.max_collection:
                self._limit_collection(len(d))
        return d

    def _comprehension(self, generators: list[ast.comprehension], emit: Callable[[], None]) -> None:
        frame = self.frames[-1]
        outer = frame.scope
        first_iter = self.eval(generators[0].iter)
        cscope = Scope("comp", {}, outer, outer.module, outer.qual)
        frame.scope = cscope
        frame.loop_depth += 1
        try:
            self._comp_level(generators, 0, first_iter, emit)
        finally:
            frame.loop_depth -= 1
            frame.scope = outer

    def _comp_level(self, gens: list[ast.comprehension], i: int, iterable: Any, emit: Callable[[], None]) -> None:
        g = gens[i]
        for item in iterable:
            self.tick()
            self.assign(g.target, item)
            if all(self.eval(c) for c in g.ifs):
                if i + 1 < len(gens):
                    self._comp_level(gens, i + 1, self.eval(gens[i + 1].iter), emit)
                else:
                    emit()

    def _e_listcomp(self, node: ast.ListComp | ast.GeneratorExp) -> list[Any]:
        out: list[Any] = []
        limit = self.limits.max_collection

        def emit() -> None:
            out.append(self.eval(node.elt))
            if len(out) > limit:
                self._limit_collection(len(out))
        self._comprehension(node.generators, emit)
        return out

    def _e_genexp(self, node: ast.GeneratorExp) -> CountingIter:
        # Генераторное выражение вычисляется энергично (в пределах лимита размера)
        return CountingIter(iter(self._e_listcomp(node)), self)

    def _e_setcomp(self, node: ast.SetComp) -> set[Any]:
        out: set[Any] = set()
        limit = self.limits.max_collection

        def emit() -> None:
            out.add(self.eval(node.elt))
            if len(out) > limit:
                self._limit_collection(len(out))
        self._comprehension(node.generators, emit)
        return out

    def _e_dictcomp(self, node: ast.DictComp) -> dict[Any, Any]:
        out: dict[Any, Any] = {}
        limit = self.limits.max_collection

        def emit() -> None:
            k = self.eval(node.key)
            out[k] = self.eval(node.value)
            if len(out) > limit:
                self._limit_collection(len(out))
        self._comprehension(node.generators, emit)
        return out

    def _e_joinedstr(self, node: ast.JoinedStr) -> str:
        parts: list[str] = []
        total = 0
        for v in node.values:
            s = v.value if isinstance(v, ast.Constant) else self.eval(v)
            s = str(s)
            total += len(s)
            if total > self.max_str:
                self._fail("limit", f"Строка превысила бы допустимую длину ({self.max_str}).")
            parts.append(s)
        return "".join(parts)

    def _e_formatted(self, node: ast.FormattedValue) -> str:
        v = self.eval(node.value)
        if node.conversion == ord("r"):
            v = repr(v)
        elif node.conversion == ord("s"):
            v = str(v)
        elif node.conversion == ord("a"):
            v = ascii(v)
        spec = self._e_joinedstr(node.format_spec) if isinstance(node.format_spec, ast.JoinedStr) else ""
        if not spec:
            return v if isinstance(v, str) else str(v)
        if isinstance(v, bool | int | float | str | complex) or v is None:
            self._check_spec_numbers(spec)
            return format(v, spec)
        raise TypeError("Форматирование f-строк с format_spec поддерживается только для чисел и строк")

    def _e_namedexpr(self, node: ast.NamedExpr) -> Any:
        v = self.eval(node.value)
        self.store_name(node.target.id, v, self.frames[-1].scope)
        return v

    # ------------------------------------------------------------------ запуск

    def _error_from(self, e: BaseException) -> RunError:
        tb_raw: list[tuple[str, int, str]] = getattr(e, "_bc_tb", None) or [
            (f.file, f.line, f.func) for f in self.frames]
        tb = [TraceFrame(file=a, line=b, func=c) for a, b, c in tb_raw]
        last = tb[-1] if tb else None
        return RunError(type=self._exc_type_name(e), message=self._exc_message(e),
                        file=last.file if last else self.entry, line=last.line if last else 0, traceback=tb)

    def run(self, run_id: str | None = None, project_id: str | None = None,
            mode: Literal["live", "recorded"] = "recorded") -> RunResult:
        started_at = datetime.now(UTC).isoformat()
        self._t0 = time.monotonic()
        self._deadline = self._t0 + self.limits.timeout_s
        versions = {p: file_version(c) for p, c in self.files.items()}
        base: dict[str, Any] = {
            "run_id": run_id or new_run_id(), "project_id": project_id, "mode": mode, "entry": self.entry,
            "file_versions": versions, "limits": self.limits, "started_at": started_at,
        }
        if self.entry not in self.files:
            return RunResult(status="error", error=RunError(
                type="FileNotFoundError", message=f"Файл запуска «{self.entry}» не найден в проекте",
                file=self.entry, line=0), **base)
        pre = Preflight(self.files)
        pre.run(self.entry)
        if pre.syntax_error is not None:
            return RunResult(status="syntax_error", error=pre.syntax_error,
                             duration_ms=self._t_ms(), **base)
        if pre.unsupported:
            items = sorted(pre.unsupported, key=lambda u: (u.file != self.entry, u.file, u.line))
            return RunResult(status="unsupported", unsupported=items, duration_ms=self._t_ms(), **base)
        self.trees = pre.trees

        status: str = "ok"
        error: RunError | None = None
        entry_mod = ModuleObj(module_name_for(self.entry), self.entry, self.entry.endswith("__init__.py"))
        entry_mod.ns["__name__"] = "__main__"
        self.modules[entry_mod.name] = entry_mod
        old_limit = sys.getrecursionlimit()
        sys.setrecursionlimit(max(old_limit, 20_000))
        self.emit("start", f"запуск {self.entry}", 0)
        try:
            self._exec_module(entry_mod)
        except _Abort as a:
            status = a.status
            tb = [TraceFrame(file=x, line=y, func=z) for x, y, z in a.tb]
            error = RunError(type=a.err_type, message=a.message, file=tb[-1].file if tb else self.entry,
                             line=tb[-1].line if tb else 0, traceback=tb)
        except RecursionError:
            status = "limit"
            error = RunError(type="LimitExceeded", message="Слишком глубокая вложенность выражений или вызовов.",
                             file=self.entry, line=0)
        except MemoryError:
            status = "limit"
            error = RunError(type="MemoryLimit", message="Недостаточно памяти: превышен лимит памяти процесса.",
                             file=self.entry, line=0)
        except (_Return, _Break, _Continue):
            status = "error"
            error = RunError(type="SyntaxError", message="return/break/continue вне функции или цикла",
                             file=self.entry, line=0)
        except Exception as e:
            status = "error"
            error = self._error_from(e)
        finally:
            sys.setrecursionlimit(old_limit)
        self.frames.clear()
        self.emit("end", f"статус: {status}", 0)
        final_vars = vars_snapshot(entry_mod.ns)
        calls = sorted(((a, b, n) for (a, b), n in self.calls.items()), key=lambda x: (x[0], x[1]))
        return RunResult(
            status=status,  # type: ignore[arg-type]
            stdout="".join(self.stdout_parts), error=error,
            events=[ExecEvent.model_validate(ev) for ev in self.events],
            events_truncated=self.events_truncated, steps=self.steps, duration_ms=self._t_ms(),
            calls=calls, final_vars=final_vars, paused_ms=round(self.paused_s * 1000, 3), pauses=self.pauses,
            **base)


def new_run_id() -> str:
    return "run_" + uuid.uuid4().hex[:16]


def run_program(files: dict[str, str], entry: str, *, stdin: list[str] | None = None,
                limits: Limits | None = None, on_event: Callable[[dict[str, Any]], None] | None = None,
                should_cancel: Callable[[], bool] | None = None, run_id: str | None = None,
                project_id: str | None = None, mode: Literal["live", "recorded"] = "recorded",
                seed: int = DEFAULT_SEED, pause: PauseControl | None = None,
                on_control: Callable[[dict[str, Any]], None] | None = None) -> RunResult:
    """Исполняет программу в текущем процессе (без изоляции ОС — см. ``sandbox.run_isolated``)."""
    interp = Interpreter(files, entry, stdin=stdin, limits=limits, on_event=on_event,
                         should_cancel=should_cancel, seed=seed, pause=pause, on_control=on_control)
    return interp.run(run_id=run_id, project_id=project_id, mode=mode)


__all__ = [
    "ExecEvent", "Interpreter", "Limits", "PauseControl", "Preflight", "RunError", "RunResult", "TraceFrame",
    "UnsupportedItem", "new_run_id", "run_program", "safe_repr",
]
