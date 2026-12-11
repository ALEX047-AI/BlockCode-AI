"""Изоляция пользователей (IDOR) в облачном режиме.

* По каждому типу ресурса: пользователь B не может читать, менять, удалять ресурсы пользователя A.
* Параметризованный обход таблицы маршрутов приложения: каждый маршрут с параметрами пути вызывается
  от имени B с идентификаторами ресурсов A и должен вернуть 404; новый маршрут, чей параметр не покрыт
  проверкой владельца (``accounts/access.py``), ломает ``test_every_route_param_is_covered``.
"""

from __future__ import annotations

import re
from typing import Any

import pytest
from fastapi.routing import APIRoute

from blockcode.accounts import access
from blockcode.accounts.context import acting_as

V2 = "/api/v2"

PY = "def add(a, b):\n    return a + b\n\n\ndef main():\n    print(add(2, 3))\n\n\nmain()\n"


@pytest.fixture
def world(cloud_user) -> dict[str, Any]:
    """A создаёт ресурсы всех типов; B — свой проект. Возвращает клиентов и идентификаторы."""
    alice = cloud_user("alice@example.org", name="Алиса")
    bob = cloud_user("bob@example.org", name="Боб")
    pid = alice.post(f"{V2}/projects", json={"name": "Секрет Алисы"}).json()["id"]
    assert alice.put(f"{V2}/projects/{pid}/files/content", json={"path": "main.py", "content": PY}).status_code == 200
    snapshots = alice.get(f"{V2}/projects/{pid}/files/history", params={"path": "main.py"}).json()
    analyzed = alice.post(f"{V2}/projects/{pid}/analyze").json()
    edge_id = analyzed["graph"]["edges"][0]["id"]
    cs = alice.post(f"{V2}/projects/{pid}/changesets", json={
        "title": "Правка", "origin": {"kind": "user"},
        "files": [{"path": "extra.py", "new_content": "X = 1\n"}]}).json()
    run = alice.post(f"{V2}/projects/{pid}/runs", json={"entry": "main.py"}).json()
    assert run["status"] == "ok", run
    workflows = alice.post(f"{V2}/projects/{pid}/workflows/demos").json()
    wid = workflows[0]["id"]
    wf_run = alice.post(f"{V2}/projects/{pid}/workflows/{wid}/runs", json={"input": "привет"}).json()
    assert alice.post(f"{V2}/projects/{pid}/app/demo").status_code == 200
    profile = alice.post(f"{V2}/ai/profiles", json={"name": "Профиль Алисы", "provider": "openrouter",
                                                    "api_key": "sk-or-v1-QAFAKEKEY0000000000000000",
                                                    "key_storage": "session"}).json()
    assert alice.put(f"{V2}/settings", json={"theme": "light", "language": "en"}).status_code == 200
    from blockcode.ai import profiles

    with acting_as(alice.user["id"]):
        profiles.add_log(profile_id=profile["id"], provider="openrouter", operation="models", status="ok",
                         detail="журнал Алисы")
    bob_pid = bob.post(f"{V2}/projects", json={"name": "Проект Боба"}).json()["id"]
    return {"alice": alice, "bob": bob, "bob_pid": bob_pid, "ids": {
        "pid": pid, "cid": cs["id"], "run_id": run["run_id"], "wid": wid, "rid": wf_run["id"],
        "profile_id": profile["id"], "snapshot_id": str(snapshots[0]["id"]), "edge_id": edge_id,
        "session_id": alice.get(f"{V2}/account/sessions").json()[0]["id"], "request_id": "req_absent"}}


def _api_routes(app: Any) -> list[tuple[str, list[str]]]:
    """(путь, методы) всех маршрутов /api из схемы OpenAPI (FastAPI ≥ 0.16x подключает роутеры лениво,
    поэтому ``app.routes`` не содержит вложенных APIRoute)."""
    out = []
    for path, ops in app.openapi()["paths"].items():
        if path.startswith("/api/"):
            out.append((path, sorted(m.upper() for m in ops if m in ("get", "post", "put", "patch", "delete"))))
    return out


def _router_modules() -> list[Any]:
    from blockcode.api import app as app_module

    return [getattr(app_module, n) for n in dir(app_module) if n.startswith("routes_")]


def _params(path: str) -> list[str]:
    return [p.split(":")[0] for p in re.findall(r"{([^}]+)}", path)]


# ------------------------------------------------------------------ полнота таблицы маршрутов

def test_every_route_param_is_covered(cloud_app):
    """Каждый параметр пути каждого маршрута проверяется на владельца (или вложен в проверенный pid)."""
    uncovered = []
    routes = _api_routes(cloud_app)
    assert len(routes) > 80
    for path, _methods in routes:
        params = _params(path)
        for name in params:
            ok = (name in access.RESOLVERS or name in access.STANDALONE_RESOLVERS
                  or name in access.SELF_SCOPED_PARAMS or name in access.PUBLIC_PARAMS
                  or (name in access.CHILD_PARAMS and "pid" in params))
            if not ok:
                uncovered.append(f"{path}: {name}")
    assert uncovered == []
    # Все маршрутные модули подключены к приложению с зависимостью enforce_ownership
    import inspect

    from blockcode.api import app as app_module

    source = inspect.getsource(app_module.create_app)
    assert "dependencies=[Depends(enforce_ownership)]" in source
    for module in _router_modules():
        assert isinstance(module.router.routes[0], APIRoute)
        assert module.__name__.rsplit(".", 1)[1] in source, module.__name__


def _route_cases(app: Any) -> list[tuple[str, str]]:
    cases = []
    for path, methods in _api_routes(app):
        params = _params(path)
        if not params or "session_id" in params:
            continue
        for method in methods:
            cases.append((method, path))
    return cases


def test_route_table_foreign_ids_give_404(world, cloud_app):
    """Обход всех маршрутов с параметрами: B с идентификаторами A → 404, данные A не меняются."""
    alice, bob, ids = world["alice"], world["bob"], world["ids"]
    pid = ids["pid"]
    before = alice.get(f"{V2}/projects/{pid}/files/content", params={"path": "main.py"}).json()["content"]
    cases = _route_cases(cloud_app)
    assert len(cases) > 60
    checked = 0
    for method, path in cases:
        names = _params(path)
        if "request_id" in names:
            continue  # активных AI-запросов нет — проверяется отдельно ниже
        if names == ["run_id"]:
            continue  # отмена активного запуска — отдельный тест
        url = path
        for name in names:
            url = url.replace("{" + name + "}", ids[name])
        r = bob.request(method, url, json={}, params={"path": "main.py", "confirm": pid})
        assert r.status_code == 404, (method, path, r.status_code, r.text[:200])
        assert pid not in r.text or r.json()["error"]["code"].endswith("not_found"), (method, path)
        checked += 1
    assert checked > 60
    # ничего не изменилось и не удалено
    assert alice.get(f"{V2}/projects/{pid}").status_code == 200
    after = alice.get(f"{V2}/projects/{pid}/files/content", params={"path": "main.py"}).json()["content"]
    assert after == before
    assert alice.get(f"{V2}/projects/{pid}/changesets/{ids['cid']}").json()["status"] == "pending"
    assert alice.get(f"{V2}/ai/profiles/{ids['profile_id']}").status_code == 200


# ------------------------------------------------------------------ по типам ресурсов

def test_projects_and_files_isolated(world):
    alice, bob, ids = world["alice"], world["bob"], world["ids"]
    pid = ids["pid"]
    assert [p["id"] for p in bob.get(f"{V2}/projects").json()] == [world["bob_pid"]]
    assert pid not in bob.get(f"{V2}/projects", params={"query": "Секрет"}).text
    assert bob.get(f"{V2}/projects/{pid}").status_code == 404
    assert bob.patch(f"{V2}/projects/{pid}", json={"name": "Взлом"}).status_code == 404
    assert bob.delete(f"{V2}/projects/{pid}", params={"confirm": pid}).status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/export").status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/duplicate", json={"name": "Копия"}).status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/files/content", params={"path": "main.py"}).status_code == 404
    assert bob.put(f"{V2}/projects/{pid}/files/content", json={"path": "main.py", "content": "x"}).status_code == 404
    assert bob.delete(f"{V2}/projects/{pid}/files", params={"path": "main.py"}).status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/revisions").status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/restore", json={"revision": 1}).status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/files/history/{ids['snapshot_id']}").status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/blocks", params={"path": "main.py"}).status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/graph").status_code == 404
    # снимок A недоступен и через проект B
    assert bob.get(f"{V2}/projects/{world['bob_pid']}/files/history/{ids['snapshot_id']}").status_code == 404
    assert alice.get(f"{V2}/projects/{pid}").json()["name"] == "Секрет Алисы"


def test_cloud_project_id_cannot_be_preclaimed(world):
    """Несуществующий проект в облаке — 404 до маршрута: нельзя создать данные «внутри» чужого будущего pid."""
    bob = world["bob"]
    assert bob.put(f"{V2}/projects/future-project/app", json={}).status_code == 404
    assert bob.post(f"{V2}/projects/future-project/workflows/demos").status_code == 404


def test_runs_isolated(world):
    alice, bob, ids = world["alice"], world["bob"], world["ids"]
    pid, run_id = ids["pid"], ids["run_id"]
    assert bob.get(f"{V2}/projects/{pid}/runs").status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/runs/{run_id}").status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/runs/{run_id}/export").status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/runs", json={}).status_code == 404
    # чужой run_id через свой проект
    assert bob.get(f"{V2}/projects/{world['bob_pid']}/runs/{run_id}").status_code == 404
    assert alice.get(f"{V2}/projects/{pid}/runs/{run_id}").status_code == 200


def test_active_run_cancel_isolated(world):
    from blockcode.execution import runs

    alice, bob = world["alice"], world["bob"]
    with acting_as(alice.user["id"]):
        ev = runs.register_active("run_alice_active")
    try:
        r = bob.post(f"{V2}/runs/run_alice_active/cancel")
        assert r.status_code == 404 and not ev.is_set()
        assert alice.post(f"{V2}/runs/run_alice_active/cancel").json() == {"cancelled": True}
        assert ev.is_set()
    finally:
        runs.unregister_active("run_alice_active")


def test_ai_request_cancel_isolated(world):
    from blockcode.ai import gateway

    alice = world["alice"]
    gateway._request_owner["req_alice"] = alice.user["id"]
    gateway._requests["req_alice"] = (None, None)  # type: ignore[assignment]
    try:
        with acting_as(world["bob"].user["id"]), pytest.raises(Exception) as exc:
            access.check_access({"request_id": "req_alice"})
        assert getattr(exc.value, "status", None) == 404
        with acting_as(alice.user["id"]):
            access.check_access({"request_id": "req_alice"})
    finally:
        gateway._requests.pop("req_alice", None)
        gateway._request_owner.pop("req_alice", None)


def test_workflows_and_workflow_runs_isolated(world):
    alice, bob, ids = world["alice"], world["bob"], world["ids"]
    pid, wid, rid = ids["pid"], ids["wid"], ids["rid"]
    assert bob.get(f"{V2}/projects/{pid}/workflows").status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/workflows/{wid}").status_code == 404
    assert bob.delete(f"{V2}/projects/{pid}/workflows/{wid}").status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/workflows/{wid}/runs", json={"input": 1}).status_code == 404
    assert bob.get(f"{V2}/workflow-runs/{rid}").status_code == 404
    assert bob.post(f"{V2}/workflow-runs/{rid}/cancel").status_code == 404
    assert bob.post(f"{V2}/workflow-runs/{rid}/approve", json={"approved": True}).status_code == 404
    assert alice.get(f"{V2}/workflow-runs/{rid}").status_code == 200
    assert alice.get(f"{V2}/projects/{pid}/workflows/{wid}").status_code == 200


def test_app_builder_isolated(world):
    alice, bob, pid = world["alice"], world["bob"], world["ids"]["pid"]
    assert bob.get(f"{V2}/projects/{pid}/app").status_code == 404
    assert bob.put(f"{V2}/projects/{pid}/app", json={}).status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/app/preview").status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/app/export").status_code == 404
    assert alice.get(f"{V2}/projects/{pid}/app").json()["name"]


def test_changesets_isolated(world):
    alice, bob, ids = world["alice"], world["bob"], world["ids"]
    pid, cid = ids["pid"], ids["cid"]
    assert bob.get(f"{V2}/projects/{pid}/changesets").status_code == 404
    assert bob.get(f"{V2}/projects/{pid}/changesets/{cid}").status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/changesets/{cid}/apply", json={}).status_code == 404
    assert bob.post(f"{V2}/projects/{pid}/changesets/{cid}/reject").status_code == 404
    # чужой cid через свой проект
    assert bob.get(f"{V2}/projects/{world['bob_pid']}/changesets/{cid}").status_code == 404
    assert bob.post(f"{V2}/projects/{world['bob_pid']}/changesets/{cid}/apply", json={}).status_code == 404
    assert alice.get(f"{V2}/projects/{pid}/changesets/{cid}").json()["status"] == "pending"
    assert bob.get(f"{V2}/inbox").json() == []
    assert any(i["ref"] == cid for i in alice.get(f"{V2}/inbox").json())


def test_ai_profiles_logs_and_state_isolated(world):
    alice, bob, ids = world["alice"], world["bob"], world["ids"]
    prof = ids["profile_id"]
    assert bob.get(f"{V2}/ai/profiles").json() == []
    assert bob.get(f"{V2}/ai/profiles/{prof}").status_code == 404
    assert bob.put(f"{V2}/ai/profiles/{prof}", json={"name": "x", "provider": "openrouter"}).status_code == 404
    assert bob.delete(f"{V2}/ai/profiles/{prof}").status_code == 404
    assert bob.post(f"{V2}/ai/profiles/{prof}/activate").status_code == 404
    assert bob.post(f"{V2}/ai/profiles/{prof}/duplicate").status_code == 404
    assert bob.delete(f"{V2}/ai/profiles/{prof}/key").status_code == 404
    assert bob.get(f"{V2}/ai/profiles/{prof}/models").status_code == 404
    assert bob.get(f"{V2}/ai/logs").json() == []
    assert bob.get(f"{V2}/ai/status").json().get("active_profile_id") is None
    assert bob.get(f"{V2}/ai/profiles/export").json()["profiles"] == []
    # ссылка на чужой профиль в теле запроса
    r = bob.put(f"{V2}/projects/{world['bob_pid']}/ai-policy", json={"profile_id": prof})
    assert r.status_code in (404, 422) and r.json()["error"]["code"] == "profile_not_found"
    r = bob.put(f"{V2}/ai/assignments", json=[{"feature": "assistant_chat", "profile_id": prof}])
    assert r.status_code == 404
    r = bob.post(f"{V2}/ai/estimate", json={"profile_id": prof, "input_tokens": 10, "max_tokens": 10})
    assert r.status_code == 404
    # у Алисы всё на месте
    assert [p["id"] for p in alice.get(f"{V2}/ai/profiles").json()] == [prof]
    assert alice.get(f"{V2}/ai/logs").json()[0]["detail"] == "журнал Алисы"
    assert alice.get(f"{V2}/ai/status").json()["active_profile_id"] == prof


def test_user_settings_isolated(world):
    alice, bob = world["alice"], world["bob"]
    assert bob.get(f"{V2}/settings").json()["theme"] == "dark"
    bob.put(f"{V2}/settings", json={"theme": "system"})
    assert alice.get(f"{V2}/settings").json()["theme"] == "light"
    assert alice.get(f"{V2}/settings").json()["language"] == "en"


def test_import_creates_project_for_importer(world):
    alice, bob, pid = world["alice"], world["bob"], world["ids"]["pid"]
    data = alice.get(f"{V2}/projects/{pid}/export").content
    r = bob.post(f"{V2}/projects/import", files={"file": ("p.bcproj.zip", data, "application/zip")})
    assert r.status_code == 200, r.text
    new_pid = r.json()["id"]
    assert new_pid != pid
    assert new_pid in [p["id"] for p in bob.get(f"{V2}/projects").json()]
    assert new_pid not in [p["id"] for p in alice.get(f"{V2}/projects").json()]
