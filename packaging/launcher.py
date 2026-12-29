"""Точка входа настольной сборки BlockCode AI 2.0 (Windows .exe / Linux).

Запускает backend на 127.0.0.1 (локальный режим, без входа) и раздаёт собранный frontend из каталога `web/`
рядом с исполняемым файлом (IDE — по `/`), а если в сборку включён публичный сайт — каталог `site/`
(по `/site/`, Developer Center — `/site/docs/`), затем открывает браузер. Сеть наружу не открывается: только loopback.

Каталог данных: ``--data-dir`` > ``BLOCKCODE_DATA_DIR`` > ``~/.blockcode`` (Windows: ``%USERPROFILE%\\.blockcode``).
Он не входит в каталог программы: обновление поверх и удаление программы данные не затрагивают
(docs/DEPLOYMENT_GUIDE.md §10). Пути с пробелами и кириллицей поддерживаются.

Порт: если ``--port`` занят другим экземпляром BlockCode AI, открывается он (данные общие); если занят другой
программой — выбирается свободный порт с сообщением (``--strict-port`` — вместо этого завершиться с кодом 2).

Остановка: Ctrl+C / SIGTERM — сервер завершает запросы (до 10 с), затем завершаются дочерние процессы песочницы.
В Windows процесс помещается в объект задания (Job) с KILL_ON_JOB_CLOSE: при аварийном завершении лаунчера
(закрытие окна консоли, «Снять задачу») ОС завершает и дочерние процессы.

``--self-test``: запуск на свободном порту, проверки health/ready, index.html, сайт (если в сборке), проект,
запуск кода в песочнице, экспорт и импорт архива, удаление созданных проектов. Без ``--data-dir`` и
``BLOCKCODE_DATA_DIR`` используется временный каталог данных, который затем удаляется.
``--persist-check`` (вместе с ``--self-test``): оставить в каталоге данных проект-метку ``selftest-persist`` или
сообщить, что метка от прошлого запуска найдена (проверка «повторный запуск сохраняет данные»).
"""

from __future__ import annotations

import argparse
import io
import json
import multiprocessing
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import webbrowser
import zipfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

EXIT_OK = 0
EXIT_SELF_TEST_FAILED = 1
EXIT_PORT_BUSY = 2
EXIT_DATA_DIR = 3

PERSIST_MARKER = "selftest-persist"
_SERVICE = "blockcode-backend"


def _frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


def _base_dir() -> Path:
    if _frozen():
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent.parent / "frontend"


def web_dir() -> Path:
    return _base_dir() / ("web" if _frozen() else "dist")


def site_dir() -> Path:
    """Сборка сайта: `site/` в пакете или `website/dist` в репозитории (может отсутствовать)."""
    if _frozen():
        return _base_dir() / "site"
    return Path(__file__).resolve().parent.parent / "website" / "dist"


# ----------------------------------------------------------------------------------------- HTTP без прокси
# Только loopback: системные прокси (HTTP_PROXY) не должны перехватывать запросы к 127.0.0.1.
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http(method: str, url: str, *, body: bytes | None = None, headers: dict[str, str] | None = None,
         timeout: float = 30) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with _OPENER.open(req, timeout=timeout) as resp:
            return int(resp.status), resp.read()
    except urllib.error.HTTPError as exc:
        return int(exc.code), exc.read()


def http_json(method: str, url: str, payload: Any = None, timeout: float = 30) -> tuple[int, Any]:
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    status, raw = http(method, url, body=body, timeout=timeout,
                       headers={"Content-Type": "application/json"} if body is not None else {})
    try:
        return status, json.loads(raw.decode("utf-8")) if raw else None
    except ValueError:
        return status, raw.decode("utf-8", "replace")


# ----------------------------------------------------------------------------------------- каталог данных
def resolve_data_dir(cli_value: str | None, env: Mapping[str, str] | None = None) -> tuple[Path, bool]:
    """Каталог данных и признак «задан явно» (аргумент или переменная окружения)."""
    source: Mapping[str, str] = os.environ if env is None else env
    if cli_value:
        return Path(cli_value).expanduser(), True
    value = source.get("BLOCKCODE_DATA_DIR", "").strip()
    if value:
        return Path(value).expanduser(), True
    return Path.home() / ".blockcode", False


def ensure_data_dir(path: Path) -> str | None:
    """Создать каталог и проверить запись. None — всё в порядке, иначе понятное сообщение."""
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / f".launcher-{os.getpid()}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
    except OSError as exc:
        return (f"Каталог данных недоступен для записи: {path}\n  Причина: {exc.strerror or exc}\n"
                f"  Укажите другой каталог: --data-dir <путь> или переменная BLOCKCODE_DATA_DIR")
    return None


# ----------------------------------------------------------------------------------------- порт
def port_is_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        exclusive = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)
        if exclusive is not None:
            # Windows: без SO_EXCLUSIVEADDRUSE разрешена «совместная» привязка к уже занятому порту
            s.setsockopt(socket.SOL_SOCKET, exclusive, 1)
        else:
            # POSIX: как uvicorn — порт в TIME_WAIT после прошлого запуска свободен; слушающий сокет — занят
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def blockcode_on_port(port: int) -> dict[str, Any] | None:
    """Сведения health, если на порту уже работает BlockCode AI; иначе None."""
    try:
        status, body = http_json("GET", f"http://127.0.0.1:{port}/api/health", timeout=2)
    except (OSError, ValueError):
        return None
    if status == 200 and isinstance(body, dict) and body.get("service") == _SERVICE:
        return body
    return None


@dataclass
class PortChoice:
    port: int
    existing: dict[str, Any] | None = None  # уже запущенный экземпляр BlockCode AI на запрошенном порту
    message: str = ""


def choose_port(preferred: int, *, strict: bool, reuse_existing: bool) -> PortChoice | str:
    """Порт для сервера. Строка — сообщение об ошибке (порт занят при ``strict``)."""
    if not 1 <= preferred <= 65535:
        return f"Неверный номер порта: {preferred} (ожидается 1–65535)"
    if port_is_free(preferred):
        return PortChoice(preferred)
    existing = blockcode_on_port(preferred)
    if existing is not None and reuse_existing:
        return PortChoice(preferred, existing=existing,
                          message=f"BlockCode AI {existing.get('version', '')} уже запущен на порту {preferred}: "
                                  f"открываю его (второй сервер не запускается).")
    who = "другим экземпляром BlockCode AI" if existing is not None else "другой программой"
    if strict:
        return (f"Порт {preferred} занят {who}. Освободите порт или запустите с другим: --port <номер> "
                f"(без --strict-port свободный порт выбирается автоматически).")
    port = free_port()
    return PortChoice(port, message=f"Порт {preferred} занят {who}; используется свободный порт {port}.")


# ----------------------------------------------------------------------------------------- дочерние процессы
def kill_children_on_exit_windows() -> bool:
    """Windows: поместить процесс в Job с KILL_ON_JOB_CLOSE (дочерние процессы завершатся вместе с ним)."""
    if sys.platform != "win32":
        return False
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)  # type: ignore[attr-defined,unused-ignore]

    class IoCounters(ctypes.Structure):
        _fields_ = [(n, ctypes.c_ulonglong) for n in (
            "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
            "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class BasicLimit(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                    ("SchedulingClass", wintypes.DWORD)]

    class ExtendedLimit(ctypes.Structure):
        _fields_ = [("BasicLimitInformation", BasicLimit), ("IoInfo", IoCounters),
                    ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                    ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

    job_object_extended_limit_information = 9
    job_object_limit_kill_on_job_close = 0x2000
    kernel32.CreateJobObjectW.restype = wintypes.HANDLE
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    # Без argtypes ctypes передаёт дескрипторы как int: псевдодескриптор текущего процесса (-1 как
    # 0xFFFFFFFFFFFFFFFF) не помещается в C int и даёт OverflowError на 64-битной Windows.
    kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.POINTER(ExtendedLimit),
                                                wintypes.DWORD]
    kernel32.SetInformationJobObject.restype = wintypes.BOOL
    kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    kernel32.AssignProcessToJobObject.restype = wintypes.BOOL
    job = kernel32.CreateJobObjectW(None, None)
    if not job:
        return False
    info = ExtendedLimit()
    info.BasicLimitInformation.LimitFlags = job_object_limit_kill_on_job_close
    if not kernel32.SetInformationJobObject(job, job_object_extended_limit_information,
                                            ctypes.byref(info), ctypes.sizeof(info)):
        return False
    # Дескриптор задания намеренно не закрывается: он живёт до завершения процесса
    return bool(kernel32.AssignProcessToJobObject(job, kernel32.GetCurrentProcess()))


def stop_children(timeout: float = 5.0) -> int:
    """Завершить оставшиеся дочерние процессы (песочница). Возвращает число завершённых."""
    children = multiprocessing.active_children()
    for proc in children:
        proc.terminate()
    deadline = time.monotonic() + timeout
    for proc in children:
        proc.join(max(0.0, deadline - time.monotonic()))
        if proc.is_alive():
            proc.kill()
            proc.join(1)
    return len(children)


def install_stop_handlers() -> None:
    """SIGTERM (и SIGBREAK в Windows) — штатный выход с выполнением ``finally`` (остановка дочерних процессов).

    uvicorn на время работы перехватывает сигналы, завершает запросы и затем повторно посылает сигнал
    прежнему обработчику; без этого обработчика SIGTERM завершил бы процесс, минуя очистку.
    """
    import signal

    def _exit(signum: int, _frame: object) -> None:
        raise SystemExit(0)

    for name in ("SIGTERM", "SIGBREAK"):
        sig = getattr(signal, name, None)
        if sig is not None:
            signal.signal(sig, _exit)


# ----------------------------------------------------------------------------------------- самопроверка
@dataclass
class SelfTest:
    base: str
    check_site: bool
    persist_check: bool = False
    results: list[tuple[str, bool, str]] = field(default_factory=list)
    created: list[str] = field(default_factory=list)

    def check(self, name: str, fn: Callable[[], str]) -> bool:
        try:
            detail = fn()
            self.results.append((name, True, detail))
            return True
        except Exception as exc:  # noqa: BLE001 — любая ошибка шага = провал проверки с причиной
            self.results.append((name, False, f"{type(exc).__name__}: {exc}"))
            return False

    @property
    def ok(self) -> bool:
        return bool(self.results) and all(r[1] for r in self.results)

    # --- шаги
    def _health(self) -> str:
        status, body = http_json("GET", self.base + "api/health")
        assert status == 200 and body["status"] == "ok", (status, body)
        assert body["data_dir_writable"] is True, "каталог данных недоступен для записи"
        return f"version={body['version']}"

    def _ready(self) -> str:
        status, body = http_json("GET", self.base + "api/ready")
        assert status == 200 and body["status"] == "ready", (status, body)
        return f"mode={body['mode']}"

    def _index(self) -> str:
        status, raw = http("GET", self.base)
        assert status == 200 and b'<div id="root">' in raw, f"HTTP {status}"
        return "index.html"

    def _site(self) -> str:
        status, raw = http("GET", self.base + "site/docs/")
        assert status == 200 and b"Developer Center" in raw, f"HTTP {status}"
        return "/site/docs/"

    def _project(self) -> str:
        status, body = http_json("POST", self.base + "api/v2/projects",
                                 {"name": f"Самопроверка {uuid.uuid4().hex[:6]}", "template_id": "empty_python"})
        assert status == 200, (status, body)
        pid = str(body["id"])
        self.created.append(pid)
        return pid

    def _run(self) -> str:
        pid = self.created[0]
        code = "числа = [1, 2, 3, 4]\nprint('сумма', sum(числа))\n"
        status, body = http_json("PUT", f"{self.base}api/v2/projects/{pid}/files/content",
                                 {"path": "main.py", "content": code})
        assert status == 200, (status, body)
        status, body = http_json("POST", f"{self.base}api/v2/projects/{pid}/runs", {"entry": "main.py"},
                                 timeout=90)
        assert status == 200, (status, body)
        assert body["status"] == "ok" and body["stdout"].strip() == "сумма 10", body
        return f"status=ok, {body['duration_ms']:.0f} мс"

    def _export_import(self) -> str:
        pid = self.created[0]
        status, archive = http("GET", f"{self.base}api/v2/projects/{pid}/export")
        assert status == 200 and archive[:2] == b"PK", f"экспорт: HTTP {status}"
        with zipfile.ZipFile(io.BytesIO(archive)) as zf:
            assert zf.testzip() is None, "архив повреждён"
        boundary = uuid.uuid4().hex
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{pid}.bcproj.zip\"\r\n"
                "Content-Type: application/zip\r\n\r\n").encode() + archive + f"\r\n--{boundary}--\r\n".encode()
        status, raw = http("POST", self.base + "api/v2/projects/import", body=body,
                           headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        assert status == 200, (status, raw[:300])
        imported = json.loads(raw)["id"]
        self.created.append(imported)
        status, file = http_json("GET", f"{self.base}api/v2/projects/{imported}/files/content?path=main.py")
        assert status == 200 and "сумма" in file["content"], (status, file)
        return f"{len(archive)} байт, импортирован как {imported}"

    def _cleanup(self) -> str:
        for pid in list(self.created):
            status, body = http_json("DELETE", f"{self.base}api/v2/projects/{pid}?confirm={pid}")
            assert status == 200, (pid, status, body)
            self.created.remove(pid)
        return "созданные проекты удалены"

    def _persist(self) -> str:
        status, _ = http_json("GET", f"{self.base}api/v2/projects/{PERSIST_MARKER}")
        if status == 200:
            return "persist=found (данные прошлого запуска на месте)"
        status, body = http_json("POST", self.base + "api/v2/projects",
                                 {"name": "Метка самопроверки", "id": PERSIST_MARKER, "template_id": "empty_python"})
        assert status == 200 and body["id"] == PERSIST_MARKER, (status, body)
        return "persist=created"

    def run(self) -> bool:
        self.check("health", self._health)
        self.check("ready", self._ready)
        self.check("ide", self._index)
        if self.check_site:
            self.check("site", self._site)
        if self.check("project", self._project):
            self.check("run", self._run)
            self.check("export_import", self._export_import)
        self.check("cleanup", self._cleanup)
        if self.persist_check:
            self.check("persist", self._persist)
        return self.ok


# ----------------------------------------------------------------------------------------- запуск
# ----------------------------------------------------------------------------------------- окно программы
def window_available() -> bool:
    """Окно программы (pywebview: в Windows — встроенный движок WebView2). Без него — обычный браузер."""
    if sys.platform != "win32":
        return False
    try:
        import webview  # noqa: F401
    except Exception:  # noqa: BLE001 — нет пакета или его зависимостей: работаем через браузер
        return False
    return True


def run_window(url: str, data_dir: Path, title: str) -> bool:
    """Открыть IDE в окне программы и ждать его закрытия. False — окно открыть не удалось."""
    try:
        import webview

        webview.settings["ALLOW_DOWNLOADS"] = True  # экспорт проектов и файлов
        webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True
        webview.create_window(title, url, width=1440, height=900, min_size=(1024, 640))
        # Отдельное постоянное хранилище: localStorage (свои блоки, раскладка) сохраняется между запусками
        webview.start(private_mode=False, storage_path=str(data_dir / "window"))
        return True
    except Exception as exc:  # noqa: BLE001 — например, нет WebView2 Runtime: откроем браузер
        print(f"Окно программы не открылось ({exc}); IDE откроется в браузере.", file=sys.stderr, flush=True)
        return False


def _ensure_streams(data_dir: Path) -> None:
    """Сборка без консоли: stdout/stderr отсутствуют — сообщения пишутся в журнал в каталоге данных."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    log = open(data_dir / "blockcode.log", "a", encoding="utf-8", errors="backslashreplace")  # noqa: SIM115
    if sys.stdout is None:
        sys.stdout = log
    if sys.stderr is None:
        sys.stderr = log


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="BlockCode-AI", description="BlockCode AI 2.0 — локальный сервер и IDE")
    p.add_argument("--port", type=int, default=8765, help="порт на 127.0.0.1 (по умолчанию 8765)")
    p.add_argument("--strict-port", action="store_true", help="если порт занят — завершиться (код 2)")
    p.add_argument("--data-dir", help="каталог данных (иначе BLOCKCODE_DATA_DIR или ~/.blockcode)")
    p.add_argument("--no-browser", action="store_true", help="не открывать браузер и окно программы")
    p.add_argument("--browser", action="store_true",
                   help="открыть IDE в браузере вместо окна программы (окно — по умолчанию в Windows)")
    p.add_argument("--self-test", action="store_true", help="самопроверка и выход (код 0 — успех)")
    p.add_argument("--persist-check", action="store_true",
                   help="с --self-test: создать/найти проект-метку selftest-persist в каталоге данных")
    return p.parse_args(argv)


def _wait_started(server: Any, thread: threading.Thread, timeout: float = 30) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if server.started:
            return True
        if not thread.is_alive():
            return False
        time.sleep(0.05)
    return False


def main(argv: list[str] | None = None) -> int:
    multiprocessing.freeze_support()  # песочница исполнения использует spawn
    for stream in (sys.stdout, sys.stderr):
        if stream is None:
            continue
        # Консоль Windows с кодовой страницей без кириллицы: сообщения не должны ронять процесс
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(errors="backslashreplace")
    args = parse_args(argv)
    if args.persist_check and not args.self_test:
        print("--persist-check используется только вместе с --self-test", file=sys.stderr)
        return EXIT_SELF_TEST_FAILED
    kill_children_on_exit_windows()

    data_dir, explicit = resolve_data_dir(args.data_dir)
    temp_data: Path | None = None
    if args.self_test and not explicit:
        temp_data = Path(tempfile.mkdtemp(prefix="blockcode-selftest-"))
        data_dir = temp_data
    error = ensure_data_dir(data_dir)
    if error:
        print(error, file=sys.stderr)
        return EXIT_DATA_DIR
    _ensure_streams(data_dir)
    os.environ["BLOCKCODE_DATA_DIR"] = str(data_dir)
    os.environ.setdefault("BLOCKCODE_MODE", "local")
    os.environ.setdefault("BLOCKCODE_STATIC_DIR", str(web_dir()))
    site = site_dir()
    has_site = (site / "index.html").is_file()
    if has_site:
        os.environ.setdefault("BLOCKCODE_SITE_DIR", str(site))

    # Самопроверка не подключается к уже запущенному экземпляру, но соблюдает --strict-port
    choice = choose_port(args.port, strict=args.strict_port, reuse_existing=not args.self_test)
    if isinstance(choice, str):
        print(choice, file=sys.stderr)
        if temp_data is not None:
            shutil.rmtree(temp_data, ignore_errors=True)
        return EXIT_PORT_BUSY
    if choice.message:
        print(choice.message, flush=True)
    url = f"http://127.0.0.1:{choice.port}/"
    use_window = not args.no_browser and not args.browser and not args.self_test and window_available()
    if choice.existing is not None:
        if not args.no_browser and not (use_window and run_window(url, data_dir, "BlockCode AI")):
            webbrowser.open(url)
        print(f"BlockCode AI: {url}", flush=True)
        return EXIT_OK
    os.environ["BLOCKCODE_PORT"] = str(choice.port)

    import uvicorn
    from blockcode import __version__
    from blockcode.api.app import create_app

    config = uvicorn.Config(create_app(), host="127.0.0.1", port=choice.port, log_level="warning",
                            timeout_graceful_shutdown=10)
    server = uvicorn.Server(config)
    try:
        if args.self_test:
            return _self_test(server, url, data_dir, temp_data, has_site, args.persist_check)
        print(f"BlockCode AI {__version__}: {url}  (Ctrl+C — остановить)", flush=True)
        print(f"Каталог данных: {data_dir}", flush=True)
        if use_window:
            return _serve_with_window(server, url, data_dir, f"BlockCode AI {__version__}")
        if not args.no_browser:
            threading.Timer(1.5, lambda: webbrowser.open(url)).start()
        install_stop_handlers()
        try:
            server.run()
        except KeyboardInterrupt:
            pass
        finally:
            stopped = stop_children()
            print(f"BlockCode AI остановлен (дочерних процессов завершено: {stopped}).", flush=True)
        return EXIT_OK
    finally:
        stop_children()


def _serve_with_window(server: Any, url: str, data_dir: Path, title: str) -> int:
    """Сервер в фоновом потоке, окно — в главном (так требует WebView2). Закрыли окно — сервер остановлен."""
    thread = threading.Thread(target=server.run, name="blockcode-server", daemon=True)
    thread.start()
    if not _wait_started(server, thread):
        print("Сервер BlockCode AI не запустился", file=sys.stderr, flush=True)
        return EXIT_SELF_TEST_FAILED
    if not run_window(url, data_dir, title):
        # Нет окна — браузер; сервер работает до Ctrl+C / завершения процесса
        webbrowser.open(url)
        try:
            while thread.is_alive():
                thread.join(0.5)
        except KeyboardInterrupt:
            pass
    server.should_exit = True
    thread.join(15)
    stopped = stop_children()
    print(f"BlockCode AI остановлен (дочерних процессов завершено: {stopped}).", flush=True)
    return EXIT_OK


def _self_test(server: Any, url: str, data_dir: Path, temp_data: Path | None, has_site: bool,
               persist_check: bool) -> int:
    thread = threading.Thread(target=server.run, name="blockcode-server", daemon=True)
    thread.start()
    test = SelfTest(url, check_site=has_site and os.environ.get("BLOCKCODE_SITE_DIR") == str(site_dir()),
                    persist_check=persist_check)
    if not _wait_started(server, thread):
        test.results.append(("start", False, "сервер не запустился за 30 с"))
    else:
        test.run()
    server.should_exit = True
    thread.join(timeout=15)
    stopped = not thread.is_alive()
    test.results.append(("shutdown", stopped, "сервер остановлен" if stopped else "сервер не остановился за 15 с"))
    stop_children()
    if temp_data is not None:
        from blockcode.storage.db import reset_connections

        reset_connections()
        shutil.rmtree(temp_data, ignore_errors=True)
        gone = not temp_data.exists()
        test.results.append(("temp_data_removed", gone, str(temp_data)))
    for name, ok, detail in test.results:
        print(f"  {'ok  ' if ok else 'FAIL'} {name}: {detail}")
    site_note = "site: нет в сборке"
    for name, ok, _ in test.results:
        if name == "site":
            site_note = "site: OK" if ok else "site: FAILED"
    print("SELF-TEST", "OK" if test.ok else "FAILED", f"data_dir={data_dir}", site_note)
    return EXIT_OK if test.ok else EXIT_SELF_TEST_FAILED


if __name__ == "__main__":
    sys.exit(main())
