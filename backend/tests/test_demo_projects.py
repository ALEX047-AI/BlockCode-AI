"""OPE-005 C: комплект демонстрационных проектов (storage/templates.py).

Каждый демо-проект создаётся через API, анализируется (UPG без ошибок), ``main.py`` реально исполняется в
песочнице (``POST /projects/{pid}/runs``) и сравнивается с контрольными данными шаблона; блочные демо
преобразуются в Blockly без неподдерживаемых конструкций; workflows и модели App Builder загружаются в студии.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from blockcode.appbuilder.samples import sample_app
from blockcode.storage.templates import TEMPLATES, list_templates

V2 = "/api/v2"
DEMO_SET = ["python_calculator", "algorithm", "multi_file", "architecture", "ai_agent", "agent_workflow", "web_app",
            "api_service", "database_app", "calc_engine"]


def _create(client: TestClient, tid: str) -> dict[str, Any]:
    r = client.post(f"{V2}/projects", json={"name": f"Демо {tid}", "template_id": tid})
    assert r.status_code == 200, r.text
    return dict(r.json())


def test_demo_set_has_ten_projects_with_metadata() -> None:
    items = {t["id"]: t for t in list_templates()}
    demos = [tid for tid, t in items.items() if t["demo"]]
    assert sorted(demos) == sorted(DEMO_SET) and len(demos) >= 10
    for tid in DEMO_SET:
        t = items[tid]
        assert t["name_en"] and t["description_en"] and t["description_en"] != t["description"], tid
        tpl = TEMPLATES[tid]
        assert tpl["meta"]["purpose"] and tpl["meta"]["scenario"] and tpl["meta"]["run"], tid
        assert tpl["expected_stdout"].strip(), f"{tid}: нет контрольных данных"
        readme = tpl["files"]["README.md"]
        for section in ("## Назначение", "## Как запустить", "## Ожидаемый результат", "## Сценарий демонстрации"):
            assert section in readme, (tid, section)
        assert tpl["expected_stdout"].rstrip("\n") in readme
    assert items["empty_python"]["demo"] is False
    # существующие id шаблонов сохранены
    assert {"empty_python", "python_calculator", "algorithm", "multi_file", "ai_agent", "web_app", "api_service",
            "calc_engine"} <= set(items)


@pytest.mark.parametrize("tid", DEMO_SET)
def test_demo_project_creates_analyzes_and_runs(tid: str, client: TestClient) -> None:
    pr = _create(client, tid)
    pid = pr["id"]
    assert pr["demo"] is True
    paths = {f["path"] for f in pr["files"]}
    assert "README.md" in paths and "main.py" in paths

    analysis = client.post(f"{V2}/projects/{pid}/analyze")
    assert analysis.status_code == 200, analysis.text
    data = analysis.json()
    errors = [d for d in data["diagnostics"] if d["severity"] == "error"]
    assert errors == [], errors
    assert len(data["graph"]["nodes"]) > 1

    run = client.post(f"{V2}/projects/{pid}/runs", json={})
    assert run.status_code == 200, run.text
    res = run.json()
    tpl = TEMPLATES[tid]
    assert res["status"] == tpl["expected_status"], (res["status"], res.get("error"))
    assert res["stdout"] == tpl["expected_stdout"]
    assert res["unsupported"] == []
    if tid == "calc_engine":  # намеренный дефект демо (DEMO_DATA run-0412)
        assert res["error"]["type"] == "ZeroDivisionError"
        assert (res["error"]["file"], res["error"]["line"]) == ("calculator/ops.py", 9)


@pytest.mark.parametrize("tid", [t for t in DEMO_SET if TEMPLATES[t].get("blocks")])
def test_block_demos_convert_to_blockly(tid: str, client: TestClient) -> None:
    for path, src in TEMPLATES[tid]["files"].items():
        if not path.endswith(".py"):
            continue
        r = client.post(f"{V2}/blocks/from-python", json={"code": src, "path": path})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["unsupported"] == [], (path, body["unsupported"])
        cov = body["coverage"]
        assert cov["supported_statements"] == cov["total_statements"], (path, cov)
        assert body["workspace"] is not None


def test_ai_code_assistant_rules_work_and_llm_is_blocked(client: TestClient) -> None:
    pid = _create(client, "ai_agent")["id"]
    wfs = {w["id"]: w for w in client.get(f"{V2}/projects/{pid}/workflows").json()}
    assert "wf_code_helper" in wfs
    val = client.post(f"{V2}/projects/{pid}/workflows/wf_code_helper/validate").json()
    assert val["ok"] is True, val
    run = client.post(f"{V2}/projects/{pid}/workflows/wf_code_helper/runs",
                      json={"input": "def f():\n    pass  # TODO\n"}).json()
    assert run["status"] == "blocked" and run["blocked_reason"]
    assert run["node_states"]["rules"]["status"] == "ok"
    assert run["node_states"]["rules"]["output"] == {"long_lines": [], "todo": [2], "lines": 3}
    assert run["node_states"]["llm"]["status"] == "blocked"
    assert run["output"] is None


def test_agent_workflow_demo_runs_without_ai_and_ai_part_is_blocked(client: TestClient) -> None:
    pid = _create(client, "agent_workflow")["id"]
    ids = {w["id"] for w in client.get(f"{V2}/projects/{pid}/workflows").json()}
    assert {"wf_ticket_triage", "wf_ticket_reply_ai"} <= ids
    cases = {"Срочно! Не проходит оплата": "Финансы", "Приложение падает": "Разработка",
             "Забыл пароль": "Поддержка", "Какой у вас график?": "Поддержка» (прочее)"}
    for text, team in cases.items():
        run = client.post(f"{V2}/projects/{pid}/workflows/wf_ticket_triage/runs", json={"input": text}).json()
        assert run["status"] == "ok", run
        assert team in str(run["output"]) and text in str(run["output"])
    blocked = client.post(f"{V2}/projects/{pid}/workflows/wf_ticket_reply_ai/runs",
                          json={"input": "Где мой заказ?"}).json()
    assert blocked["status"] == "blocked" and "AI" in blocked["blocked_reason"]
    assert blocked["node_states"]["prompt"]["status"] == "ok"
    assert blocked["node_states"]["llm"]["status"] == "blocked"


@pytest.mark.parametrize("tid", ["web_app", "api_service", "database_app"])
def test_app_builder_demos_have_models(tid: str, client: TestClient) -> None:
    pid = _create(client, tid)["id"]
    model = client.get(f"{V2}/projects/{pid}/app").json()
    assert model == sample_app(TEMPLATES[tid]["app_sample"]).model_dump(mode="json")
    check = client.post(f"{V2}/projects/{pid}/app/export/check").json()
    assert check["ok"] is True, check
    graph = client.get(f"{V2}/projects/{pid}/graph").json()["graph"]
    kinds = {n["kind"] for n in graph["nodes"]}
    assert {"APIEndpoint", "DataModel"} <= kinds or {"api_endpoint", "data_model"} <= kinds, kinds
