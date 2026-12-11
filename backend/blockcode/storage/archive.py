"""Экспорт и импорт проектов (``.bcproj.zip``) и миграции старых форматов.

Формат — ``blockcode.project``, ``format_version`` 2 (полная схема: docs/API/PROJECT_FORMAT.md)::

    manifest.json           format, format_version, exported_at, app_version, project{...},
                            files[{path, sha256, size, version, ai_lines}],
                            sections{name: {path, sha256, size, count}}, history{...}, excluded[], redactions[]
    files/<path>            исходные файлы проекта (UTF-8)
    data/<section>.json     blocks, block_history, graph, settings, ai_policy, workflows, workflow_memory,
                            workflow_runs, app_model, revisions, snapshots, runs

Каждая запись архива (кроме самого manifest.json) имеет sha256 в манифесте; импорт сверяет хеши.

Секреты не экспортируются: файлы ``.env*``, ``*.key``, ``*.pem``, ``secrets/``, файлы и снимки истории с
содержимым, похожим на ключ, исключаются (перечисляются в ``excluded`` без содержимого); в JSON-разделах
значения полей с «секретными» именами (``api_key``, ``key_ref``, ``secret_ref``, ``password``, ``token`` …)
удаляются, строки с ключами заменяются на ``[REDACTED]`` (перечисляется в ``redactions``). AI-ключи и
``key_ref`` профилей в проекте не хранятся вообще: экспортируется только AI-политика проекта.

Импорт проверяет всё до записи в БД (пути, симлинки, шифрование, лимиты числа записей / распакованного
размера / коэффициента сжатия / размера JSON, sha256, структуру разделов, согласованность истории);
любая проблема → 422 ``invalid_archive`` с ``details.problems[]``. Запись в БД — одна транзакция:
при любой ошибке проект не создаётся.

Миграции: format_version 1 (legacy JSON ``{name, files: {path: content}}``); архивы 2.0.0-rc.1
(format_version 2 без ``sections``: блоки, граф и настройки внутри манифеста); прототип Base44
(``{files: [{id, name, path, content}], programs}``).
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import secrets as pysecrets
import sqlite3
import stat
import zipfile
from typing import Any

from pydantic import BaseModel, ValidationError

from .. import __version__
from ..config import get_settings
from ..core.upg import Confidence, Origin, UPGEdge, UPGGraph, UPGNode, edge_id, migrate_graph
from ..errors import LimitExceeded, ValidationFailed
from . import projects as store
from .db import reading, table_names, transaction

FORMAT = "blockcode.project"
FORMAT_VERSION = 2
MAX_COMPRESSION_RATIO = 100
MAX_UNPACKED_FACTOR = 4  # распаковка ≤ max_import_bytes × 4
MAX_MANIFEST_BYTES = 32 * 1024 * 1024
MAX_JSON_BYTES = 48 * 1024 * 1024  # один раздел data/*.json
MAX_JSON_DEPTH = 200

# Правило истории при экспорте (docs/API/PROJECT_FORMAT.md §5)
SNAPSHOT_BUDGET = 24 * 1024 * 1024      # содержимое снимков файлов
EXPORT_RUNS_MAX = 50                     # последние запуски Live Execution
RUNS_BUDGET = 16 * 1024 * 1024
EXPORT_WF_RUNS_MAX = 20                  # последние завершённые запуски на workflow
WF_RUNS_BUDGET = 8 * 1024 * 1024
BLOCK_HISTORY_BUDGET = 8 * 1024 * 1024
WF_FINAL_STATUSES = ("ok", "error", "cancelled", "blocked")

SECTIONS = ("settings", "blocks", "block_history", "graph", "ai_policy", "workflows", "workflow_memory",
            "workflow_runs", "app_model", "revisions", "snapshots", "runs")

_SECRET_PATH_RE = re.compile(r"(^|/)(\.env(\.[^/]*)?|secrets?/.*|[^/]*\.(key|pem|p12|pfx)|id_rsa[^/]*)$",
                             re.IGNORECASE)
_SECRET_CONTENT_RES = [
    re.compile(r"\bsk-[A-Za-z0-9_\-]{16,}"),
    re.compile(r"""(?i)\b(api[_-]?key|secret[_-]?key|access[_-]?token)\b\s*[:=]\s*["'][^"'\s]{8,}["']"""),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
]
# Имена полей JSON, значения которых никогда не попадают в архив
_SECRET_KEYS = frozenset({
    "api_key", "apikey", "key_ref", "secret_ref", "secret", "client_secret", "password", "passwd", "token",
    "access_token", "refresh_token", "authorization", "private_key", "secret_key",
})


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


def _norm_key(key: str) -> str:
    return key.strip().lower().replace("-", "_")


def scrub(value: Any, where: str, redactions: list[dict[str, str]]) -> Any:
    """Копия JSON-значения без секретов: поля с секретными именами удаляются, ключи в строках — [REDACTED]."""
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if isinstance(k, str) and _norm_key(k) in _SECRET_KEYS and v not in (None, "", [], {}):
                redactions.append({"section": where.split("/", 1)[0], "pointer": f"{where}/{k}",
                                   "reason": "secret_field"})
                continue
            out[k] = scrub(v, f"{where}/{k}", redactions)
        return out
    if isinstance(value, list):
        return [scrub(v, f"{where}/{i}", redactions) for i, v in enumerate(value)]
    if isinstance(value, str):
        cleaned = redact(value)
        if cleaned != value:
            redactions.append({"section": where.split("/", 1)[0], "pointer": where, "reason": "secret_content"})
        return cleaned
    return value


def _dumps(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, indent=1, sort_keys=True).encode("utf-8")


# ===================================================================== экспорт: сбор данных

def _rows(conn: sqlite3.Connection, table: str, sql: str, args: tuple[Any, ...]) -> list[sqlite3.Row]:
    """Строки таблицы подсистемы (таблицы может не быть, если подсистема не инициализирована)."""
    if table not in table_names(conn):
        return []
    return conn.execute(sql, args).fetchall()


def _cut_history(snapshots: list[dict[str, Any]], revisions: list[dict[str, Any]],
                 budget: int) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int]:
    """Обрезает старые ревизии так, чтобы содержимое снимков уложилось в бюджет.

    Сохраняются ревизии ``≥ R_min`` и все их снимки, плюс для каждого пути последний снимок с ревизией
    ``< R_min`` (база): тогда состояние файлов на любой сохранённой ревизии восстанавливается точно.
    Возвращает (снимки, ревизии, R_min); R_min = 1 — история полная.
    """
    def size(s: dict[str, Any]) -> int:
        return len((s.get("content") or "").encode("utf-8")) + 256

    total = sum(size(s) for s in snapshots)
    revs = sorted({int(r["revision"]) for r in revisions} | {int(s["revision"]) for s in snapshots})
    if total <= budget or not revs:
        return snapshots, revisions, 1
    by_rev: dict[int, list[dict[str, Any]]] = {}
    for s in snapshots:
        by_rev.setdefault(int(s["revision"]), []).append(s)
    base: dict[str, dict[str, Any]] = {}   # последний снимок пути с ревизией < R
    newer = total                          # размер снимков с ревизией ≥ R
    r_min = revs[-1]
    for r in revs:
        base_size = sum(size(s) for s in base.values())
        if newer + base_size <= budget:
            r_min = r
            break
        for s in sorted(by_rev.get(r, []), key=lambda x: int(x.get("_order", 0))):
            newer -= size(s)
            base[s["path"]] = s
    else:
        r_min = revs[-1]
    kept_ids = {id(s) for s in snapshots if int(s["revision"]) >= r_min}
    last_before: dict[str, dict[str, Any]] = {}
    for s in snapshots:
        if int(s["revision"]) < r_min:
            last_before[s["path"]] = s
    kept_ids |= {id(s) for s in last_before.values()}
    out_snaps = [s for s in snapshots if id(s) in kept_ids]
    out_revs = [r for r in revisions if int(r["revision"]) >= r_min]
    return out_snaps, out_revs, r_min


def _take_budget(items: list[Any], max_items: int, budget: int) -> tuple[list[Any], int]:
    """Первые (самые новые) элементы, пока не превышены число и размер; возвращает (элементы, пропущено)."""
    out: list[Any] = []
    used = 0
    for it in items:
        if len(out) >= max_items:
            break
        n = len(_dumps(it))
        if used + n > budget:
            continue  # слишком большой элемент пропускается целиком, более мелкие ещё могут войти
        out.append(it)
        used += n
    return out, len(items) - len(out)


def collect_project(pid: str) -> dict[str, Any]:
    """Все данные проекта для архива (без секретной фильтрации)."""
    # Регистрация схем подсистем (их таблицы создаются при первом обращении к БД)
    from ..appbuilder import store as _app_store  # noqa: F401
    from ..blocks import store as _blocks_store  # noqa: F401
    from ..execution import runs as _runs  # noqa: F401
    from ..workflows import store as _wf_store  # noqa: F401

    project = store.get_project(pid)
    with reading() as conn:
        files = {r["path"]: r["content"] for r in conn.execute(
            "SELECT path, content FROM project_files WHERE project_id=? ORDER BY path", (pid,))}
        graph_row = conn.execute("SELECT graph FROM project_graphs WHERE project_id=?", (pid,)).fetchone()
        revisions = [{"revision": r["revision"], "at": r["at"], "source": r["source"], "message": r["message"],
                      "changeset_id": r["changeset_id"], "changes": json.loads(r["changes"])}
                     for r in conn.execute("SELECT * FROM project_revisions WHERE project_id=? ORDER BY revision",
                                           (pid,))]
        snapshots = [{"path": r["path"], "revision": r["revision"], "content": r["content"],
                      "version": r["version"], "size": r["size"], "source": r["source"], "at": r["at"],
                      "_order": r["id"]}
                     for r in conn.execute("SELECT * FROM file_snapshots WHERE project_id=? ORDER BY id", (pid,))]
        block_history = [{"path": r["path"], "workspace_version": r["workspace_version"],
                          "state": json.loads(r["state"]), "reason": r["reason"], "saved_at": r["saved_at"]}
                         for r in _rows(conn, "block_state_history",
                                        "SELECT * FROM block_state_history WHERE project_id=? ORDER BY id DESC",
                                        (pid,))]
        policy_row = _rows(conn, "ai_project_policy", "SELECT data FROM ai_project_policy WHERE project_id=?",
                           (pid,))
        workflows = [json.loads(r["data"]) for r in _rows(
            conn, "wf_workflows", "SELECT data FROM wf_workflows WHERE project_id=? ORDER BY created_at, id", (pid,))]
        memory = [{"workflow_id": r["workflow_id"], "key": r["key"], "value": json.loads(r["value"])}
                  for r in _rows(conn, "wf_memory", "SELECT * FROM wf_memory WHERE project_id=? "
                                                    "ORDER BY workflow_id, key", (pid,))]
        wf_runs_rows = _rows(conn, "wf_runs", "SELECT workflow_id, status, data FROM wf_runs WHERE project_id=? "
                                              "ORDER BY started_at DESC, id", (pid,))
        app_row = _rows(conn, "app_models", "SELECT data FROM app_models WHERE project_id=?", (pid,))
        run_rows = _rows(conn, "exec_runs", "SELECT label, created_at, result_json FROM exec_runs "
                                            "WHERE project_id=? ORDER BY created_at DESC", (pid,))
    blocks = store.all_block_states(pid)
    wf_runs: list[dict[str, Any]] = []
    per_wf: dict[str, int] = {}
    wf_runs_skipped = 0
    for r in wf_runs_rows:
        if r["status"] not in WF_FINAL_STATUSES:
            wf_runs_skipped += 1
            continue
        if per_wf.get(r["workflow_id"], 0) >= EXPORT_WF_RUNS_MAX:
            wf_runs_skipped += 1
            continue
        per_wf[r["workflow_id"]] = per_wf.get(r["workflow_id"], 0) + 1
        wf_runs.append(json.loads(r["data"]))
    runs = [{"label": r["label"], "created_at": r["created_at"], "result": json.loads(r["result_json"])}
            for r in run_rows]
    return {
        "project": project, "files": files, "settings": project["settings"], "blocks": blocks,
        "block_history": block_history,
        "graph": json.loads(graph_row["graph"]) if graph_row else None,
        "ai_policy": json.loads(policy_row[0]["data"]) if policy_row else None,
        "workflows": workflows, "workflow_memory": memory, "workflow_runs": wf_runs,
        "wf_runs_skipped": wf_runs_skipped,
        "app_model": json.loads(app_row[0]["data"]) if app_row else None,
        "revisions": revisions, "snapshots": snapshots, "runs": runs,
    }


def export_project(pid: str) -> bytes:
    data = collect_project(pid)
    project = data["project"]
    excluded: list[dict[str, Any]] = []
    redactions: list[dict[str, str]] = []
    entries: list[dict[str, Any]] = []
    file_meta = {f["path"]: f for f in project["files"]}
    excluded_paths: set[str] = set()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path, content in sorted(data["files"].items()):
            reason = secret_reason(path, content)
            if reason:
                excluded.append({"path": path, "reason": reason})
                excluded_paths.add(path)
                continue
            blob = content.encode("utf-8")
            zf.writestr(f"files/{path}", blob)
            meta = file_meta.get(path)
            entries.append({"path": path, "sha256": _sha256(blob), "size": len(blob),
                            "version": meta["version"] if meta else None,
                            "ai_lines": meta["ai_lines"] if meta else []})

        # История: снимки секретных путей и снимки с секретами не экспортируются
        snapshots = []
        for s in data["snapshots"]:
            # Если текущий файл исключён — не экспортируется и вся его история (иначе состояние
            # последней ревизии в архиве не совпало бы с файлами проекта)
            reason = "excluded_file" if s["path"] in excluded_paths else secret_reason(s["path"], s["content"] or "")
            if reason:
                excluded.append({"path": s["path"], "reason": reason, "revision": s["revision"],
                                 "kind": "snapshot"})
                continue
            snapshots.append(s)
        snapshots, revisions, r_min = _cut_history(snapshots, data["revisions"], SNAPSHOT_BUDGET)
        snapshots = [{k: v for k, v in s.items() if k != "_order"} for s in snapshots]
        runs, runs_omitted = _take_budget(data["runs"], EXPORT_RUNS_MAX, RUNS_BUDGET)
        wf_runs, wf_omitted = _take_budget(data["workflow_runs"], 10_000, WF_RUNS_BUDGET)
        block_history, bh_omitted = _take_budget(
            [h for h in data["block_history"] if h["path"] not in excluded_paths], 100_000, BLOCK_HISTORY_BUDGET)

        sections_raw: dict[str, Any] = {
            "settings": data["settings"],
            "blocks": [b for b in data["blocks"] if b["path"] not in excluded_paths],
            "block_history": block_history,
            "graph": data["graph"],
            "ai_policy": data["ai_policy"],
            "workflows": data["workflows"],
            "workflow_memory": data["workflow_memory"],
            "workflow_runs": wf_runs,
            "app_model": data["app_model"],
            "revisions": revisions,
            "snapshots": snapshots,
            "runs": runs,
        }
        sections: dict[str, dict[str, Any]] = {}
        for name in SECTIONS:
            value = scrub(sections_raw[name], name, redactions)
            blob = _dumps(value)
            path = f"data/{name}.json"
            zf.writestr(path, blob)
            sections[name] = {"path": path, "sha256": _sha256(blob), "size": len(blob),
                              "count": len(value) if isinstance(value, list) else (0 if value is None else 1)}
        manifest = {
            "format": FORMAT, "format_version": FORMAT_VERSION, "exported_at": store.now_iso(),
            "app_version": __version__,
            "project": {k: project[k] for k in ("id", "name", "description", "version", "template",
                                                "created_at", "updated_at", "revision", "demo")},
            "files": entries,
            "sections": sections,
            "history": {
                "revisions_from": r_min, "revisions_to": project["revision"],
                "complete": r_min <= 1,
                "runs_included": len(runs), "runs_omitted": runs_omitted,
                "workflow_runs_included": len(wf_runs),
                "workflow_runs_omitted": wf_omitted + data["wf_runs_skipped"],
                "block_history_omitted": bh_omitted,
                "rules": {"snapshot_budget_bytes": SNAPSHOT_BUDGET, "runs_max": EXPORT_RUNS_MAX,
                          "runs_budget_bytes": RUNS_BUDGET, "workflow_runs_max_per_workflow": EXPORT_WF_RUNS_MAX,
                          "workflow_runs_budget_bytes": WF_RUNS_BUDGET,
                          "block_history_budget_bytes": BLOCK_HISTORY_BUDGET},
            },
            "excluded": excluded,
            "redactions": redactions,
        }
        manifest = scrub(manifest, "manifest", [])
        zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    return buf.getvalue()


# ===================================================================== импорт: проверки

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
                                   details={"problems": self.items[:200], "total": len(self.items)})


def _fail(code: str, message: str, path: str | None = None) -> None:
    p = _Problems()
    p.add(code, message, path)
    p.raise_if_any()


def _json_depth_ok(value: Any, limit: int = MAX_JSON_DEPTH) -> bool:
    stack: list[tuple[Any, int]] = [(value, 1)]
    while stack:
        v, d = stack.pop()
        if d > limit:
            return False
        if isinstance(v, dict):
            stack.extend((x, d + 1) for x in v.values())
        elif isinstance(v, list):
            stack.extend((x, d + 1) for x in v)
    return True


def _parse_json(blob: bytes, name: str, code: str) -> Any:
    try:
        value = json.loads(blob.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError) as exc:
        _fail(code, f"{name} повреждён: {str(exc)[:200]}", name)
        raise AssertionError from exc  # недостижимо
    if not _json_depth_ok(value):
        _fail(code, f"{name}: слишком глубокая вложенность JSON (> {MAX_JSON_DEPTH})", name)
    return value


def import_project(data: bytes, filename: str = "") -> dict[str, Any]:
    """Импортирует ``.bcproj.zip`` или legacy JSON; возвращает Project."""
    settings = get_settings()
    if len(data) > settings.max_import_bytes:
        raise LimitExceeded("Файл импорта превышает допустимый размер", code="import_too_large",
                            details={"limit": settings.max_import_bytes})
    if data[:4] == b"PK\x03\x04" or data[:4] == b"PK\x05\x06" or filename.lower().endswith(".zip"):
        bundle = _read_zip(data)
    else:
        raw = _parse_json(data.removeprefix(b"\xef\xbb\xbf"), "JSON-файл проекта", "unreadable")
        bundle = migrate_manifest(raw)
    return _create_from_bundle(bundle)


def _read_zip(data: bytes) -> dict[str, Any]:
    settings = get_settings()
    problems = _Problems()
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
        infos = zf.infolist()
    except (zipfile.BadZipFile, zipfile.LargeZipFile, ValueError, OSError, EOFError) as exc:
        _fail("bad_zip", f"Повреждённый ZIP-архив: {exc}")
        raise AssertionError from exc
    max_entries = settings.max_import_files + len(SECTIONS) + 1
    n_files = sum(1 for i in infos if i.filename.startswith("files/"))
    if len(infos) > max_entries or n_files > settings.max_import_files:
        _fail("too_many_files", f"Слишком много записей в архиве ({len(infos)}, из них файлов {n_files}; "
                                f"допустимо файлов {settings.max_import_files})")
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
        if name in members:
            problems.add("duplicate_entry", "Запись встречается в архиве дважды", name)
            continue
        if info.flag_bits & 0x1:
            problems.add("encrypted", "Зашифрованные записи не поддерживаются", name)
            continue
        total += info.file_size
        if name.startswith("files/") and info.file_size > settings.max_file_bytes:
            problems.add("file_too_large", "Файл превышает допустимый размер", name)
        elif name == "manifest.json" and info.file_size > MAX_MANIFEST_BYTES:
            problems.add("json_too_large", f"manifest.json больше {MAX_MANIFEST_BYTES} байт", name)
        elif name.startswith("data/") and info.file_size > MAX_JSON_BYTES:
            problems.add("json_too_large", f"Раздел больше {MAX_JSON_BYTES} байт", name)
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
        except (zipfile.BadZipFile, OSError, RuntimeError, EOFError, ValueError) as exc:
            problems.add("bad_entry", f"Не удалось прочитать запись: {exc}", name)
            return None
        if len(blob) > limit:
            problems.add("file_too_large", "Фактический размер записи превышает лимит", name)
            return None
        return blob

    if "manifest.json" not in members:
        _fail("manifest_missing", "В архиве нет manifest.json")
    raw_manifest = read_member("manifest.json", MAX_MANIFEST_BYTES)
    problems.raise_if_any()
    manifest = _parse_json(raw_manifest or b"", "manifest.json", "manifest_invalid")
    if not isinstance(manifest, dict):
        _fail("manifest_invalid", "manifest.json должен быть объектом")
    version = manifest.get("format_version")
    if version == 1 or (manifest.get("format") is None and isinstance(manifest.get("files"), dict | list)
                        and not any(k.startswith("files/") for k in members)):
        return migrate_manifest(manifest)
    if manifest.get("format") != FORMAT:
        _fail("manifest_format", "Неизвестный формат манифеста (ожидался blockcode.project)")
    if version != FORMAT_VERSION:
        _fail("format_version", f"Неподдерживаемая версия формата: {version!r} (поддерживаются 1 и 2)")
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
        if path in listed:
            problems.add("manifest_invalid", "Файл указан в манифесте дважды", path)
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
    known: set[str] = {"manifest.json"} | {f"files/{p}" for p in listed}

    sections_meta = manifest.get("sections")
    section_values: dict[str, Any] = {}
    if sections_meta is not None:
        if not isinstance(sections_meta, dict):
            _fail("manifest_invalid", "Поле sections должно быть объектом")
        for name, meta in sections_meta.items():
            if name not in SECTIONS:
                problems.add("unknown_section", f"Неизвестный раздел {name!r}", str(name))
                continue
            if not isinstance(meta, dict) or not isinstance(meta.get("path"), str) \
                    or not isinstance(meta.get("sha256"), str):
                problems.add("manifest_invalid", "Некорректное описание раздела", name)
                continue
            member = meta["path"]
            if member != f"data/{name}.json":
                problems.add("manifest_invalid", "Недопустимый путь раздела", member)
                continue
            known.add(member)
            if member not in members:
                problems.add("file_missing", "Раздел из манифеста отсутствует в архиве", member)
                continue
            blob = read_member(member, MAX_JSON_BYTES)
            if blob is None:
                continue
            if _sha256(blob) != meta["sha256"]:
                problems.add("checksum_mismatch", "Контрольная сумма раздела не совпадает с манифестом", member)
                continue
            try:
                section_values[name] = _parse_json(blob, member, "section_invalid")
            except ValidationFailed as exc:
                problems.items.extend((exc.details or {}).get("problems", []))
    for name in members:
        if name not in known:
            problems.add("unexpected_file", "Запись архива не указана в манифесте", name)
    problems.raise_if_any()

    project = manifest.get("project") if isinstance(manifest.get("project"), dict) else {}
    if sections_meta is None:
        # Архив 2.0.0-rc.1: блоки, граф и настройки — внутри манифеста, истории нет
        return {"project": project, "files": files, "settings": manifest.get("settings"),
                "blocks": manifest.get("blocks") or [], "graph": manifest.get("graph"), "ai_lines": ai_lines,
                "source": "import", "note": "архив 2.0.0-rc.1"}
    bundle: dict[str, Any] = {"project": project, "files": files, "ai_lines": ai_lines, "source": "import",
                              "note": None, "full": True}
    bundle.update(section_values)
    return bundle


def migrate_manifest(raw: Any) -> dict[str, Any]:
    """Приводит legacy-форматы к внутреннему представлению импорта."""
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


# ===================================================================== импорт: проверка разделов

def _model_list(value: Any, model: type[BaseModel], section: str, problems: _Problems,
                max_items: int) -> list[Any]:
    if value is None:
        return []
    if not isinstance(value, list):
        problems.add("section_invalid", "Раздел должен быть списком", section)
        return []
    if len(value) > max_items:
        problems.add("section_invalid", f"Слишком много элементов ({len(value)} > {max_items})", section)
        return []
    out = []
    for i, item in enumerate(value):
        try:
            out.append(model.model_validate(item))
        except ValidationError as exc:
            problems.add("section_invalid", f"Элемент {i}: {str(exc).splitlines()[0][:200]}", section)
    return out


class _BlockStateIn(BaseModel):
    path: str
    workspace: Any = None
    workspace_version: int = 0
    code_version: str | None = None
    generated_hash: str | None = None
    source_map: list[Any] = []
    last_source: str | None = None


class _BlockHistoryIn(BaseModel):
    path: str
    workspace_version: int = 0
    state: dict[str, Any]
    reason: str = "import"
    saved_at: str = ""


class _RevisionIn(BaseModel):
    revision: int
    at: str = ""
    source: str = "import"
    message: str = ""
    changeset_id: str | None = None
    changes: list[Any] = []


class _SnapshotIn(BaseModel):
    path: str
    revision: int
    content: str | None = None
    version: str | None = None
    size: int = 0
    source: str = "import"
    at: str = ""


class _MemoryIn(BaseModel):
    workflow_id: str
    key: str
    value: Any = None


class _RunIn(BaseModel):
    label: str | None = None
    created_at: str = ""
    result: dict[str, Any]


def _validate_sections(bundle: dict[str, Any]) -> dict[str, Any]:
    """Проверяет разделы полного архива и приводит их к моделям. Ошибки → invalid_archive."""
    from ..ai.models import ProjectAiPolicy
    from ..appbuilder.model import AppModel
    from ..core.interpreter import RunResult
    from ..workflows.model import Workflow, WorkflowRun

    problems = _Problems()
    files: dict[str, str] = bundle["files"]
    out: dict[str, Any] = {}
    out["blocks"] = _model_list(bundle.get("blocks"), _BlockStateIn, "blocks", problems, 10_000)
    out["block_history"] = _model_list(bundle.get("block_history"), _BlockHistoryIn, "block_history",
                                       problems, 200_000)
    out["revisions"] = _model_list(bundle.get("revisions"), _RevisionIn, "revisions", problems, 1_000_000)
    out["snapshots"] = _model_list(bundle.get("snapshots"), _SnapshotIn, "snapshots", problems, 2_000_000)
    out["workflows"] = _model_list(bundle.get("workflows"), Workflow, "workflows", problems, 1000)
    out["workflow_memory"] = _model_list(bundle.get("workflow_memory"), _MemoryIn, "workflow_memory",
                                         problems, 100_000)
    out["workflow_runs"] = _model_list(bundle.get("workflow_runs"), WorkflowRun, "workflow_runs", problems,
                                       100_000)
    runs = _model_list(bundle.get("runs"), _RunIn, "runs", problems, 10_000)
    out["runs"] = []
    for i, r in enumerate(runs):
        try:
            out["runs"].append((r, RunResult.model_validate(r.result)))
        except ValidationError as exc:
            problems.add("section_invalid", f"Запуск {i}: {str(exc).splitlines()[0][:200]}", "runs")
    app = bundle.get("app_model")
    out["app_model"] = None
    if app is not None:
        try:
            out["app_model"] = AppModel.model_validate(app)
        except ValidationError as exc:
            problems.add("section_invalid", str(exc).splitlines()[0][:200], "app_model")
    pol = bundle.get("ai_policy")
    out["ai_policy"] = None
    if pol is not None:
        try:
            out["ai_policy"] = ProjectAiPolicy.model_validate(pol)
        except ValidationError as exc:
            problems.add("section_invalid", str(exc).splitlines()[0][:200], "ai_policy")
    settings = bundle.get("settings")
    if settings is not None and not isinstance(settings, dict):
        problems.add("section_invalid", "Настройки должны быть объектом", "settings")
    graph = bundle.get("graph")
    if graph is not None and not isinstance(graph, dict):
        problems.add("section_invalid", "Граф должен быть объектом", "graph")

    # Ссылочная целостность
    for b in out["blocks"]:
        if b.path not in files:
            problems.add("section_invalid", "Состояние блоков для отсутствующего файла", f"blocks:{b.path}")
    for s in out["snapshots"]:
        if store.path_problem(s.path):
            problems.add("invalid_path", "Недопустимый путь в снимке истории", s.path)
    wf_ids = [w.id for w in out["workflows"]]
    if len(set(wf_ids)) != len(wf_ids):
        problems.add("section_invalid", "Повторяющиеся идентификаторы workflow", "workflows")
    for m in out["workflow_memory"]:
        if m.workflow_id not in wf_ids:
            problems.add("section_invalid", "Память для отсутствующего workflow", f"workflow_memory:{m.workflow_id}")
    for r in out["workflow_runs"]:
        if r.workflow_id not in wf_ids:
            problems.add("section_invalid", "Запуск отсутствующего workflow", f"workflow_runs:{r.id}")
    revs = [r.revision for r in out["revisions"]]
    if len(set(revs)) != len(revs) or any(r < 1 for r in revs):
        problems.add("history_inconsistent", "Номера ревизий повторяются или некорректны", "revisions")
    if out["revisions"] or out["snapshots"]:
        _check_history(out, files, problems)
    problems.raise_if_any()
    return out


def _check_history(out: dict[str, Any], files: dict[str, str], problems: _Problems) -> None:
    """Текущие файлы должны совпадать с состоянием последней ревизии, восстановленным из снимков."""
    if not out["revisions"]:
        problems.add("history_inconsistent", "Есть снимки, но нет журнала ревизий", "revisions")
        return
    last = max(r.revision for r in out["revisions"])
    state: dict[str, str | None] = {}
    for s in sorted(out["snapshots"], key=lambda x: x.revision):  # sorted стабилен: порядок внутри ревизии
        if s.revision > last:
            problems.add("history_inconsistent", "Снимок новее последней ревизии", s.path)
            return
        state[s.path] = s.content
    restored = {p: c for p, c in state.items() if c is not None}
    if restored != files:
        diff = sorted(set(restored) ^ set(files) | {p for p in files if restored.get(p) != files[p]})
        problems.add("history_inconsistent",
                     "Файлы проекта не совпадают с последней ревизией истории: " + ", ".join(diff[:10]),
                     "snapshots")


# ===================================================================== импорт: запись

_ID_PREFIX_RE = re.compile(r"^([a-z]+):([a-z0-9][a-z0-9_-]{0,63}):")


def _remap_str(value: str, old: str, new: str) -> str:
    if old == new:
        return value
    m = _ID_PREFIX_RE.match(value)
    if m and m.group(2) == old:
        return f"{m.group(1)}:{new}:" + value[m.end():]
    return value


def _remap(value: Any, old: str, new: str) -> Any:
    """Заменяет идентификатор проекта в id узлов UPG (``kind:<pid>:...``) во всей структуре."""
    if old == new:
        return value
    if isinstance(value, dict):
        return {k: _remap(v, old, new) for k, v in value.items()}
    if isinstance(value, list):
        return [_remap(v, old, new) for v in value]
    if isinstance(value, str):
        return _remap_str(value, old, new)
    return value


def _remap_edge_id(e: UPGEdge, old_src: str, old_dst: str) -> str:
    for disc in ("", "dynamic"):
        if edge_id(e.kind, old_src, old_dst, disc) == e.id:
            return edge_id(e.kind, e.source, e.target, disc)
    return edge_id(e.kind, e.source, e.target, "import:" + e.id)


def _imported_graph(graph_raw: Any, old_pid: str, pid: str) -> UPGGraph | None:
    if not isinstance(graph_raw, dict):
        return None
    try:
        graph = migrate_graph(graph_raw)
    except (ValueError, ValidationError):
        return None
    if graph.project_id != old_pid:
        return None
    if old_pid == pid:
        return graph
    nodes = [UPGNode.model_validate(_remap(n.model_dump(mode="json"), old_pid, pid) | {"project_id": pid})
             for n in graph.nodes]
    edges = []
    for e in graph.edges:
        ne = UPGEdge.model_validate(_remap(e.model_dump(mode="json"), old_pid, pid))
        ne.id = _remap_edge_id(ne, e.source, e.target)
        edges.append(ne)
    return UPGGraph(project_id=pid, file_versions=dict(graph.file_versions), nodes=nodes, edges=edges)


def _build_graph(pid: str, files: dict[str, str], settings: dict[str, Any],
                 imported: UPGGraph | None) -> UPGGraph:
    """Статический граф пересчитывается анализатором; вклады других origin и решения ревью переносятся."""
    from ..core.analyzer import analyze_project

    norm = store.normalize_settings(settings)
    inc, exc = norm["analysis"]["include"], norm["analysis"]["exclude"]
    py = {p: c for p, c in sorted(files.items()) if p.endswith(".py") and store.path_matches(p, inc, exc)}
    static = analyze_project(py, pid).graph
    graph = store.merge_static(None, static)
    if imported is None:
        return graph
    # Решения ревью статических связей: по (вид, источник, цель, строка) — id рёбер стабильны
    reviews = {(e.kind, e.source, e.target, e.range.line if e.range else None): e.attrs
               for e in imported.edges if e.origin == Origin.STATIC_ANALYSIS and "review" in e.attrs}
    for e in graph.edges:
        attrs = reviews.get((e.kind, e.source, e.target, e.range.line if e.range else None))
        if attrs is not None:
            e.attrs["review"] = attrs["review"]
            if "reviewed_at" in attrs:
                e.attrs["reviewed_at"] = attrs["reviewed_at"]
            if attrs["review"] == "confirmed":
                e.confidence = Confidence.CONFIRMED
    ids = {n.id for n in graph.nodes}
    eids = {e.id for e in graph.edges}
    for n in imported.nodes:
        if n.origin != Origin.STATIC_ANALYSIS and n.id not in ids:
            graph.nodes.append(n)
            ids.add(n.id)
    for e in imported.edges:
        if e.origin != Origin.STATIC_ANALYSIS and e.id not in eids and e.source in ids and e.target in ids:
            graph.edges.append(e)
            eids.add(e.id)
    return store.drop_orphans(graph, set(files))


def _free_id(conn: sqlite3.Connection, table: str, column: str, wanted: str, prefix: str) -> str:
    if not conn.execute(f'SELECT 1 FROM "{table}" WHERE "{column}"=?', (wanted,)).fetchone():
        return wanted
    while True:
        candidate = prefix + pysecrets.token_hex(8)
        if not conn.execute(f'SELECT 1 FROM "{table}" WHERE "{column}"=?', (candidate,)).fetchone():
            return candidate


def _create_from_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    # Регистрация схем подсистем, в таблицы которых пишет импорт
    from ..ai import profiles as ai_profiles
    from ..appbuilder import store as _app_store  # noqa: F401
    from ..blocks import store as _blocks_store  # noqa: F401
    from ..execution import runs as _runs  # noqa: F401
    from ..workflows import store as _wf_store  # noqa: F401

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
    full = bool(bundle.get("full"))
    sec = _validate_sections(bundle) if full else None
    with_history = bool(sec and sec["revisions"])
    name = str(project.get("name") or "Импортированный проект").strip()[:120] or "Импортированный проект"
    wanted_id = project.get("id") if isinstance(project.get("id"), str) else None
    old_pid = wanted_id if wanted_id and store.PROJECT_ID_RE.match(wanted_id) else ""
    note = bundle.get("note")
    message = "Импорт проекта" + (f" ({note})" if note else "")
    proj_settings = bundle.get("settings") if isinstance(bundle.get("settings"), dict) else None
    policy = sec["ai_policy"] if sec else None
    if policy is not None:
        # Профили — локальные объекты установки: ссылки на отсутствующие профили не переносятся
        if policy.profile_id and not ai_profiles.profile_exists(policy.profile_id):
            policy.profile_id = None
        policy.fallback_chain = [p for p in policy.fallback_chain if ai_profiles.profile_exists(p)]

    with transaction() as conn:
        pid = store.insert_project(
            conn, name=name, files=files, template=project.get("template"),
            description=str(project.get("description") or ""), version=str(project.get("version") or "0.1.0"),
            settings=proj_settings, demo=bool(project.get("demo")), base_id=old_pid or None,
            source=bundle.get("source", "import"), message=message, initial_revision=not with_history)
        if with_history:
            assert sec is not None
            _insert_history(conn, pid, files, sec, bundle.get("ai_lines") or {})
        else:
            for path, ranges in (bundle.get("ai_lines") or {}).items():
                if path in files:
                    try:
                        lines = store.ranges_to_lines(ranges)
                    except (TypeError, ValueError):
                        continue
                    conn.execute("UPDATE project_files SET ai_lines=? WHERE project_id=? AND path=?",
                                 (json.dumps(store.lines_to_ranges(lines)), pid, path))
        now = store.now_iso()
        for b in bundle.get("blocks") or [] if not full else []:
            # архивы rc.1: блоки без строгой проверки
            if not isinstance(b, dict) or b.get("path") not in files:
                continue
            _insert_block(conn, pid, _BlockStateIn.model_validate({**b, "source_map": b.get("source_map") or []}),
                          old_pid, now)
        if sec is not None:
            for b in sec["blocks"]:
                _insert_block(conn, pid, b, old_pid, now)
            for h in reversed(sec["block_history"]):  # в архиве — от новых к старым
                if h.path not in files:
                    continue
                conn.execute("INSERT INTO block_state_history(project_id, path, workspace_version, state, reason,"
                             " saved_at) VALUES(?,?,?,?,?,?)",
                             (pid, h.path, h.workspace_version,
                              json.dumps(_remap(h.state, old_pid, pid), ensure_ascii=False), h.reason,
                              h.saved_at or now))
            for wf in sec["workflows"]:
                conn.execute("INSERT INTO wf_workflows(project_id, id, name, data, created_at, updated_at)"
                             " VALUES(?,?,?,?,?,?)", (pid, wf.id, wf.name, wf.model_dump_json(), now, now))
            for m in sec["workflow_memory"]:
                conn.execute("INSERT OR REPLACE INTO wf_memory(project_id, workflow_id, key, value, updated_at)"
                             " VALUES(?,?,?,?,?)",
                             (pid, m.workflow_id, m.key, json.dumps(m.value, ensure_ascii=False), now))
            for run in sec["workflow_runs"]:
                run.id = _free_id(conn, "wf_runs", "id", run.id, "wfr_")
                run.project_id = pid
                conn.execute("INSERT INTO wf_runs(id, project_id, workflow_id, status, data, context, started_at,"
                             " finished_at) VALUES(?,?,?,?,?,?,?,?)",
                             (run.id, pid, run.workflow_id, run.status, run.model_dump_json(), None,
                              run.started_at, run.finished_at))
            if sec["app_model"] is not None:
                conn.execute("INSERT INTO app_models(project_id, data, updated_at) VALUES(?,?,?)",
                             (pid, sec["app_model"].model_dump_json(), now))
            if policy is not None:
                conn.execute("INSERT OR REPLACE INTO ai_project_policy(project_id, data) VALUES(?, ?)",
                             (pid, json.dumps(policy.model_dump(mode="json"))))
            for meta, result in sec["runs"]:
                result.run_id = _free_id(conn, "exec_runs", "run_id", result.run_id, "run_")
                result.project_id = pid
                conn.execute(
                    "INSERT INTO exec_runs(run_id, project_id, status, mode, entry, label, revision, started_at,"
                    " created_at, duration_ms, steps, events_count, error_type, result_json)"
                    " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (result.run_id, pid, result.status, result.mode, result.entry, meta.label, result.revision,
                     result.started_at, meta.created_at or now, result.duration_ms, result.steps,
                     len(result.events), result.error.type if result.error else None, result.model_dump_json()))
        # Граф: статический анализ + перенесённые вклады (в той же транзакции)
        row = conn.execute("SELECT revision, settings FROM projects WHERE id=?", (pid,)).fetchone()
        imported = _imported_graph(bundle.get("graph"), old_pid, pid) if old_pid else None
        graph = _build_graph(pid, files, json.loads(row["settings"]), imported)
        conn.execute("INSERT INTO project_graphs(project_id, graph, analyzed_revision, updated_at) VALUES(?,?,?,?)",
                     (pid, graph.model_dump_json(), int(row["revision"]), now))
    return store.get_project(pid)


def _insert_block(conn: sqlite3.Connection, pid: str, b: _BlockStateIn, old_pid: str, now: str) -> None:
    last_source = b.last_source if b.last_source in ("blocks", "code") else None
    conn.execute("INSERT OR REPLACE INTO block_states(project_id, path, workspace, workspace_version, code_version,"
                 " generated_hash, source_map, last_source, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                 (pid, b.path, json.dumps(b.workspace) if b.workspace is not None else None,
                  int(b.workspace_version or 0), b.code_version, b.generated_hash,
                  json.dumps(_remap(b.source_map, old_pid, pid) if old_pid else b.source_map),
                  last_source, now))


def _insert_history(conn: sqlite3.Connection, pid: str, files: dict[str, str], sec: dict[str, Any],
                    ai_lines: dict[str, Any]) -> None:
    """Переносит журнал ревизий и снимки как есть; текущие файлы = состояние последней ревизии."""
    from ..core.upg import file_version

    revisions = sorted(sec["revisions"], key=lambda r: r.revision)
    now = store.now_iso()
    for r in revisions:
        conn.execute("INSERT INTO project_revisions(project_id, revision, at, source, message, changeset_id, changes)"
                     " VALUES(?,?,?,?,?,?,?)", (pid, r.revision, r.at or now, r.source, r.message, r.changeset_id,
                                                json.dumps(r.changes)))
    last_source: dict[str, str] = {}
    for s in sorted(sec["snapshots"], key=lambda x: x.revision):
        content = s.content
        conn.execute("INSERT INTO file_snapshots(project_id, path, revision, content, version, size, source, at)"
                     " VALUES(?,?,?,?,?,?,?,?)",
                     (pid, s.path, s.revision, content, file_version(content) if content is not None else None,
                      len(content.encode("utf-8")) if content is not None else 0, s.source, s.at or now))
        last_source[s.path] = s.source
    for path, content in sorted(files.items()):
        lines: set[int] = set()
        try:
            lines = store.ranges_to_lines(ai_lines.get(path) or [])
        except (TypeError, ValueError):
            lines = set()
        conn.execute("INSERT INTO project_files(project_id, path, content, version, size, language, updated_at,"
                     " origin, ai_lines) VALUES(?,?,?,?,?,?,?,?,?)",
                     (pid, path, content, file_version(content), len(content.encode("utf-8")),
                      store.language_for(path), now, last_source.get(path, "import"),
                      json.dumps(store.lines_to_ranges(lines))))
    conn.execute("UPDATE projects SET revision=?, updated_at=? WHERE id=?", (revisions[-1].revision, now, pid))
