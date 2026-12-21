"""Контрольные проекты для замеров производительности (OPE-005, docs/QA/PERFORMANCE.md).

* ``small`` — шаблон продукта ``calc_engine`` (как есть, из ``blockcode.storage.templates``);
* ``medium`` — ≈ 50 файлов / ≈ 5 тыс. строк;
* ``large`` — ≈ 500 файлов / ≈ 50 тыс. строк.

Средний и большой проекты генерируются детерминированно (``random.Random(seed)``): при одном seed тексты
совпадают побайтно (проверяет ``tests/test_research_perf.py``). Сгенерированные данные в репозиторий не
коммитятся — только этот генератор.

Модуль проекта содержит то, что встречается в учебном коде целевой аудитории: импорты соседних модулей пакета
и модулей других пакетов, константы, классы с наследованием и методами (``self.m()``), создание экземпляров
и вызовы их методов (``obj = Класс(...)``; ``obj.m()``), функции с циклами, ветвлениями, словарями,
списками и f-строками. Код синтаксически корректен (проверяется ``ast.parse``); исполнять его не требуется.
"""

from __future__ import annotations

import random
from typing import Any

DEFAULT_SEED = 20261211
MODULES_PER_PACKAGE = 10

SIZES: dict[str, int] = {"medium": 50, "large": 500}


def _module(rng: random.Random, i: int, n_files: int) -> tuple[str, str, list[str]]:
    """Текст модулей ``pkgK/modI.py``. Возвращает (путь, текст, публичные функции)."""
    pkg = f"pkg{i // MODULES_PER_PACKAGE:02d}"
    path = f"{pkg}/mod{i:03d}.py"
    deps = sorted({j for j in (i - 1, i - rng.randint(2, 12), rng.randrange(i)) if 0 <= j < i}) if i else []
    lines: list[str] = [f'"""Модуль {i}: синтетический учебный код (seed-генератор perf_projects)."""', ""]
    lines.append("import math")
    for j in deps:
        lines.append(f"from pkg{j // MODULES_PER_PACKAGE:02d}.mod{j:03d} import Record{j}, compute{j}_0")
    lines += ["", f"LIMIT = {rng.randint(3, 40)}", f"FACTOR = {rng.randint(2, 9)}",
              f"NAMES = {[f'n{rng.randint(0, 99)}' for _ in range(4)]!r}", "", ""]
    # базовый класс и наследник
    lines += [f"class Record{i}:", f'    """Запись модуля {i}."""', "",
              "    def __init__(self, value, label=\"\"):", "        self.value = value", "        self.label = label",
              "        self.history = []", "",
              "    def scaled(self, k):", "        self.history.append(k)", "        return self.value * k + self.offset()", "",
              "    def offset(self):", "        return LIMIT % FACTOR", "",
              "    def describe(self):", "        return f\"{self.label}: {self.scaled(FACTOR)}\"", "", ""]
    lines += [f"class Special{i}(Record{i}):", "    def offset(self):",
              "        return super().offset() + len(self.history)", "",
              "    def summary(self):", "        parts = []", "        for step in self.history:",
              "            if step % 2 == 0:", "                parts.append(str(step))", "            else:",
              "                parts.append('-')", "        return ','.join(parts)", "", ""]
    funcs: list[str] = []
    n_funcs = rng.randint(2, 3)
    for f in range(n_funcs):
        name = f"compute{i}_{f}"
        funcs.append(name)
        body = [f"def {name}(x):", f'    """Функция {f} модуля {i}."""', "    total = 0", "    seen = {}",
                "    for k in range(x % LIMIT + 1):", "        if k % FACTOR == 0:", "            total += k",
                "        elif k % 3 == 1:", "            total -= int(math.sqrt(k))", "        else:",
                "            seen[k] = seen.get(k, 0) + 1"]
        if f > 0:
            body.append(f"    total += compute{i}_{f - 1}(x - 1)")
        if deps and rng.random() < 0.8:
            j = rng.choice(deps)
            body += [f"    other = Record{j}(total, label=NAMES[0])", "    total += other.scaled(2)",
                     f"    total += compute{j}_0(x // 2)"]
        if rng.random() < 0.5:
            body += [f"    item = Special{i}(total)", "    item.scaled(3)", "    label = item.summary()",
                     "    total += len(label)"]
        body += ["    while total > 10_000:", "        total //= 2",
                 f"    return Record{i}(total, label=\"r{i}\").describe()", "", ""]
        lines += body
    # точка входа модуля
    lines += [f"def run{i}(values):", "    results = []", "    for v in values:",
              f"        results.append(compute{i}_{n_funcs - 1}(v))", "    return results", ""]
    return path, "\n".join(lines) + "\n", funcs


def generated_project(n_files: int, seed: int = DEFAULT_SEED) -> dict[str, str]:
    """Детерминированный проект из ``n_files`` модулей + ``__init__.py`` пакетов + ``main.py``."""
    rng = random.Random(seed * 1000 + n_files)
    files: dict[str, str] = {}
    for i in range(n_files):
        if i % MODULES_PER_PACKAGE == 0:
            pkg = f"pkg{i // MODULES_PER_PACKAGE:02d}"
            files[f"{pkg}/__init__.py"] = f'"""Пакет {pkg}."""\n'
        path, text, _ = _module(rng, i, n_files)
        files[path] = text
    last = n_files - 1
    files["main.py"] = (f'"""Точка входа сгенерированного проекта ({n_files} модулей)."""\n\n'
                        f"from pkg{last // MODULES_PER_PACKAGE:02d}.mod{last:03d} import run{last}\n\n"
                        f"print(run{last}([1, 2, 3]))\n")
    return files


def small_project() -> dict[str, str]:
    from blockcode.storage.templates import TEMPLATES

    tpl: Any = TEMPLATES["calc_engine"]
    files = tpl["files"] if isinstance(tpl, dict) else tpl.files
    return dict(files)


def control_projects(seed: int = DEFAULT_SEED) -> dict[str, dict[str, str]]:
    """Три контрольных проекта: small (calc_engine), medium, large."""
    out = {"small": small_project()}
    for name, n in SIZES.items():
        out[name] = generated_project(n, seed)
    return out


def describe(files: dict[str, str]) -> dict[str, Any]:
    py = {p: c for p, c in files.items() if p.endswith(".py")}
    return {"files": len(files), "py_files": len(py), "lines": sum(c.count("\n") for c in files.values()),
            "bytes": sum(len(c.encode("utf-8")) for c in files.values()),
            "largest_file": max(files, key=lambda p: len(files[p])) if files else None}


if __name__ == "__main__":
    import json

    for k, v in control_projects().items():
        print(k, json.dumps(describe(v), ensure_ascii=False))
