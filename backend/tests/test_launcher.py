"""Настольный лаунчер packaging/launcher.py: каталог данных, занятый порт, дочерние процессы, самопроверка.

Самопроверка запускается отдельным процессом из исходников (как собранный exe, но без PyInstaller):
каталог данных с пробелом и кириллицей, повторный запуск сохраняет данные, временный каталог удаляется.
"""

from __future__ import annotations

import http.server
import importlib.util
import json
import multiprocessing
import os
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "packaging" / "launcher.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("bc_launcher", LAUNCHER)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules["bc_launcher"] = mod
    spec.loader.exec_module(mod)
    return mod


launcher = _load()


def test_data_dir_precedence(tmp_path: Path) -> None:
    assert launcher.resolve_data_dir("/x/cli", {"BLOCKCODE_DATA_DIR": "/x/env"}) == (Path("/x/cli"), True)
    assert launcher.resolve_data_dir(None, {"BLOCKCODE_DATA_DIR": " /x/env "}) == (Path("/x/env"), True)
    path, explicit = launcher.resolve_data_dir(None, {})
    assert path == Path.home() / ".blockcode" and explicit is False


def test_ensure_data_dir_space_cyrillic_and_error(tmp_path: Path) -> None:
    target = tmp_path / "Мои данные" / "BlockCode AI"
    assert launcher.ensure_data_dir(target) is None
    assert target.is_dir() and list(target.iterdir()) == []  # проба записи удалена
    blocker = tmp_path / "файл"
    blocker.write_text("x", encoding="utf-8")
    msg = launcher.ensure_data_dir(blocker / "data")
    assert msg is not None and "Каталог данных недоступен" in msg and "--data-dir" in msg


@pytest.fixture
def busy_port() -> Iterator[int]:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.bind(("127.0.0.1", 0))
    s.listen(1)
    try:
        yield int(s.getsockname()[1])
    finally:
        s.close()


def test_choose_port_free() -> None:
    port = launcher.free_port()
    choice = launcher.choose_port(port, strict=True, reuse_existing=True)
    assert isinstance(choice, launcher.PortChoice) and choice.port == port and not choice.message


def test_choose_port_busy_foreign(busy_port: int) -> None:
    choice = launcher.choose_port(busy_port, strict=False, reuse_existing=True)
    assert isinstance(choice, launcher.PortChoice)
    assert choice.port != busy_port and choice.existing is None
    assert f"Порт {busy_port} занят другой программой" in choice.message
    strict = launcher.choose_port(busy_port, strict=True, reuse_existing=True)
    assert isinstance(strict, str) and "--port" in strict
    assert isinstance(launcher.choose_port(0, strict=False, reuse_existing=True), str)


class _FakeHealth(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        body = json.dumps({"status": "ok", "service": "blockcode-backend", "version": "9.9.9"}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


def test_choose_port_reuses_running_blockcode() -> None:
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _FakeHealth)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        port = int(srv.server_address[1])
        choice = launcher.choose_port(port, strict=True, reuse_existing=True)
        assert isinstance(choice, launcher.PortChoice)
        assert choice.port == port and choice.existing is not None and "уже запущен" in choice.message
        other = launcher.choose_port(port, strict=False, reuse_existing=False)
        assert isinstance(other, launcher.PortChoice) and other.port != port
        assert "другим экземпляром BlockCode AI" in other.message
    finally:
        srv.shutdown()
        srv.server_close()


def _sleep_forever() -> None:  # pragma: no cover — исполняется в дочернем процессе
    time.sleep(600)


def test_stop_children_terminates_sandbox_like_processes() -> None:
    ctx = multiprocessing.get_context("spawn")
    proc = ctx.Process(target=_sleep_forever, daemon=True)
    proc.start()
    assert proc.is_alive()
    assert launcher.stop_children(timeout=10) >= 1
    assert not proc.is_alive()


def _run_self_test(tmp_path: Path, *extra: str, data_dir: Path | None) -> subprocess.CompletedProcess[str]:
    web = tmp_path / "web"
    web.mkdir(exist_ok=True)
    (web / "index.html").write_text('<!doctype html><div id="root"></div>', encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if not k.startswith("BLOCKCODE_")}
    env.update({"PYTHONPATH": str(ROOT / "backend"), "BLOCKCODE_STATIC_DIR": str(web), "PYTHONUTF8": "1",
                "TMPDIR": str(tmp_path), "TEMP": str(tmp_path), "TMP": str(tmp_path)})
    if data_dir is not None:
        env["BLOCKCODE_DATA_DIR"] = str(data_dir)
    return subprocess.run([sys.executable, str(LAUNCHER), "--self-test", "--port", str(launcher.free_port()),
                           *extra], capture_output=True, text=True, encoding="utf-8", env=env, timeout=240)


def test_self_test_persists_data_across_runs(tmp_path: Path) -> None:
    data = tmp_path / "Каталог с пробелом" / "данные BlockCode"
    first = _run_self_test(tmp_path, "--persist-check", data_dir=data)
    assert first.returncode == 0, first.stdout + first.stderr
    for step in ("health", "ready", "ide", "project", "run", "export_import", "cleanup", "shutdown"):
        assert f"ok   {step}:" in first.stdout, first.stdout
    assert "persist=created" in first.stdout and "SELF-TEST OK" in first.stdout
    assert (data / "blockcode.db").is_file()
    second = _run_self_test(tmp_path, "--persist-check", data_dir=data)
    assert second.returncode == 0, second.stdout + second.stderr
    assert "persist=found" in second.stdout


def test_self_test_temp_data_dir_removed(tmp_path: Path) -> None:
    out = _run_self_test(tmp_path, data_dir=None)
    assert out.returncode == 0, out.stdout + out.stderr
    assert "ok   temp_data_removed:" in out.stdout
    assert not list(tmp_path.glob("blockcode-selftest-*"))


def test_self_test_strict_port_busy(busy_port: int, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Замечание проверки на Windows 11: --self-test игнорировал --strict-port и возвращал 0
    for name in ("BLOCKCODE_DATA_DIR", "BLOCKCODE_MODE", "BLOCKCODE_STATIC_DIR", "BLOCKCODE_SITE_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(launcher.tempfile, "tempdir", str(tmp_path))
    code = launcher.main(["--self-test", "--strict-port", "--port", str(busy_port)])
    assert code == launcher.EXIT_PORT_BUSY
    assert not list(tmp_path.glob("blockcode-selftest-*"))


def test_persist_check_requires_self_test() -> None:
    assert launcher.main(["--persist-check"]) == launcher.EXIT_SELF_TEST_FAILED


@pytest.mark.skipif(sys.platform == "win32", reason="SIGTERM в Windows не доставляется процессу так же, как в POSIX")
def test_sigterm_stops_gracefully(tmp_path: Path) -> None:
    import signal
    import urllib.request

    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text('<div id="root"></div>', encoding="utf-8")
    port = launcher.free_port()
    env = {k: v for k, v in os.environ.items() if not k.startswith("BLOCKCODE_")}
    env.update({"PYTHONPATH": str(ROOT / "backend"), "BLOCKCODE_STATIC_DIR": str(web),
                "BLOCKCODE_DATA_DIR": str(tmp_path / "данные"), "PYTHONUTF8": "1"})
    proc = subprocess.Popen([sys.executable, str(LAUNCHER), "--port", str(port), "--no-browser"],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", env=env)
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        deadline = time.monotonic() + 60
        while True:
            try:
                with opener.open(f"http://127.0.0.1:{port}/api/health", timeout=2) as r:
                    if r.status == 200:
                        break
            except OSError:
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.2)
        proc.send_signal(signal.SIGTERM)
        out, _ = proc.communicate(timeout=30)
    finally:
        if proc.poll() is None:
            proc.kill()
    assert proc.returncode == 0, out
    assert "BlockCode AI остановлен" in out
    assert launcher.port_is_free(port)


def test_window_only_in_windows(monkeypatch):
    """Окно программы (pywebview) — только в Windows; в остальных системах IDE открывается в браузере."""
    monkeypatch.setattr(launcher.sys, "platform", "linux")
    assert launcher.window_available() is False


def test_streams_without_console_go_to_log(tmp_path, monkeypatch):
    """Сборка без консоли: sys.stdout/sys.stderr = None — сообщения пишутся в blockcode.log каталога данных."""
    monkeypatch.setattr(launcher.sys, "stdout", None)
    monkeypatch.setattr(launcher.sys, "stderr", None)
    launcher._ensure_streams(tmp_path)
    print("проверка журнала", file=launcher.sys.stdout, flush=True)
    launcher.sys.stdout.close()
    assert "проверка журнала" in (tmp_path / "blockcode.log").read_text(encoding="utf-8")
