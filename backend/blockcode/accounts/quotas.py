"""Квоты облачного режима (в локальном режиме не применяются).

* число проектов пользователя и суммарный размер файлов проекта — проверяются хранилищем;
* частота и одновременность запусков кода — :func:`run_slot` (в памяти процесса: backend
  облачного режима работает одним процессом, см. ADR-016).
"""

from __future__ import annotations

import threading
import time
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager

from ..config import get_settings
from ..errors import BCError
from .context import current_user_id


class QuotaExceeded(BCError):
    status = 403
    code = "quota_exceeded"


class RateLimited(BCError):
    status = 429
    code = "rate_limited"


_lock = threading.Lock()
_starts: dict[str, deque[float]] = {}
_running: dict[str, int] = {}


def check_project_count(conn_count: int) -> None:
    s = get_settings()
    if s.is_cloud and conn_count >= s.quota_projects:
        raise QuotaExceeded(f"Достигнут предел числа проектов ({s.quota_projects})",
                            details={"quota": "projects", "limit": s.quota_projects})


def check_project_size(total_bytes: int) -> None:
    s = get_settings()
    if s.is_cloud and total_bytes > s.quota_project_bytes:
        raise QuotaExceeded("Размер проекта превышает квоту",
                            details={"quota": "project_bytes", "limit": s.quota_project_bytes,
                                     "size": total_bytes})


@contextmanager
def run_slot() -> Iterator[None]:
    """Слот запуска кода для текущего пользователя: частота в минуту и одновременные запуски."""
    s = get_settings()
    if not s.is_cloud:
        yield
        return
    uid = current_user_id()
    now = time.monotonic()
    with _lock:
        starts = _starts.setdefault(uid, deque())
        while starts and now - starts[0] > 60:
            starts.popleft()
        if len(starts) >= s.quota_runs_per_minute:
            retry = max(1, int(60 - (now - starts[0])) + 1)
            raise RateLimited("Слишком много запусков: подождите немного",
                              details={"quota": "runs_per_minute", "limit": s.quota_runs_per_minute,
                                       "retry_after": retry})
        if _running.get(uid, 0) >= s.quota_concurrent_runs:
            raise RateLimited("Достигнут предел одновременных запусков",
                              details={"quota": "concurrent_runs", "limit": s.quota_concurrent_runs})
        starts.append(now)
        _running[uid] = _running.get(uid, 0) + 1
    try:
        yield
    finally:
        with _lock:
            _running[uid] = max(0, _running.get(uid, 1) - 1)


def check_run_rate() -> None:
    """Только проверка частоты (для запусков workflow, которые могут исполнять код)."""
    with run_slot():
        pass


def reset() -> None:
    """Для тестов."""
    with _lock:
        _starts.clear()
        _running.clear()
