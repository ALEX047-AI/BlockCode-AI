"""Исследование UPG-Sync (docs/RESEARCH/UPG_SYNC_PROTOCOL.md): датасет и средства правок.

Проверяется, что манифест соответствует файлам (SHA-256, уровни по формальным критериям), а эмуляция правок
в блоках и в тексте согласована с оракулом на AST для программ полностью в блоках.
"""

from __future__ import annotations

import ast
import copy
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from blockcode.blocks import blocks_to_python, python_to_blocks  # noqa: E402
from research import exp_upg_sync as X  # noqa: E402

SAMPLE = '''"""Пример."""
total = 0
for i in range(1, 5):
    if i % 2 == 0:
        print("чётное", i)
    total += i
print("итого", total)


def show(x):
    print(x)
    print(x * 2)


show(total)
'''


def test_manifest_matches_files_and_levels() -> None:
    manifest = json.loads(X.MANIFEST.read_text(encoding="utf-8"))
    by_id = {p.id: p for p in X.candidates()}
    assert {e["id"] for e in manifest["programs"]} == set(by_id)
    for e in manifest["programs"]:
        prog = by_id[e["id"]]
        assert e["files"] == {p: X.sha256(c) for p, c in sorted(prog.files.items())}
        assert e["level"] == X.level_of(X.program_metrics(prog.files))
    counts = manifest["counts"]["by_level"]
    assert all(counts[lv] >= 30 for lv in ("L1", "L2", "L3"))


def test_level_criteria() -> None:
    assert X.level_of({"M": 1, "C": 0, "F": 0, "D": 2, "S": 25}) == "L1"
    assert X.level_of({"M": 1, "C": 0, "F": 1, "D": 2, "S": 5}) == "L2"
    assert X.level_of({"M": 1, "C": 0, "F": 0, "D": 4, "S": 60}) == "L2"
    assert X.level_of({"M": 2, "C": 0, "F": 0, "D": 0, "S": 2}) == "L3"
    assert X.level_of({"M": 1, "C": 1, "F": 0, "D": 1, "S": 3}) == "L3"


@pytest.mark.parametrize("kind", X.KINDS)
@pytest.mark.parametrize("side", ["blocks", "text"])
def test_edit_emulation_agrees_with_oracle(kind: str, side: str) -> None:
    ref = {"main.py": ast.parse(SAMPLE)}
    cands = X.edit_candidates(ref, kind)
    assert cands, kind
    for target in cands:
        spec = {"kind": kind, "file": "main.py"}
        if kind == "rename":
            spec |= {"old": target[1], "new": target[1] + "_r"}
        elif kind == "literal":
            spec |= {"ordinal": target[1], "old": target[2], "new": target[2] + 1}
        else:
            spec |= {"path": target[1], "marker": "m"}
        oracle = {"main.py": copy.deepcopy(ref["main.py"])}
        X.oracle_apply(oracle, spec)
        if side == "blocks":
            ws = python_to_blocks(SAMPLE, "main.py").workspace
            assert X.blocks_apply(ws, ast.parse(SAMPLE), spec) == "applied"
            got = blocks_to_python(ws).code
        else:
            got, status = X.text_apply(SAMPLE, spec)
            assert status == "applied"
        assert ast.dump(ast.parse(got)) == ast.dump(oracle["main.py"]), (kind, side, target)


def test_wilson_interval() -> None:
    w = X.wilson(92, 92)
    assert w["p"] == 1.0 and 0.95 < w["lo"] < 0.97
    assert X.wilson(0, 0)["p"] is None
