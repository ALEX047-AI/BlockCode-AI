"""Тесты ограниченного AST-интерпретатора (без отдельного процесса)."""

from __future__ import annotations

import textwrap
from typing import Any

import pytest

from blockcode.core.interpreter import Limits, RunResult, run_program, safe_repr


def run(src: str, files: dict[str, str] | None = None, **kw: Any) -> RunResult:
    all_files = {"main.py": textwrap.dedent(src)}
    all_files.update(files or {})
    return run_program(all_files, "main.py", **kw)


def ok(src: str, **kw: Any) -> RunResult:
    r = run(src, **kw)
    assert r.status == "ok", (r.error, r.unsupported)
    return r


# ------------------------------------------------------------------ вычисления


def test_calculator() -> None:
    r = ok("""
        def calc(a, op, b):
            if op == "+":
                return a + b
            elif op == "-":
                return a - b
            elif op == "*":
                return a * b
            elif op == "/":
                if b == 0:
                    raise ZeroDivisionError("деление на ноль")
                return a / b
            else:
                raise ValueError(f"неизвестная операция {op}")

        for expr in ["2 + 3", "10 / 4", "6 * 7", "1 / 0", "2 ^ 3"]:
            a, op, b = expr.split()
            try:
                print(expr, "=", calc(int(a), op, int(b)))
            except (ZeroDivisionError, ValueError) as e:
                print("Ошибка:", e)
    """)
    assert r.stdout.splitlines() == ["2 + 3 = 5", "10 / 4 = 2.5", "6 * 7 = 42", "Ошибка: деление на ноль",
                                     "Ошибка: неизвестная операция ^"]


def test_recursion_factorial_fibonacci() -> None:
    r = ok("""
        def fact(n):
            return 1 if n <= 1 else n * fact(n - 1)

        def fib(n):
            if n < 2:
                return n
            return fib(n - 1) + fib(n - 2)

        print(fact(20), fib(15))
    """)
    assert r.stdout == "2432902008176640000 610\n"
    calls = {(a, b): n for a, b, n in r.calls}
    assert calls[("main.fact", "main.fact")] == 19
    assert calls[("main", "main.fib")] == 1


def test_classes_inheritance_dunders() -> None:
    r = ok("""
        class Vec:
            def __init__(self, x, y):
                self.x = x
                self.y = y
            def __add__(self, other):
                return Vec(self.x + other.x, self.y + other.y)
            def __eq__(self, other):
                return isinstance(other, Vec) and self.x == other.x and self.y == other.y
            def __lt__(self, other):
                return (self.x, self.y) < (other.x, other.y)
            def __repr__(self):
                return f"Vec({self.x}, {self.y})"
            def __len__(self):
                return 2

        class Named(Vec):
            def __init__(self, name, x, y):
                super().__init__(x, y)
                self.name = name
            def __str__(self):
                return self.name + ":" + repr(Vec(self.x, self.y))

        a = Vec(1, 2) + Vec(3, 4)
        print(a, a == Vec(4, 6), a != Vec(0, 0), len(a))
        print(sorted([Vec(3, 1), Vec(1, 2)]), Named("n", 1, 1), isinstance(Named("q", 0, 0), Vec))
        print(Vec(1, 2) in [Vec(1, 2)], type(a).__name__)
    """)
    assert r.stdout.splitlines() == ["Vec(4, 6) True True 2", "[Vec(1, 2), Vec(3, 1)] n:Vec(1, 1) True",
                                     "True Vec"]
    assert r.final_vars["a"] == "Vec(x=4, y=6)"


def test_exceptions_try_finally_custom() -> None:
    r = ok("""
        class AppError(Exception):
            pass

        class NotFound(AppError):
            def __init__(self, key):
                super().__init__(f"нет ключа {key}")
                self.key = key

        log = []
        def find(d, k):
            try:
                if k not in d:
                    raise NotFound(k)
                return d[k]
            finally:
                log.append("finally")

        try:
            find({}, "x")
        except AppError as e:
            print(type(e).__name__, e, e.key, e.args)
        else:
            print("no error")
        try:
            [1][5]
        except IndexError:
            print("index")
        try:
            try:
                1 / 0
            except ZeroDivisionError:
                raise
        except Exception as e:
            print("reraised", e)
        assert len(log) == 1, "лог"
        print(log)
    """)
    assert r.stdout.splitlines() == ["NotFound нет ключа x x ('нет ключа x',)", "index",
                                     "reraised division by zero", "['finally']"]
    kinds = [e.kind for e in r.events]
    assert "exception" in kinds and "except" in kinds


def test_uncaught_error_has_traceback() -> None:
    r = run("""
        def inner(x):
            return x["missing"]

        def outer():
            return inner({})

        outer()
    """)
    assert r.status == "error"
    assert r.error is not None
    assert r.error.type == "KeyError"
    assert r.error.line == 3
    assert [t.func for t in r.error.traceback] == ["<module>", "outer", "inner"]


def test_multimodule_import_and_packages() -> None:
    files = {
        "utils.py": "PI2 = 6.28\ndef double(x):\n    return x * 2\n",
        "geo/__init__.py": "from .shapes import Circle\n",
        "geo/shapes.py": "import math\nclass Circle:\n    def __init__(self, r):\n        self.r = r\n"
                         "    def area(self):\n        return round(math.pi * self.r ** 2, 2)\n",
    }
    r = ok("""
        import utils
        from utils import double as dbl
        from geo import Circle
        import geo.shapes
        print(utils.double(4), dbl(5), utils.PI2, Circle(1).area(), geo.shapes.Circle(2).area())
    """, files=files)
    assert r.stdout == "8 10 6.28 3.14 12.57\n"
    files_in_events = {e.file for e in r.events}
    assert {"main.py", "utils.py", "geo/shapes.py"} <= files_in_events
    callees = {b for _a, b, _n in r.calls}
    assert {"utils.double", "geo.shapes.Circle.area", "geo.shapes.Circle"} <= callees


def test_functions_args_closures_globals() -> None:
    r = ok("""
        counter = 0
        def bump(n=1):
            global counter
            counter += n

        def make_adder(k):
            def add(x):
                return x + k
            return add

        def f(a, b=2, *args, c, d=4, **kw):
            return (a, b, args, c, d, sorted(kw.items()))

        def acc():
            total = 0
            def step(v):
                nonlocal total
                total += v
                return total
            return step

        bump(); bump(5)
        s = acc(); s(2)
        print(counter, make_adder(10)(5), f(1, 3, 5, 6, c=7, z=1), s(3))
        print(list(map(lambda x: x * x, [1, 2, 3])), list(filter(lambda x: x % 2, range(6))))
        print(max(["aa", "b", "cccc"], key=len), sorted({"b": 2, "a": 1}.items(), key=lambda kv: -kv[1]))
    """)
    assert r.stdout.splitlines() == [
        "6 15 (1, 3, (5, 6), 7, 4, [('z', 1)]) 5",
        "[1, 4, 9] [1, 3, 5]",
        "cccc [('b', 2), ('a', 1)]",
    ]


def test_collections_slices_comprehensions_fstrings() -> None:
    r = ok("""
        data = [5, 3, 8, 1]
        sq = {x: x * x for x in data if x > 2}
        evens = {x for x in range(10) if x % 2 == 0}
        gen_total = sum(x for x in data)
        a, *rest = data
        data[1:3] = [0, 0, 0]
        del data[0]
        word = "Привет, мир"
        print(sq, sorted(evens), gen_total, a, rest, data)
        print(word[::-1], word[:6].upper(), ",".join(["a", "b"]), word.split(", "))
        print(f"{3.14159:.2f}|{42:>5}|{'x'!r}|{7:03d}", 1 < 2 < 3, 3 if None is None else 4)
        while (n := len(data)) > 2:
            data.pop()
        else:
            print("done", n)
        for i, ch in enumerate("ab"):
            if ch == "b":
                break
        else:
            print("not reached")
        print(i, divmod(17, 5), pow(2, 10), abs(-3), round(2.567, 1), chr(65), ord("A"))
    """)
    lines = r.stdout.splitlines()
    assert lines[0] == "{5: 25, 3: 9, 8: 64} [0, 2, 4, 6, 8] 17 5 [3, 8, 1] [0, 0, 0, 1]"
    assert lines[1] == "рим ,тевирП ПРИВЕТ a,b ['Привет', 'мир']"
    assert lines[2] == "3.14|   42|'x'|007 True 3"
    assert lines[3] == "done 2"
    assert lines[4] == "1 (3, 2) 1024 3 2.6 A 65"


def test_stdlib_modules_and_deterministic_random() -> None:
    src = """
        import math, random, statistics, string
        from math import sqrt
        print(sqrt(16), math.factorial(5), statistics.mean([1, 2, 3]), string.digits[:3])
        print([random.randint(1, 100) for _ in range(5)], random.choice("abc"))
    """
    r1 = ok(src)
    r2 = ok(src)
    assert r1.stdout == r2.stdout
    assert r1.stdout.startswith("4.0 120 2 012\n")


def test_input_from_stdin() -> None:
    r = ok("""
        name = input("Имя: ")
        age = int(input())
        print(f"{name}: {age + 1}")
        try:
            input()
        except EOFError:
            print("eof")
    """, stdin=["Аня", "9"])
    assert r.stdout == "Имя: Аня: 10\neof\n"


# ------------------------------------------------------------------ события и переменные


def test_events_and_vars() -> None:
    r = ok("""
        def square(v):
            result = v * v
            return result

        total = 0
        for i in range(3):
            total += square(i)
        if total > 3:
            print("big", total)
    """)
    kinds = [e.kind for e in r.events]
    assert kinds[0] == "start" and kinds[-1] == "end"
    for k in ("line", "call", "return", "assign", "branch", "loop", "stdout"):
        assert k in kinds, k
    assert [e.seq for e in r.events] == list(range(len(r.events)))
    call = next(e for e in r.events if e.kind == "call")
    assert call.func == "square" and call.stack == ["<module>", "square"] and call.vars == {"v": "0"}
    ret = [e for e in r.events if e.kind == "return"][-1]
    assert ret.vars["result"] == "4"
    out = next(e for e in r.events if e.kind == "stdout")
    assert out.text == "big 5\n"
    assert r.final_vars == {"total": "5", "i": "2"}
    assert all(e.t_ms >= 0 for e in r.events)
    assert "square" not in r.final_vars  # функции в переменные не попадают


def test_vars_repr_limits() -> None:
    names = "\n".join(f"v{i} = {i}" for i in range(80))
    r = ok(names + "\nbig = list(range(1000))\n")
    assert len(r.final_vars) == 50
    assert len(safe_repr(list(range(1000)))) <= 200
    assert safe_repr("x" * 1000).endswith("…")


def test_reproducible_events() -> None:
    src = """
        import random
        items = {"b", "a", "c"}
        def pick(xs):
            return random.choice(sorted(xs))
        res = [pick(items) for _ in range(5)]
        print(res)
    """

    def strip(r: RunResult) -> list[dict[str, Any]]:
        return [e.model_dump(exclude={"t_ms"}) for e in r.events]

    r1, r2 = ok(src), ok(src)
    assert strip(r1) == strip(r2)
    assert r1.calls == r2.calls and r1.final_vars == r2.final_vars


def test_long_trace_sampling_and_truncation() -> None:
    r = ok("""
        def f(x):
            return x + 1
        s = 0
        for i in range(3000):
            s = f(s)
        print(s)
    """, limits=Limits(max_events=50_000))
    assert r.events_truncated
    assert r.stdout == "3000\n"
    calls = [e for e in r.events if e.kind == "call"]
    assert len(calls) == 3000  # вызовы записываются всегда
    small = ok("x = 0\nfor i in range(5000):\n    x += i\n")
    assert small.events_truncated and len(small.events) <= 5000


# ------------------------------------------------------------------ лимиты


def test_infinite_loop_limit() -> None:
    r = run("while True:\n    pass\n")
    assert r.status in ("limit", "timeout")
    assert r.error is not None and "бесконечный цикл" in r.error.message


def test_timeout() -> None:
    r = run("while True:\n    x = 1\n", limits=Limits(timeout_s=0.3, max_steps=20_000_000))
    assert r.status == "timeout"
    assert r.duration_ms < 3000


def test_huge_list_rejected_before_allocation() -> None:
    r = run("x = [0] * (10 ** 9)\n")
    assert r.status == "limit"
    assert r.steps < 10
    r2 = run("x = [i for i in range(10 ** 6)]\n")
    assert r2.status == "limit"


def test_huge_int_power() -> None:
    r = run("x = 10 ** 10 ** 10\n")
    assert r.status == "limit"
    assert r.error is not None and "целое" in r.error.message
    assert run("x = pow(2, 10 ** 8)\n").status == "limit"
    assert run("x = 2 ** 1000\nprint(len(str(x)))\n").stdout == "302\n"


def test_deep_recursion() -> None:
    r = run("def f(n):\n    return f(n + 1)\nf(0)\n")
    assert r.status == "limit"
    assert r.error is not None and "глубина" in r.error.message
    assert len(r.error.traceback) >= 60


def test_output_limit() -> None:
    r = run("while True:\n    print('x' * 100)\n", limits=Limits(max_output_chars=1000))
    assert r.status == "limit"
    assert len(r.stdout) == 1000


def test_limit_not_catchable_by_user_try() -> None:
    r = run("""
        try:
            while True:
                pass
        except Exception:
            print("caught")
        except BaseException:
            print("caught base")
    """)
    assert r.status in ("limit", "timeout")
    assert "caught" not in r.stdout


def test_native_consumers_are_counted() -> None:
    r = run("print(sum(range(10 ** 12)))\n")
    assert r.status in ("limit", "timeout")
    r2 = run("s = 'a' * 1000\ns = s.replace('a', s)\ns = s.replace('a', s)\n")
    assert r2.status == "limit"
    assert run("print(f'{1:>100000000}')\n").status == "limit"


# ------------------------------------------------------------------ неподдерживаемое и синтаксис


@pytest.mark.parametrize("src,construct", [
    ("f = open('x.txt')\n", "forbidden_builtin"),
    ("x = (1).__class__\n", "dunder_attribute"),
    ("import os\n", "import"),
    ("with x:\n    pass\n", "with"),
    ("print(eval('1+1'))\n", "forbidden_builtin"),
    ("def g():\n    yield 1\n", "yield"),
    ("async def g():\n    pass\n", "async"),
    ("@dec\ndef g():\n    pass\n", "decorator"),
    ("class A(metaclass=M):\n    pass\n", "metaclass"),
    ("match x:\n    case 1:\n        pass\n", "match"),
    ("x = __builtins__\n", "dunder_name"),
    ("getattr(1, 'real')\n", "forbidden_builtin"),
])
def test_unsupported_constructs(src: str, construct: str) -> None:
    r = run("print('не должно исполниться')\n" + src)
    assert r.status == "unsupported"
    assert r.stdout == "" and r.events == []
    item = next(u for u in r.unsupported if u.construct == construct)
    assert item.file == "main.py" and item.line >= 2 and item.message


def test_unsupported_in_imported_module() -> None:
    r = run("import helper\n", files={"helper.py": "import socket\n"})
    assert r.status == "unsupported"
    assert r.unsupported[0].file == "helper.py"


def test_syntax_error() -> None:
    r = run("x = 1\ndef broken(:\n    pass\n")
    assert r.status == "syntax_error"
    assert r.error is not None and r.error.type == "SyntaxError" and r.error.line == 2
    assert r.error.file == "main.py"


def test_runtime_sandbox_restrictions() -> None:
    r = run("x = [1, 2]\nx.__len__\n")
    assert r.status == "unsupported"
    r2 = run("s = 'abc'\nprint(s.format)\n")
    assert r2.status == "error" and r2.error is not None and r2.error.type == "AttributeError"
    r3 = run("print(id(1))\n")
    assert r3.status == "error" and r3.error is not None and "не поддерживается" in r3.error.message


def test_cancel_callback() -> None:
    r = run("while True:\n    pass\n", should_cancel=lambda: True, limits=Limits(max_steps=10_000_000))
    assert r.status == "cancelled"


def test_entry_not_found() -> None:
    r = run_program({"a.py": "x = 1\n"}, "main.py")
    assert r.status == "error" and r.error is not None and r.error.type == "FileNotFoundError"
