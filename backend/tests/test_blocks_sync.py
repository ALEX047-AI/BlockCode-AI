"""Модель согласования блоков и кода: detect_divergence (BC-TC-010/011) и вклад блоков в UPG."""

from __future__ import annotations

import copy
from typing import Any

from blockcode.blocks.blocks2py import blocks_to_python
from blockcode.blocks.py2blocks import python_to_blocks
from blockcode.blocks.sync import build_block_contribution, changed_lines, detect_divergence, sync_marks
from blockcode.core.analyzer import analyze_code
from blockcode.core.upg import EdgeKind, NodeKind, Origin
from blockcode.storage import templates

EVALUATOR = templates.CALC_EVALUATOR
# Версия 14:31 (DEMO_DATA, D10): до ручной правки строк 13–14 в Code Studio.
EVALUATOR_1431 = "".join(ln for i, ln in enumerate(EVALUATOR.splitlines(keepends=True), 1) if i not in (13, 14))


def state_for(code: str, **extra: Any) -> dict[str, Any]:
    imported = python_to_blocks(code, "calculator/evaluator.py")
    return {"workspace": imported.workspace, "workspace_version": 1, "source_map": imported.source_map,
            "last_source": "code", **sync_marks(code, imported.workspace), **extra}


def edit_blocks(state: dict[str, Any]) -> dict[str, Any]:
    """Пользователь меняет в блоках литерал "num" → "number" (код ещё не перегенерирован)."""
    edited = copy.deepcopy(state)
    stack = [edited["workspace"]["blocks"]["blocks"][0]]
    while stack:
        b = stack.pop()
        if b.get("type") == "text" and b["fields"]["TEXT"] == "num":
            b["fields"]["TEXT"] = "number"
            return edited
        stack.extend(i["block"] for i in (b.get("inputs") or {}).values())
        if b.get("next"):
            stack.append(b["next"]["block"])
    raise AssertionError("text block not found")


def test_in_sync_right_after_import() -> None:
    result = detect_divergence(EVALUATOR, state_for(EVALUATOR))
    assert result["state"] == "in_sync"
    assert result["manual_edit_lines"] == []
    assert result["details"]["generation_suspended"] is False and result["details"]["actions"] == []


def test_code_edited_reports_manual_edit_lines_bc_tc_010() -> None:
    """BC-TC-010 (сюжет D10): блоки построены на версии 14:31, в 14:52 код правлен вручную (стр. 13–14)."""
    state = state_for(EVALUATOR_1431)
    result = detect_divergence(EVALUATOR, state, base_code=EVALUATOR_1431)
    assert result["state"] == "code_edited"
    assert result["manual_edit_lines"] == [13, 14]
    d = result["details"]
    assert d["code_changed"] is True and d["blocks_changed"] is False and d["generation_suspended"] is True
    assert "import_to_blocks" in d["actions"] and "keep_code_block" in d["actions"]
    # без истории строки сравниваются со сгенерированным из блоков кодом — результат тот же
    assert detect_divergence(EVALUATOR, state)["manual_edit_lines"] == [13, 14]


def test_blocks_edited() -> None:
    state = edit_blocks(state_for(EVALUATOR))
    result = detect_divergence(EVALUATOR, state)
    assert result["state"] == "blocks_edited"
    assert result["details"]["blocks_changed"] is True and result["details"]["code_changed"] is False
    assert result["manual_edit_lines"] == []


def test_conflict_when_both_sides_changed_bc_tc_011() -> None:
    """BC-TC-011: код правлен вручную и блоки изменены после последней синхронизации."""
    state = edit_blocks(state_for(EVALUATOR_1431))
    result = detect_divergence(EVALUATOR, state, base_code=EVALUATOR_1431)
    assert result["state"] == "conflict"
    assert result["details"]["code_changed"] and result["details"]["blocks_changed"]
    assert result["manual_edit_lines"] == [13, 14]


def test_unsupported_when_edit_adds_unrepresentable_construct() -> None:
    edited = EVALUATOR + "\n\ncodes = [c for c in OPERATORS]\n"
    result = detect_divergence(edited, state_for(EVALUATOR), base_code=EVALUATOR)
    assert result["state"] == "unsupported"
    assert result["details"]["unsupported"][0]["construct"] == "listcomp"
    assert result["manual_edit_lines"] == [17, 18, 19]  # две пустые строки и новая инструкция


def test_formatting_only_change_is_in_sync() -> None:
    reformatted = EVALUATOR.replace("left = self.evaluate(node.left)", "left = self.evaluate( node.left )")
    result = detect_divergence(reformatted, state_for(EVALUATOR))
    assert result["state"] == "in_sync"
    assert result["details"]["formatting_only"] is True and result["details"]["code_changed"] is True


def test_identical_edits_on_both_sides_are_in_sync() -> None:
    state = edit_blocks(state_for(EVALUATOR))
    code = blocks_to_python(state["workspace"]).code
    assert detect_divergence(code, state)["state"] == "in_sync"


def test_missing_marks_fall_back_to_last_source() -> None:
    state = state_for(EVALUATOR, code_version=None, generated_hash=None, last_source="blocks")
    assert detect_divergence(EVALUATOR + "x = 1\n", state)["state"] == "blocks_edited"
    state["last_source"] = "code"
    assert detect_divergence(EVALUATOR + "x = 1\n", state)["state"] == "code_edited"


def test_no_workspace() -> None:
    empty = {"workspace": None, "workspace_version": 0}
    assert detect_divergence("x = 1\n", empty)["state"] == "code_edited"
    assert detect_divergence("x = 1\n", empty)["details"]["reason"] == "no_workspace"
    assert detect_divergence("", empty)["state"] == "in_sync"


def test_changed_lines() -> None:
    assert changed_lines("a\nb\nc\n", "a\nB\nc\nd\n") == [2, 4]
    assert changed_lines("a\n", "a\n") == []


def test_block_contribution_maps_blocks_to_code_nodes() -> None:
    path = "calculator/evaluator.py"
    graph = analyze_code(EVALUATOR, path, "calc_engine").graph
    imported = python_to_blocks(EVALUATOR, path, "calc_engine")
    contrib = build_block_contribution("calc_engine", path, imported.workspace, imported.source_map, EVALUATOR,
                                       graph)
    blocks = {n.attrs["block_id"]: n for n in contrib.nodes}
    assert all(n.kind == NodeKind.BLOCK and n.origin == Origin.BLOCKS for n in contrib.nodes)
    assert len(blocks) == 13  # блоки-инструкции файла
    maps = {e.source: e for e in contrib.edges}
    assert all(e.kind == EdgeKind.MAPS_TO and e.origin == Origin.BLOCKS for e in contrib.edges)
    left = blocks["b-11-8-0"]  # assign#left → блок variables_set строки 11
    assert maps[left.id].target == "method:calc_engine:calculator.evaluator::Evaluator.evaluate"
    assert maps[left.id].attrs["match"] == "enclosing"
    method_block = next(n for n in contrib.nodes if n.attrs["block_type"] == "bc_method")
    assert maps[method_block.id].attrs["match"] == "exact"
    assert left.parent == method_block.id
    node_ids = {n.id for n in graph.nodes}
    assert all(e.target in node_ids for e in contrib.edges)
