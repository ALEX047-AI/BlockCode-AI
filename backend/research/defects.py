"""Минимальные воспроизведения дефектов, найденных экспериментами (D1–D5).

Каждая проверка возвращает наблюдаемое значение; ``run()`` выполняет проверки в текущем коде и
(отдельным процессом) в коде коммита ``BASELINE_COMMIT`` и сохраняет ``results/defects.json``.

* D1 — ``iter_blocks`` считал блок-значение во входе ``ELSE`` блока ``logic_ternary`` инструкцией
  (лишние узлы Block и рёбра MAPS_TO во вкладе блоков в UPG, искажение метрик карты строк).
* D2 — ``self.method()``, определённый у предка через два уровня наследования в разных модулях,
  разрешался или нет в зависимости от алфавитного порядка файлов.
* D3 — квадратичное время ``analyze_project`` (``UPGGraph.add_node/add_edge`` строили множество id на каждый
  вызов; поиск унаследованного метода перебирал все рёбра).
* D4 — квадратичное время ``python_to_blocks`` на больших файлах (``ast.get_source_segment`` разбивал весь
  исходник на строки при каждом вызове).
* D5 — детектор секретов контекста AI не распознавал пароль в URL подключения
  (``postgres://user:password@host``): файл с таким секретом попадал в контекст модели.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any


def d1_ternary_statement_blocks() -> dict[str, Any]:
    from blockcode.blocks import python_to_blocks
    from blockcode.blocks.blocks2py import iter_blocks

    ws = python_to_blocks("label = 'да' if flag else 'нет'\n", "main.py", "d").workspace
    stmt = [b["type"] for b, _p, is_stmt in iter_blocks(ws) if is_stmt]
    return {"statement_blocks": stmt, "expected": ["variables_set"], "ok": stmt == ["variables_set"]}


def d2_inherited_self_call() -> dict[str, Any]:
    from blockcode.core.analyzer import analyze_project

    base = "class Base:\n    def base_method(self):\n        return 1\n"
    mid = "from {b} import Base\n\n\nclass Mid(Base):\n    pass\n"
    child = "from {m} import Mid\n\n\nclass Child(Mid):\n    def run(self):\n        return self.base_method()\n"
    out = {}
    for label, names in (("child_sorted_first", ("a_child", "m_mid", "z_base")),
                         ("base_sorted_first", ("z_child", "m_mid", "a_base"))):
        c, m, b = names
        files = {f"{c}.py": child.format(m=m), f"{m}.py": mid.format(b=b), f"{b}.py": base}
        g = analyze_project(files, "d").graph
        nodes = {n.id: n.qualname for n in g.nodes}
        out[label] = sorted(f"{nodes[e.source]}→{nodes[e.target]}" for e in g.edges if e.kind.value == "CALLS")
    out["ok"] = all(len(v) == 1 for k, v in out.items() if k != "ok")
    return out


def d3_analyzer_time() -> dict[str, Any]:
    from blockcode.core.analyzer import analyze_project

    from .exp_perf import synthetic_project

    res = {}
    for n in (100, 200):
        files = synthetic_project(n)
        t0 = time.perf_counter()
        analyze_project(files, "d")
        res[f"files_{n}_s"] = round(time.perf_counter() - t0, 3)
    res["ratio_200_to_100"] = round(res["files_200_s"] / res["files_100_s"], 2)
    return res


def d4_py2blocks_time() -> dict[str, Any]:
    import email

    from blockcode.blocks import python_to_blocks

    path = Path(email.__file__).parent / "_header_value_parser.py"
    code = path.read_text(encoding="utf-8")
    t0 = time.perf_counter()
    python_to_blocks(code, "x.py", "d")
    return {"file": "email/_header_value_parser.py", "lines": code.count("\n") + 1,
            "seconds": round(time.perf_counter() - t0, 3)}


def d5_url_password_secret() -> dict[str, Any]:
    from blockcode.ai.context import detect_secrets

    found = detect_secrets('DB_URL = "postgres://admin:S3cretPassw0rd@db.internal:5432/app"\n')
    return {"detected": found, "ok": bool(found)}


CHECKS = {"D1": d1_ternary_statement_blocks, "D2": d2_inherited_self_call, "D3": d3_analyzer_time,
          "D4": d4_py2blocks_time,
          "D5": d5_url_password_secret}


def observe() -> dict[str, Any]:
    import blockcode

    return {"blockcode_path": str(Path(blockcode.__file__).parent), **{k: f() for k, f in CHECKS.items()}}


def run() -> dict[str, Any]:
    from .baseline import run_module
    from .common import BASELINE_COMMIT, save_json

    current = observe()
    cp = run_module("research.defects", "--observe")
    baseline = json.loads(cp.stdout) if cp is not None and cp.returncode == 0 else {
        "error": "git недоступен" if cp is None else cp.stderr[-500:]}
    data = {"baseline_commit": BASELINE_COMMIT, "baseline": baseline, "current": current}
    save_json("defects.json", data)
    return data


if __name__ == "__main__":
    if "--observe" in sys.argv:
        print(json.dumps(observe(), ensure_ascii=False))
    else:
        print(json.dumps(run(), ensure_ascii=False, indent=2))
