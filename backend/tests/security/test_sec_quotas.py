"""SEC-06: запуски кода из Agent Studio обходили квоты запусков облачного режима.

Узел Restricted Code и инструмент calc_evaluate вызывали ``run_isolated`` напрямую, минуя
``accounts.quotas.run_slot``: пользователь мог запускать неограниченное число процессов песочницы
(фоновые запуски workflow, ``wait=false``) при квоте 2 одновременных и 30 в минуту.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Callable
from typing import Any

from blockcode.workflows.model import Workflow


def _wf() -> Workflow:
    nodes = [{"id": "t", "type": "Trigger", "config": {}},
             {"id": "c", "type": "Restricted Code", "config": {"code": "print({'v': 1})"}},
             {"id": "o", "type": "Output", "config": {}}]
    edges = [{"id": "e0", "source": "t", "source_port": "out", "target": "c", "target_port": "in"},
             {"id": "e1", "source": "c", "source_port": "out", "target": "o", "target_port": "in"}]
    return Workflow.model_validate({"id": "wf_q", "name": "q", "nodes": nodes, "edges": edges,
                                    "permissions": {"allow_restricted_code": True}})


def test_workflow_code_runs_count_against_run_quota(cloud_user: Callable[..., Any]) -> None:
    from blockcode.accounts import quotas
    from blockcode.accounts.context import acting_as
    from blockcode.config import get_settings, set_settings
    from blockcode.workflows import engine

    alice = cloud_user("alice@example.org")
    set_settings(dataclasses.replace(get_settings(), quota_runs_per_minute=1))
    quotas.reset()
    with acting_as(alice.user["id"]):
        first = engine.start_run("proj_q", _wf(), {})
        assert first.status == "ok", first.error
        second = engine.start_run("proj_q", _wf(), {})
    assert second.status != "ok"
    assert "запуск" in (second.error or "").lower()


def test_local_mode_workflows_are_not_limited() -> None:
    from blockcode.workflows import engine

    for _ in range(3):
        run = engine.start_run("proj_q", _wf(), {})
        assert run.status == "ok", run.error
