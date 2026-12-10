"""Хранилище BlockCode: SQLite (db), проекты, changesets, глобальные настройки.

Импорт пакета регистрирует схемы хранилища, чтобы они создавались при первом соединении.
"""

from . import changesets, projects, settings  # noqa: F401
