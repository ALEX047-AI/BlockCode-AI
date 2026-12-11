"""Пауза Live Execution (RQ-022-02): настоящая пауза изолированного процесса между шагами интерпретатора."""

from __future__ import annotations

import threading
import time
from typing import Any

from blockcode.core.interpreter import Limits, PauseControl, run_program
from blockcode.core.sandbox import RunControl, run_isolated

LOOP = "total = 0\nfor i in range(400000):\n    total += i\nprint(total)\n"
BIG = Limits(timeout_s=30, max_steps=5_000_000, max_events=50_000)


def _wait(pred: Any, timeout: float = 20.0) -> None:
    t = time.monotonic()
    while not pred():
        if time.monotonic() - t > timeout:
            raise AssertionError("условие не выполнилось вовремя")
        time.sleep(0.01)


def test_interpreter_pause_blocks_steps_and_events():
    pause = PauseControl()
    events: list[dict[str, Any]] = []
    controls: list[dict[str, Any]] = []
    out: dict[str, Any] = {}

    def on_event(ev: dict[str, Any]) -> None:
        events.append(ev)
        if len(events) == 30:
            pause.request_pause()

    th = threading.Thread(target=lambda: out.setdefault("r", run_program(
        {"main.py": LOOP}, "main.py", limits=BIG, on_event=on_event, pause=pause, on_control=controls.append)))
    th.start()
    _wait(lambda: controls and controls[-1]["state"] == "paused")
    n = len(events)
    steps = controls[-1]["steps"]
    time.sleep(0.4)
    assert len(events) == n, "во время паузы события не порождаются"
    assert th.is_alive()
    pause.resume()
    th.join(30)
    r = out["r"]
    assert r.status == "ok" and r.stdout.strip() == str(sum(range(400000)))
    assert r.pauses == 1 and r.paused_ms >= 350
    assert controls[-1]["state"] == "running" and controls[-1]["steps"] == steps
    assert r.steps > steps


def test_isolated_pause_and_resume():
    control = RunControl()
    events: list[dict[str, Any]] = []
    controls: list[dict[str, Any]] = []
    out: dict[str, Any] = {}

    def on_event(ev: dict[str, Any]) -> None:
        events.append(ev)
        if len(events) == 50:
            control.pause()

    th = threading.Thread(target=lambda: out.setdefault("r", run_isolated(
        {"main.py": LOOP}, "main.py", limits=BIG, on_event=on_event, control=control,
        on_control=controls.append)))
    th.start()
    _wait(lambda: control.state == "paused")
    time.sleep(0.2)  # события, уже находящиеся в канале, успевают дойти
    n = len(events)
    time.sleep(0.8)
    assert len(events) == n, "счётчик событий не растёт во время паузы"
    assert control.resume() == "resuming"
    th.join(60)
    r = out["r"]
    assert r.status == "ok", r.error
    assert r.pauses == 1 and r.paused_ms >= 800
    assert [c["state"] for c in controls] == ["paused", "running"]
    assert control.state == "finished"


def test_pause_does_not_bypass_limits():
    """Пауза ограничена max_pause_s: запуск, который не продолжили, завершается статусом timeout."""
    control = RunControl()
    out: dict[str, Any] = {}
    limits = Limits(timeout_s=30, max_steps=5_000_000, max_events=50_000, max_pause_s=0.5)

    def on_event(ev: dict[str, Any]) -> None:
        if ev["seq"] == 20:
            control.pause()

    t0 = time.monotonic()
    th = threading.Thread(target=lambda: out.setdefault("r", run_isolated(
        {"main.py": LOOP}, "main.py", limits=limits, on_event=on_event, control=control)))
    th.start()
    th.join(30)
    r = out["r"]
    assert r.status == "timeout" and r.error is not None and r.error.type == "PauseLimit"
    assert time.monotonic() - t0 < 25
    assert r.paused_ms >= 450


def test_pause_time_not_counted_in_timeout():
    """Время паузы не входит в тайм-аут исполнения (пауза дольше timeout_s не убивает запуск)."""
    pause = PauseControl()
    out: dict[str, Any] = {}
    limits = Limits(timeout_s=1, max_steps=5_000_000, max_events=50_000, max_pause_s=10)
    prog = "x = 0\nfor i in range(2000):\n    x += i\nprint(x)\n"

    def on_event(ev: dict[str, Any]) -> None:
        if ev["seq"] == 5:
            pause.request_pause()
            threading.Timer(1.5, pause.resume).start()

    out["r"] = run_program({"main.py": prog}, "main.py", limits=limits, on_event=on_event, pause=pause)
    r = out["r"]
    assert r.status == "ok", r.error
    assert r.paused_ms >= 1400 and r.duration_ms < 1000


def test_pause_api(make_project, client):
    from blockcode.execution import runs
    from blockcode.storage import projects as store

    pid = make_project()["id"]
    store.write_files(pid, [("main.py", LOOP)], source="code", message="m")
    r = client.post(f"/api/v2/projects/{pid}/runs/run_nope/pause")
    assert r.status_code == 409 and r.json()["error"]["code"] == "run_not_active"
    prep = runs.prepare_project_run(pid, limits={"max_steps": 5_000_000, "max_events": 50_000, "timeout_s": 30})
    events: list[dict[str, Any]] = []
    controls: list[dict[str, Any]] = []
    out: dict[str, Any] = {}
    th = threading.Thread(target=lambda: out.setdefault("r", runs.execute_prepared(
        prep, run_id="run_pausetest0001", mode="live", on_event=events.append, on_control=controls.append)))
    th.start()
    _wait(lambda: len(events) > 10)
    r = client.post(f"/api/v2/projects/{pid}/runs/run_pausetest0001/pause")
    assert r.status_code == 200 and r.json()["state"] in ("pausing", "paused")
    _wait(lambda: client.get(f"/api/v2/projects/{pid}/runs/run_pausetest0001/state").json()["state"] == "paused")
    other = make_project(name="Другой")["id"]
    assert client.post(f"/api/v2/projects/{other}/runs/run_pausetest0001/resume").status_code == 409
    time.sleep(0.2)
    n = len(events)
    time.sleep(0.5)
    assert len(events) == n
    r = client.post(f"/api/v2/projects/{pid}/runs/run_pausetest0001/resume")
    assert r.status_code == 200 and r.json()["state"] == "resuming"
    th.join(60)
    assert out["r"].status == "ok" and out["r"].pauses == 1
    saved = client.get(f"/api/v2/projects/{pid}/runs/run_pausetest0001").json()
    assert saved["paused_ms"] >= 500 and saved["revision"] == store.current_revision(pid)
    assert client.post(f"/api/v2/projects/{pid}/runs/run_pausetest0001/pause").status_code == 409
    exported = client.get(f"/api/v2/projects/{pid}/runs/run_pausetest0001/export")
    body = exported.json()
    assert body["format"] == "blockcode-trace/1" and body["events"] and body["file_versions"]["main.py"]
    assert "attachment" in exported.headers["content-disposition"]


def test_cancel_while_paused():
    control = RunControl()
    cancel = threading.Event()
    out: dict[str, Any] = {}

    def on_event(ev: dict[str, Any]) -> None:
        if ev["seq"] == 20:
            control.pause()

    th = threading.Thread(target=lambda: out.setdefault("r", run_isolated(
        {"main.py": LOOP}, "main.py", limits=BIG, on_event=on_event, control=control, cancel=cancel)))
    th.start()
    _wait(lambda: control.state == "paused")
    cancel.set()
    th.join(10)
    assert out["r"].status == "cancelled"
