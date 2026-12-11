"""Разрешение вызовов методов экземпляра и super() в анализаторе (OPE-005, эксперимент 3).

Ребро CALLS к методу появляется только там, где класс получателя однозначен без исполнения кода,
и помечается confidence=inferred. Неоднозначные случаи остаются неразрешёнными (ложных рёбер нет).
"""

from __future__ import annotations

from blockcode.core.analyzer import analyze_project


def _calls(files: dict[str, str]) -> dict[tuple[str, str], dict[str, object]]:
    res = analyze_project(files, "t")
    nodes = {n.id: n for n in res.graph.nodes}
    return {(nodes[e.source].qualname or "", nodes[e.target].qualname or ""):
            {"confidence": e.confidence.value, **e.attrs}
            for e in res.graph.edges if e.kind.value == "CALLS"}


MODELS = '''
class Base:
    def __init__(self, v):
        self.v = v

    def describe(self):
        return str(self.v)


class Repo(Base):
    def __init__(self, v):
        super().__init__(v)

    def get(self, k):
        return self.describe() + k
'''


def test_local_instance_and_inherited_method() -> None:
    calls = _calls({"models.py": MODELS, "main.py": (
        "from models import Repo\n\n"
        "def run():\n    r = Repo(1)\n    r.get('a')\n    return r.describe()\n")})
    assert calls[("main.run", "models.Repo.get")]["confidence"] == "inferred"
    assert calls[("main.run", "models.Repo.get")]["receiver"] == "instance"
    assert ("main.run", "models.Base.describe") in calls  # унаследованный метод
    assert calls[("main.run", "models.Repo")]["confidence"] == "confirmed"  # создание экземпляра


def test_module_level_instance_used_in_function_and_chained_call() -> None:
    calls = _calls({"models.py": MODELS, "main.py": (
        "from models import Repo\n\nrepo = Repo(0)\n\n"
        "def handler(k):\n    return repo.get(k)\n\n"
        "def once():\n    return Repo(2).describe()\n")})
    assert ("main.handler", "models.Repo.get") in calls
    assert ("main.once", "models.Base.describe") in calls


def test_super_call_resolves_to_base() -> None:
    calls = _calls({"models.py": MODELS})
    edge = calls[("models.Repo.__init__", "models.Base.__init__")]
    assert edge["receiver"] == "super" and edge["confidence"] == "inferred"


def test_ambiguous_receivers_are_not_resolved() -> None:
    code = (
        "from models import Repo, Base\n\nshared = Repo(0)\n\n"
        "def rebinds(flag):\n    x = Repo(1)\n    if flag:\n        x = Base(2)\n    return x.describe()\n\n"
        "def param(x):\n    x = Repo(1)\n    return x.get('k')\n\n"
        "def loop(items):\n    for y in items:\n        pass\n    y = Repo(1)\n    return y.get('k')\n\n"
        "def shadow():\n    shared = 5\n    return shared.get('k')\n\n"
        "def rebind_global():\n    global shared\n    shared = None\n"
    )
    calls = _calls({"models.py": MODELS, "main.py": code})
    targets = {t for (src, t) in calls if src.startswith("main.")}
    assert "models.Base.describe" not in targets
    assert "models.Repo.get" not in targets  # параметр, цикл, затенение, global — тип не выводится
