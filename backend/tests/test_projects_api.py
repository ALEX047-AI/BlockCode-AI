"""API проектов и файлов (CONTRACT §1)."""

from __future__ import annotations

import time

V2 = "/api/v2"


def _create(client, name="Проект", template_id="empty_python", **kw):
    r = client.post(f"{V2}/projects", json={"name": name, "template_id": template_id, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_templates_endpoint(client):
    r = client.get(f"{V2}/templates")
    assert r.status_code == 200
    calc = next(t for t in r.json() if t["id"] == "calc_engine")
    assert calc["files"] == 10 and calc["kind"] == "demo"  # 9 файлов DEMO_DATA + README.md (OPE-005)


def test_create_get_and_project_shape(client):
    pr = _create(client, "Калькулятор", "python_calculator", description="Учебный")
    for key in ("id", "name", "description", "version", "template", "created_at", "updated_at", "opened_at",
                "revision", "file_count", "demo", "settings", "files"):
        assert key in pr
    assert pr["description"] == "Учебный" and pr["template"] == "python_calculator"
    meta = next(f for f in pr["files"] if f["path"] == "main.py")
    assert set(meta) >= {"path", "version", "size", "language", "updated_at", "origin", "ai_lines"}
    assert meta["language"] == "python" and meta["version"].startswith("sha256:")
    assert client.get(f"{V2}/projects/{pr['id']}").json()["id"] == pr["id"]


def test_unknown_project_and_template(client):
    r = client.get(f"{V2}/projects/nope")
    assert r.status_code == 404 and r.json()["error"]["code"] == "project_not_found"
    assert r.json()["error"]["request_id"]
    r = client.post(f"{V2}/projects", json={"name": "x", "template_id": "bogus"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_template"


def test_rename_patch_and_base_revision_conflict(client):
    pr = _create(client)
    r = client.patch(f"{V2}/projects/{pr['id']}", json={"name": "Новое имя", "base_revision": pr["revision"]})
    assert r.status_code == 200
    body = r.json()
    assert body["name"] == "Новое имя" and body["revision"] == pr["revision"] + 1
    r = client.patch(f"{V2}/projects/{pr['id']}", json={"description": "x", "base_revision": pr["revision"]})
    assert r.status_code == 409 and r.json()["error"]["code"] == "revision_conflict"


def test_patch_settings_deep_merge_and_validation(client):
    pr = _create(client)
    r = client.patch(f"{V2}/projects/{pr['id']}", json={"settings": {"execution": {"timeout_s": 2}}})
    s = r.json()["settings"]
    assert s["execution"]["timeout_s"] == 2 and s["execution"]["entry"] == "main.py"
    r = client.patch(f"{V2}/projects/{pr['id']}", json={"settings": {"language": "de"}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_settings"


def test_duplicate(client):
    pr = _create(client, "Оригинал", "multi_file")
    r = client.post(f"{V2}/projects/{pr['id']}/duplicate", json={"name": "Копия"})
    assert r.status_code == 200
    dup = r.json()
    assert dup["id"] != pr["id"] and dup["name"] == "Копия"
    assert sorted(f["path"] for f in dup["files"]) == sorted(f["path"] for f in pr["files"])
    assert dup["demo"] is False


def test_delete_requires_confirmation(client):
    pr = _create(client)
    r = client.delete(f"{V2}/projects/{pr['id']}")
    assert r.status_code == 422 and r.json()["error"]["code"] == "confirmation_required"
    r = client.delete(f"{V2}/projects/{pr['id']}", params={"confirm": "wrong"})
    assert r.status_code == 422
    r = client.delete(f"{V2}/projects/{pr['id']}", params={"confirm": pr["id"]})
    assert r.json() == {"deleted": True}
    assert client.get(f"{V2}/projects/{pr['id']}").status_code == 404


def test_list_search_and_sort(client):
    a = _create(client, "Бета")
    time.sleep(0.01)
    b = _create(client, "Альфа", description="поиск по описанию")
    names = [p["name"] for p in client.get(f"{V2}/projects", params={"sort": "name"}).json()]
    assert names == ["Альфа", "Бета"]
    updated = [p["id"] for p in client.get(f"{V2}/projects").json()]
    assert updated == [b["id"], a["id"]]
    assert [p["id"] for p in client.get(f"{V2}/projects", params={"query": "ОПИСАН"}).json()] == [b["id"]]
    client.post(f"{V2}/projects/{a['id']}/open")
    opened = client.get(f"{V2}/projects", params={"sort": "opened"}).json()
    assert opened[0]["id"] == a["id"] and opened[0]["opened_at"]
    assert client.get(f"{V2}/projects", params={"sort": "bad"}).status_code == 422


def test_file_crud_and_version_conflict(client):
    pid = _create(client)["id"]
    r = client.get(f"{V2}/projects/{pid}/files/content", params={"path": "main.py"})
    cur = r.json()
    r = client.put(f"{V2}/projects/{pid}/files/content",
                   json={"path": "main.py", "content": "print(42)\n", "base_version": cur["version"]})
    assert r.status_code == 200 and r.json()["origin"] == "code"
    r = client.put(f"{V2}/projects/{pid}/files/content",
                   json={"path": "main.py", "content": "print(0)\n", "base_version": cur["version"]})
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "version_conflict" and err["details"]["current_version"] != cur["version"]
    r = client.put(f"{V2}/projects/{pid}/files/content",
                   json={"path": "pkg/new.py", "content": "N = 1\n", "source": "blocks"})
    assert r.json()["origin"] == "blocks"
    r = client.post(f"{V2}/projects/{pid}/files/rename", json={"path": "pkg/new.py", "new_path": "pkg/renamed.py"})
    assert r.json()["path"] == "pkg/renamed.py"
    assert client.delete(f"{V2}/projects/{pid}/files", params={"path": "pkg/renamed.py"}).json() == {"deleted": True}
    paths = [f["path"] for f in client.get(f"{V2}/projects/{pid}/files").json()]
    assert paths == ["main.py"]
    assert client.delete(f"{V2}/projects/{pid}/files", params={"path": "pkg/renamed.py"}).status_code == 404


def test_invalid_path_via_api(client):
    pid = _create(client)["id"]
    r = client.put(f"{V2}/projects/{pid}/files/content", json={"path": "../../evil.py", "content": "x"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_path"
    r = client.get(f"{V2}/projects/{pid}/files/content", params={"path": "/etc/passwd"})
    assert r.status_code == 422


def test_cross_project_access_denied(client):
    a = _create(client, "A")["id"]
    b = _create(client, "B")["id"]
    client.put(f"{V2}/projects/{a}/files/content", json={"path": "only_a.py", "content": "A = 1\n"})
    assert client.get(f"{V2}/projects/{b}/files/content", params={"path": "only_a.py"}).status_code == 404
    snap = client.get(f"{V2}/projects/{a}/files/history", params={"path": "only_a.py"}).json()[0]
    assert client.get(f"{V2}/projects/{b}/files/history/{snap['id']}").status_code == 404
    assert client.get(f"{V2}/projects/{a}/files/history/{snap['id']}").json()["content"] == "A = 1\n"


def test_revisions_and_restore_api(client):
    pid = _create(client)["id"]
    client.put(f"{V2}/projects/{pid}/files/content", json={"path": "main.py", "content": "print('new')\n"})
    revs = client.get(f"{V2}/projects/{pid}/revisions").json()
    assert [r["revision"] for r in revs] == [2, 1] and revs[0]["files"] == ["main.py"]
    r = client.post(f"{V2}/projects/{pid}/restore", json={"revision": 1})
    assert r.status_code == 200 and r.json()["revision"] == 3
    content = client.get(f"{V2}/projects/{pid}/files/content", params={"path": "main.py"}).json()["content"]
    assert "Привет" in content


def test_blocks_api(client):
    pid = _create(client)["id"]
    r = client.get(f"{V2}/projects/{pid}/blocks", params={"path": "main.py"})
    assert r.json()["workspace_version"] == 0 and r.json()["last_source"] is None
    body = {"workspace": {"blocks": {"blocks": []}}, "workspace_version": 0, "code_version": "sha256:x",
            "source_map": [{"block_id": "b1", "line": 1, "end_line": 2}], "last_source": "blocks"}
    r = client.put(f"{V2}/projects/{pid}/blocks", params={"path": "main.py"}, json=body)
    assert r.status_code == 200 and r.json()["workspace_version"] == 1
    r = client.put(f"{V2}/projects/{pid}/blocks", params={"path": "main.py"}, json=body)
    assert r.status_code == 409 and r.json()["error"]["code"] == "workspace_conflict"


def test_integrity_endpoint(client):
    pid = _create(client, template_id="ai_agent")["id"]
    r = client.get(f"{V2}/projects/{pid}/integrity").json()
    assert r["ok"] is True and r["checked_files"] == 6
