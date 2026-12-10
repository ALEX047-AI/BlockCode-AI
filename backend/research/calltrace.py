"""Динамический эталон вызовов: исполнение проекта в CPython с ``sys.setprofile``.

Запуск (отдельным процессом, из каталога проекта)::

    python -E -s research/calltrace.py <каталог проекта> <точка входа>

Печатает JSON ``{"edges": [[caller, callee], ...], "stdout": "...", "error": тип исключения | null}``. Учитываются только функции из файлов
проекта. Имена приводятся к квалифицированным именам анализатора (``модуль.Класс.метод``):

* вызывающий на уровне модуля — имя модуля; кадры ``<lambda>``/``<genexpr>``/вложенных функций относятся
  к объемлющей функции верхнего уровня (как в анализаторе);
* вызов вложенной функции или lambda не записывается (у таких функций нет узлов UPG);
* вызов ``X.__init__`` считается созданием экземпляра (ребро к классу ``X``), кроме вызова из ``__init__``
  объекта, который сам является экземпляром ``X`` (это ``super().__init__``);
* создание экземпляра класса без собственного ``__init__`` в CPython не порождает кадра и не наблюдается;
* исполнение тела класса (``class X: ...``) вызовом не считается;
* код из ``eval``/``exec`` (имя файла ``<string>``) не относится к проекту: вызывающим считается ближайший
  кадр проекта.

Скрипт — часть измерительного стенда исследования, а не продукта.
"""

from __future__ import annotations

import io
import json
import os
import runpy
import sys


def module_name(rel: str) -> str:
    p = rel[:-3] if rel.endswith(".py") else rel
    parts = [x for x in p.replace("\\", "/").split("/") if x]
    if parts and parts[-1] == "__init__":
        parts = parts[:-1]
    return ".".join(parts) or "__main__"


def main() -> None:
    root = os.path.realpath(sys.argv[1])
    entry = sys.argv[2]
    edges: set[tuple[str, str]] = set()

    def rel(code) -> str | None:  # type: ignore[no-untyped-def]
        if not os.path.isabs(code.co_filename):
            return None  # <frozen ...>, <string> (eval/exec)
        path = os.path.realpath(code.co_filename)
        if not path.startswith(root + os.sep):
            return None
        return os.path.relpath(path, root)

    def owner(frame) -> str | None:  # type: ignore[no-untyped-def]
        """Квалифицированное имя вызывающего (объемлющая функция верхнего уровня)."""
        r = rel(frame.f_code)
        if r is None:
            return None
        q = frame.f_code.co_qualname
        if q == "<module>":
            return module_name(r)
        q = q.split(".<locals>")[0] if ".<locals>" in q else q
        if q.startswith("<"):  # lambda/genexpr уровня модуля
            return module_name(r)
        return module_name(r) + "." + q

    def profiler(frame, event, arg):  # type: ignore[no-untyped-def]
        if event != "call":
            return
        r = rel(frame.f_code)
        if r is None:
            return
        q = frame.f_code.co_qualname
        if q == "<module>" or "<" in q:
            return  # модуль, lambda, генератор, вложенная функция
        if not frame.f_code.co_flags & 0x02:  # CO_NEWLOCALS: нет у тела класса
            return
        callee = module_name(r) + "." + q
        back = frame.f_back
        while back is not None and rel(back.f_code) is None:
            back = back.f_back  # кадры стандартной библиотеки (functools, importlib) пропускаются
        if back is None:
            return
        caller = owner(back)
        if caller is None:
            return
        if q.endswith(".__init__"):
            self_obj = frame.f_locals.get("self")
            caller_self = back.f_locals.get("self") if back.f_code.co_name == "__init__" else None
            if not (caller_self is not None and self_obj is caller_self):
                callee = callee[: -len(".__init__")]
        edges.add((caller, callee))

    sys.path.insert(0, root)
    os.chdir(root)
    out = io.StringIO()
    real_stdout = sys.stdout
    sys.stdout = out
    sys.setprofile(profiler)
    error = None
    try:
        runpy.run_path(os.path.join(root, entry), run_name="__main__")
    except BaseException as exc:  # noqa: BLE001 — программа может завершаться исключением (демо calc_engine)
        error = type(exc).__name__
    finally:
        sys.setprofile(None)
        sys.stdout = real_stdout
    # Точка входа исполняется как __main__: переименовываем в имя модуля файла
    entry_mod = module_name(entry)
    fixed = sorted({(c.replace("__main__", entry_mod, 1) if c.split(".")[0] == "__main__" else c,
                     t.replace("__main__", entry_mod, 1) if t.split(".")[0] == "__main__" else t)
                    for c, t in edges})
    print(json.dumps({"edges": fixed, "stdout": out.getvalue(), "error": error}, ensure_ascii=False))


if __name__ == "__main__":
    main()
