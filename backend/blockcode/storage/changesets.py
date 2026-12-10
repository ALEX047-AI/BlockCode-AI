"""Changesets: предложенные изменения файлов (AI, пользователь, App Builder) с ревью по ханкам.

* diff строится через ``difflib.SequenceMatcher`` по строкам; каждый не совпадающий участок — отдельный
  ханк с id ``h1..hN`` (сквозная нумерация в пределах changeset). Ханки независимы, поэтому частичное
  принятие = новое содержимое из исходного файла + только выбранные ханки.
* ``old_start``/``new_start`` — как в unified diff (для пустой стороны — номер строки перед вставкой);
  ``lines`` содержит до 3 строк контекста (" "), удалённые ("-") и добавленные ("+") строки.
* Применение атомарно через ``apply_changes`` с ``base_versions`` → 409 ``revision_conflict`` при
  расхождении (статус changeset становится ``conflict``, файлы не меняются).
* Откат атомарно возвращает содержимое до применения (если файлы не менялись после применения).
* Строки, внесённые принятыми AI-ханками, сохраняются в ``ai_lines`` файла (декорации редактора).
"""

from __future__ import annotations

import json
import secrets
import sqlite3
from difflib import SequenceMatcher
from typing import Any

from ..core.upg import file_version
from ..errors import Conflict, NotFound, ValidationFailed
from . import projects as store
from .db import reading, register_schema, transaction

SCHEMA = """
CREATE TABLE IF NOT EXISTS changesets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    explanation TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    applied_at TEXT,
    files TEXT NOT NULL,
    hunks TEXT NOT NULL,
    revision_before INTEGER,
    revision_after INTEGER,
    revert_info TEXT
);
CREATE INDEX IF NOT EXISTS idx_changesets_project ON changesets(project_id, created_at);
"""
register_schema("changesets", SCHEMA)

ORIGIN_KINDS = ("ai", "user", "app_builder")
MAX_FILES = 200
CONTEXT = 3


def _strip_eol(line: str) -> str:
    return line.rstrip("\r\n")


def compute_hunks(path: str, old: str | None, new: str | None, first_index: int = 1) -> list[dict[str, Any]]:
    """Ханки для одного файла; для добавленного/удалённого файла — ровно один ханк."""
    a = old.splitlines(keepends=True) if old is not None else []
    b = new.splitlines(keepends=True) if new is not None else []
    if old is None or new is None:
        ops = [("replace", 0, len(a), 0, len(b))]
    else:
        ops = [op for op in SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if op[0] != "equal"]
    hunks = []
    for n, (_tag, i1, i2, j1, j2) in enumerate(ops):
        old_start = i1 + 1 if i2 > i1 else i1
        new_start = j1 + 1 if j2 > j1 else j1
        lines = [" " + _strip_eol(x) for x in a[max(0, i1 - CONTEXT):i1]]
        lines += ["-" + _strip_eol(x) for x in a[i1:i2]]
        lines += ["+" + _strip_eol(x) for x in b[j1:j2]]
        lines += [" " + _strip_eol(x) for x in a[i2:i2 + CONTEXT]]
        hunks.append({"id": f"h{first_index + n}", "path": path, "old_start": old_start, "old_lines": i2 - i1,
                      "new_start": new_start, "new_lines": j2 - j1,
                      "header": f"@@ -{old_start},{i2 - i1} +{new_start},{j2 - j1} @@", "lines": lines,
                      "accepted": None, "_i1": i1, "_i2": i2, "_new": b[j1:j2]})
    return hunks


def build_content(old: str, hunks: list[dict[str, Any]], accepted: set[str]) -> tuple[str, set[int]]:
    """Новое содержимое из old и только принятых ханков; возвращает также номера внесённых строк."""
    a = old.splitlines(keepends=True)
    out: list[str] = []
    added: set[int] = set()
    pos = 0
    for h in sorted(hunks, key=lambda x: (x["_i1"], x["_i2"])):
        out.extend(a[pos:h["_i1"]])
        if h["id"] in accepted:
            start = len(out)
            out.extend(h["_new"])
            added.update(range(start + 1, len(out) + 1))
        else:
            out.extend(a[h["_i1"]:h["_i2"]])
        pos = h["_i2"]
    out.extend(a[pos:])
    return "".join(out), added


def _public(row: sqlite3.Row) -> dict[str, Any]:
    hunks = [{k: v for k, v in h.items() if not k.startswith("_")} for h in json.loads(row["hunks"])]
    return {"id": row["id"], "project_id": row["project_id"], "title": row["title"],
            "explanation": row["explanation"], "origin": json.loads(row["origin"]), "status": row["status"],
            "created_at": row["created_at"], "applied_at": row["applied_at"], "files": json.loads(row["files"]),
            "hunks": hunks, "revision_before": row["revision_before"], "revision_after": row["revision_after"]}


def _row(conn: sqlite3.Connection, pid: str, cid: str) -> sqlite3.Row:
    store._project_row(conn, pid)
    row = conn.execute("SELECT * FROM changesets WHERE project_id=? AND id=?", (pid, cid)).fetchone()
    if row is None:
        raise NotFound("Changeset не найден", code="changeset_not_found", details={"changeset_id": cid})
    return row


def create_changeset(pid: str, *, title: str, explanation: str = "", origin: dict[str, Any],
                     files: list[dict[str, Any]]) -> dict[str, Any]:
    """Создаёт changeset. В элементе files ключ ``base_version`` может отсутствовать (берётся текущая
    версия) или быть None (файл должен отсутствовать)."""
    if not isinstance(title, str) or not title.strip():
        raise ValidationFailed("Укажите заголовок changeset", code="invalid_changeset")
    kind = (origin or {}).get("kind")
    if kind not in ORIGIN_KINDS:
        raise ValidationFailed("origin.kind должен быть ai, user или app_builder", code="invalid_origin")
    origin = {"kind": kind, "model": origin.get("model"), "profile_id": origin.get("profile_id")}
    if not files:
        raise ValidationFailed("Changeset не содержит файлов", code="invalid_changeset")
    if len(files) > MAX_FILES:
        raise ValidationFailed(f"Слишком много файлов в changeset (>{MAX_FILES})", code="invalid_changeset")
    with reading() as conn:
        store._project_row(conn, pid)
        current = {r["path"]: (r["content"], r["version"]) for r in conn.execute(
            "SELECT path, content, version FROM project_files WHERE project_id=?", (pid,))}
    seen: set[str] = set()
    out_files: list[dict[str, Any]] = []
    hunks: list[dict[str, Any]] = []
    for f in files:
        path = store.validate_path(f.get("path"))
        if path in seen:
            raise ValidationFailed(f"Файл указан дважды: {path}", code="duplicate_path", details={"path": path})
        seen.add(path)
        new = f.get("new_content")
        if new is not None:
            store.validate_content(path, new)
        cur = current.get(path)
        if "base_version" in f:
            base = f["base_version"]
            if base is None:
                old = None
            elif cur is not None and cur[1] == base:
                old = cur[0]
            else:
                old = store.find_content_by_version(pid, path, base)
                if old is None:
                    raise ValidationFailed(f"Неизвестная базовая версия файла {path}", code="unknown_base_version",
                                           details={"path": path, "base_version": base})
        else:
            base = cur[1] if cur else None
            old = cur[0] if cur else None
        if old == new:
            continue
        status = "added" if old is None else "deleted" if new is None else "modified"
        out_files.append({"path": path, "base_version": base, "old_content": old, "new_content": new,
                          "status": status})
        hunks += compute_hunks(path, old, new, len(hunks) + 1)
    if not out_files:
        raise ValidationFailed("Changeset не содержит изменений", code="no_changes")
    cid = "cs_" + secrets.token_hex(6)
    with transaction() as conn:
        store._project_row(conn, pid)
        conn.execute("INSERT INTO changesets(id, project_id, title, explanation, origin, status, created_at, files,"
                     " hunks) VALUES(?,?,?,?,?,?,?,?,?)",
                     (cid, pid, title.strip()[:300], (explanation or "")[:20_000], json.dumps(origin), "pending",
                      store.now_iso(), json.dumps(out_files), json.dumps(hunks)))
        return _public(_row(conn, pid, cid))


def get_changeset(pid: str, cid: str) -> dict[str, Any]:
    with reading() as conn:
        return _public(_row(conn, pid, cid))


def list_changesets(pid: str, status: str | None = None) -> list[dict[str, Any]]:
    with reading() as conn:
        store._project_row(conn, pid)
        rows = conn.execute("SELECT * FROM changesets WHERE project_id=? ORDER BY created_at DESC, rowid DESC",
                            (pid,)).fetchall()
    items = [_public(r) for r in rows]
    return [c for c in items if status is None or c["status"] == status]


def _source_for(origin: dict[str, Any]) -> str:
    return {"ai": "ai", "app_builder": "app_builder"}.get(origin.get("kind", ""), "code")


def apply_changeset(pid: str, cid: str, hunk_ids: list[str] | None = None) -> dict[str, Any]:
    try:
        with transaction() as conn:
            row = _row(conn, pid, cid)
            if row["status"] not in ("pending", "conflict"):
                raise Conflict("Changeset уже обработан", code="invalid_state", details={"status": row["status"]})
            files = json.loads(row["files"])
            hunks = json.loads(row["hunks"])
            origin = json.loads(row["origin"])
            all_ids = [h["id"] for h in hunks]
            accepted = set(all_ids) if hunk_ids is None else set(hunk_ids)
            unknown = accepted - set(all_ids)
            if unknown:
                raise ValidationFailed("Неизвестные ханки", code="unknown_hunks", details={"hunk_ids": sorted(unknown)})
            if not accepted:
                raise ValidationFailed("Не выбрано ни одного фрагмента для применения", code="no_hunks_selected")
            changes: list[tuple[str, str | None]] = []
            base_versions: dict[str, str | None] = {}
            ai_lines: dict[str, set[int]] = {}
            for f in files:
                fh = [h for h in hunks if h["path"] == f["path"]]
                if not any(h["id"] in accepted for h in fh):
                    continue
                path = f["path"]
                base_versions[path] = f["base_version"]
                if f["status"] == "deleted":
                    changes.append((path, None))
                    continue
                if f["status"] == "added":
                    new, added = build_content("", fh, accepted)
                else:
                    new, added = build_content(f["old_content"], fh, accepted)
                changes.append((path, new))
                if origin.get("kind") == "ai":
                    ai_lines[path] = added
            before = {p: conn.execute("SELECT content, version FROM project_files WHERE project_id=? AND path=?",
                                      (pid, p)).fetchone() for p, _ in changes}
            rev_before = int(store._project_row(conn, pid)["revision"])
            rev_after = store.apply_changes(conn, pid, changes, source=_source_for(origin),
                                            message=f"Changeset: {row['title']}", changeset_id=cid,
                                            base_versions=base_versions, ai_lines=ai_lines)
            revert_info = [{"path": p, "before": before[p]["content"] if before[p] else None,
                            "after_version": file_version(c) if c is not None else None} for p, c in changes]
            for h in hunks:
                h["accepted"] = h["id"] in accepted
            status = "applied" if accepted == set(all_ids) else "partially_applied"
            conn.execute("UPDATE changesets SET status=?, applied_at=?, hunks=?, revision_before=?, revision_after=?,"
                         " revert_info=? WHERE id=? AND project_id=?",
                         (status, store.now_iso(), json.dumps(hunks), rev_before, rev_after,
                          json.dumps(revert_info), cid, pid))
            return _public(_row(conn, pid, cid))
    except Conflict as exc:
        if exc.code == "revision_conflict":
            with transaction() as conn:
                conn.execute("UPDATE changesets SET status='conflict' WHERE id=? AND project_id=?", (cid, pid))
            exc.details = {**(exc.details or {}), "changeset_id": cid}
        raise


def reject_changeset(pid: str, cid: str) -> dict[str, Any]:
    with transaction() as conn:
        row = _row(conn, pid, cid)
        if row["status"] not in ("pending", "conflict"):
            raise Conflict("Changeset уже обработан", code="invalid_state", details={"status": row["status"]})
        hunks = json.loads(row["hunks"])
        for h in hunks:
            h["accepted"] = False
        conn.execute("UPDATE changesets SET status='rejected', hunks=? WHERE id=? AND project_id=?",
                     (json.dumps(hunks), cid, pid))
        return _public(_row(conn, pid, cid))


def revert_changeset(pid: str, cid: str) -> dict[str, Any]:
    with transaction() as conn:
        row = _row(conn, pid, cid)
        if row["status"] not in ("applied", "partially_applied"):
            raise Conflict("Откатить можно только применённый changeset", code="invalid_state",
                           details={"status": row["status"]})
        info = json.loads(row["revert_info"] or "[]")
        changes = [(i["path"], i["before"]) for i in info]
        base_versions = {i["path"]: i["after_version"] for i in info}
        store.apply_changes(conn, pid, changes, source="revert", message=f"Откат changeset: {row['title']}",
                            changeset_id=cid, base_versions=base_versions, allow_empty=True)
        conn.execute("UPDATE changesets SET status='reverted' WHERE id=? AND project_id=?", (cid, pid))
        return _public(_row(conn, pid, cid))
