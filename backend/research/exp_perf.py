"""Эксперимент 7: производительность анализа и исполнения.

Части (каждое измерение — прогрев + ``REPEATS`` повторений; медиана и IQR, мс):

* ``analyzer`` — масштабирование ``analyze_project`` на синтетических проектах 10/50/100/500 файлов
  (детерминированный генератор ``synthetic_project``) и на реальных кодовых базах (сам backend, пакеты
  стандартной библиотеки Python);
* ``blocks`` — время ``python_to_blocks`` и ``blocks_to_python`` на тех же реальных файлах;
* ``interpreter`` — накладные расходы ограниченного интерпретатора относительно CPython на одинаковых
  программах; отдельно — с почти отключённой записью событий (``max_events=10``), чтобы оценить долю трассировки;
* ``sandbox`` — время запуска песочницы ``run_isolated`` (новый процесс ``spawn``) на пустой программе.

Режим ``--part analyzer --tag baseline`` запускается из ``run_all.py`` в отдельном процессе против исходного
кода анализатора на коммите ``BASELINE_COMMIT`` (до исправления дефекта D3).
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import time
from pathlib import Path
from typing import Any

from .common import BACKEND, environment, save_json, summarize, time_repeated

REPEATS = 5
SYNTHETIC_SIZES = (10, 50, 100, 500)
STDLIB_PACKAGES = ("json", "email", "asyncio", "http", "unittest", "logging")


# ============================================================================ данные

def synthetic_project(n_files: int) -> dict[str, str]:
    """Детерминированный проект: пакеты по 25 модулей; в модуле — импорт двух предыдущих модулей, переменная,
    класс с четырьмя методами (вызовы через self), пять функций с вызовами импортированных функций."""
    files: dict[str, str] = {}
    for i in range(n_files):
        pkg = f"pkg{i // 25}"
        if i % 25 == 0:
            files[f"{pkg}/__init__.py"] = f'"""Пакет {pkg}."""\n'
        lines = [f'"""Синтетический модуль {i}."""', "", "import math"]
        deps = [j for j in (i - 1, i - 7) if j >= 0]
        for j in deps:
            lines.append(f"from pkg{j // 25}.mod{j} import func{j}_0, Model{j}")
        lines += ["", f"LIMIT_{i} = {i % 13 + 1}", "", "", f"class Model{i}:",
                  "    def __init__(self, value):", "        self.value = value", "",
                  "    def scaled(self, k):", "        return self.value * k + self.offset()", "",
                  "    def offset(self):", f"        return LIMIT_{i}", "",
                  "    def describe(self):", "        return str(self.scaled(2))", ""]
        for f in range(5):
            lines += ["", f"def func{i}_{f}(x):", "    total = 0", "    for k in range(x):",
                      "        if k % 2 == 0:", "            total += k", "        else:",
                      "            total -= int(math.sqrt(k))"]
            if f > 0:
                lines.append(f"    total += func{i}_{f - 1}(x - 1)")
            for j in deps:
                lines.append(f"    total += func{j}_0(x) + Model{j}(x).scaled(2)")
            lines += [f"    return Model{i}(total).describe()", ""]
        files[f"{pkg}/mod{i}.py"] = "\n".join(lines) + "\n"
    return files


def backend_files() -> dict[str, str]:
    root = BACKEND / "blockcode"
    return {p.relative_to(BACKEND).as_posix(): p.read_text(encoding="utf-8") for p in sorted(root.rglob("*.py"))}


def stdlib_files(packages: tuple[str, ...]) -> dict[str, str]:
    import json as _json

    lib = Path(_json.__file__).resolve().parent.parent
    out: dict[str, str] = {}
    for pkg in packages:
        for p in sorted((lib / pkg).rglob("*.py")):
            if "test" in p.relative_to(lib).parts[1:-1]:
                continue
            out[p.relative_to(lib).as_posix()] = p.read_text(encoding="utf-8", errors="replace")
    return out


def real_codebases() -> dict[str, dict[str, str]]:
    bases = {"backend/blockcode": backend_files()}
    for pkg in ("json", "email", "asyncio"):
        bases[f"stdlib/{pkg}"] = stdlib_files((pkg,))
    bases["stdlib/" + "+".join(STDLIB_PACKAGES)] = stdlib_files(STDLIB_PACKAGES)
    return bases


def _lines(files: dict[str, str]) -> int:
    return sum(c.count("\n") + 1 for c in files.values())


# ============================================================================ анализатор

def part_analyzer(repeats: int = REPEATS) -> dict[str, Any]:
    from blockcode.core.analyzer import analyze_project

    rows = []
    for n in SYNTHETIC_SIZES:
        files = synthetic_project(n)
        stats, res = time_repeated(lambda f=files: analyze_project(f, "perf"), repeats)
        rows.append({"set": f"synthetic/{n}", "files": len(files), "lines": _lines(files),
                     "nodes": len(res.graph.nodes), "edges": len(res.graph.edges), "time_ms": stats})
    for name, files in real_codebases().items():
        stats, res = time_repeated(lambda f=files: analyze_project(f, "perf"), repeats)
        rows.append({"set": name, "files": len(files), "lines": _lines(files), "nodes": len(res.graph.nodes),
                     "edges": len(res.graph.edges), "diagnostics": len(res.diagnostics), "time_ms": stats})
    for r in rows:
        r["lines_per_s"] = round(r["lines"] / (r["time_ms"]["median"] / 1000)) if r["time_ms"]["median"] else None
    import blockcode

    return {"analyzer_module": str(Path(blockcode.__file__).parent), "repeats": repeats, "rows": rows}


# ============================================================================ блоки

def part_blocks(repeats: int = REPEATS) -> dict[str, Any]:
    from blockcode.blocks import blocks_to_python, python_to_blocks

    rows = []
    sets = {"backend/blockcode": backend_files(), "stdlib/json+email+asyncio": stdlib_files(("json", "email", "asyncio"))}
    for name, files in sets.items():
        workspaces = {p: python_to_blocks(c, p, "perf").workspace for p, c in files.items()}

        def imp(f: dict[str, str] = files) -> None:
            for p, c in f.items():
                python_to_blocks(c, p, "perf")

        def gen(w: dict[str, Any] = workspaces) -> None:
            for ws in w.values():
                blocks_to_python(ws)

        s_imp, _ = time_repeated(imp, repeats)
        s_gen, _ = time_repeated(gen, repeats)
        # доля времени импорта, уходящая на анализ UPG (upg_id): тот же импорт с готовым графом
        per_file = []
        for p, c in sorted(files.items(), key=lambda kv: -len(kv[1]))[:3]:
            st, _ = time_repeated(lambda c=c, p=p: python_to_blocks(c, p, "perf"), repeats)
            per_file.append({"file": p, "lines": c.count("\n") + 1, "py2blocks_ms": st})
        rows.append({"set": name, "files": len(files), "lines": _lines(files), "py2blocks_total_ms": s_imp,
                     "blocks2py_total_ms": s_gen,
                     "py2blocks_lines_per_s": round(_lines(files) / (s_imp["median"] / 1000)),
                     "largest_files": per_file})
    return {"repeats": repeats, "rows": rows}


# ============================================================================ интерпретатор

BENCHMARKS: dict[str, str] = {
    "fib_recursive": "def fib(n):\n    return n if n < 2 else fib(n - 1) + fib(n - 2)\n\nprint(fib(18))\n",
    "sieve_20000": ("n = 20000\nflags = [True] * (n + 1)\np = 2\nwhile p * p <= n:\n    if flags[p]:\n"
                    "        for m in range(p * p, n + 1, p):\n            flags[m] = False\n    p += 1\n"
                    "print(sum(1 for i in range(2, n + 1) if flags[i]))\n"),
    "bubble_sort_200": ("data = [(i * 7919) % 200 for i in range(200)]\nfor i in range(len(data)):\n"
                        "    for j in range(len(data) - i - 1):\n        if data[j] > data[j + 1]:\n"
                        "            data[j], data[j + 1] = data[j + 1], data[j]\nprint(data[:5], data[-5:])\n"),
    "string_build": ("parts = []\nfor i in range(5000):\n    parts.append(str(i % 10))\ns = ''.join(parts)\n"
                     "count = 0\nfor ch in s:\n    if ch == '7':\n        count += 1\nprint(len(s), count)\n"),
    "oop_methods": ("class Acc:\n    def __init__(self):\n        self.total = 0\n\n    def add(self, x):\n"
                    "        self.total += x\n        return self\n\n\nacc = Acc()\nfor i in range(10000):\n"
                    "    acc.add(i)\nprint(acc.total)\n"),
    "dict_counting": ("counts = {}\nfor i in range(20000):\n    key = i % 97\n    counts[key] = counts.get(key, 0) + 1\n"
                      "print(len(counts), counts[0])\n"),
}


def _cpython_once(code_obj: Any) -> str:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        exec(code_obj, {"__name__": "__main__"})  # noqa: S102 — эталон CPython в измерительном стенде
    return buf.getvalue()


def part_interpreter(repeats: int = REPEATS) -> dict[str, Any]:
    from blockcode.core.interpreter import Limits, run_program

    from .common import own_programs

    full = Limits(timeout_s=120, max_steps=20_000_000, max_events=5000)
    minimal = Limits(timeout_s=120, max_steps=20_000_000, max_events=10)
    progs = dict(BENCHMARKS)
    for p in own_programs():
        progs[p.id] = p.files["main.py"]
    rows = []
    for name, code in progs.items():
        code_obj = compile(code, "<bench>", "exec")
        s_cpy, out_cpy = time_repeated(lambda c=code_obj: _cpython_once(c), repeats)
        s_cpy_src, _ = time_repeated(lambda c=code: _cpython_once(compile(c, "<bench>", "exec")), repeats)
        s_int, res = time_repeated(lambda c=code: run_program({"main.py": c}, "main.py", limits=full), repeats)
        s_min, res_min = time_repeated(lambda c=code: run_program({"main.py": c}, "main.py", limits=minimal), repeats)
        rows.append({
            "program": name, "kind": "benchmark" if name in BENCHMARKS else "control",
            "status": res.status, "same_stdout_as_cpython": res.stdout == out_cpy, "steps": res.steps,
            "events": len(res.events), "cpython_ms": s_cpy, "cpython_with_compile_ms": s_cpy_src,
            "interpreter_ms": s_int, "interpreter_min_events_ms": s_min,
            "slowdown_median": round(s_int["median"] / s_cpy["median"], 1) if s_cpy["median"] else None,
            "slowdown_vs_compile_exec": round(s_int["median"] / s_cpy_src["median"], 1) if s_cpy_src["median"] else None,
            "slowdown_min_events": round(s_min["median"] / s_cpy["median"], 1) if s_cpy["median"] else None,
            "tracing_share": round(1 - s_min["median"] / s_int["median"], 3) if s_int["median"] else None,
        })
    return {"repeats": repeats, "rows": rows}


# ============================================================================ песочница

def part_sandbox(repeats: int = 10) -> dict[str, Any]:
    from blockcode.core.interpreter import run_program
    from blockcode.core.sandbox import run_isolated

    files = {"main.py": "pass\n"}
    first_event: list[float] = []
    totals: list[float] = []
    statuses = set()
    run_isolated(files, "main.py")  # прогрев
    for _ in range(repeats):
        t0 = time.perf_counter()
        got: list[float] = []

        def on_event(ev: dict[str, Any], got: list[float] = got, t0: float = t0) -> None:
            if not got:
                got.append((time.perf_counter() - t0) * 1000)

        r = run_isolated(files, "main.py", on_event=on_event)
        totals.append((time.perf_counter() - t0) * 1000)
        first_event.append(got[0] if got else float("nan"))
        statuses.add(r.status)
    s_inproc, _ = time_repeated(lambda: run_program(files, "main.py"), repeats)
    return {"repeats": repeats, "statuses": sorted(statuses), "run_isolated_total_ms": summarize(totals),
            "time_to_first_event_ms": summarize(first_event), "run_program_in_process_ms": s_inproc,
            "start_method": "spawn"}


PARTS = {"analyzer": part_analyzer, "blocks": part_blocks, "interpreter": part_interpreter, "sandbox": part_sandbox}


def run(parts: tuple[str, ...] = tuple(PARTS), tag: str = "") -> dict[str, Any]:
    data: dict[str, Any] = {"experiment": "7. Производительность", "tag": tag or "current",
                            "environment": environment()}
    for p in parts:
        t0 = time.perf_counter()
        data[p] = PARTS[p]()
        data[p]["wall_s"] = round(time.perf_counter() - t0, 1)
    suffix = f"_{tag}" if tag else ""
    name = f"exp7_performance{suffix}.json" if set(parts) == set(PARTS) else \
        f"exp7_performance_{'_'.join(parts)}{suffix}.json"
    save_json(name, data)
    return data


if __name__ == "__main__":
    args = sys.argv[1:]
    tag = args[args.index("--tag") + 1] if "--tag" in args else ""
    parts = tuple(args[args.index("--part") + 1].split(",")) if "--part" in args else tuple(PARTS)
    out = run(parts, tag)
    print(json.dumps({k: v for k, v in out.items() if k != "environment"}, ensure_ascii=False, indent=1)[:4000])
