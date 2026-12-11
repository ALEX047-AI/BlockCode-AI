"""Аудит Block Studio: для каждого из 60 типов блоков — словарь, генерация, обратное преобразование,
вложенность, сохранение/восстановление, Source Mapping (docs/OPE/BLOCKLY_CAPABILITIES.md)."""

from __future__ import annotations

import pytest
from block_capabilities import FIXTURE, SAMPLES, VOCABULARY, check_type, fixture_text, workspace_for

from blockcode.storage import projects as store

TYPES = [b["type"] for b in VOCABULARY["blocks"]]


def test_every_type_has_sample():
    assert len(TYPES) == 60
    assert set(SAMPLES) == set(TYPES)


@pytest.mark.parametrize("block_type", TYPES)
def test_block_type_capabilities(block_type):
    results = check_type(block_type)
    failed = {k: v[1] for k, v in results.items() if not v[0]}
    assert failed == {}


@pytest.mark.parametrize("block_type", TYPES)
def test_block_state_storage_round_trip(block_type, make_project):
    pid = make_project()["id"]
    for nested in (False, True):
        ws, _ = workspace_for(block_type, nested)
        cur = store.get_block_state(pid, "main.py")
        saved = store.put_block_state(pid, "main.py", {"workspace": ws, "workspace_version": cur["workspace_version"],
                                                       "last_source": "blocks"})
        assert store.get_block_state(pid, "main.py")["workspace"] == ws == saved["workspace"]


def test_frontend_fixture_up_to_date():
    """Фикстура для frontend-теста совпадает с текущим словарём и генератором backend
    (обновление: .venv/bin/python scripts/blocks_capabilities.py --fixture)."""
    assert FIXTURE.read_text(encoding="utf-8") == fixture_text()
