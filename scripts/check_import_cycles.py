#!/usr/bin/env python3
"""Поиск циклических импортов в пакете backend/blockcode.

Учитываются импорты уровня модуля (они выполняются при загрузке и могут привести к частично
инициализированному модулю). Импорты внутри функций — намеренный способ разорвать зависимость —
считаются отдельно и выводятся только с флагом --all.

Использование:  python scripts/check_import_cycles.py [--all]
Код возврата 1, если найден цикл среди импортов уровня модуля.
"""

from __future__ import annotations

import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "backend"
PKG = "blockcode"


def module_name(path: Path) -> str:
    parts = list(path.relative_to(ROOT).with_suffix("").parts)
    if parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts)


def resolve(current: str, is_pkg: bool, node: ast.ImportFrom) -> str:
    if node.level == 0:
        return node.module or ""
    base = current.split(".")
    if not is_pkg:
        base = base[:-1]
    base = base[: len(base) - (node.level - 1)]
    return ".".join(base + ([node.module] if node.module else []))


def build_graph(include_local: bool) -> dict[str, set[str]]:
    modules = {module_name(p): p for p in (ROOT / PKG).rglob("*.py")}
    graph: dict[str, set[str]] = {m: set() for m in modules}
    for mod, path in modules.items():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        is_pkg = path.name == "__init__.py"
        nodes = ast.walk(tree) if include_local else iter(tree.body)
        for node in nodes:
            targets: list[str] = []
            if isinstance(node, ast.Import):
                targets = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                base = resolve(mod, is_pkg, node)
                # `from pkg import submodule` зависит от подмодуля; `from pkg import name` — от pkg.
                targets = [f"{base}.{a.name}" if f"{base}.{a.name}" in modules else base for a in node.names]
            elif not include_local and isinstance(node, ast.If | ast.Try):
                # импорты под if TYPE_CHECKING / try на уровне модуля
                continue
            for t in targets:
                while t and t not in modules:
                    t = t.rpartition(".")[0]
                if t and t != mod and t.startswith(PKG):
                    graph[mod].add(t)
    return graph


def cycles(graph: dict[str, set[str]]) -> list[list[str]]:
    """Сильно связные компоненты (Тарьян) размером больше 1."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    stack: list[str] = []
    on: set[str] = set()
    out: list[list[str]] = []
    counter = 0

    def visit(v: str) -> None:
        nonlocal counter
        index[v] = low[v] = counter
        counter += 1
        stack.append(v)
        on.add(v)
        for w in sorted(graph[v]):
            if w not in index:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = []
            while True:
                w = stack.pop()
                on.discard(w)
                comp.append(w)
                if w == v:
                    break
            if len(comp) > 1:
                out.append(sorted(comp))

    sys.setrecursionlimit(10000)
    for v in sorted(graph):
        if v not in index:
            visit(v)
    return out


def main(argv: list[str]) -> int:
    top = cycles(build_graph(include_local=False))
    print(f"Циклы импортов уровня модуля: {len(top)}")
    for c in top:
        print("  " + " ↔ ".join(c))
    if "--all" in argv:
        allc = cycles(build_graph(include_local=True))
        print(f"С учётом импортов внутри функций: {len(allc)}")
        for c in allc:
            print("  " + " ↔ ".join(c))
    return 1 if top else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
