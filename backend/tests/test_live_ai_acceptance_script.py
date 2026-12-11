"""Проверка логики сценария живой приёмки AI (research/live_ai_acceptance.py) на имитации HTTP API.

Это не подтверждение работы реального провайдера: сеть не используется, ответы Mistral имитируются.
"""

from __future__ import annotations

import json
from pathlib import Path

from research import live_ai_acceptance as laa


def test_mock_run_passes_all_steps_within_budget(tmp_path: Path) -> None:
    out = tmp_path / "live.json"
    report = laa.run(["--mock", "--out", str(out)])
    statuses = {s["id"]: s["status"] for s in report["steps"]}
    assert all(v == "ok" for v in statuses.values()), statuses
    assert {"models", "auth", "generate", "stream", "stream_cancel", "bad_model", "structured",
            "changeset", "llm_node", "logs"} <= set(statuses)
    assert 0 < report["requests"]["sent"] <= 30
    assert all(r.get("max_tokens", 0) <= 200 for r in report["requests"]["log"])
    text = out.read_text(encoding="utf-8")
    assert "Bearer " not in text and "dummy" not in text
    assert json.loads(text)["meta"]["mode"] == "mock"


def test_budget_limit_is_never_exceeded(tmp_path: Path) -> None:
    report = laa.run(["--mock", "--max-requests", "4", "--out", str(tmp_path / "b.json")])
    assert report["requests"]["sent"] <= 4
    assert report["summary"]["skipped"] > 0
    assert report["summary"]["failed"] == 0


def test_budget_refuses_large_max_tokens() -> None:
    budget = laa.RequestBudget(limit=5)
    req = laa.httpx.Request("POST", "https://api.mistral.ai/v1/chat/completions",
                            json={"model": "m", "max_tokens": 500, "messages": []})
    try:
        budget.admit(req)
    except laa.BudgetExhausted:
        pass
    else:  # pragma: no cover
        raise AssertionError("запрос с max_tokens > 200 должен быть отклонён")
    assert budget.sent == 0
    ok = laa.httpx.Request("GET", "https://api.mistral.ai/v1/models")
    for _ in range(5):
        budget.admit(ok)
    try:
        budget.admit(ok)
    except laa.BudgetExhausted:
        pass
    else:  # pragma: no cover
        raise AssertionError("шестой запрос при лимите 5 должен быть отклонён")
    assert budget.sent == 5 and budget.refused == 2
