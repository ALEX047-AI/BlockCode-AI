"""Учётные записи, сессии и изоляция данных пользователей (облачный режим, ADR-016).

В режиме ``local`` (по умолчанию) действует один неявный пользователь :data:`LOCAL_USER_ID`
без входа; все данные rc.1 принадлежат ему. В режиме ``cloud`` вход обязателен, а каждая
операция выполняется от имени пользователя сессии (:func:`current_user_id`).
"""

from .context import LOCAL_USER_ID, NoUserContext, acting_as, current_session_id, current_user_id

__all__ = ["LOCAL_USER_ID", "NoUserContext", "acting_as", "current_session_id", "current_user_id"]
