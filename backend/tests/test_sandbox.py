"""Тесты изолированного запуска (отдельный процесс multiprocessing spawn)."""

from __future__ import annotations

import os
import threading
import time
from typing import Any

import pytest

from blockcode.core.sandbox import IS_POSIX, Limits, RunResult, run_isolated


def test_runs_in_separate_process_and_streams_events() -> None:
    seen: list[dict[str, Any]] = []
    threads: set[int] = set()

    def on_event(ev: dict[str, Any]) -> None:
        seen.append(ev)
        threads.add(threading.get_ident())

    r = run_isolated({"main.py": "def sq(x):\n    return x * x\nprint(sq(7))\n"}, "main.py", on_event=on_event)
    assert isinstance(r, RunResult)
    assert r.status == "ok" and r.stdout == "49\n"
    assert r.mode == "live"
    assert [e["seq"] for e in seen] == [e.seq for e in r.events]
    assert seen[0]["kind"] == "start" and seen[-1]["kind"] == "end"
    assert threads == {threading.get_ident()}  # on_event вызывается в потоке вызывающего
    assert r.calls == [("main", "main.sq", 1)]


def test_recorded_mode_and_reproducible_across_processes() -> None:
    src = "words = {'груша', 'яблоко', 'слива', 'вишня'}\nfor w in words:\n    print(w)\n"
    r1 = run_isolated({"main.py": src}, "main.py")
    r2 = run_isolated({"main.py": src}, "main.py")
    assert r1.mode == "recorded" and r1.status == "ok"
    assert r1.stdout == r2.stdout
    strip = [e.model_dump(exclude={"t_ms"}) for e in r1.events]
    assert strip == [e.model_dump(exclude={"t_ms"}) for e in r2.events]
    assert r1.run_id != r2.run_id


def test_interpreter_timeout_inside_process() -> None:
    t0 = time.monotonic()
    r = run_isolated({"main.py": "while True:\n    x = 1\n"}, "main.py",
                     limits=Limits(timeout_s=0.5, max_steps=20_000_000))
    assert r.status == "timeout"
    assert time.monotonic() - t0 < 10


def test_hard_kill_when_native_code_hangs() -> None:
    # Модульное возведение в огромную степень выполняется в нативном коде без шагов интерпретатора:
    # остановить его может только жёсткое завершение процесса (тайм-аут + 1 с).
    src = "x = pow(3, 1 << 99990, 10 ** 4000)\nprint('done')\n"
    t0 = time.monotonic()
    r = run_isolated({"main.py": src}, "main.py", limits=Limits(timeout_s=0.5))
    elapsed = time.monotonic() - t0
    assert r.status == "timeout"
    assert r.error is not None and "принудительно" in r.error.message
    assert r.stdout == ""
    assert elapsed < 15


def test_cancel_event_stops_process() -> None:
    cancel = threading.Event()
    got: list[dict[str, Any]] = []

    def on_event(ev: dict[str, Any]) -> None:
        got.append(ev)
        if len(got) >= 20:
            cancel.set()

    r = run_isolated({"main.py": "i = 0\nwhile True:\n    i += 1\n"}, "main.py",
                     limits=Limits(timeout_s=30, max_steps=10_000_000), on_event=on_event, cancel=cancel)
    assert r.status == "cancelled"
    assert len(r.events) >= 20


@pytest.mark.skipif(not IS_POSIX, reason="rlimit доступен только на POSIX")
def test_memory_limit_rlimit() -> None:
    src = "rows = [[0] * 100000 for _ in range(100000)]\n"
    r = run_isolated({"main.py": src}, "main.py",
                     limits=Limits(timeout_s=10, max_steps=10_000_000, memory_mb=256))
    assert r.status == "limit"
    assert r.error is not None and "памят" in r.error.message


def test_errors_and_unsupported_through_sandbox() -> None:
    r = run_isolated({"main.py": "import socket\n"}, "main.py")
    assert r.status == "unsupported" and r.unsupported[0].construct == "import"
    r2 = run_isolated({"main.py": "x = 1 +\n"}, "main.py")
    assert r2.status == "syntax_error"
    r3 = run_isolated({"main.py": "print('a')\nraise ValueError('плохо')\n"}, "main.py")
    assert r3.status == "error" and r3.stdout == "a\n"
    assert r3.error is not None and r3.error.type == "ValueError" and r3.error.line == 2


def test_parent_environment_untouched() -> None:
    before = os.environ.get("PYTHONHASHSEED")
    run_isolated({"main.py": "print(1)\n"}, "main.py")
    assert os.environ.get("PYTHONHASHSEED") == before
