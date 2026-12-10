"""Экспорт и импорт проектов (``.bcproj.zip``) и миграции legacy-форматов.

Формат архива (format_version 2)::

    manifest.json   {format: "blockcode.project", format_version: 2, exported_at, project{...},
                     files: [{path, sha256, size, version}], blocks: [BlockState], graph: UPGGraph|null,
                     settings, excluded: [{path, reason}]}
    files/<path>    содержимое файлов (UTF-8)

Экспорт не содержит секретов: файлы ``.env*``, ``*.key``, ``*.pem``, каталоги ``secrets/`` и файлы
с подозрением на ключи (``sk-...``, ``api_key = "..."``) исключаются и перечисляются в ``excluded``.

Импорт проверяет: допустимые пути, отсутствие симлинков, лимиты числа файлов / размера распаковки /
коэффициента сжатия, sha256 из манифеста. Любая проблема → 422 ``invalid_archive`` с
``details.problems[]``; в базу ничего не записывается.

Миграции: format_version 1 (legacy JSON ``{name, files: {path: content}}``) → 2; формат прототипа
Base44 (``{files: [{id, name, path, content}], programs}``) — импорт исходников с пометкой.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import stat
import zipfile
from typing import Any

from pydantic import ValidationError

from .. import __version__
from ..config import get_settings
from ..core.upg import Origin, UPGGraph, migrate_graph
from ..errors import LimitExceeded, ValidationFailed
from . import projects as store
from .db import transaction

FORMAT = "blockcode.project"
FORMAT_VERSION = 2
MAX_COMPRESSION_RATIO = 100
MAX_UNPACKED_FACTOR = 4  # распаковка ≤ max_import_bytes × 4

_SECRET_PATH_RE = re.compile(r"(^|/)(\.env(\.[^/]*)?|secrets?/.*|[^/]*\.(key|pem|p12|pfx)|id_rsa[^/]*)$",
                             re.IGNORECASE)
_SECRET_CONTENT_RES = [
    re.compile(r"\bsk-[A-Za-z0-9_\-]{16,}"),
    re.compile(r"""(?i)\b(api[_-]?key|secret[_-]?key|access[_-]?token)\b\s*[:=]\s*["'][^"'\s]{8,}["']"""),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
]


def secret_reason(path: str, content: str) -> str | None:
    """Причина исключения файла из экспорта (или None)."""
    if _SECRET_PATH_RE.search(path):
        return "secret_path"
    for rx in _SECRET_CONTENT_RES:
        if rx.search(content):
            return "secret_content"
    return None


def redact(text: str) -> str:
    for rx in _SECRET_CONTENT_RES:
        text = rx.sub("[REDACTED]", text)
    return text


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# ===================================================================== экспорт

def export_project(pid: str) -> bytes:
    project = store.get_project(pid)
    files = store.read_all_files(pid)
    graph = store.get_graph(pid)
    blocks = store.all_block_states(pid)
    entries: list[dict[str, Any]] = []
    excluded: list[dict[str, str]] = []
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path, content in sorted(files.items()):
            reason = secret_reason(path, content)
            if reason:
                excluded.append({"path": path, "reason": reason})
                continue
            data = content.encode("utf-8")
            zf.writestr(f"files/{path}", data)
            meta = next((f for f in project["files"] if f["path"] == path), None)
            entries.append({"path": path, "sha256": _sha256(data), "size": len(data),
                            "version": meta["version"] if meta else None,
                            "ai_lines": meta["ai_lines"] if meta else []})
        excluded_paths = {e["path"] for e in excluded}
        manifest = {
            "format": FORMAT, "format_version": FORMAT_VERSION, "exported_at": store.now_iso(),
            "app_version": __version__,
            "project": {k: project[k] for k in ("id", "name", "description", "version", "template",
                                                "created_at", "updated_at", "revision", "demo")},
            "files": entries,
            "blocks": [b for b in blocks if b["path"] not in excluded_paths],
            "graph": graph.model_dump(mode="json") if graph else None,
            "settings": project["settings"],
            "excluded": excluded,
        }
        zf.writestr("manifest.json", redact(json.dumps(manifest, ensure_ascii=False, indent=2)))
    return buf.getvalue()


# ===================================================================== импорт

class _Problems:
    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []

    def add(self, code: str, message: str, path: str | None = None) -> None:
        item: dict[str, Any] = {"code": code, "message": message}
        if path is not None:
            item["path"] = path
        self.items.append(item)

    def raise_if_any(self) -> None:
        if self.items:
            raise ValidationFailed("Архив проекта не прошёл проверку", code="invalid_archive",
                                   details={"problems": self.items})


def _fail(code: str, message: str, path: str | None = None) -> None:
    p = _Problems()
    p.add(code, message, path)
    p.raise_if_any()


def import_project(data: bytes, filename: str = "") -> dict[str, Any]:
    """Импортирует ``.bcproj.zip`` или legacy JSON; возвращает Project."""
    settings = get_settings()
    if len(data) > settings.max_import_bytes:
        raise LimitExceeded("Файл импорта превышает допустимый размер", code="import_too_large",
                            details={"limit": settings.max_import_bytes})
    if data[:4] == b"PK\x03\x04" or data[:4] == b"PK\x05\x06" or filename.lower().endswith(".zip"):
        bundle = _read_zip(data)
    else:
        try:
            raw = json.loads(data.decode("utf-8-sig"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            _fail("unreadable", f"Файл не является ZIP-архивом или JSON: {exc}")
            raise AssertionError from exc  # недостижимо
        bundle = migrate_manifest(raw)
    return _create_from_bundle(bundle)


def _read_zip(data: bytes) -> dict[str, Any]:
    settings = get_settings()
    problems = _Problems()
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
        infos = zf.infolist()
    except (zipfile.BadZipFile, zipfile.LargeZipFile, ValueError, OSError) as exc:
        _fail("bad_zip", f"Повреждённый ZIP-архив: {exc}")
        raise AssertionError from exc
    if len(infos) > settings.max_import_files + 1:
        _fail("too_many_files", f"Слишком много файлов в архиве ({len(infos)} > {settings.max_import_files})")
    max_unpacked = settings.max_import_bytes * MAX_UNPACKED_FACTOR
    total = 0
    members: dict[str, zipfile.ZipInfo] = {}
    for info in infos:
        name = info.filename
        mode = (info.external_attr >> 16) & 0xFFFF
        if stat.S_ISLNK(mode):
            problems.add("symlink", "Символические ссылки в архиве запрещены", name)
            continue
        if info.is_dir():
            continue
        reason = store.path_problem(name)
        if reason:
            problems.add("invalid_path", f"Недопустимый путь в архиве: {reason}", name)
            continue
        if info.flag_bits & 0x1:
            problems.add("encrypted", "Зашифрованные записи не поддерживаются", name)
            continue
        total += info.file_size
        if info.file_size > settings.max_file_bytes and name != "manifest.json":
            problems.add("file_too_large", "Файл превышает допустимый размер", name)
        if info.file_size > 1024 * 1024 and info.file_size > MAX_COMPRESSION_RATIO * max(info.compress_size, 1):
            problems.add("compression_ratio", "Подозрительно высокий коэффициент сжатия (zip-бомба)", name)
        members[name] = info
    if total > max_unpacked:
        problems.add("unpacked_too_large", f"Размер распаковки превышает лимит ({max_unpacked} байт)")
    problems.raise_if_any()

    def read_member(name: str, limit: int) -> bytes | None:
        try:
            with zf.open(members[name]) as fh:
                blob = fh.read(limit + 1)
        except (zipfile.BadZipFile, OSError, RuntimeError, EOFError) as exc:
            problems.add("bad_entry", f"Не удалось прочитать запись: {exc}", name)
            return None
        if len(blob) > limit:
            problems.add("file_too_large", "Фактический размер записи превышает лимит", name)
            return None
        return blob

    if "manifest.json" not in members:
        _fail("manifest_missing", "В архиве нет manifest.json")
    raw_manifest = read_member("manifest.json", 32 * 1024 * 1024)
    problems.raise_if_any()
    try:
        manifest = json.loads((raw_manifest or b"").decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail("manifest_invalid", f"manifest.json повреждён: {exc}")
        raise AssertionError from exc
    if not isinstance(manifest, dict):
        _fail("manifest_invalid", "manifest.json должен быть объектом")
    version = manifest.get("format_version")
    if version == 1 or (manifest.get("format") is None and isinstance(manifest.get("files"), dict | list)
                        and not any(k.startswith("files/") for k in members)):
        return migrate_manifest(manifest)
    if manifest.get("format") != FORMAT:
        _fail("manifest_format", "Неизвестный формат манифеста (ожидался blockcode.project)")
    if version != FORMAT_VERSION:
        _fail("format_version", f"Неподдерживаемая версия формата: {version}")
    file_entries = manifest.get("files")
    if not isinstance(file_entries, list):
        _fail("manifest_invalid", "В манифесте нет списка files")
    files: dict[str, str] = {}
    ai_lines: dict[str, list[list[int]]] = {}
    listed: set[str] = set()
    for entry in file_entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
            problems.add("manifest_invalid", "Некорректная запись файла в манифесте")
            continue
        path = entry["path"]
        reason = store.path_problem(path)
        if reason:
            problems.add("invalid_path", f"Недопустимый путь в манифесте: {reason}", path)
            continue
        listed.add(path)
        member = f"files/{path}"
        if member not in members:
            problems.add("file_missing", "Файл из манифеста отсутствует в архиве", path)
            continue
        blob = read_member(member, settings.max_file_bytes)
        if blob is None:
            continue
        if _sha256(blob) != entry.get("sha256"):
            problems.add("checksum_mismatch", "Контрольная сумма sha256 не совпадает с манифестом", path)
            continue
        try:
            files[path] = blob.decode("utf-8")
        except UnicodeDecodeError:
            problems.add("not_text", "Файл не является текстом UTF-8", path)
            continue
        if isinstance(entry.get("ai_lines"), list):
            ai_lines[path] = entry["ai_lines"]
    for name in members:
        if name.startswith("files/") and name[len("files/"):] not in listed:
            problems.add("unexpected_file", "Файл архива не указан в манифесте", name)
    problems.raise_if_any()
    project = manifest.get("project") if isinstance(manifest.get("project"), dict) else {}
    return {"project": project, "files": files, "settings": manifest.get("settings"),
            "blocks": manifest.get("blocks") or [], "graph": manifest.get("graph"), "ai_lines": ai_lines,
            "source": "import", "note": None}


def migrate_manifest(raw: Any) -> dict[str, Any]:
    """Приводит legacy-форматы к внутреннему представлению импорта (format_version 2)."""
    problems = _Problems()
    if not isinstance(raw, dict):
        _fail("legacy_invalid", "Ожидался JSON-объект проекта")
    files: dict[str, str] = {}
    files_raw = raw.get("files")
    if isinstance(files_raw, dict):
        # format_version 1: {name, files: {path: content}}
        for path, content in files_raw.items():
            if store.path_problem(path):
                problems.add("invalid_path", f"Недопустимый путь: {store.path_problem(path)}", str(path))
            elif not isinstance(content, str):
                problems.add("not_text", "Содержимое файла должно быть строкой", path)
            else:
                files[path] = content
        problems.raise_if_any()
        return {"project": {"name": raw.get("name") or "Импортированный проект",
                            "description": raw.get("description") or "", "template": "legacy_v1"},
                "files": files, "settings": raw.get("settings"), "blocks": [], "graph": None, "ai_lines": {},
                "source": "import", "note": "Миграция формата v1 → v2"}
    if isinstance(files_raw, list):
        # Прототип Base44: {files: [{id, name, path, content}], programs}
        for item in files_raw:
            if not isinstance(item, dict):
                problems.add("legacy_invalid", "Некорректная запись файла прототипа")
                continue
            path = item.get("path") or item.get("name")
            if isinstance(path, str):
                path = path.lstrip("/")
            reason = store.path_problem(path)
            if reason:
                problems.add("invalid_path", f"Недопустимый путь: {reason}", str(path))
                continue
            content = item.get("content", "")
            if not isinstance(content, str):
                problems.add("not_text", "Содержимое файла должно быть строкой", path)
                continue
            files[str(path)] = content
        programs = raw.get("programs")
        if programs:
            files[".blockcode/legacy/base44_programs.json"] = json.dumps(programs, ensure_ascii=False, indent=2)
        problems.raise_if_any()
        proj = raw.get("project") if isinstance(raw.get("project"), dict) else {}
        name = raw.get("name") or proj.get("name")
        return {"project": {"name": name or "Проект из прототипа Base44",
                            "description": "Импортировано из прототипа Base44 (исходники; блоки и граф "
                                           "пересоздаются анализом)", "template": "legacy_base44"},
                "files": files, "settings": None, "blocks": [], "graph": None, "ai_lines": {},
                "source": "import", "note": "Импорт из прототипа Base44"}
    _fail("legacy_invalid", "Неизвестный формат проекта: нет поля files")
    raise AssertionError  # недостижимо


def _create_from_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    settings = get_settings()
    project = bundle["project"]
    files: dict[str, str] = bundle["files"]
    problems = _Problems()
    if len(files) > settings.max_import_files:
        problems.add("too_many_files", f"Слишком много файлов ({len(files)} > {settings.max_import_files})")
    for path, content in files.items():
        if len(content.encode("utf-8")) > settings.max_file_bytes:
            problems.add("file_too_large", "Файл превышает допустимый размер", path)
    problems.raise_if_any()
    name = str(project.get("name") or "Импортированный проект").strip()[:120] or "Импортированный проект"
    wanted_id = project.get("id") if isinstance(project.get("id"), str) else None
    note = bundle.get("note")
    message = "Импорт проекта" + (f" ({note})" if note else "")
    with transaction() as conn:
        base_id = wanted_id if wanted_id and store.PROJECT_ID_RE.match(wanted_id) else None
        pid = store.insert_project(
            conn, name=name, files=files, template=project.get("template"),
            description=str(project.get("description") or ""), version=str(project.get("version") or "0.1.0"),
            settings=bundle.get("settings") if isinstance(bundle.get("settings"), dict) else None,
            demo=bool(project.get("demo")), base_id=base_id, source=bundle.get("source", "import"),
            message=message)
        for path, ranges in (bundle.get("ai_lines") or {}).items():
            if path in files:
                try:
                    lines = store.ranges_to_lines(ranges)
                except (TypeError, ValueError):
                    continue
                conn.execute("UPDATE project_files SET ai_lines=? WHERE project_id=? AND path=?",
                             (json.dumps(store.lines_to_ranges(lines)), pid, path))
        for b in bundle.get("blocks") or []:
            if not isinstance(b, dict) or b.get("path") not in files:
                continue
            conn.execute("INSERT OR REPLACE INTO block_states(project_id, path, workspace, workspace_version,"
                         " code_version, generated_hash, source_map, last_source, updated_at)"
                         " VALUES(?,?,?,?,?,?,?,?,?)",
                         (pid, b["path"], json.dumps(b["workspace"]) if b.get("workspace") is not None else None,
                          int(b.get("workspace_version") or 0), b.get("code_version"), b.get("generated_hash"),
                          json.dumps(b.get("source_map") or []),
                          b.get("last_source") if b.get("last_source") in ("blocks", "code") else None,
                          store.now_iso()))
    # Статический граф пересоздаётся анализом; вклады других origin переносятся, если id проекта сохранён.
    store.analyze_and_store(pid)
    graph_raw = bundle.get("graph")
    if isinstance(graph_raw, dict) and graph_raw.get("project_id") == pid:
        try:
            imported = migrate_graph(graph_raw)
        except (ValueError, ValidationError):
            imported = None
        if imported is not None:
            for origin in {n.origin for n in imported.nodes} - {Origin.STATIC_ANALYSIS}:
                part = UPGGraph(project_id=pid,
                                nodes=[n for n in imported.nodes if n.origin == origin],
                                edges=[e for e in imported.edges if e.origin == origin])
                store.merge_graph_contribution(pid, part, origin)
    return store.get_project(pid)
