"""Эксперимент 6: воспроизводимость исполнения ограниченным интерпретатором.

Для каждой исполняемой контрольной программы (статус ``ok`` или ``error``) — N=20 запусков ``run_program``
в одном процессе; сравниваются: статус, stdout, ошибка, число шагов, ``final_vars``, динамические рёбра
вызовов и последовательность событий трассы без ``t_ms`` (время — единственное поле, которое может
отличаться). Отпечаток запуска — SHA-256 канонического JSON.

Дополнительно:
* 3 отдельных процесса с разными ``PYTHONHASHSEED`` (``run_program`` без песочницы) — проверка зависимости
  от рандомизации хешей строк;
* 5 запусков через песочницу ``run_isolated`` (отдельный процесс, ``PYTHONHASHSEED=0``) для всех программ;
* пробы: порядок обхода множества строк; ``random`` без явного seed (seed интерпретатора по умолчанию 42)
  и с другим seed запуска.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from typing import Any

from blockcode.core.interpreter import Limits, RunResult, run_program
from blockcode.core.sandbox import run_isolated

from .common import BACKEND, all_programs, save_csv, save_json

N_RUNS = 20
N_SANDBOX = 5
HASHSEEDS = (1, 2, 3)
LIMITS = Limits(timeout_s=30, max_steps=5_000_000, max_events=5000)

PROBES = {
    "probe/set_iteration_order": 'words = {"яблоко", "груша", "слива", "вишня", "абрикос", "банан"}\n'
                                 'for w in words:\n    print(w)\n',
    "probe/random_default_seed": "import random\n\nprint([random.randint(1, 100) for _ in range(5)])\n"
                                 "print(random.random())\n",
}


def fingerprint(r: RunResult | dict[str, Any]) -> str:
    d = r.model_dump(mode="json") if isinstance(r, RunResult) else r
    events = [{k: v for k, v in ev.items() if k != "t_ms"} for ev in d["events"]]
    canon = {"status": d["status"], "stdout": d["stdout"], "error": d["error"], "steps": d["steps"],
             "final_vars": d["final_vars"], "calls": d["calls"], "events": events,
             "events_truncated": d["events_truncated"]}
    return hashlib.sha256(json.dumps(canon, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def _subprocess_fingerprint(files: dict[str, str], entry: str, hashseed: int, seed: int = 42) -> str:
    code = ("import sys, json; sys.path.insert(0, %r)\n"
            "from research.exp_repro import fingerprint, LIMITS\n"
            "from blockcode.core.interpreter import run_program\n"
            "files = json.loads(sys.stdin.read())\n"
            "print(fingerprint(run_program(files, %r, limits=LIMITS, seed=%d)))") % (str(BACKEND), entry, seed)
    env = dict(os.environ, PYTHONHASHSEED=str(hashseed))
    cp = subprocess.run([sys.executable, "-c", code], input=json.dumps(files), capture_output=True, text=True,
                        env=env, timeout=300, cwd=str(BACKEND))
    return cp.stdout.strip() or "ERR:" + cp.stderr[-200:]


def check_program(pid: str, files: dict[str, str], entry: str, sandbox: bool = True) -> dict[str, Any] | None:
    first = run_program(files, entry, limits=LIMITS)
    if first.status not in ("ok", "error"):
        return None
    fps = [fingerprint(first)] + [fingerprint(run_program(files, entry, limits=LIMITS)) for _ in range(N_RUNS - 1)]
    stdouts = {first.stdout}
    row: dict[str, Any] = {
        "program": pid, "status": first.status, "events": len(first.events), "steps": first.steps,
        "events_truncated": first.events_truncated, "runs": N_RUNS,
        "distinct_fingerprints_in_process": len(set(fps)), "distinct_stdout": len(stdouts),
    }
    hs = [_subprocess_fingerprint(files, entry, h) for h in HASHSEEDS]
    row["hashseed_runs"] = len(hs)
    row["distinct_fingerprints_hashseed"] = len(set(hs))
    row["hashseed_matches_in_process"] = len(set(hs) | {fps[0]}) == 1
    if sandbox:
        sb = [run_isolated(files, entry, limits=LIMITS) for _ in range(N_SANDBOX)]
        sfp = {fingerprint(r) for r in sb}
        row["sandbox_runs"] = N_SANDBOX
        row["distinct_fingerprints_sandbox"] = len(sfp)
        row["sandbox_stdout_equals_in_process"] = all(r.stdout == first.stdout for r in sb)
    return row


def run() -> dict[str, Any]:
    rows = []
    for prog in all_programs():
        if not prog.entry:
            continue
        r = check_program(prog.id, prog.files, prog.entry)
        if r is not None:
            rows.append(r)
    probes = []
    for pid, code in PROBES.items():
        files = {"main.py": code}
        r = check_program(pid, files, "main.py")
        assert r is not None
        other_seed = run_program(files, "main.py", limits=LIMITS, seed=7)
        r["stdout_seed42"] = run_program(files, "main.py", limits=LIMITS).stdout
        r["stdout_seed7"] = other_seed.stdout
        r["hashseed_stdouts"] = sorted({_subprocess_stdout(files, h) for h in HASHSEEDS})
        probes.append(r)
    summary = {
        "programs": len(rows), "runs_per_program": N_RUNS,
        "identical_in_process": sum(r["distinct_fingerprints_in_process"] == 1 for r in rows),
        "identical_across_hashseeds": sum(r["distinct_fingerprints_hashseed"] == 1 and r["hashseed_matches_in_process"]
                                          for r in rows),
        "identical_in_sandbox": sum(r.get("distinct_fingerprints_sandbox") == 1 for r in rows),
        "sandbox_stdout_equals_in_process": sum(bool(r.get("sandbox_stdout_equals_in_process")) for r in rows),
        "total_events_compared": sum(r["events"] * N_RUNS for r in rows),
    }
    data = {"experiment": "6. Воспроизводимость исполнения", "summary": summary, "probes": probes, "rows": rows,
            "limits": LIMITS.model_dump()}
    save_json("exp6_reproducibility.json", data)
    save_csv("exp6_reproducibility.csv", rows)
    return {"summary": summary, "probes": [{k: v for k, v in p.items() if k in (
        "program", "distinct_fingerprints_in_process", "distinct_fingerprints_hashseed",
        "distinct_fingerprints_sandbox", "hashseed_stdouts", "stdout_seed42", "stdout_seed7")} for p in probes]}


def _subprocess_stdout(files: dict[str, str], hashseed: int) -> str:
    code = ("import sys, json; sys.path.insert(0, %r)\n"
            "from blockcode.core.interpreter import run_program\n"
            "print(json.dumps(run_program(json.loads(sys.stdin.read()), 'main.py').stdout))") % str(BACKEND)
    env = dict(os.environ, PYTHONHASHSEED=str(hashseed))
    cp = subprocess.run([sys.executable, "-c", code], input=json.dumps(files), capture_output=True, text=True,
                        env=env, timeout=120, cwd=str(BACKEND))
    return json.loads(cp.stdout) if cp.returncode == 0 else "ERR"


if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False, indent=2))
