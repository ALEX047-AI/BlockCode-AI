"""Текущий пользователь запроса (contextvars).

Значение устанавливает ``AuthMiddleware`` на время обработки запроса. ``contextvars`` копируются
в задачи asyncio и в потоки ``run_in_threadpool``; для собственных потоков используйте
:func:`spawn_context` (копия контекста), иначе в облачном режиме будет ``NoUserContext``.
"""

from __future__ import annotations

import contextvars
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from ..config import get_settings

LOCAL_USER_ID = "local"

_user: contextvars.ContextVar[str | None] = contextvars.ContextVar("blockcode_user", default=None)
_session: contextvars.ContextVar[str | None] = contextvars.ContextVar("blockcode_session", default=None)


class NoUserContext(RuntimeError):
    """Операция с пользовательскими данными вне контекста пользователя (ошибка программы)."""


def current_user_id() -> str:
    """Идентификатор пользователя текущей операции.

    В локальном режиме — всегда :data:`LOCAL_USER_ID`. В облачном режиме без установленного
    пользователя — исключение: данные нельзя читать «ни от чьего имени».
    """
    uid = _user.get()
    if uid:
        return uid
    if get_settings().is_cloud:
        raise NoUserContext("Нет пользователя в контексте операции (облачный режим)")
    return LOCAL_USER_ID


def current_user_or_none() -> str | None:
    """Как :func:`current_user_id`, но без исключения (None — пользователь не установлен в облаке)."""
    try:
        return current_user_id()
    except NoUserContext:
        return None


def current_session_id() -> str | None:
    return _session.get()


@contextmanager
def acting_as(user_id: str, session_id: str | None = None) -> Iterator[None]:
    """Выполнить блок от имени пользователя (middleware, CLI администратора, тесты)."""
    t_user = _user.set(user_id)
    t_sess = _session.set(session_id)
    try:
        yield
    finally:
        _session.reset(t_sess)
        _user.reset(t_user)


def set_current(user_id: str | None, session_id: str | None) -> tuple[contextvars.Token[str | None],
                                                                      contextvars.Token[str | None]]:
    return _user.set(user_id), _session.set(session_id)


def reset_current(tokens: tuple[contextvars.Token[str | None], contextvars.Token[str | None]]) -> None:
    _session.reset(tokens[1])
    _user.reset(tokens[0])


def spawn_context(target: Callable[..., Any]) -> Callable[..., Any]:
    """Обёртка для ``threading.Thread(target=...)``: поток получает копию текущего контекста."""
    ctx = contextvars.copy_context()

    def run(*args: Any, **kwargs: Any) -> Any:
        return ctx.run(target, *args, **kwargs)

    return run
