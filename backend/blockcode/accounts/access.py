"""Единая серверная проверка доступа к ресурсам (изоляция пользователей).

Зависимость :func:`enforce_ownership` подключается ко всем маршрутам ``/api/v2`` (``app.py``).
Она смотрит на параметры пути и для каждого известного параметра определяет владельца ресурса:

* ``pid`` — проект (``projects.owner_id``); всё, что принадлежит проекту (файлы, ревизии, блоки,
  граф, changesets, запуски, workflows, модель App Builder, AI-политика), доступно только владельцу проекта;
* ``rid`` — запуск workflow (через его проект);
* ``profile_id`` — AI-профиль (``ai_profiles.owner_id``);
* ``run_id`` без ``pid`` — активный запуск кода (владелец запоминается при старте);
* ``request_id`` — активный AI-запрос (владелец запоминается при старте).

Чужой ресурс → 404 (как несуществующий: факт существования чужих данных не раскрывается).
Параметры из :data:`CHILD_PARAMS` допустимы только вместе с ``pid``: хранилища ищут их в пределах проекта.
Тест ``test_accounts_isolation.py::test_every_route_param_is_covered`` проверяет, что у каждого
маршрута приложения все параметры пути покрыты этой таблицей — новый маршрут без проверки упадёт в тестах.
"""

from __future__ import annotations

from collections.abc import Callable

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from ..config import get_settings
from ..errors import NotFound
from ..storage.db import reading, table_columns
from .context import current_user_id


class _Missing:
    """Ресурс не найден (решение — за маршрутом в local; в cloud для проекта — 404)."""


MISSING = _Missing()


def project_owner(pid: str) -> str | None | _Missing:
    with reading() as conn:
        if "owner_id" not in table_columns(conn, "projects"):
            return MISSING
        row = conn.execute("SELECT owner_id FROM projects WHERE id=?", (pid,)).fetchone()
    return MISSING if row is None else str(row["owner_id"])


def wf_run_owner(rid: str) -> str | None | _Missing:
    with reading() as conn:
        if "project_id" not in table_columns(conn, "wf_runs"):
            return MISSING
        row = conn.execute("SELECT project_id FROM wf_runs WHERE id=?", (rid,)).fetchone()
    if row is None:
        return MISSING
    return project_owner(str(row["project_id"]))


def ai_profile_owner(profile_id: str) -> str | None | _Missing:
    with reading() as conn:
        if "owner_id" not in table_columns(conn, "ai_profiles"):
            return MISSING
        row = conn.execute("SELECT owner_id FROM ai_profiles WHERE id=?", (profile_id,)).fetchone()
    return MISSING if row is None else str(row["owner_id"])


def active_run_owner(run_id: str) -> str | None | _Missing:
    from ..execution import runs

    owner = runs.active_owner(run_id)
    return MISSING if owner is None else owner


def ai_request_owner(request_id: str) -> str | None | _Missing:
    from ..ai import gateway

    owner = gateway.request_owner(request_id)
    return MISSING if owner is None else owner


# Параметр пути → функция владельца. Порядок важен: pid проверяется первым.
RESOLVERS: dict[str, Callable[[str], str | None | _Missing]] = {
    "pid": project_owner,
    "rid": wf_run_owner,
    "profile_id": ai_profile_owner,
    "request_id": ai_request_owner,
}
# run_id: внутри проекта — дочерний параметр, без pid — активный запуск
STANDALONE_RESOLVERS: dict[str, Callable[[str], str | None | _Missing]] = {"run_id": active_run_owner}
# Параметры, которые хранилища ищут только в пределах проекта pid
CHILD_PARAMS = frozenset({"cid", "wid", "run_id", "snapshot_id", "edge_id"})
# Параметры служебных маршрутов без пользовательских данных (статика SPA)
PUBLIC_PARAMS = frozenset({"full_path"})
# Параметры, которые маршрут ищет только среди записей текущего пользователя (WHERE user_id=?)
SELF_SCOPED_PARAMS = frozenset({"session_id"})

_NOT_FOUND_CODES = {"pid": "project_not_found", "rid": "run_not_found", "profile_id": "profile_not_found",
                    "request_id": "request_not_found", "run_id": "run_not_found"}


def check_access(params: dict[str, str]) -> None:
    """Проверяет параметры пути от имени текущего пользователя; чужой ресурс → NotFound."""
    cloud = get_settings().is_cloud
    uid = current_user_id()
    resolvers = dict(RESOLVERS)
    if "pid" not in params:
        resolvers.update(STANDALONE_RESOLVERS)
    for name, resolver in resolvers.items():
        value = params.get(name)
        if value is None:
            continue
        owner = resolver(value)
        if owner is MISSING:
            # Несуществующий проект в облаке — сразу 404: иначе маршруты, создающие данные «внутри»
            # проекта (модель приложения, workflow), позволили бы занять чужой будущий идентификатор.
            if cloud and name == "pid":
                raise NotFound(f"Проект {value} не найден", code="project_not_found")
            continue
        if owner != uid:
            raise NotFound("Ресурс не найден", code=_NOT_FOUND_CODES.get(name, "not_found"))


async def enforce_ownership(request: Request) -> None:
    """FastAPI-зависимость уровня роутера (см. модульную документацию)."""
    params = {k: str(v) for k, v in request.path_params.items()}
    if not any(k in params for k in (*RESOLVERS, *STANDALONE_RESOLVERS)):
        return
    await run_in_threadpool(check_access, params)


def owned_project_ids(user_id: str | None = None) -> list[str]:
    uid = user_id or current_user_id()
    with reading() as conn:
        return [r[0] for r in conn.execute("SELECT id FROM projects WHERE owner_id=? ORDER BY id", (uid,))]
