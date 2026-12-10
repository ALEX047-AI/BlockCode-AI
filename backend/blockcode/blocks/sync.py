"""Согласование блоков и кода (Block ⇄ Code Sync).

Модель (поля ``BlockState`` из CONTRACT §1):

* ``last_source`` — откуда пришло последнее согласованное изменение: ``"blocks"`` (код сгенерирован из блоков)
  или ``"code"`` (блоки импортированы из кода);
* ``workspace_version`` — версия рабочего пространства (оптимистическая блокировка, растёт при каждом PUT);
* ``code_version`` — ``file_version`` текста файла в момент согласования;
* ``generated_hash`` — ``file_version`` кода, который генератор выдаёт для сохранённого workspace
  (тот же формат ``sha256:<16 hex>``).

``detect_divergence`` сравнивает текущий файл и текущий workspace с этими отметками:

| код изменён | блоки изменены | AST равны | состояние |
|---|---|---|---|
| — | — | да | ``in_sync`` |
| да | нет | нет | ``code_edited`` (или ``unsupported``, если в новом коде есть неподдерживаемые конструкции) |
| нет | да | нет | ``blocks_edited`` |
| да | да | нет | ``conflict`` |

Пока состояние не ``in_sync``, генерация кода из блоков для файла приостановлена (INTERACTION_SPEC §3).
"""

from __future__ import annotations

import ast
import difflib
from typing import Any

from ..core.analyzer import module_name_for
from ..core.upg import (
    Confidence,
    EdgeKind,
    NodeKind,
    Origin,
    SourceRange,
    UPGEdge,
    UPGGraph,
    UPGNode,
    edge_id,
    file_version,
    node_id,
)
from .blocks2py import blocks_to_python, iter_blocks
from .py2blocks import python_to_blocks

SYNC_STATES = ("in_sync", "code_edited", "blocks_edited", "conflict", "unsupported")
DIVERGENCE_ACTIONS = ("import_to_blocks", "keep_code_block", "revert_code", "ai_suggest_blocks")


def ast_fingerprint(code: str) -> str | None:
    try:
        return ast.dump(ast.parse(code))
    except SyntaxError:
        return None


def equivalent(a: str, b: str) -> bool:
    """Нормализованная эквивалентность кода (сравнение ``ast.dump``); при синтаксической ошибке — по тексту."""
    fa, fb = ast_fingerprint(a), ast_fingerprint(b)
    if fa is None or fb is None:
        return a.replace("\r\n", "\n").rstrip() == b.replace("\r\n", "\n").rstrip()
    return fa == fb


def changed_lines(base: str, current: str) -> list[int]:
    """Номера строк ``current`` (с 1), вставленных или изменённых относительно ``base``."""
    sm = difflib.SequenceMatcher(a=base.splitlines(), b=current.splitlines(), autojunk=False)
    out: list[int] = []
    for tag, _i1, _i2, j1, j2 in sm.get_opcodes():
        if tag in ("replace", "insert"):
            out.extend(range(j1 + 1, j2 + 1))
    return out


def raw_block_count(workspace: dict[str, Any] | None) -> int:
    return sum(1 for b, _, _ in iter_blocks(workspace) if b.get("type") == "bc_raw_python")


def sync_marks(code: str, workspace: dict[str, Any] | None) -> dict[str, Any]:
    """Отметки согласования для сохранения в BlockState."""
    return {"code_version": file_version(code),
            "generated_hash": file_version(blocks_to_python(workspace).code) if workspace else None}


def detect_divergence(code: str, block_state: dict[str, Any], *, base_code: str | None = None,
                      path: str = "main.py") -> dict[str, Any]:
    """Состояние согласования файла ``code`` и сохранённого ``block_state``.

    ``base_code`` — текст файла версии ``block_state.code_version`` (из истории), по нему вычисляются
    ``manual_edit_lines``; без него строки сравниваются с кодом, сгенерированным из блоков.
    """
    workspace = block_state.get("workspace")
    current_code_version = file_version(code)
    if not workspace:
        has_code = bool(code.strip())
        return {"state": "code_edited" if has_code else "in_sync",
                "details": {"reason": "no_workspace", "code_version": current_code_version,
                            "generation_suspended": has_code,
                            "actions": ["import_to_blocks"] if has_code else []},
                "manual_edit_lines": list(range(1, len(code.splitlines()) + 1)) if has_code else []}

    generated = blocks_to_python(workspace)
    gen_hash = file_version(generated.code)
    stored_code = block_state.get("code_version")
    stored_gen = block_state.get("generated_hash")
    code_changed = None if stored_code is None else current_code_version != stored_code
    blocks_changed = None if stored_gen is None else gen_hash != stored_gen
    same = equivalent(code, generated.code)
    raw = raw_block_count(workspace)

    if same:
        state = "in_sync"
    elif code_changed is None or blocks_changed is None:
        # Нет отметок — решаем по last_source.
        last = block_state.get("last_source")
        state = "blocks_edited" if last == "blocks" else "code_edited" if last == "code" else "conflict"
    elif code_changed and blocks_changed:
        state = "conflict"
    elif blocks_changed:
        state = "blocks_edited"
    else:
        state = "code_edited"

    unsupported: list[dict[str, Any]] = []
    if state == "code_edited":
        unsupported = python_to_blocks(code, path).unsupported
        if unsupported:
            state = "unsupported"

    manual: list[int] = []
    if state in ("code_edited", "unsupported", "conflict"):
        manual = changed_lines(base_code if base_code is not None else generated.code, code)

    details: dict[str, Any] = {
        "code_changed": code_changed, "blocks_changed": blocks_changed, "ast_equivalent": same,
        "formatting_only": same and current_code_version != gen_hash,
        "code_version": current_code_version, "stored_code_version": stored_code,
        "generated_hash": gen_hash, "stored_generated_hash": stored_gen,
        "last_source": block_state.get("last_source"),
        "workspace_version": block_state.get("workspace_version", 0),
        "raw_blocks": raw, "base": "history" if base_code is not None else "generated",
        "generation_suspended": state != "in_sync",
        "actions": [] if state == "in_sync" else list(DIVERGENCE_ACTIONS),
    }
    if unsupported:
        details["unsupported"] = unsupported
    if generated.warnings:
        details["generator_warnings"] = generated.warnings
    return {"state": state, "details": details, "manual_edit_lines": manual}


# ---------------------------------------------------------------------------- UPG

def block_node_id(pid: str, path: str, block_id: str) -> str:
    return node_id(NodeKind.BLOCK, pid, path, block_id)


def build_block_contribution(pid: str, path: str, workspace: dict[str, Any] | None,
                             source_map: list[dict[str, Any]], code: str,
                             project_graph: UPGGraph | None) -> UPGGraph:
    """Block-узлы (Origin.BLOCKS) для инструкций файла и рёбра MAPS_TO к узлам кода.

    MAPS_TO ведёт к узлу ``upg_id`` из карты строк (``attrs.match = "exact"``), иначе — к наименьшей
    функции/методу/классу, содержащей строки блока, иначе — к модулю файла (``attrs.match = "enclosing"``).
    Узлы-блоки других файлов из графа проекта сохраняются (вклад ``blocks`` заменяется целиком).
    """
    version = file_version(code)
    contribution = UPGGraph(project_id=pid)
    if project_graph is not None:
        for n in project_graph.nodes:
            if n.origin == Origin.BLOCKS and n.file != path:
                contribution.nodes.append(n)
        keep = {n.id for n in contribution.nodes}
        contribution.edges.extend(e for e in project_graph.edges
                                  if e.origin == Origin.BLOCKS and e.source in keep)
    entries = {e["block_id"]: e for e in source_map}
    targets: list[UPGNode] = []
    module_id = node_id(NodeKind.MODULE, pid, module_name_for(path))
    if project_graph is not None:
        targets = [n for n in project_graph.nodes if n.file == path and n.range is not None
                   and n.kind in (NodeKind.FUNCTION, NodeKind.METHOD, NodeKind.CLASS)
                   and n.origin == Origin.STATIC_ANALYSIS]
    stmt_anchor: dict[str, str | None] = {}  # блок → ближайший предок-инструкция
    is_statement: dict[str, bool] = {}
    for block, parent, is_stmt in iter_blocks(workspace):
        bid = str(block.get("id"))
        is_statement[bid] = is_stmt
        pid_ = str(parent.get("id")) if parent is not None else None
        stmt_anchor[bid] = None if pid_ is None else (pid_ if is_statement.get(pid_) else stmt_anchor.get(pid_))
        if not is_stmt or bid not in entries:
            continue
        e = entries[bid]
        nid = block_node_id(pid, path, bid)
        parent_bid = stmt_anchor.get(bid)
        contribution.add_node(UPGNode(
            id=nid, kind=NodeKind.BLOCK, name=str(block.get("type")), qualname=f"{path}#{bid}", project_id=pid,
            file=path, range=SourceRange(file=path, line=int(e["line"]), end_line=int(e["end_line"])),
            origin=Origin.BLOCKS, file_version=version,
            parent=block_node_id(pid, path, parent_bid) if parent_bid else None,
            attrs={"block_id": bid, "block_type": block.get("type"),
                   "raw": block.get("type") == "bc_raw_python"}))
        target = e.get("upg_id")
        match = "exact"
        if not target:
            match = "enclosing"
            best: UPGNode | None = None
            for n in targets:
                r = n.range
                assert r is not None
                if r.line <= e["line"] and (r.end_line or r.line) >= e["end_line"]:
                    if best is None or (r.end_line or r.line) - r.line < (
                            (best.range.end_line or best.range.line) - best.range.line):  # type: ignore[union-attr]
                        best = n
            target = best.id if best is not None else module_id
        contribution.add_edge(UPGEdge(
            id=edge_id(EdgeKind.MAPS_TO, nid, target), kind=EdgeKind.MAPS_TO, source=nid, target=target,
            origin=Origin.BLOCKS, confidence=Confidence.CONFIRMED, file_version=version,
            range=SourceRange(file=path, line=int(e["line"]), end_line=int(e["end_line"])),
            attrs={"match": match}))
    return contribution


def contribute_blocks(pid: str, path: str, workspace: dict[str, Any] | None, source_map: list[dict[str, Any]],
                      code: str) -> dict[str, Any]:
    """Вливает вклад блоков файла в UPG проекта; возвращает счётчики."""
    from ..storage import projects as store

    graph = store.get_graph(pid)
    contribution = build_block_contribution(pid, path, workspace, source_map, code, graph)
    merged = store.merge_graph_contribution(pid, contribution, Origin.BLOCKS)
    mine = {n.id for n in merged.nodes if n.origin == Origin.BLOCKS and n.file == path}
    maps = [e for e in merged.edges if e.kind == EdgeKind.MAPS_TO and e.source in mine]
    proposed = sum(1 for e in contribution.edges if e.source in mine)
    return {"block_nodes": len(mine), "maps_to_edges": len(maps), "dropped_edges": proposed - len(maps)}
