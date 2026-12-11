"""Общие средства исследовательских экспериментов BlockCode AI 2.0.

* пути (backend, репозиторий, эталонные данные, каталог результатов);
* загрузка контрольных наборов (fixtures, шаблоны проектов, собственные программы и проекты);
* статистика измерений времени (медиана, квартили, IQR) и таймер с повторениями;
* фиксация среды (CPU, RAM, ОС, версии Python и библиотек);
* сохранение результатов в JSON/CSV.

Все эксперименты детерминированы: никакой случайности без фиксированного seed, сетевые вызовы не выполняются.
"""

from __future__ import annotations

import csv
import json
import os
import platform
import statistics
import subprocess
import sys
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

RESEARCH = Path(__file__).resolve().parent
BACKEND = RESEARCH.parent
REPO = BACKEND.parent
DATASETS = RESEARCH / "datasets"
FIXTURES = BACKEND / "tests" / "fixtures" / "blocks"
RESULTS = REPO / "docs" / "RESEARCH" / "results"

# Коммит, на котором проводились исходные измерения (до исправлений, найденных экспериментами)
BASELINE_COMMIT = "c8956f8"

# Шаблоны, исполняемые ограниченным интерпретатором (web_app и api_service — FastAPI, только анализ)
RC1_TEMPLATES = ("empty_python", "python_calculator", "algorithm", "multi_file", "ai_agent", "web_app",
                 "api_service", "calc_engine")
RUNNABLE_TEMPLATES = ("empty_python", "python_calculator", "algorithm", "multi_file", "ai_agent", "calc_engine")


# ============================================================================ наборы данных

@dataclass
class Program:
    """Контрольная программа: один файл или многомодульный проект."""

    id: str
    group: str  # fixture | fixture_control | template | own_program | own_project
    files: dict[str, str]
    entry: str | None = None  # None — не исполняется (только конвертация/анализ)
    meta: dict[str, Any] = field(default_factory=dict)


def _read_tree(root: Path) -> dict[str, str]:
    return {p.relative_to(root).as_posix(): p.read_text(encoding="utf-8")
            for p in sorted(root.rglob("*.py")) if "__pycache__" not in p.parts}


def fixture_programs() -> list[Program]:
    out = [Program(f"fixture/{p.stem}", "fixture", {"main.py": p.read_text(encoding="utf-8")}, "main.py",
                   {"reference_blocks": str(p.with_suffix(".json").relative_to(BACKEND))
                    if p.with_suffix(".json").exists() else None})
           for p in sorted(FIXTURES.glob("*.py"))]
    out += [Program(f"fixture_control/{p.stem}", "fixture_control", {"main.py": p.read_text(encoding="utf-8")},
                    "main.py") for p in sorted((FIXTURES / "control").glob("*.py"))]
    return out


def template_programs() -> list[Program]:
    from blockcode.storage.templates import TEMPLATES

    out = []
    for tid in TEMPLATES:
        if tid not in RC1_TEMPLATES:  # набор исследования зафиксирован на шаблонах 2.0.0-rc.1
            continue
        files = project_files(f"template/{tid}")
        entry = "main.py" if tid in RUNNABLE_TEMPLATES and "main.py" in files else None
        out.append(Program(f"template/{tid}", "template", files, entry, {"template_id": tid}))
    return out


def own_programs() -> list[Program]:
    return [Program(f"own/{p.stem}", "own_program", {"main.py": p.read_text(encoding="utf-8")}, "main.py")
            for p in sorted((DATASETS / "programs").glob("*.py"))]


def own_projects() -> list[Program]:
    return [Program(f"project/{d.name}", "own_project", _read_tree(d), "main.py")
            for d in sorted((DATASETS / "projects").iterdir()) if d.is_dir()]


def all_programs() -> list[Program]:
    return fixture_programs() + template_programs() + own_programs() + own_projects()


def all_source_files() -> list[tuple[str, str, str]]:
    """Все .py контрольного набора: (id программы, путь, текст); одинаковые тексты не дублируются."""
    seen: set[str] = set()
    out = []
    for prog in all_programs():
        for path, code in sorted(prog.files.items()):
            if code in seen:
                continue
            seen.add(code)
            out.append((prog.id, path, code))
    return out


def module_name_for_path(path: str) -> str:
    """Имя модуля Python по относительному пути (своя реализация — эталоны не зависят от анализатора)."""
    p = path[:-3] if path.endswith(".py") else path
    parts = [x for x in p.replace("\\", "/").split("/") if x]
    if parts and parts[-1] == "__init__":
        parts = parts[:-1]
    return ".".join(parts) or "__main__"


def project_files(program_id: str) -> dict[str, str]:
    """Файлы проекта по id: ``template/<id>`` или ``project/<name>``."""
    kind, name = program_id.split("/", 1)
    if kind == "template":
        # Эталоны собраны на исходниках шаблонов 2.0.0-rc.1. Шаблоны, переработанные позже (OPE-005: web_app,
        # api_service), берутся из замороженной копии, чтобы эталоны и результаты экспериментов оставались
        # воспроизводимыми.
        frozen = DATASETS / "templates_rc1" / name
        if frozen.is_dir():
            return _read_tree(frozen)
        from blockcode.storage.templates import TEMPLATES

        return {p: c for p, c in TEMPLATES[name]["files"].items() if p.endswith(".py")}
    if kind == "project":
        return _read_tree(DATASETS / "projects" / name)
    if kind == "static":
        return _read_tree(DATASETS / "static_limits" / name)
    raise KeyError(program_id)


# ============================================================================ статистика времени

def summarize(samples: list[float]) -> dict[str, Any]:
    """Медиана, квартили (метод inclusive), IQR, min/max; единицы — как у выборки."""
    xs = sorted(samples)
    if len(xs) >= 2:
        q1, _q2, q3 = statistics.quantiles(xs, n=4, method="inclusive")
    else:
        q1 = q3 = xs[0]
    return {"n": len(xs), "median": round(statistics.median(xs), 4), "q1": round(q1, 4), "q3": round(q3, 4),
            "iqr": round(q3 - q1, 4), "min": round(xs[0], 4), "max": round(xs[-1], 4)}


def time_repeated(fn: Callable[[], Any], repeats: int, warmup: int = 1) -> tuple[dict[str, Any], Any]:
    """Время вызова ``fn`` (мс): ``warmup`` прогревочных + ``repeats`` измеряемых повторений."""
    result = None
    for _ in range(warmup):
        result = fn()
    samples = []
    for _ in range(repeats):
        t0 = time.perf_counter()
        result = fn()
        samples.append((time.perf_counter() - t0) * 1000)
    return summarize(samples), result


# ============================================================================ среда

def _cmd(args: list[str]) -> str:
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _pkg_version(name: str) -> str | None:
    try:
        from importlib.metadata import version

        return version(name)
    except Exception:  # noqa: BLE001
        return None


def environment() -> dict[str, Any]:
    lscpu = _cmd(["lscpu"])
    cpu = {}
    for line in lscpu.splitlines():
        key, _, value = line.partition(":")
        if key.strip() in ("Architecture", "Model name", "CPU(s)", "Thread(s) per core", "Core(s) per socket",
                           "Socket(s)", "Hypervisor vendor", "L1d cache", "L2 cache", "L3 cache", "BogoMIPS"):
            cpu[key.strip()] = value.strip()
    mem_total_kb = None
    try:
        for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("MemTotal:"):
                mem_total_kb = int(line.split()[1])
    except OSError:
        pass
    os_release = {}
    try:
        for line in Path("/etc/os-release").read_text(encoding="utf-8").splitlines():
            k, _, v = line.partition("=")
            if k in ("PRETTY_NAME", "VERSION_ID"):
                os_release[k] = v.strip('"')
    except OSError:
        pass
    git_rev = _cmd(["git", "-C", str(REPO), "rev-parse", "--short", "HEAD"])
    git_dirty = bool(_cmd(["git", "-C", str(REPO), "status", "--porcelain", "--", "backend/blockcode"]))
    return {
        "captured_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "cpu": cpu, "cpu_count_os": os.cpu_count(),
        "ram_total_mib": round(mem_total_kb / 1024) if mem_total_kb else None,
        "os": os_release.get("PRETTY_NAME") or platform.platform(), "kernel": platform.release(),
        "python": sys.version.split()[0], "python_impl": platform.python_implementation(),
        "packages": {n: _pkg_version(n) for n in ("pydantic", "fastapi", "starlette", "httpx", "pytest")},
        "git_head": git_rev, "product_code_modified_vs_head": git_dirty,
    }


# ============================================================================ результаты

def save_json(name: str, data: Any) -> Path:
    RESULTS.mkdir(parents=True, exist_ok=True)
    path = RESULTS / name
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=False, default=str) + "\n",
                    encoding="utf-8")
    return path


def save_csv(name: str, rows: Iterable[dict[str, Any]]) -> Path:
    rows = list(rows)
    RESULTS.mkdir(parents=True, exist_ok=True)
    path = RESULTS / name
    fields: list[str] = []
    for r in rows:
        for k in r:
            if k not in fields:
                fields.append(k)
    with path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        for r in rows:
            w.writerow({k: (json.dumps(v, ensure_ascii=False) if isinstance(v, list | dict) else v)
                        for k, v in r.items()})
    return path


def ratio(num: int, den: int) -> float | None:
    return round(num / den, 4) if den else None


def prf(tp: int, fp: int, fn: int) -> dict[str, Any]:
    p = tp / (tp + fp) if tp + fp else None
    r = tp / (tp + fn) if tp + fn else None
    f1 = 2 * p * r / (p + r) if p and r else (0.0 if p is not None and r is not None else None)
    return {"tp": tp, "fp": fp, "fn": fn, "precision": None if p is None else round(p, 4),
            "recall": None if r is None else round(r, 4), "f1": None if f1 is None else round(f1, 4)}
