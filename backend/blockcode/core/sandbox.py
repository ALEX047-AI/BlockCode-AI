"""Изолированный запуск ограниченного интерпретатора (контракт §8).

Модель безопасности (подробно — docs/OPE/EXECUTION_ENGINE.md):

1. **Язык.** Пользовательский код исполняется AST-интерпретатором
   (:mod:`blockcode.core.interpreter`), а не ``exec``/``eval``. Пользователю недоступны
   файлы, сокеты, ``os``/``sys``, интроспекция и dunder-атрибуты: таких объектов просто нет
   в пространстве имён интерпретатора.
2. **Процесс.** Каждый запуск — отдельный процесс ``multiprocessing`` (метод ``spawn``):
   падение, утечка памяти или зависание в нативном коде не затрагивают сервер.
3. **Ресурсы ОС (только POSIX).** В дочернем процессе ``resource.setrlimit``:
   ``RLIMIT_AS`` = ``memory_mb``, ``RLIMIT_CPU`` ≈ тайм-аут + запас, ``RLIMIT_NOFILE`` — малый,
   ``RLIMIT_FSIZE`` = 0 (запись в файлы невозможна); на Linux ``oom_score_adj`` = 1000 (при нехватке
   памяти контейнера первым завершается процесс программы, а не сервер). Сетевая изоляция на уровне ОС
   (namespaces/seccomp) НЕ применяется: отсутствие сети обеспечивается тем, что
   интерпретатор не предоставляет никаких сетевых API.
4. **Тайм-аут.** Интерпретатор сам останавливается по ``timeout_s``; родитель дополнительно
   жёстко убивает процесс через ``timeout_s + 1`` с (защита от зависания в нативном коде).
5. **Windows.** ``resource`` недоступен: остаются отдельный процесс и жёсткий тайм-аут.

События трассы передаются из дочернего процесса через ``Pipe`` по мере исполнения и
пробрасываются в ``on_event`` (режим ``live``). Отмена — через ``cancel: threading.Event``:
процесс завершается, результат получает статус ``cancelled`` с уже полученными событиями.
"""

from __future__ import annotations

import io
import multiprocessing
import os
import sys
import threading
import time
import traceback
from collections.abc import Callable
from datetime import UTC, datetime
from multiprocessing.connection import Connection
from typing import Any, Literal

from .interpreter import (
    DEFAULT_SEED,
    ExecEvent,
    Limits,
    PauseControl,
    RunError,
    RunResult,
    new_run_id,
    run_program,
)
from .upg import file_version

__all__ = ["Limits", "RunControl", "RunResult", "run_isolated", "IS_POSIX"]

IS_POSIX = os.name == "posix"
HARD_KILL_GRACE_S = 1.0
STARTUP_ALLOWANCE_S = 20.0  # запуск интерпретатора Python в новом процессе (spawn) до первого события
_env_lock = threading.Lock()


def _apply_rlimits(limits: Limits) -> list[str]:
    """Ограничения ресурсов ОС в дочернем процессе (POSIX). Возвращает применённые лимиты."""
    applied: list[str] = []
    if sys.platform == "win32" or not IS_POSIX:
        # На Windows модуля resource нет: изоляция — отдельный процесс и тайм-аут.
        return applied
    import resource
    import signal

    def setl(name: str, soft: int, hard: int | None = None) -> None:
        res = getattr(resource, name, None)
        if res is None:
            return
        hard = soft if hard is None else hard
        try:
            _cur_soft, cur_hard = resource.getrlimit(res)
            if cur_hard != resource.RLIM_INFINITY:
                soft, hard = min(soft, cur_hard), min(hard, cur_hard)
            resource.setrlimit(res, (soft, hard))
            applied.append(name)
        except (ValueError, OSError):
            pass

    # Запись в файл сверх лимита → EFBIG вместо сигнала, завершающего процесс
    try:
        signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
    except (AttributeError, ValueError, OSError):
        pass
    setl("RLIMIT_AS", int(limits.memory_mb) * 1024 * 1024)
    cpu = int(limits.timeout_s) + 2
    setl("RLIMIT_CPU", cpu, cpu + 1)
    setl("RLIMIT_FSIZE", 0)
    setl("RLIMIT_NOFILE", 32)
    setl("RLIMIT_CORE", 0)
    if sys.platform.startswith("linux"):
        # При нехватке памяти в контейнере (лимит cgroup) ядро должно завершить процесс пользовательской
        # программы, а не сервер: повышать свой oom_score_adj процесс может без привилегий.
        try:
            with open("/proc/self/oom_score_adj", "w", encoding="ascii") as fh:
                fh.write("1000")
            applied.append("oom_score_adj")
        except OSError:
            pass
    return applied


class RunControl:
    """Управление активным изолированным запуском со стороны родителя: пауза и продолжение.

    Команды передаются в дочерний процесс по отдельному каналу (Pipe родитель → потомок); поток в
    потомке меняет :class:`~blockcode.core.interpreter.PauseControl`, а интерпретатор проверяет его между
    шагами. Фактическое состояние (``paused``/``running``) приходит от потомка сообщением ``control``.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pending: list[str] = []
        self.state: Literal["running", "pausing", "paused", "resuming", "finished"] = "running"
        self.paused_ms = 0.0

    def pause(self) -> str:
        with self._lock:
            if self.state in ("running", "resuming"):
                self._pending.append("pause")
                self.state = "pausing"
            return self.state

    def resume(self) -> str:
        with self._lock:
            if self.state in ("paused", "pausing"):
                self._pending.append("resume")
                self.state = "resuming"
            return self.state

    def take(self) -> list[str]:
        with self._lock:
            out, self._pending = self._pending, []
            return out

    def _set(self, state: Literal["running", "paused", "finished"], paused_ms: float | None = None) -> None:
        with self._lock:
            if paused_ms is not None:
                self.paused_ms = paused_ms
            if state == "finished":
                self.state = "finished"
            elif state == "paused":
                # resume уже отправлен — потомок его ещё не обработал
                self.state = "resuming" if self.state == "resuming" else "paused"
            else:
                self.state = "pausing" if self.state == "pausing" else "running"


def _control_reader(ctl: Connection, pause: PauseControl) -> None:
    """Поток дочернего процесса: команды паузы из канала управления."""
    while True:
        try:
            cmd = ctl.recv()
        except (EOFError, OSError):
            pause.resume()  # родитель закрыл канал — паузу не держим
            return
        if cmd == "pause":
            pause.request_pause()
        elif cmd == "resume":
            pause.resume()


def _child_main(conn: Connection, files: dict[str, str], entry: str, stdin: list[str] | None,
                limits_data: dict[str, Any], run_id: str, project_id: str | None, mode: str, seed: int,
                ctl: Connection | None = None) -> None:
    """Точка входа дочернего процесса: rlimit → интерпретатор → события и результат в Pipe."""
    # Вывод самого процесса (не пользователя) не пишется в файлы родителя
    sys.stdout = io.StringIO()
    sys.stderr = io.StringIO()
    limits = Limits.model_validate(limits_data)
    try:
        _apply_rlimits(limits)

        def send_event(ev: dict[str, Any]) -> None:
            conn.send(("event", ev))

        def send_control(info: dict[str, Any]) -> None:
            conn.send(("control", info))

        pause: PauseControl | None = None
        if ctl is not None:
            pause = PauseControl()
            threading.Thread(target=_control_reader, args=(ctl, pause), name="bc-control", daemon=True).start()
        result = run_program(files, entry, stdin=stdin, limits=limits, on_event=send_event, run_id=run_id,
                             project_id=project_id, mode=mode,  # type: ignore[arg-type]
                             seed=seed, pause=pause, on_control=send_control if pause is not None else None)
        data = result.model_dump(mode="json", exclude={"events"})
        conn.send(("result", data))
    except MemoryError:
        try:
            conn.send(("crash", {"type": "MemoryLimit",
                                 "message": "Недостаточно памяти: превышен лимит памяти процесса."}))
        except Exception:
            pass
    except BaseException as e:  # noqa: BLE001 - сообщаем родителю о любой внутренней ошибке
        try:
            conn.send(("crash", {"type": "InternalError",
                                 "message": f"Внутренняя ошибка исполнителя: {type(e).__name__}",
                                 "detail": traceback.format_exc(limit=5)[-2000:]}))
        except Exception:
            pass
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _partial_result(status: str, message: str, err_type: str, *, run_id: str, entry: str,
                    files: dict[str, str], limits: Limits, events: list[dict[str, Any]], started_at: str,
                    t0: float, project_id: str | None, mode: str, paused_ms: float = 0.0) -> RunResult:
    """Результат, собранный родителем, когда дочерний процесс не вернул итог (kill/отмена/сбой)."""
    stdout = "".join(ev.get("text") or "" for ev in events if ev.get("kind") == "stdout")
    last = events[-1] if events else None
    return RunResult(
        run_id=run_id, project_id=project_id, mode=mode,  # type: ignore[arg-type]
        status=status,  # type: ignore[arg-type]
        entry=entry, stdout=stdout,
        error=RunError(type=err_type, message=message, file=(last or {}).get("file") or entry,
                       line=(last or {}).get("line") or 0),
        events=[ExecEvent.model_validate(ev) for ev in events], events_truncated=True,
        steps=0, duration_ms=round((time.monotonic() - t0) * 1000, 3),
        file_versions={p: file_version(c) for p, c in files.items()}, limits=limits, started_at=started_at,
        paused_ms=round(paused_ms, 3))


def run_isolated(files: dict[str, str], entry: str, *, stdin: list[str] | None = None,
                 limits: Limits | None = None, on_event: Callable[[dict[str, Any]], None] | None = None,
                 cancel: threading.Event | None = None, run_id: str | None = None,
                 project_id: str | None = None, mode: Literal["live", "recorded"] | None = None,
                 seed: int = DEFAULT_SEED, control: RunControl | None = None,
                 on_control: Callable[[dict[str, Any]], None] | None = None) -> RunResult:
    """Исполняет программу в отдельном процессе с лимитами; без сети и без записи на диск.

    ``on_event`` вызывается в потоке вызывающего для каждого события по мере исполнения
    (тогда по умолчанию ``mode="live"``). ``cancel`` — событие отмены. ``control`` — пауза/продолжение
    (``on_control`` получает подтверждения потомка ``{state: "paused"|"running", steps, file, line, ...}``).
    """
    limits = limits or Limits()
    run_id = run_id or new_run_id()
    mode_v: Literal["live", "recorded"] = mode or ("live" if on_event is not None else "recorded")
    started_at = datetime.now(UTC).isoformat()
    t0 = time.monotonic()
    ctx = multiprocessing.get_context("spawn")
    parent_conn, child_conn = ctx.Pipe(duplex=False)
    ctl_recv: Any = None  # Connection (POSIX) / PipeConnection (Windows)
    ctl_send: Any = None
    if control is not None:
        ctl_recv, ctl_send = ctx.Pipe(duplex=False)
    proc = ctx.Process(target=_child_main, name=f"blockcode-run-{run_id}", daemon=True,
                       args=(child_conn, dict(files), entry, list(stdin or []), limits.model_dump(), run_id,
                             project_id, mode_v, seed, ctl_recv))
    # Детерминированный порядок множеств строк в дочернем процессе (воспроизводимость трасс)
    with _env_lock:
        old_seed = os.environ.get("PYTHONHASHSEED")
        os.environ["PYTHONHASHSEED"] = "0"
        try:
            proc.start()
        finally:
            if old_seed is None:
                os.environ.pop("PYTHONHASHSEED", None)
            else:
                os.environ["PYTHONHASHSEED"] = old_seed
    child_conn.close()
    if ctl_recv is not None:
        ctl_recv.close()

    events: list[dict[str, Any]] = []
    paused_since: float | None = None  # момент подтверждённой паузы (по часам родителя)
    paused_total = 0.0
    final: dict[str, Any] | None = None
    crash: dict[str, Any] | None = None
    # До первого события учитываем время старта процесса; затем — тайм-аут + 1 с от начала исполнения
    deadline = t0 + STARTUP_ALLOWANCE_S + limits.timeout_s + HARD_KILL_GRACE_S
    exec_started = False
    outcome: tuple[str, str, str] | None = None

    def common() -> dict[str, Any]:
        return {"run_id": run_id, "entry": entry, "files": files, "limits": limits, "events": events,
                "started_at": started_at, "t0": t0, "project_id": project_id, "mode": mode_v,
                "paused_ms": (paused_total + ((time.monotonic() - paused_since) if paused_since else 0.0)) * 1000}

    try:
        while True:
            if cancel is not None and cancel.is_set():
                outcome = ("cancelled", "Исполнение отменено пользователем.", "Cancelled")
                break
            now = time.monotonic()
            if paused_since is not None:
                # Пока потомок на паузе, срок исполнения не идёт, но пауза ограничена max_pause_s
                if paused_total + (now - paused_since) > limits.max_pause_s + HARD_KILL_GRACE_S + 1.0:
                    outcome = ("timeout", f"Пауза длилась дольше допустимого ({limits.max_pause_s:g} с): "
                                          f"процесс исполнения принудительно остановлен.", "PauseLimit")
                    break
            elif now > deadline:
                outcome = ("timeout", f"Превышено время выполнения ({limits.timeout_s:g} с): процесс "
                                      f"исполнения принудительно остановлен.", "Timeout")
                break
            if control is not None and ctl_send is not None:
                for cmd in control.take():
                    try:
                        ctl_send.send(cmd)
                    except (OSError, ValueError):
                        pass
            try:
                ready = parent_conn.poll(0.05)
            except (EOFError, OSError):
                ready = False
            if ready:
                try:
                    kind, payload = parent_conn.recv()
                except (EOFError, OSError):
                    if final is None and crash is None:
                        proc.join(0.5)
                        outcome = ("limit", "Процесс исполнения аварийно завершён (вероятно, превышен лимит "
                                            "памяти или процессорного времени).", "ProcessKilled")
                    break
                if kind == "event":
                    if not exec_started:
                        exec_started = True
                        deadline = time.monotonic() + limits.timeout_s + HARD_KILL_GRACE_S
                    events.append(payload)
                    if on_event is not None:
                        on_event(payload)
                elif kind == "control":
                    if payload.get("state") == "paused":
                        paused_since = time.monotonic()
                    elif paused_since is not None:
                        dt = time.monotonic() - paused_since
                        paused_total += dt
                        deadline += dt
                        paused_since = None
                    if control is not None:
                        control._set("paused" if payload.get("state") == "paused" else "running",
                                     float(payload.get("paused_ms") or 0.0))
                    if on_control is not None:
                        on_control(payload)
                elif kind == "result":
                    final = payload
                    break
                else:
                    crash = payload
                    break
            elif not proc.is_alive():
                # процесс завершился; дочитываем остаток канала
                try:
                    while parent_conn.poll(0):
                        kind, payload = parent_conn.recv()
                        if kind == "event":
                            events.append(payload)
                            if on_event is not None:
                                on_event(payload)
                        elif kind == "result":
                            final = payload
                        elif kind == "crash":
                            crash = payload
                except (EOFError, OSError):
                    pass
                if final is None and crash is None:
                    outcome = ("limit", "Процесс исполнения аварийно завершён (вероятно, превышен лимит "
                                        "памяти или процессорного времени).", "ProcessKilled")
                break
    finally:
        if proc.is_alive():
            if final is None:
                proc.kill()
            proc.join(2.0)
            if proc.is_alive():
                proc.kill()
                proc.join(1.0)
        try:
            parent_conn.close()
        except OSError:
            pass
        if ctl_send is not None:
            try:
                ctl_send.close()
            except OSError:
                pass
        if control is not None:
            control._set("finished")

    if final is not None:
        result = RunResult.model_validate(final)
        result.events = [ExecEvent.model_validate(ev) for ev in events]
        result.mode = mode_v
        return result
    if crash is not None:
        status = "limit" if crash.get("type") == "MemoryLimit" else "error"
        return _partial_result(status, str(crash.get("message")), str(crash.get("type")), **common())
    assert outcome is not None
    return _partial_result(outcome[0], outcome[1], outcome[2], **common())
