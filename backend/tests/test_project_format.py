"""Полный формат .bcproj.zip v2 (OPE-005): все виды данных проекта, round-trip, секреты, защита импорта."""

from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile
from typing import Any

import pytest

from blockcode.errors import ValidationFailed
from blockcode.storage import archive
from blockcode.storage import projects as store
from blockcode.storage.db import reading

FAKE_KEY = "sk-test-" + "q" * 32  # не настоящий ключ: проверка, что строка не попадает в архив


# ------------------------------------------------------------------ полный проект

def _rich_project(make_project: Any) -> str:
    """Проект со всеми видами данных: история, блоки и их история, AI-строки, ревью связи UPG, workflow с
    памятью и запуском, модель App Builder, настройки, AI-политика, запуск Live Execution."""
    from blockcode.ai import profiles
    from blockcode.ai.models import AiProfileInput, ProjectAiPolicy
    from blockcode.appbuilder import store as app_store
    from blockcode.appbuilder.demo import demo_app_model
    from blockcode.blocks import store as blocks_store
    from blockcode.execution import runs
    from blockcode.storage import changesets
    from blockcode.workflows import store as wf_store
    from blockcode.workflows.model import Workflow, WorkflowRun

    pid = make_project("multi_file", name="Полный проект")["id"]
    store.write_files(pid, [("util.py", "def helper(x):\n    return x * 2\n"),
                            ("main.py", "from util import helper\n\nprint(helper(21))\n")],
                      source="code", message="правка")
    store.write_files(pid, [("tmp.txt", "временный\n")], source="code", message="временный файл")
    store.delete_file(pid, "tmp.txt")
    cs = changesets.create_changeset(pid, title="AI", origin={"kind": "ai", "model": "m"},
                                     files=[{"path": "util.py",
                                             "new_content": "def helper(x):\n    # AI\n    return x * 2\n"}])
    changesets.apply_changeset(pid, cs["id"])
    store.update_project(pid, settings={"execution": {"timeout_s": 4}, "generation": {"indent": 2}})
    store.put_block_state(pid, "main.py", {"workspace": {"blocks": {"blocks": [{"type": "text_print"}]}},
                                           "workspace_version": 0, "last_source": "blocks",
                                           "source_map": [{"block_id": "b1", "line": 3, "end_line": 3,
                                                           "upg_id": f"module:{pid}:main"}]})
    blocks_store.push_history(pid, "main.py", store.get_block_state(pid, "main.py"), "import_from_code")
    store.analyze_and_store(pid)
    graph = store.get_graph(pid)
    assert graph is not None
    calls = next(e for e in graph.edges if e.kind.value == "CALLS")
    store.review_edge(pid, calls.id, "confirm")
    imports = next(e for e in graph.edges if e.kind.value == "IMPORTS")
    store.review_edge(pid, imports.id, "reject")

    wf = Workflow(id="wf_demo", name="Агент", nodes=[
        {"id": "in", "type": "Input", "config": {}, "position": {"x": 1, "y": 2}},
        {"id": "out", "type": "Output", "config": {"note": "итог"}}],
        edges=[{"id": "e1", "source": "in", "target": "out"}])
    wf_store.save_workflow(pid, wf)
    wf_store.memory_set(pid, "wf_demo", "counter", {"n": 3})
    wf_store.save_run(WorkflowRun(workflow_id="wf_demo", project_id=pid, status="ok", input={"q": 1},
                                  output={"a": 2}, started_at="2026-12-11T00:00:00+00:00",
                                  finished_at="2026-12-11T00:00:01+00:00"), None)
    app_store.save_model(pid, demo_app_model())

    prof = profiles.create_profile(AiProfileInput(name="Тест", provider="openai_compatible",
                                                  base_url="https://api.example.com/v1", api_key=FAKE_KEY))
    profiles.put_policy(pid, ProjectAiPolicy(profile_id=prof.id, fallback="deny", never_send=[".env", "data/"]))

    prep = runs.prepare_project_run(pid, label="проверка")
    result = runs.execute_prepared(prep, mode="recorded")
    assert result.status == "ok", result.error
    return pid


def _canon(pid: str) -> dict[str, Any]:
    """Сравнимое представление всех сущностей проекта (без id, project_id и времени)."""
    from blockcode.ai import profiles
    from blockcode.appbuilder import store as app_store
    from blockcode.execution import runs
    from blockcode.workflows import store as wf_store

    proj = store.get_project(pid)
    with reading() as conn:
        files = {r["path"]: (r["content"], r["version"], json.loads(r["ai_lines"]), r["origin"])
                 for r in conn.execute("SELECT * FROM project_files WHERE project_id=?", (pid,))}
        snaps = sorted((r["path"], r["revision"], r["content"], r["version"], r["size"], r["source"])
                       for r in conn.execute("SELECT * FROM file_snapshots WHERE project_id=?", (pid,)))
        bh = [(r["path"], r["workspace_version"], json.loads(r["state"]), r["reason"])
              for r in conn.execute("SELECT * FROM block_state_history WHERE project_id=? ORDER BY id", (pid,))]
    revs = [{k: v for k, v in r.items() if k != "at"} for r in store.list_revisions(pid)]
    graph = store.get_graph(pid)
    assert graph is not None
    nodes = sorted((n.model_dump(mode="json") for n in graph.nodes), key=lambda n: n["id"])
    for n in nodes:
        if n["kind"] == "Project":
            n["name"] = "<PID>"  # имя корневого узла = id проекта
    edges = sorted(({k: v for k, v in e.model_dump(mode="json").items() if k != "id"} for e in graph.edges),
                   key=lambda e: json.dumps(e, sort_keys=True))
    for e in edges:
        e["attrs"].pop("reviewed_at", None)
    wf_runs = [{k: v for k, v in r.model_dump(mode="json").items() if k not in ("id", "project_id")}
               for wf in wf_store.list_workflows(pid) for r in wf_store.list_runs(pid, wf.id)]
    memory = [(wf.id, k, wf_store.memory_get(pid, wf.id, k)) for wf in wf_store.list_workflows(pid)
              for k in ("counter",)]
    exec_runs = []
    for s in runs.list_runs(pid):
        data = runs.get_run(s.run_id, pid).model_dump(mode="json")
        data.pop("run_id")
        data.pop("project_id")
        exec_runs.append((s.label, data))
    app = app_store.get_model(pid)
    out = {
        "project": {k: proj[k] for k in ("name", "description", "version", "template", "demo", "revision",
                                         "settings")},
        "files": files, "snapshots": snaps, "revisions": revs,
        "blocks": store.all_block_states(pid), "block_history": bh,
        "graph": {"nodes": nodes, "edges": edges, "file_versions": graph.file_versions},
        "workflows": [w.model_dump(mode="json") for w in wf_store.list_workflows(pid)],
        "memory": memory, "wf_runs": wf_runs, "app": app.model_dump(mode="json") if app else None,
        "policy": profiles.get_policy(pid).model_dump(mode="json"), "runs": exec_runs,
    }
    text = json.dumps(out, ensure_ascii=False, sort_keys=True, default=list)
    text = re.sub(rf"([a-z]+):{re.escape(pid)}:", r"\1:<PID>:", text)
    return json.loads(text.replace(f'"project_id": "{pid}"', '"project_id": "<PID>"'))


def _sections(data: bytes) -> dict[str, Any]:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        manifest = json.loads(zf.read("manifest.json"))
        out = {name: json.loads(zf.read(meta["path"])) for name, meta in manifest["sections"].items()}
        out["files"] = {f["path"]: zf.read(f"files/{f['path']}") for f in manifest["files"]}
    return out


def _normalize_sections(sec: dict[str, Any], pid: str) -> dict[str, Any]:
    sec = json.loads(json.dumps(sec, default=lambda b: b.decode()))
    for r in sec["runs"]:
        r.pop("created_at")
        r["result"].pop("run_id")
        r["result"].pop("project_id")
    for r in sec["workflow_runs"]:
        r.pop("id")
        r.pop("project_id")
    for r in sec["revisions"]:
        r.pop("at")
    for s in sec["snapshots"]:
        s.pop("at")
    for h in sec["block_history"]:
        h.pop("saved_at")
    g = sec["graph"]
    g.pop("generated_at")
    for e in g["edges"]:
        e.pop("id")
        e["attrs"].pop("reviewed_at", None)
    g["edges"].sort(key=lambda e: json.dumps(e, sort_keys=True))
    g["nodes"].sort(key=lambda n: n["id"])
    for n in g["nodes"]:
        if n["kind"] == "Project":
            n["name"] = "<PID>"
    text = re.sub(rf"([a-z]+):{re.escape(pid)}:", r"\1:<PID>:", json.dumps(sec, ensure_ascii=False))
    return json.loads(text.replace(f'"project_id": "{pid}"', '"project_id": "<PID>"'))


def test_full_round_trip_same_id(make_project):
    pid = _rich_project(make_project)
    before = _canon(pid)
    data = archive.export_project(pid)
    sec = _sections(data)
    for name in archive.SECTIONS:
        assert name in sec
    assert sec["workflows"] and sec["app_model"] and sec["revisions"] and sec["snapshots"] and sec["runs"]
    assert sec["workflow_runs"] and sec["workflow_memory"] and sec["block_history"] and sec["ai_policy"]
    store.delete_project(pid, pid)
    imported = archive.import_project(data, "p.bcproj.zip")
    assert imported["id"] == pid
    assert _canon(pid) == before
    assert store.integrity(pid)["ok"] is True
    # повторный экспорт эквивалентен первому
    assert _normalize_sections(_sections(archive.export_project(pid)), pid) == _normalize_sections(sec, pid)


def test_full_round_trip_new_id_remaps_graph(make_project):
    pid = _rich_project(make_project)
    before = _canon(pid)
    data = archive.export_project(pid)
    new = archive.import_project(data, "p.bcproj.zip")["id"]
    assert new != pid
    after = _canon(new)
    assert after == before
    graph = store.get_graph(new)
    assert graph is not None and all(f":{pid}:" not in n.id for n in graph.nodes)
    assert any(e.attrs.get("review") == "confirmed" for e in graph.edges)
    assert any(e.attrs.get("review") == "rejected" for e in graph.edges)
    assert store.integrity(new)["ok"] is True
    # восстановление ревизии из перенесённой истории
    store.restore_revision(new, 2)
    assert "def helper(x):\n    return x * 2\n" == store.read_file(new, "util.py")[0]
    assert _normalize_sections(_sections(archive.export_project(pid)), pid)["files"] == \
        _normalize_sections(_sections(data), pid)["files"]


def test_export_has_no_secrets_after_ai_profile_with_key(make_project):
    from blockcode.ai import profiles
    from blockcode.workflows import store as wf_store
    from blockcode.workflows.model import Workflow

    pid = _rich_project(make_project)
    prof = profiles.list_profiles()[0]
    raw = profiles._raw(prof.id)  # noqa: SLF001 — проверяем именно сохранённый key_ref
    key_ref = raw.get("key_ref")
    assert key_ref, "профиль должен хранить ссылку на ключ"
    wf_store.save_workflow(pid, Workflow(id="wf_http", name="HTTP", nodes=[
        {"id": "h", "type": "HTTP", "config": {"url": "https://api.example.com", "api_key": FAKE_KEY,
                                               "headers": {"Authorization": "Bearer x" * 3}}}]))
    store.write_files(pid, [("notes.md", f"ключ {FAKE_KEY}\n")], source="code", message="m")
    store.write_files(pid, [("notes.md", "очищено\n")], source="code", message="m2")
    data = archive.export_project(pid)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        everything = b"".join(zf.read(n) for n in zf.namelist())
        manifest = json.loads(zf.read("manifest.json"))
    assert FAKE_KEY.encode() not in everything
    assert key_ref.encode() not in everything
    assert b"key_ref" not in everything and b"secret_ref" not in everything
    assert any(r["reason"] == "secret_field" for r in manifest["redactions"])
    assert {"path": "notes.md", "reason": "secret_content", "revision": store.current_revision(pid) - 1,
            "kind": "snapshot"} in manifest["excluded"]
    # архив импортируется: история согласована (снимок с ключом не перенесён)
    new = archive.import_project(data, "p.zip")["id"]
    assert store.read_file(new, "notes.md")[0] == "очищено\n"


def test_history_cut_rule(make_project, monkeypatch):
    pid = make_project()["id"]
    for i in range(30):
        store.write_files(pid, [("big.py", f"X = {i}\n" + "# " + "x" * 2000 + "\n")], source="code", message=str(i))
    monkeypatch.setattr(archive, "SNAPSHOT_BUDGET", 20_000)
    data = archive.export_project(pid)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        manifest = json.loads(zf.read("manifest.json"))
    hist = manifest["history"]
    assert hist["complete"] is False and hist["revisions_from"] > 1
    new = archive.import_project(data, "p.zip")["id"]
    revs = [r["revision"] for r in store.list_revisions(new)]
    assert min(revs) == hist["revisions_from"] and max(revs) == store.current_revision(pid)
    store.restore_revision(new, hist["revisions_from"])
    assert store.read_file(new, "big.py")[0].startswith(f"X = {hist['revisions_from'] - 2}\n")
    assert store.integrity(new)["ok"] is True


def test_runs_limit_rule(make_project, monkeypatch):
    from blockcode.execution import runs

    pid = make_project()["id"]
    for i in range(4):
        runs.execute_prepared(runs.prepare_project_run(pid, label=str(i)), mode="recorded")
    monkeypatch.setattr(archive, "EXPORT_RUNS_MAX", 2)
    data = archive.export_project(pid)
    sec = _sections(data)
    assert [r["label"] for r in sec["runs"]] == ["3", "2"]
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        hist = json.loads(zf.read("manifest.json"))["history"]
    assert hist["runs_included"] == 2 and hist["runs_omitted"] == 2


# ------------------------------------------------------------------ защита импорта

def _rezip(data: bytes, change: dict[str, bytes | None], fix_hashes: bool = True) -> bytes:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        entries = {n: zf.read(n) for n in zf.namelist()}
    for k, v in change.items():
        if v is None:
            entries.pop(k, None)
        else:
            entries[k] = v
    if fix_hashes and "manifest.json" not in change:
        manifest = json.loads(entries["manifest.json"])
        for meta in manifest["sections"].values():
            if meta["path"] in entries:
                meta["sha256"] = hashlib.sha256(entries[meta["path"]]).hexdigest()
        entries["manifest.json"] = json.dumps(manifest).encode()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for k, v in entries.items():
            zf.writestr(k, v)
    return buf.getvalue()


def _codes(exc: pytest.ExceptionInfo[ValidationFailed]) -> set[str]:
    assert exc.value.code == "invalid_archive"
    return {p["code"] for p in exc.value.details["problems"]}


@pytest.fixture
def exported(make_project):
    pid = _rich_project(make_project)
    data = archive.export_project(pid)
    store.delete_project(pid, pid)
    return data


def _project_count() -> int:
    return len(store.list_projects())


@pytest.mark.parametrize("change,code", [
    ({"data/workflows.json": b"{broken"}, "section_invalid"),
    ({"data/workflows.json": b'[{"id": 5, "nodes": "x"}]'}, "section_invalid"),
    ({"data/revisions.json": b'[{"revision": 1}, {"revision": 1}]'}, "history_inconsistent"),
    ({"data/snapshots.json": b"[]"}, "history_inconsistent"),
    ({"data/graph.json": None}, "file_missing"),
    ({"data/extra.bin": b"x"}, "unexpected_file"),
    ({"data/runs.json": b"[" * 5000 + b"]" * 5000}, "section_invalid"),
])
def test_invalid_sections_rejected_without_project(exported, change, code):
    before = _project_count()
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(_rezip(exported, change), "p.zip")
    assert code in _codes(exc)
    assert _project_count() == before


def test_section_checksum_mismatch(exported):
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(_rezip(exported, {"data/settings.json": b"{}"}, fix_hashes=False), "p.zip")
    assert "checksum_mismatch" in _codes(exc)


def test_unknown_format_version_and_section(exported):
    with zipfile.ZipFile(io.BytesIO(exported)) as zf:
        manifest = json.loads(zf.read("manifest.json"))
    m3 = dict(manifest, format_version=3)
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(_rezip(exported, {"manifest.json": json.dumps(m3).encode()}), "p.zip")
    assert "format_version" in _codes(exc)
    m_bad = json.loads(json.dumps(manifest))
    m_bad["sections"]["evil"] = {"path": "data/evil.json", "sha256": "0"}
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(_rezip(exported, {"manifest.json": json.dumps(m_bad).encode()}), "p.zip")
    assert "unknown_section" in _codes(exc)
    m_path = json.loads(json.dumps(manifest))
    m_path["sections"]["graph"]["path"] = "../graph.json"
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(_rezip(exported, {"manifest.json": json.dumps(m_path).encode()}), "p.zip")
    assert "manifest_invalid" in _codes(exc)


def test_json_too_large(exported, monkeypatch):
    monkeypatch.setattr(archive, "MAX_JSON_BYTES", 64)
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(exported, "p.zip")
    assert "json_too_large" in _codes(exc)


def test_duplicate_entries_rejected(exported):
    buf = io.BytesIO(exported)
    with zipfile.ZipFile(buf, "a") as zf, pytest.warns(UserWarning):
        zf.writestr("files/main.py", b"print('evil')\n")
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(buf.getvalue(), "p.zip")
    assert "duplicate_entry" in _codes(exc)


def test_truncated_archive_rejected(exported):
    before = _project_count()
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(exported[: len(exported) // 2], "p.zip")
    assert _codes(exc) & {"bad_zip", "bad_entry"}
    assert _project_count() == before


def test_failure_inside_transaction_leaves_nothing(exported, monkeypatch):
    def boom(*a: Any, **k: Any) -> None:
        raise RuntimeError("сбой записи")

    monkeypatch.setattr(archive, "_build_graph", boom)
    before = _project_count()
    with pytest.raises(RuntimeError):
        archive.import_project(exported, "p.zip")
    assert _project_count() == before
    with reading() as conn:
        for table in ("project_files", "file_snapshots", "project_revisions", "wf_workflows", "exec_runs",
                      "app_models", "block_state_history"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table


# ------------------------------------------------------------------ миграции

def test_rc1_archive_still_imports():
    files = {"main.py": b"print(1)\n"}
    manifest = {"format": "blockcode.project", "format_version": 2, "project": {"id": "old", "name": "rc1"},
                "files": [{"path": p, "sha256": hashlib.sha256(d).hexdigest(), "size": len(d)}
                          for p, d in files.items()],
                "blocks": [{"path": "main.py", "workspace": {"a": 1}, "workspace_version": 2}],
                "graph": None, "settings": {"execution": {"timeout_s": 2}}}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("manifest.json", json.dumps(manifest))
        zf.writestr("files/main.py", files["main.py"])
    proj = archive.import_project(buf.getvalue(), "old.bcproj.zip")
    assert proj["settings"]["execution"]["timeout_s"] == 2
    assert store.get_block_state(proj["id"], "main.py")["workspace"] == {"a": 1}
    assert store.list_revisions(proj["id"])[0]["message"].startswith("Импорт проекта (архив 2.0.0-rc.1)")


def test_v1_json_migrates_to_full_format():
    raw = json.dumps({"name": "Старый", "files": {"main.py": "print('v1')\n"}}).encode()
    proj = archive.import_project(raw, "old.json")
    assert proj["template"] == "legacy_v1"
    data = archive.export_project(proj["id"])
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        manifest = json.loads(zf.read("manifest.json"))
    assert manifest["format_version"] == 2 and set(manifest["sections"]) == set(archive.SECTIONS)
