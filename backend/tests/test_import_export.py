"""Экспорт/импорт .bcproj.zip, секреты, защита от zip-slip/симлинков/zip-бомб, миграции."""

from __future__ import annotations

import hashlib
import io
import json
import zipfile

import pytest

from blockcode.errors import ValidationFailed
from blockcode.storage import archive
from blockcode.storage import projects as store

V2 = "/api/v2"


def _zip(entries: dict[str, bytes], symlinks: tuple[str, ...] = ()) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            info = zipfile.ZipInfo(name)
            info.compress_type = zipfile.ZIP_DEFLATED
            if name in symlinks:
                info.external_attr = (0o120777 << 16)
            zf.writestr(info, data)
    return buf.getvalue()


def _manifest(files: dict[str, bytes], **extra) -> bytes:
    m = {"format": "blockcode.project", "format_version": 2, "project": {"id": "imp", "name": "Импорт"},
         "files": [{"path": p, "sha256": hashlib.sha256(d).hexdigest(), "size": len(d)} for p, d in files.items()],
         "blocks": [], "graph": None, "settings": {}}
    m.update(extra)
    return json.dumps(m).encode()


def _problems(exc_info) -> set[str]:
    assert exc_info.value.code == "invalid_archive"
    return {p["code"] for p in exc_info.value.details["problems"]}


def test_export_import_round_trip(make_project):
    src = make_project("calc_engine")
    pid = src["id"]
    store.put_block_state(pid, "main.py", {"workspace": {"k": 1}, "workspace_version": 0, "last_source": "blocks"})
    store.update_project(pid, settings={"execution": {"timeout_s": 3}})
    data = archive.export_project(pid)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        manifest = json.loads(zf.read("manifest.json"))
        assert manifest["format"] == "blockcode.project" and manifest["format_version"] == 2
        assert {f["path"] for f in manifest["files"]} == set(store.read_all_files(pid))
        assert set(manifest["sections"]) == set(archive.SECTIONS)
        assert json.loads(zf.read("data/graph.json"))["project_id"] == pid
        assert json.loads(zf.read("data/blocks.json"))[0]["path"] == "main.py"
    imported = archive.import_project(data, "calc.bcproj.zip")
    assert imported["id"] != pid
    assert store.read_all_files(imported["id"]) == store.read_all_files(pid)
    assert imported["settings"]["execution"]["timeout_s"] == 3
    assert store.get_block_state(imported["id"], "main.py")["workspace"] == {"k": 1}
    assert store.get_graph(imported["id"]) is not None
    assert store.integrity(imported["id"])["ok"] is True


def test_import_keeps_id_when_free(make_project, client):
    pid = make_project("algorithm")["id"]
    data = archive.export_project(pid)
    client.delete(f"{V2}/projects/{pid}", params={"confirm": pid})
    r = client.post(f"{V2}/projects/import", files={"file": ("algo.bcproj.zip", data, "application/zip")})
    assert r.status_code == 200, r.text
    assert r.json()["id"] == pid


def test_export_excludes_secrets(make_project, client):
    pid = make_project()["id"]
    store.write_files(pid, [(".env", "OPENAI_API_KEY=abc\n"), ("keys/server.key", "x"),
                            ("secrets/token.txt", "t"), ("config.py", 'api_key = "abcdefghijkl1234"\n'),
                            ("llm.py", "KEY = 'sk-abcdefghijklmnopqrstuvwx'\n"), ("ok.py", "A = 1\n")],
                      source="code", message="m")
    r = client.get(f"{V2}/projects/{pid}/export")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    assert f'{pid}.bcproj.zip' in r.headers["content-disposition"]
    raw = r.content
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        names = set(zf.namelist())
        everything = b"".join(zf.read(n) for n in names)
        manifest = json.loads(zf.read("manifest.json"))
    assert "files/ok.py" in names and "files/main.py" in names
    for bad in (".env", "keys/server.key", "secrets/token.txt", "config.py", "llm.py"):
        assert f"files/{bad}" not in names
    assert {e["path"] for e in manifest["excluded"]} == {".env", "keys/server.key", "secrets/token.txt",
                                                         "config.py", "llm.py"}
    assert b"sk-abcdefghijklmnop" not in everything and b"abcdefghijkl1234" not in everything


def test_zip_slip_rejected():
    files = {"main.py": b"print(1)\n"}
    data = _zip({"manifest.json": _manifest(files), "files/main.py": files["main.py"], "../evil.py": b"x"})
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(data, "x.zip")
    assert "invalid_path" in _problems(exc)
    data = _zip({"manifest.json": _manifest({}), "/abs/evil.py": b"x"})
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(data, "x.zip")
    assert "invalid_path" in _problems(exc)
    assert not store.list_projects()


def test_symlink_rejected():
    data = _zip({"manifest.json": _manifest({}), "files/link.py": b"/etc/passwd"}, symlinks=("files/link.py",))
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(data, "x.zip")
    assert "symlink" in _problems(exc)


def test_zip_bomb_rejected():
    bomb = b"0" * (3 * 1024 * 1024)
    data = _zip({"manifest.json": _manifest({"big.txt": bomb}), "files/big.txt": bomb})
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(data, "x.zip")
    assert {"compression_ratio", "file_too_large"} <= _problems(exc)


def test_too_many_files_rejected(data_dir):
    from blockcode.config import get_settings

    get_settings().max_import_files = 3
    data = _zip({f"files/f{i}.py": b"" for i in range(6)} | {"manifest.json": _manifest({})})
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(data, "x.zip")
    assert "too_many_files" in _problems(exc)


def test_corrupted_manifest_and_checksum(client):
    data = _zip({"manifest.json": b"{not json", "files/a.py": b"A=1\n"})
    r = client.post(f"{V2}/projects/import", files={"file": ("x.bcproj.zip", data, "application/zip")})
    assert r.status_code == 422
    assert r.json()["error"]["details"]["problems"][0]["code"] == "manifest_invalid"
    files = {"a.py": b"A = 1\n"}
    data = _zip({"manifest.json": _manifest(files), "files/a.py": b"A = 2\n"})
    r = client.post(f"{V2}/projects/import", files={"file": ("x.bcproj.zip", data, "application/zip")})
    assert r.status_code == 422
    assert {p["code"] for p in r.json()["error"]["details"]["problems"]} == {"checksum_mismatch"}
    r = client.post(f"{V2}/projects/import", files={"file": ("x.bcproj.zip", b"PK\x03\x04garbage", "application/zip")})
    assert r.status_code == 422 and r.json()["error"]["details"]["problems"][0]["code"] == "bad_zip"
    assert client.get(f"{V2}/projects").json() == []


def test_missing_manifest_and_unlisted_file():
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(_zip({"files/a.py": b"x"}), "x.zip")
    assert "manifest_missing" in _problems(exc)
    data = _zip({"manifest.json": _manifest({}), "files/extra.py": b"x"})
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(data, "x.zip")
    assert "unexpected_file" in _problems(exc)


def test_legacy_v1_json_migration(client):
    legacy = {"name": "Старый проект", "format_version": 1,
              "files": {"main.py": "print('legacy')\n", "lib/util.py": "def f():\n    return 1\n"}}
    r = client.post(f"{V2}/projects/import",
                    files={"file": ("old.json", json.dumps(legacy).encode(), "application/json")})
    assert r.status_code == 200, r.text
    pr = r.json()
    assert pr["name"] == "Старый проект" and pr["template"] == "legacy_v1"
    assert sorted(f["path"] for f in pr["files"]) == ["lib/util.py", "main.py"]
    revs = client.get(f"{V2}/projects/{pr['id']}/revisions").json()
    assert "v1 → v2" in revs[0]["message"]
    graph = client.get(f"{V2}/projects/{pr['id']}/graph").json()
    assert graph["stale"] == {}


def test_base44_prototype_import():
    raw = {"files": [{"id": "f1", "name": "main.py", "path": "/main.py", "content": "print(1)\n"},
                     {"id": "f2", "name": "helpers.py", "content": "X = 2\n"}],
           "programs": [{"id": "p1", "blocks": []}]}
    pr = archive.import_project(json.dumps(raw).encode(), "proto.json")
    assert pr["template"] == "legacy_base44" and "Base44" in pr["description"]
    files = store.read_all_files(pr["id"])
    assert files["main.py"] == "print(1)\n" and files["helpers.py"] == "X = 2\n"
    assert json.loads(files[".blockcode/legacy/base44_programs.json"])[0]["id"] == "p1"


def test_legacy_with_bad_path_rejected():
    with pytest.raises(ValidationFailed) as exc:
        archive.import_project(json.dumps({"name": "x", "files": {"../x.py": "1"}}).encode(), "x.json")
    assert "invalid_path" in _problems(exc)
    with pytest.raises(ValidationFailed):
        archive.import_project(b"\x00\x01binary", "x.bin")
