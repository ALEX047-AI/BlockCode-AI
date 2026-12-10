"""Changesets: создание, частичное принятие, конфликт, отклонение, атомарный откат, ai_lines."""

from __future__ import annotations

import pytest

from blockcode.errors import Conflict
from blockcode.storage import changesets as cs
from blockcode.storage import projects as store

V2 = "/api/v2"
BASE = "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nline10\n"


@pytest.fixture
def pid(make_project):
    pid = make_project()["id"]
    store.write_files(pid, [("m.py", BASE), ("other.py", "O = 1\n")], source="code", message="init")
    return pid


def _two_hunks():
    return BASE.replace("line2\n", "LINE2\n").replace("line9\n", "line9\nadded\n")


def test_create_builds_hunks(pid):
    c = cs.create_changeset(pid, title="Правка", origin={"kind": "ai", "model": "m"},
                            files=[{"path": "m.py", "new_content": _two_hunks()},
                                   {"path": "new.py", "new_content": "N = 1\n"},
                                   {"path": "other.py", "new_content": None}])
    assert c["status"] == "pending" and c["id"].startswith("cs_")
    assert [f["status"] for f in c["files"]] == ["modified", "added", "deleted"]
    assert [h["id"] for h in c["hunks"]] == ["h1", "h2", "h3", "h4"]
    h1 = c["hunks"][0]
    assert h1["header"] == "@@ -2,1 +2,1 @@" and "-line2" in h1["lines"] and "+LINE2" in h1["lines"]
    assert c["files"][0]["base_version"] == store.read_file(pid, "m.py")[1]
    assert not any(k.startswith("_") for h in c["hunks"] for k in h)


def test_no_changes_rejected(pid):
    from blockcode.errors import ValidationFailed

    with pytest.raises(ValidationFailed):
        cs.create_changeset(pid, title="t", origin={"kind": "user"}, files=[{"path": "m.py", "new_content": BASE}])


def test_partial_apply_only_selected_hunks_and_ai_lines(pid):
    c = cs.create_changeset(pid, title="t", origin={"kind": "ai"}, files=[{"path": "m.py", "new_content": _two_hunks()}])
    res = cs.apply_changeset(pid, c["id"], ["h2"])
    assert res["status"] == "partially_applied"
    assert [h["accepted"] for h in res["hunks"]] == [False, True]
    content, _ = store.read_file(pid, "m.py")
    assert content == BASE.replace("line9\n", "line9\nadded\n")
    meta = store.file_meta(pid, "m.py")
    assert meta["origin"] == "ai" and meta["ai_lines"] == [[10, 10]]
    assert res["revision_after"] == res["revision_before"] + 1
    rev = store.list_revisions(pid)[0]
    assert rev["changeset_id"] == c["id"]


def test_ai_lines_shift_after_manual_edit(pid):
    c = cs.create_changeset(pid, title="t", origin={"kind": "ai"}, files=[{"path": "m.py", "new_content": _two_hunks()}])
    cs.apply_changeset(pid, c["id"])
    assert store.file_meta(pid, "m.py")["ai_lines"] == [[2, 2], [10, 10]]
    content, ver = store.read_file(pid, "m.py")
    store.save_file(pid, "m.py", "# header\n" + content, base_version=ver, check_base=True)
    assert store.file_meta(pid, "m.py")["ai_lines"] == [[3, 3], [11, 11]]


def test_apply_conflict_when_file_changed(pid):
    c = cs.create_changeset(pid, title="t", origin={"kind": "ai"},
                            files=[{"path": "m.py", "new_content": _two_hunks()},
                                   {"path": "other.py", "new_content": "O = 2\n"}])
    store.write_files(pid, [("m.py", BASE + "user\n")], source="code", message="user edit")
    rev = store.current_revision(pid)
    with pytest.raises(Conflict) as exc:
        cs.apply_changeset(pid, c["id"])
    assert exc.value.code == "revision_conflict"
    # атомарность: other.py тоже не изменён
    assert store.read_file(pid, "other.py")[0] == "O = 1\n"
    assert store.current_revision(pid) == rev
    assert cs.get_changeset(pid, c["id"])["status"] == "conflict"


def test_reject_keeps_hunks(pid):
    c = cs.create_changeset(pid, title="t", origin={"kind": "ai"}, files=[{"path": "m.py", "new_content": _two_hunks()}])
    res = cs.reject_changeset(pid, c["id"])
    assert res["status"] == "rejected" and len(res["hunks"]) == 2
    assert all(h["accepted"] is False for h in res["hunks"])
    assert store.read_file(pid, "m.py")[0] == BASE
    with pytest.raises(Conflict):
        cs.apply_changeset(pid, c["id"])


def test_revert_is_atomic(pid):
    c = cs.create_changeset(pid, title="t", origin={"kind": "ai"},
                            files=[{"path": "m.py", "new_content": _two_hunks()},
                                   {"path": "new.py", "new_content": "N = 1\n"},
                                   {"path": "other.py", "new_content": None}])
    cs.apply_changeset(pid, c["id"])
    assert set(store.read_all_files(pid)) == {"main.py", "m.py", "new.py"}
    res = cs.revert_changeset(pid, c["id"])
    assert res["status"] == "reverted"
    assert store.read_all_files(pid) == {"main.py": store.read_file(pid, "main.py")[0], "m.py": BASE,
                                         "other.py": "O = 1\n"}


def test_revert_conflict_if_changed_after_apply(pid):
    c = cs.create_changeset(pid, title="t", origin={"kind": "ai"},
                            files=[{"path": "m.py", "new_content": _two_hunks()},
                                   {"path": "other.py", "new_content": "O = 3\n"}])
    cs.apply_changeset(pid, c["id"])
    store.write_files(pid, [("other.py", "O = 99\n")], source="code", message="edit")
    with pytest.raises(Conflict):
        cs.revert_changeset(pid, c["id"])
    assert store.read_file(pid, "m.py")[0] == _two_hunks()  # ничего не откатилось частично
    assert cs.get_changeset(pid, c["id"])["status"] == "applied"


def test_old_base_version_from_history(pid):
    _, v1 = store.read_file(pid, "m.py")
    store.write_files(pid, [("m.py", BASE + "tail\n")], source="code", message="edit")
    c = cs.create_changeset(pid, title="t", origin={"kind": "user"},
                            files=[{"path": "m.py", "base_version": v1, "new_content": _two_hunks()}])
    assert c["files"][0]["old_content"] == BASE
    with pytest.raises(Conflict):
        cs.apply_changeset(pid, c["id"])


def test_changesets_api_flow(client, pid):
    r = client.post(f"{V2}/projects/{pid}/changesets", json={
        "title": "AI правка", "explanation": "почему", "origin": {"kind": "ai", "model": "codestral"},
        "files": [{"path": "m.py", "new_content": _two_hunks()}]})
    assert r.status_code == 200, r.text
    cid = r.json()["id"]
    r = client.post(f"{V2}/projects/{pid}/changesets/{cid}/apply", json={"hunk_ids": ["h1"]})
    assert r.json()["status"] == "partially_applied"
    r = client.post(f"{V2}/projects/{pid}/changesets/{cid}/apply", json={})
    assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_state"
    assert [c["id"] for c in client.get(f"{V2}/projects/{pid}/changesets").json()] == [cid]
    r = client.post(f"{V2}/projects/{pid}/changesets/{cid}/revert")
    assert r.json()["status"] == "reverted"
    files = client.get(f"{V2}/projects/{pid}/files").json()
    assert next(f for f in files if f["path"] == "m.py")["ai_lines"] == []


def test_changesets_api_conflict_409(client, pid):
    r = client.post(f"{V2}/projects/{pid}/changesets", json={
        "title": "t", "origin": {"kind": "ai"}, "files": [{"path": "m.py", "new_content": _two_hunks()}]})
    cid = r.json()["id"]
    client.put(f"{V2}/projects/{pid}/files/content", json={"path": "m.py", "content": "changed\n"})
    r = client.post(f"{V2}/projects/{pid}/changesets/{cid}/apply")
    assert r.status_code == 409 and r.json()["error"]["code"] == "revision_conflict"
    r = client.get(f"{V2}/projects/{pid}/changesets/{cid}")
    assert r.json()["status"] == "conflict"
    other = client.post(f"{V2}/projects", json={"name": "Другой"}).json()["id"]
    assert client.get(f"{V2}/projects/{other}/changesets/{cid}").status_code == 404


def test_changeset_unknown_hunk(client, pid):
    cid = client.post(f"{V2}/projects/{pid}/changesets", json={
        "title": "t", "origin": {"kind": "user"}, "files": [{"path": "m.py", "new_content": "x\n"}]}).json()["id"]
    r = client.post(f"{V2}/projects/{pid}/changesets/{cid}/apply", json={"hunk_ids": ["h99"]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_hunks"
