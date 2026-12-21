"""Воспроизводимые замеры производительности и надёжности BlockCode AI 2.0 (OPE-005, docs/QA/PERFORMANCE.md).

Запуск из каталога ``backend`` (окружение ``.venv`` в корне репозитория)::

    ../.venv/bin/python -m research.perf_suite                       # все части, кроме desktop
    ../.venv/bin/python -m research.perf_suite --parts startup,api   # выбранные части
    ../.venv/bin/python -m research.perf_suite --parts desktop       # сборка PyInstaller onedir и запуск пакета
    ../.venv/bin/python -m research.perf_suite --repeats 20 --port 8890

Части (``PARTS``):

* ``startup``   — запуск backend (uvicorn) до первого ответа 200 на ``GET /api/health``: пустой каталог данных
  и каталог с тремя контрольными проектами; RSS процесса после готовности;
* ``api``       — HTTP API на работающем backend: сохранение файлов, открытие проекта, анализ с сохранением UPG,
  ``GET graph``, Python ↔ блоки, экспорт/импорт ``.bcproj.zip`` v2, восстановление ревизии; RSS по фазам;
* ``inprocess`` — те же операции ядра без HTTP: ``analyze_project``, ``python_to_blocks``, ``blocks_to_python``;
* ``admin``     — ``python -m blockcode.admin backup / verify-backup / restore`` на каталоге с контрольными проектами;
* ``bundle``    — размер frontend bundle (``frontend/dist``) по чанкам: байты и gzip (zlib, уровень 6);
* ``ui``        — интерфейс в Chromium (``frontend/e2e/perf.mjs``): открытие проекта до интерактивности,
  граф на карте, задержка ввода в Monaco, переключение студий, JS heap;
* ``desktop``   — сборка ``packaging/build.py`` (PyInstaller onedir) — время и размер, запуск собранного пакета
  до ``/api/health``.

Каждая метрика: прогрев (``--warmup``, по умолчанию 1) и ``--repeats`` измерений (по умолчанию 10);
сохраняются все значения, медиана и p95 (линейная интерполяция, ``statistics.quantiles(method="inclusive")``).
Результаты: ``backend/research/results/perf_<часть>.json``, сводка всех метрик — ``perf_metrics.csv``,
среда — ``perf_environment.json``. Используются только порты ``--port`` … ``--port + 9`` и временные каталоги
данных (``tempfile.mkdtemp``); запущенные процессы останавливаются по PID. Сеть не используется.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

if __package__ in (None, ""):  # запуск как скрипта
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    __package__ = "research"  # noqa: A001

from research.common import BACKEND, REPO, environment  # noqa: E402
from research.perf_projects import DEFAULT_SEED, control_projects, describe  # noqa: E402

PERF_RESULTS = BACKEND / "research" / "results"
FRONTEND = REPO / "frontend"
DEFAULT_PORT = 8890
# как в frontend/e2e/perf.mjs (переменная CHROME имеет приоритет)
CHROMIUM_CANDIDATES = ("/opt/pw-browsers/chromium-1243/chrome-linux64/chrome", "/usr/bin/google-chrome")
PARTS = ("startup", "api", "inprocess", "admin", "bundle", "ui", "desktop")
DEFAULT_PARTS = ("startup", "api", "inprocess", "admin", "bundle", "ui")


# ============================================================================ статистика

def stats(samples: list[float], unit: str = "ms") -> dict[str, Any]:
    """Медиана, p95, минимум, максимум и все значения (округление до 0,01)."""
    xs = sorted(samples)
    if not xs:
        return {"n": 0, "unit": unit}
    p95 = statistics.quantiles(xs, n=100, method="inclusive")[94] if len(xs) > 1 else xs[0]
    return {"n": len(xs), "unit": unit, "median": round(statistics.median(xs), 2), "p95": round(p95, 2),
            "min": round(xs[0], 2), "max": round(xs[-1], 2), "samples": [round(x, 2) for x in samples]}


def measure(fn: Callable[[], Any], repeats: int, warmup: int = 1) -> tuple[dict[str, Any], Any]:
    result = None
    for _ in range(warmup):
        result = fn()
    samples = []
    for _ in range(repeats):
        t0 = time.perf_counter()
        result = fn()
        samples.append((time.perf_counter() - t0) * 1000)
    return stats(samples), result


class Metrics:
    """Плоский список метрик для ``perf_metrics.csv``."""

    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []

    def add(self, part: str, metric: str, project: str, st: dict[str, Any], **extra: Any) -> dict[str, Any]:
        self.rows.append({"part": part, "metric": metric, "project": project, "n": st.get("n"),
                          "unit": st.get("unit"), "median": st.get("median"), "p95": st.get("p95"),
                          "min": st.get("min"), "max": st.get("max"), **extra})
        return st

    def value(self, part: str, metric: str, project: str, value: float, unit: str) -> None:
        self.rows.append({"part": part, "metric": metric, "project": project, "n": 1, "unit": unit,
                          "median": value, "p95": value, "min": value, "max": value})


# ============================================================================ процессы

def rss_kib(pid: int) -> dict[str, int]:
    """VmRSS и VmHWM (пиковый RSS) процесса из /proc, КиБ."""
    out: dict[str, int] = {}
    try:
        for line in Path(f"/proc/{pid}/status").read_text(encoding="utf-8").splitlines():
            key, _, value = line.partition(":")
            if key in ("VmRSS", "VmHWM"):
                out[key] = int(value.split()[0])
    except OSError:
        pass
    return out


def _wait_health(port: int, proc: subprocess.Popen[bytes], timeout_s: float = 60.0) -> float:
    import httpx

    t0 = time.perf_counter()
    url = f"http://127.0.0.1:{port}/api/health"
    with httpx.Client(timeout=2.0, trust_env=False) as client:
        while time.perf_counter() - t0 < timeout_s:
            if proc.poll() is not None:
                raise RuntimeError(f"backend завершился с кодом {proc.returncode}")
            try:
                if client.get(url).status_code == 200:
                    return (time.perf_counter() - t0) * 1000
            except httpx.TransportError:
                pass
            time.sleep(0.01)
    raise TimeoutError(f"backend не ответил на {url} за {timeout_s} с")


def _server_env(data_dir: Path, port: int, static: bool) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BLOCKCODE_")}
    env.update({"BLOCKCODE_DATA_DIR": str(data_dir), "BLOCKCODE_PORT": str(port), "BLOCKCODE_MODE": "local",
                "PYTHONDONTWRITEBYTECODE": "1"})
    if static and (FRONTEND / "dist" / "index.html").is_file():
        env["BLOCKCODE_STATIC_DIR"] = str(FRONTEND / "dist")
    return env


def _stop(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is None:
        proc.send_signal(signal.SIGTERM)
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)


def start_backend(data_dir: Path, port: int, static: bool = False,
                  cmd: list[str] | None = None) -> tuple[subprocess.Popen[bytes], float]:
    """Запускает backend и ждёт ``/api/health``. Возвращает процесс и время до готовности, мс."""
    cmd = cmd or [sys.executable, "-m", "uvicorn", "blockcode.api.app:app", "--host", "127.0.0.1",
                  "--port", str(port), "--log-level", "warning"]
    t0 = time.perf_counter()
    proc = subprocess.Popen(cmd, cwd=BACKEND, env=_server_env(data_dir, port, static),
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        _wait_health(port, proc)
    except Exception:
        _stop(proc)
        err = proc.stderr.read().decode("utf-8", "replace")[-2000:] if proc.stderr else ""
        raise RuntimeError(f"backend не запустился: {err}") from None
    return proc, (time.perf_counter() - t0) * 1000


@contextmanager
def backend(data_dir: Path, port: int, static: bool = False) -> Iterator[subprocess.Popen[bytes]]:
    proc, _ = start_backend(data_dir, port, static)
    try:
        yield proc
    finally:
        _stop(proc)


# ============================================================================ HTTP

class Api:
    def __init__(self, port: int) -> None:
        import httpx

        self.base = f"http://127.0.0.1:{port}/api/v2"
        self.client = httpx.Client(timeout=600.0, trust_env=False)

    def call(self, method: str, path: str, **kw: Any) -> Any:
        r = self.client.request(method, self.base + path, **kw)
        if r.status_code >= 400:
            raise RuntimeError(f"{method} {path} → {r.status_code}: {r.text[:500]}")
        if r.headers.get("content-type", "").startswith("application/json"):
            return r.json()
        return r.content

    def close(self) -> None:
        self.client.close()


def load_project(api: Api, name: str, files: dict[str, str], put_samples: list[float] | None = None) -> str:
    """Создаёт пустой проект и сохраняет файлы по одному через ``PUT files/content`` (как редактор)."""
    pid = api.call("POST", "/projects", json={"name": f"perf {name}"})["id"]
    existing = {f["path"] for f in api.call("GET", f"/projects/{pid}/files")}
    for path, content in files.items():
        t0 = time.perf_counter()
        api.call("PUT", f"/projects/{pid}/files/content", json={"path": path, "content": content})
        if put_samples is not None:
            put_samples.append((time.perf_counter() - t0) * 1000)
    for path in existing - set(files):
        api.call("DELETE", f"/projects/{pid}/files", params={"path": path})
    return pid


def seed_data_dir(data_dir: Path, port: int, projects: dict[str, dict[str, str]]) -> dict[str, str]:
    """Каталог данных с контрольными проектами (проанализированными). Возвращает {имя: pid}."""
    with backend(data_dir, port):
        api = Api(port)
        try:
            pids = {name: load_project(api, name, files) for name, files in projects.items()}
            for pid in pids.values():
                api.call("POST", f"/projects/{pid}/analyze")
        finally:
            api.close()
    return pids


# ============================================================================ части

def part_startup(ctx: dict[str, Any]) -> dict[str, Any]:
    repeats, port, m = ctx["repeats"], ctx["port"], ctx["metrics"]
    out: dict[str, Any] = {"method": "Popen(uvicorn) → первый 200 на GET /api/health (опрос каждые 10 мс)"}
    seeded = Path(tempfile.mkdtemp(prefix="bc-perf-seed-"))
    ctx["seeded_pids"] = seed_data_dir(seeded, port, ctx["projects"])
    ctx["seeded_dir"] = seeded
    for label, make_dir in (("empty_data_dir", lambda: Path(tempfile.mkdtemp(prefix="bc-perf-empty-"))),
                            ("data_dir_with_control_projects", lambda: seeded)):
        times: list[float] = []
        rss: list[float] = []
        for i in range(repeats + ctx["warmup"]):
            d = make_dir()
            proc, ms = start_backend(d, port + 1)
            mem = rss_kib(proc.pid)
            _stop(proc)
            if d != seeded:
                shutil.rmtree(d, ignore_errors=True)
            if i >= ctx["warmup"]:
                times.append(ms)
                rss.append(mem.get("VmRSS", 0) / 1024)
        out[label] = {"time_to_health_ms": m.add("startup", "time_to_health", label, stats(times)),
                      "rss_after_ready_mib": m.add("startup", "rss_after_ready", label, stats(rss, "MiB"))}
    return out


def part_api(ctx: dict[str, Any]) -> dict[str, Any]:
    repeats, warmup, port, m = ctx["repeats"], ctx["warmup"], ctx["port"], ctx["metrics"]
    data_dir = Path(tempfile.mkdtemp(prefix="bc-perf-api-"))
    out: dict[str, Any] = {"data_dir": "временный (mkdtemp)", "projects": {}}
    with backend(data_dir, port) as proc:
        api = Api(port)
        try:
            out["rss_idle_kib"] = rss_kib(proc.pid)
            for name, files in ctx["projects"].items():
                res: dict[str, Any] = {"size": describe(files)}
                put: list[float] = []
                t0 = time.perf_counter()
                pid = load_project(api, name, files, put)
                res["load_total_ms"] = round((time.perf_counter() - t0) * 1000, 1)
                res["put_file_ms"] = m.add("api", "put_file", name, stats(put), note="каждый файл проекта")

                # анализ после правки одного файла (результат не может быть взят из памяти процесса)
                edit_path = "main.py" if "main.py" in files else sorted(files)[0]
                edits = iter(range(10**6))

                def analyze_after_edit(pid: str = pid, path: str = edit_path, base: str = files[edit_path],
                                       edits: Any = edits) -> Any:
                    api.call("PUT", f"/projects/{pid}/files/content",
                             json={"path": path, "content": base + f"# правка {next(edits)}\n"})
                    t0 = time.perf_counter()
                    out = api.call("POST", f"/projects/{pid}/analyze")
                    return (time.perf_counter() - t0) * 1000, out

                samples = [analyze_after_edit()[0] for _ in range(warmup + repeats)][warmup:]
                res["analyze_store_ms"] = m.add("api", "analyze_and_store_upg", name, stats(samples),
                                                note="после правки одного файла")
                st, graph = measure(lambda pid=pid: api.call("POST", f"/projects/{pid}/analyze"), repeats, warmup)
                res["analyze_unchanged_ms"] = m.add("api", "analyze_unchanged_project", name, st,
                                                    note="повторный анализ без изменений файлов")
                res["graph"] = {"nodes": len(graph["graph"]["nodes"]) if "graph" in graph else None,
                                "edges": len(graph["graph"]["edges"]) if "graph" in graph else None}

                def get_graph(pid: str = pid) -> int:
                    r = api.client.get(f"{api.base}/projects/{pid}/graph")
                    r.raise_for_status()
                    return len(r.content)

                st, nbytes = measure(get_graph, repeats, warmup)
                res["get_graph_ms"] = m.add("api", "get_graph", name, st)
                res["graph_json_bytes"] = nbytes
                first = "main.py" if "main.py" in files else sorted(files)[0]

                def open_project(pid: str = pid, first: str = first) -> None:
                    api.call("POST", f"/projects/{pid}/open")
                    api.call("GET", f"/projects/{pid}")
                    api.call("GET", f"/projects/{pid}/files")
                    api.call("GET", f"/projects/{pid}/files/content", params={"path": first})
                    api.call("GET", f"/projects/{pid}/graph")

                st, _ = measure(open_project, repeats, warmup)
                res["open_project_ms"] = m.add("api", "open_project", name, st,
                                               note="open + project + files + content + graph")

                biggest = max((p for p in files if p.endswith(".py")), key=lambda p: len(files[p]))
                st, blocks = measure(lambda c=files[biggest], p=biggest: api.call(
                    "POST", "/blocks/from-python", json={"code": c, "path": p}), repeats, warmup)
                res["python_to_blocks_largest_file"] = {"file": biggest, "lines": files[biggest].count("\n"),
                                                        "ms": m.add("api", "python_to_blocks", name, st)}
                st, _ = measure(lambda ws=blocks["workspace"]: api.call(
                    "POST", "/blocks/to-python", json={"workspace": ws}), repeats, warmup)
                res["blocks_to_python_largest_file_ms"] = m.add("api", "blocks_to_python", name, st)

                sizes: list[int] = []

                def export(pid: str = pid, sizes: list[int] = sizes) -> bytes:
                    data = api.client.get(f"{api.base}/projects/{pid}/export")
                    data.raise_for_status()
                    sizes.append(len(data.content))
                    return data.content

                st, archive = measure(export, repeats, warmup)
                res["export_ms"] = m.add("api", "export_bcproj_zip", name, st)
                res["export_bytes"] = sizes[-1]
                m.value("api", "export_bytes", name, sizes[-1], "B")
                imported: list[str] = []

                def do_import(archive: bytes = archive, imported: list[str] = imported) -> None:
                    r = api.client.post(f"{api.base}/projects/import",
                                        files={"file": ("p.bcproj.zip", archive, "application/zip")})
                    if r.status_code >= 400:
                        raise RuntimeError(f"import → {r.status_code}: {r.text[:300]}")
                    imported.append(r.json()["id"])

                st, _ = measure(do_import, repeats, warmup)
                res["import_ms"] = m.add("api", "import_bcproj_zip", name, st)
                for ipid in imported:
                    api.call("DELETE", f"/projects/{ipid}", params={"confirm": ipid})

                # восстановление ревизии: перед каждым повтором изменяются 10 файлов (или все, если их меньше)
                py = sorted(p for p in files if p.endswith(".py"))[:10]
                restore_samples: list[float] = []
                for i in range(repeats + warmup):
                    base = api.call("GET", f"/projects/{pid}")["revision"]
                    for p in py:
                        api.call("PUT", f"/projects/{pid}/files/content",
                                 json={"path": p, "content": files[p] + f"# правка {i}\n"})
                    t0 = time.perf_counter()
                    api.call("POST", f"/projects/{pid}/restore", json={"revision": base})
                    if i >= warmup:
                        restore_samples.append((time.perf_counter() - t0) * 1000)
                res["restore_revision_ms"] = m.add("api", "restore_revision", name, stats(restore_samples),
                                                   note=f"откат {len(py)} изменённых файлов")
                res["rss_after_kib"] = rss_kib(proc.pid)
                out["projects"][name] = res
            out["rss_final_kib"] = rss_kib(proc.pid)
            m.value("api", "backend_rss_final", "all", round(out["rss_final_kib"].get("VmRSS", 0) / 1024, 1), "MiB")
            m.value("api", "backend_rss_peak", "all", round(out["rss_final_kib"].get("VmHWM", 0) / 1024, 1), "MiB")
        finally:
            api.close()
    shutil.rmtree(data_dir, ignore_errors=True)
    return out


def part_inprocess(ctx: dict[str, Any]) -> dict[str, Any]:
    from blockcode.blocks import blocks_to_python, python_to_blocks
    from blockcode.core.analyzer import analyze_project

    repeats, warmup, m = ctx["repeats"], ctx["warmup"], ctx["metrics"]
    out: dict[str, Any] = {}
    for name, files in ctx["projects"].items():
        py = {p: c for p, c in files.items() if p.endswith(".py")}
        st, res = measure(lambda f=py: analyze_project(f, "perf"), repeats, warmup)
        row: dict[str, Any] = {"size": describe(py), "analyze_project_ms": m.add("inprocess", "analyze_project", name, st),
                               "nodes": len(res.graph.nodes), "edges": len(res.graph.edges)}
        st, wss = measure(lambda f=py: {p: python_to_blocks(c, p, "perf").workspace for p, c in f.items()},
                          repeats, warmup)
        row["python_to_blocks_all_ms"] = m.add("inprocess", "python_to_blocks_all_files", name, st)
        st, _ = measure(lambda w=wss: [blocks_to_python(ws) for ws in w.values()], repeats, warmup)
        row["blocks_to_python_all_ms"] = m.add("inprocess", "blocks_to_python_all_files", name, st)
        out[name] = row
    return out


def part_admin(ctx: dict[str, Any]) -> dict[str, Any]:
    repeats, warmup, port, m = ctx["repeats"], ctx["warmup"], ctx["port"], ctx["metrics"]
    seeded: Path | None = ctx.get("seeded_dir")
    if seeded is None:
        seeded = Path(tempfile.mkdtemp(prefix="bc-perf-seed-"))
        ctx["seeded_pids"] = seed_data_dir(seeded, port, ctx["projects"])
        ctx["seeded_dir"] = seeded
    work = Path(tempfile.mkdtemp(prefix="bc-perf-admin-"))
    archive = work / "backup.zip"

    def admin(data_dir: Path, *args: str) -> None:
        env = {k: v for k, v in os.environ.items() if not k.startswith("BLOCKCODE_")}
        env["BLOCKCODE_DATA_DIR"] = str(data_dir)
        cp = subprocess.run([sys.executable, "-m", "blockcode.admin", *args], cwd=BACKEND, env=env,
                            capture_output=True, text=True, timeout=600)
        if cp.returncode != 0:
            raise RuntimeError(f"admin {args[0]}: {cp.stdout[-500:]} {cp.stderr[-500:]}")

    out: dict[str, Any] = {"method": "подпроцесс python -m blockcode.admin (включая запуск интерпретатора)",
                           "data_dir_bytes": sum(p.stat().st_size for p in seeded.rglob("*") if p.is_file())}

    def backup_once() -> None:
        archive.unlink(missing_ok=True)
        admin(seeded, "backup", "--out", str(archive))

    st, _ = measure(backup_once, repeats, warmup)
    out["backup_ms"] = m.add("admin", "admin_backup", "control_projects", st)
    out["backup_bytes"] = archive.stat().st_size
    m.value("admin", "admin_backup_bytes", "control_projects", archive.stat().st_size, "B")
    st, _ = measure(lambda: admin(seeded, "verify-backup", str(archive)), repeats, warmup)
    out["verify_ms"] = m.add("admin", "admin_verify_backup", "control_projects", st)
    targets: list[Path] = []

    def restore_once() -> None:
        target = Path(tempfile.mkdtemp(prefix="bc-perf-restore-", dir=work))
        targets.append(target)
        admin(target, "restore", "--from", str(archive))

    st, _ = measure(restore_once, repeats, warmup)
    out["restore_ms"] = m.add("admin", "admin_restore", "control_projects", st, note="в пустой каталог данных")
    # проверка: восстановленный каталог запускается и содержит те же проекты
    with backend(targets[-1], port + 2):
        api = Api(port + 2)
        try:
            ids = {p["id"] for p in api.call("GET", "/projects")}
            out["restored_projects_present"] = sorted(set(ctx["seeded_pids"].values()) & ids)
            out["restored_ok"] = set(ctx["seeded_pids"].values()) <= ids
        finally:
            api.close()
    shutil.rmtree(work, ignore_errors=True)
    return out


def part_bundle(ctx: dict[str, Any]) -> dict[str, Any]:
    m = ctx["metrics"]
    dist = FRONTEND / "dist"
    if not (dist / "index.html").is_file():
        return {"status": "blocked", "reason": "frontend/dist не собран (npm run build)"}
    rows = []
    for p in sorted(dist.rglob("*")):
        if not p.is_file():
            continue
        raw = p.read_bytes()
        rows.append({"file": p.relative_to(dist).as_posix(), "bytes": len(raw),
                     "gzip_bytes": len(gzip.compress(raw, compresslevel=6, mtime=0))})
    js = [r for r in rows if r["file"].endswith(".js")]
    css = [r for r in rows if r["file"].endswith(".css")]
    # начальная загрузка: файлы, на которые ссылается index.html (script/modulepreload/stylesheet)
    index = (dist / "index.html").read_text(encoding="utf-8")
    initial = [r for r in rows if r["file"] in index or ("/" + r["file"]) in index]
    total = {k: {"files": len(v), "bytes": sum(r["bytes"] for r in v), "gzip_bytes": sum(r["gzip_bytes"] for r in v)}
             for k, v in (("all", rows), ("js", js), ("css", css), ("initial", initial))}
    for k, v in total.items():
        m.value("bundle", f"{k}_bytes", "frontend/dist", v["bytes"], "B")
        m.value("bundle", f"{k}_gzip_bytes", "frontend/dist", v["gzip_bytes"], "B")
    return {"dist": "frontend/dist", "gzip": "zlib, уровень 6", "totals": total,
            "largest_js": sorted(js, key=lambda r: -r["bytes"])[:15], "initial_files": initial, "files": rows}


def _node_versions() -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        out["node"] = subprocess.run(["node", "--version"], capture_output=True, text=True, timeout=10).stdout.strip()
        exe = os.environ.get("CHROME") or next((p for p in CHROMIUM_CANDIDATES if Path(p).is_file()), "")
        cp = subprocess.run(["node", "-e", "const {chromium}=require('playwright');"
                             "chromium.launch({executablePath: process.argv[1] || undefined})"
                             ".then(async b=>{console.log(b.version());await b.close()})", exe],
                            cwd=FRONTEND, capture_output=True, text=True, timeout=60)
        out["chromium"] = cp.stdout.strip()
        out["playwright"] = json.loads((FRONTEND / "node_modules" / "playwright" / "package.json")
                                       .read_text(encoding="utf-8"))["version"]
    except (OSError, subprocess.SubprocessError, ValueError):
        pass
    return out


def part_ui(ctx: dict[str, Any]) -> dict[str, Any]:
    repeats, port, m = ctx["repeats"], ctx["port"], ctx["metrics"]
    if not (FRONTEND / "dist" / "index.html").is_file():
        return {"status": "blocked", "reason": "frontend/dist не собран"}
    data_dir = Path(tempfile.mkdtemp(prefix="bc-perf-ui-"))
    out_file = data_dir / "ui.json"
    with backend(data_dir, port + 3, static=True):
        api = Api(port + 3)
        try:
            settings = api.call("GET", "/settings")
            api.call("PUT", "/settings", json={**settings, "onboarding_done": True})
            pids = {name: load_project(api, name, files) for name, files in ctx["projects"].items()}
            for pid in pids.values():  # карта показывает сохранённый UPG
                api.call("POST", f"/projects/{pid}/analyze")
        finally:
            api.close()
        env = {**os.environ, "BC_URL": f"http://127.0.0.1:{port + 3}", "BC_PERF_PIDS": json.dumps(pids),
               "BC_PERF_REPEATS": str(repeats), "BC_PERF_WARMUP": str(ctx["warmup"]), "BC_PERF_OUT": str(out_file)}
        cp = subprocess.run(["node", "e2e/perf.mjs"], cwd=FRONTEND, env=env, capture_output=True, text=True,
                            timeout=3600)
    if cp.returncode != 0 or not out_file.is_file():
        shutil.rmtree(data_dir, ignore_errors=True)
        raise RuntimeError(f"e2e/perf.mjs: {cp.returncode}\n{cp.stdout[-3000:]}\n{cp.stderr[-3000:]}")
    data = json.loads(out_file.read_text(encoding="utf-8"))
    shutil.rmtree(data_dir, ignore_errors=True)
    for project, metrics in data.get("projects", {}).items():
        for metric, st in metrics.items():
            if isinstance(st, dict) and "median" in st:
                m.add("ui", metric, project, st)
    for metric, st in data.get("global", {}).items():
        if isinstance(st, dict) and "median" in st:
            m.add("ui", metric, "small", st)
    data["log_tail"] = cp.stdout[-2000:]
    return data


def _du(path: Path) -> tuple[int, int]:
    files = [p for p in path.rglob("*") if p.is_file()]
    return sum(p.stat().st_size for p in files), len(files)


def part_desktop(ctx: dict[str, Any]) -> dict[str, Any]:
    repeats, warmup, port, m = ctx["repeats"], ctx["warmup"], ctx["port"], ctx["metrics"]
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        return {"status": "blocked", "reason": "PyInstaller не установлен (pip install pyinstaller==6.22.3)"}
    t0 = time.perf_counter()
    cp = subprocess.run([sys.executable, str(REPO / "packaging" / "build.py")], cwd=REPO, capture_output=True,
                        text=True, timeout=3600)
    build_s = time.perf_counter() - t0
    if cp.returncode != 0:
        return {"status": "failed", "build_s": round(build_s, 1), "stderr_tail": cp.stderr[-3000:]}
    onedir = REPO / "dist" / "BlockCode-AI"
    size, count = _du(onedir)
    archives = sorted((REPO / "dist").glob("BlockCode-AI-*-linux-x64.zip"))
    out: dict[str, Any] = {"build_s": round(build_s, 1), "build_runs": 1, "onedir_bytes": size, "onedir_files": count,
                           "archive": archives[-1].name if archives else None,
                           "archive_bytes": archives[-1].stat().st_size if archives else None,
                           "pyinstaller": __import__("PyInstaller").__version__}
    m.value("desktop", "pyinstaller_build", "onedir", round(build_s * 1000, 1), "ms")
    m.value("desktop", "onedir_bytes", "onedir", size, "B")
    if archives:
        m.value("desktop", "archive_zip_bytes", "onedir", archives[-1].stat().st_size, "B")
    exe = onedir / "BlockCode-AI"
    times: list[float] = []
    rss: list[float] = []
    for i in range(repeats + warmup):
        d = Path(tempfile.mkdtemp(prefix="bc-perf-desk-"))
        proc, ms = start_backend(d, port + 4, cmd=[str(exe), "--port", str(port + 4), "--no-browser"])
        mem = rss_kib(proc.pid)
        _stop(proc)
        shutil.rmtree(d, ignore_errors=True)
        if i >= warmup:
            times.append(ms)
            rss.append(mem.get("VmRSS", 0) / 1024)
    out["time_to_health_ms"] = m.add("desktop", "time_to_health", "onedir", stats(times))
    out["rss_after_ready_mib"] = m.add("desktop", "rss_after_ready", "onedir", stats(rss, "MiB"))
    return out


PART_FUNCS: dict[str, Callable[[dict[str, Any]], dict[str, Any]]] = {
    "startup": part_startup, "api": part_api, "inprocess": part_inprocess, "admin": part_admin,
    "bundle": part_bundle, "ui": part_ui, "desktop": part_desktop,
}


def perf_environment() -> dict[str, Any]:
    env = environment()
    env.update(_node_versions())
    return env


def save(name: str, data: Any) -> Path:
    PERF_RESULTS.mkdir(parents=True, exist_ok=True)
    path = PERF_RESULTS / name
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1, default=str) + "\n", encoding="utf-8")
    return path


def save_metrics(rows: list[dict[str, Any]], parts: tuple[str, ...], tag: str = "") -> Path:
    path = PERF_RESULTS / f"perf_metrics{tag}.csv"
    old: list[dict[str, Any]] = []
    if path.is_file():  # части, которые в этом прогоне не запускались, сохраняются из прошлого прогона
        with path.open(encoding="utf-8", newline="") as fh:
            old = [r for r in csv.DictReader(fh) if r["part"] not in parts]
    fields = ["part", "metric", "project", "n", "unit", "median", "p95", "min", "max", "note", "run_at"]
    with path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in old + rows:
            w.writerow(r)
    return path


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--parts", default=",".join(DEFAULT_PARTS), help="части через запятую: " + ",".join(PARTS))
    ap.add_argument("--repeats", type=int, default=10)
    ap.add_argument("--warmup", type=int, default=1)
    ap.add_argument("--port", type=int, default=DEFAULT_PORT, help="используются порты port … port+4")
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--tag", default="", help="суффикс имён файлов результатов (например, before для замера «до»)")
    args = ap.parse_args(argv)
    tag = f"_{args.tag}" if args.tag else ""
    parts = tuple(p for p in args.parts.split(",") if p)
    unknown = set(parts) - set(PARTS)
    if unknown:
        ap.error(f"неизвестные части: {sorted(unknown)}")
    metrics = Metrics()
    projects = control_projects(args.seed)
    ctx: dict[str, Any] = {"repeats": args.repeats, "warmup": args.warmup, "port": args.port, "metrics": metrics,
                           "projects": projects}
    run_at = time.strftime("%Y-%m-%dT%H:%M:%S")
    env = perf_environment()
    save(f"perf_environment{tag}.json", {**env, "run_at": run_at, "repeats": args.repeats, "warmup": args.warmup,
                                   "seed": args.seed, "projects": {k: describe(v) for k, v in projects.items()}})
    try:
        for part in parts:
            print(f"== {part} ...", flush=True)
            t0 = time.perf_counter()
            data = PART_FUNCS[part](ctx)
            wall = round(time.perf_counter() - t0, 1)
            save(f"perf_{part}{tag}.json", {"part": part, "run_at": run_at, "repeats": args.repeats,
                                       "warmup": args.warmup, "seed": args.seed, "wall_s": wall, **data})
            print(f"   готово за {wall} с", flush=True)
    finally:
        if ctx.get("seeded_dir"):
            shutil.rmtree(ctx["seeded_dir"], ignore_errors=True)
        for r in metrics.rows:
            r["run_at"] = run_at
        save_metrics(metrics.rows, parts, tag)
    print(f"Результаты: {PERF_RESULTS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
