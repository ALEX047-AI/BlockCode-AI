"""Глобальные настройки и inbox (CONTRACT §7)."""

from __future__ import annotations

from blockcode.storage import changesets as cs
from blockcode.storage.db import transaction

V2 = "/api/v2"


def test_settings_defaults(client):
    s = client.get(f"{V2}/settings").json()
    assert s["privacy"] == {"telemetry": False}
    assert s["theme"] == "dark" and s["language"] == "ru" and s["density"] == "standard"
    assert s["editor"] == {"font_size": 13, "tab_size": 4, "word_wrap": False, "minimap": True}
    assert s["onboarding_done"] is False


def test_settings_partial_update_and_validation(client):
    r = client.put(f"{V2}/settings", json={"theme": "light", "editor": {"font_size": 16},
                                            "keymap": {"run": "Ctrl+Enter"}})
    assert r.status_code == 200
    s = client.get(f"{V2}/settings").json()
    assert s["theme"] == "light" and s["editor"]["font_size"] == 16 and s["editor"]["tab_size"] == 4
    assert s["keymap"] == {"run": "Ctrl+Enter"}
    r = client.put(f"{V2}/settings", json={"theme": "neon"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_settings"
    r = client.put(f"{V2}/settings", json={"unknown": 1})
    assert r.status_code == 422


def test_inbox_without_foreign_tables(client, make_project):
    pid = make_project()["id"]
    assert client.get(f"{V2}/inbox").json() == []
    c = cs.create_changeset(pid, title="Предложение AI", origin={"kind": "ai"},
                            files=[{"path": "main.py", "new_content": "print(2)\n"}])
    items = client.get(f"{V2}/inbox").json()
    assert items == [{"id": f"changeset:{c['id']}", "kind": "changeset", "project_id": pid,
                      "title": "Предложение AI", "at": c["created_at"], "ref": c["id"]}]


def test_inbox_reads_runs_and_workflow_runs_if_present(client, make_project):
    pid = make_project()["id"]
    with transaction() as conn:
        conn.execute("CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT, status TEXT, entry TEXT,"
                     " started_at TEXT)")
        conn.execute("INSERT INTO runs VALUES ('run_1', ?, 'error', 'main.py', '2026-12-09T10:00:00')", (pid,))
        conn.execute("INSERT INTO runs VALUES ('run_2', ?, 'ok', 'main.py', '2026-12-09T11:00:00')", (pid,))
        conn.execute("CREATE TABLE workflows (id TEXT PRIMARY KEY, project_id TEXT)")
        conn.execute("CREATE TABLE workflow_runs (id TEXT PRIMARY KEY, workflow_id TEXT, status TEXT,"
                     " started_at TEXT)")
        conn.execute("INSERT INTO workflows VALUES ('wf_1', ?)", (pid,))
        conn.execute("INSERT INTO workflow_runs VALUES ('wr_1', 'wf_1', 'awaiting_approval', '2026-12-09T12:00:00')")
    items = client.get(f"{V2}/inbox").json()
    assert [(i["kind"], i["ref"], i["project_id"]) for i in items] == [("approval", "wr_1", pid),
                                                                       ("run_failed", "run_1", pid)]
    # удаление проекта убирает данные других подсистем с project_id
    client.delete(f"{V2}/projects/{pid}", params={"confirm": pid})
    assert [i["kind"] for i in client.get(f"{V2}/inbox").json()] == ["approval"]
