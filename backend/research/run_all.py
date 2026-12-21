"""Воспроизводимый запуск всех экспериментов исследования BlockCode AI 2.0.

Запуск из каталога ``backend``::

    /path/to/venv/bin/python -m research.run_all              # все эксперименты (≈ 20 мин, из них ≈ 15 мин — замер исходного кода)
    /path/to/venv/bin/python -m research.run_all --only 1,3,5 # выбранные эксперименты
    /path/to/venv/bin/python -m research.run_all --skip-baseline
    /path/to/venv/bin/python -m research.run_all --only 10    # UPG-Sync (docs/RESEARCH/UPG_SYNC_PROTOCOL.md)

Результаты — ``docs/RESEARCH/results/*.json`` и ``*.csv``; сводка — ``summary.json``; среда — ``environment.json``.
Сравнение с исходным кодом (до исправлений D1–D4) выполняется отдельными процессами против пакета
``blockcode`` коммита ``BASELINE_COMMIT`` (см. ``research/baseline.py``); без git этот шаг пропускается.

Реальные вызовы AI-моделей не выполняются (см. ``research/ai_eval.py``).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

if __package__ in (None, ""):  # запуск как скрипта: python research/run_all.py
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    __package__ = "research"  # noqa: A001

from research import (  # noqa: E402
    ai_eval,
    baseline,
    defects,
    exp_ai_context,
    exp_codegen,
    exp_graphs,
    exp_perf,
    exp_repro,
    exp_static_limits,
    exp_upg,
    exp_upg_sync,
)
from research.common import BASELINE_COMMIT, RESULTS, environment, save_json  # noqa: E402


def _baseline(module: str, *args: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    cp = baseline.run_module(module, *args)
    if cp is None:
        return {"skipped": "git недоступен"}
    return {"returncode": cp.returncode, "wall_s": round(time.perf_counter() - t0, 1),
            "stderr_tail": cp.stderr[-500:] if cp.returncode else ""}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--only", help="номера экспериментов через запятую (1–8; 9 — дефекты; 10 — UPG-Sync)")
    ap.add_argument("--skip-baseline", action="store_true", help="не запускать сравнение с коммитом до исправлений")
    args = ap.parse_args(argv)
    only = {int(x) for x in args.only.split(",")} if args.only else set(range(1, 11))

    summary: dict[str, Any] = {"baseline_commit": BASELINE_COMMIT, "timings_s": {}}
    env = environment()
    save_json("environment.json", env)
    summary["environment"] = {k: env[k] for k in ("os", "python", "cpu_count_os", "ram_total_mib", "git_head")}

    def step(key: str, fn: Any) -> None:
        t0 = time.perf_counter()
        print(f"== {key} ...", flush=True)
        summary[key] = fn()
        summary["timings_s"][key] = round(time.perf_counter() - t0, 1)
        print(f"   готово за {summary['timings_s'][key]} с", flush=True)

    if only & {1, 2}:
        step("exp1_2_codegen_mapping", exp_codegen.run)
    if 3 in only:
        step("exp3_graphs", exp_graphs.run)
        if not args.skip_baseline:
            step("exp3_graphs_baseline", lambda: _baseline("research.exp_graphs", "--tag", "baseline", "--no-validate"))
    if 4 in only:
        step("exp4_static_limits", exp_static_limits.run)
    if 5 in only:
        step("exp5_upg", exp_upg.run)
    if 6 in only:
        step("exp6_repro", exp_repro.run)
    if 7 in only:
        step("exp7_perf", lambda: {k: v.get("wall_s") for k, v in exp_perf.run().items() if isinstance(v, dict)
                                   and "wall_s" in v})
        if not args.skip_baseline:
            step("exp7_perf_baseline", lambda: _baseline("research.exp_perf", "--part", "analyzer,blocks",
                                                         "--tag", "baseline"))
    if 8 in only:
        step("exp8_ai_context", exp_ai_context.run)
        step("exp8_ai_smoke", lambda: {k: v for k, v in ai_eval.smoke_test(save=True).items() if k != "rows"})
    if 9 in only and not args.skip_baseline:
        step("defects", lambda: {k: v for k, v in defects.run().items() if k != "baseline_commit"})
    if 10 in only:
        step("exp10_upg_sync", exp_upg_sync.run)

    prev = RESULTS / "summary.json"
    if prev.exists() and only != set(range(1, 11)):
        old = json.loads(prev.read_text(encoding="utf-8"))
        timings = {**old.get("timings_s", {}), **summary["timings_s"]}
        old.update(summary)
        old["timings_s"] = timings
        summary = old
    save_json("summary.json", summary)
    print(f"Результаты: {RESULTS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
