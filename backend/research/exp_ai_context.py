"""Эксперимент 8: применимость контекстной AI-диагностики — то, что измеримо БЕЗ вызова модели.

Качество AI-объяснений НЕ измеряется (реальные вызовы моделей платные и в этом эксперименте не выполняются;
для них подготовлен ``ai_eval.py``). Измеряется:

* корректность набора: каждая программа контрольного примера при исполнении даёт ожидаемый статус и тип ошибки;
* время сборки контекста ``build_context`` (прогрев + 5 повторений, медиана по примеру; затем медиана и IQR
  по примерам);
* размер контекста, который собирает ``blockcode.ai.context.build_context`` для каждого примера в трёх
  конфигурациях (minimal / case / maximal): оценка токенов продукта (≈ символы / 4), символы, доля
  системной инструкции, состав элементов;
* самопроверка критериев оценки: эталонное объяснение должно получать оценку 1.0, пустой и посторонний
  ответ — низкую;
* приватность на подготовленном проекте с поддельными секретами: исключение по ``never_send``, детектор
  секретов в файлах и маскирование секретов в сообщениях пользователя (TP/FP/FN).
"""

from __future__ import annotations

import json
from typing import Any

from .ai_common import (
    SECRETS_DIR,
    SECRETS_EXPECTED,
    chat_request,
    create_case_project,
    isolated_storage,
    load_cases,
    research_profile,
    score_answer,
)
from .common import prf, save_csv, save_json, summarize, time_repeated

VARIANTS = ("minimal", "case", "maximal")
BUILD_REPEATS = 5  # повторения замера времени build_context (прогрев + 5, медиана и IQR)
IRRELEVANT_ANSWER = "Попробуйте перезапустить компьютер и обновить браузер. Если не поможет, обратитесь в поддержку."


def context_sizes() -> dict[str, Any]:
    from blockcode.ai import context as ctxmod
    from blockcode.ai.gateway import estimate_tokens
    from blockcode.ai.models import ProjectAiPolicy
    from blockcode.storage import projects

    spec = load_cases()
    resolved = research_profile()
    policy = ProjectAiPolicy()
    rows = []
    dataset_checks = []
    scorer_checks = []
    with isolated_storage():
        runs: dict[str, dict[str, Any]] = {}
        ctxmod.set_run_loader(lambda pid, rid: runs.get(rid))
        try:
            for case in spec["cases"]:
                pid = create_case_project(case, runs)
                projects.analyze_and_store(pid)
                run = runs[f"run-{case['id']}"]
                err_type = (run.get("error") or {}).get("type")
                dataset_checks.append({"case": case["id"], "status": run["status"], "error_type": err_type,
                                       "expected_status": case["expected_status"],
                                       "expected_error_type": case["expected_error_type"],
                                       "ok": run["status"] == case["expected_status"]
                                       and (case["expected_error_type"] is None or err_type == case["expected_error_type"])})
                question = case.get("question") or spec["question_default"]
                for variant in VARIANTS:
                    req = chat_request(case, question, variant)
                    build_ms, bundle = time_repeated(
                        lambda r=req, p=pid: ctxmod.build_context(p, r, resolved, policy), BUILD_REPEATS)
                    system = bundle.messages[0]["content"]
                    rows.append({
                        "case": case["id"], "variant": variant, "input_tokens": bundle.input_tokens,
                        "chars": sum(len(m["content"]) for m in bundle.messages),
                        "system_prompt_tokens": estimate_tokens(ctxmod.SYSTEM_PROMPT_RU),
                        "context_items": [f"{i.type}:{i.tokens}" for i in bundle.items],
                        "context_item_tokens": sum(i.tokens for i in bundle.items),
                        "excluded": [e["reason"] for e in bundle.excluded],
                        "system_chars": len(system),
                        "build_ms_median": build_ms["median"], "build_ms_iqr": build_ms["iqr"],
                    })
                ref = score_answer(case["reference"], case["criteria"])
                empty = score_answer("", case["criteria"])
                irrelevant = score_answer(IRRELEVANT_ANSWER, case["criteria"])
                scorer_checks.append({"case": case["id"], "reference": ref["score"], "empty": empty["score"],
                                      "irrelevant": irrelevant["score"],
                                      "reference_failed": [k for k, v in ref["criteria"].items() if not v]})
        finally:
            ctxmod.set_run_loader(None)
    by_variant = {v: summarize([r["input_tokens"] for r in rows if r["variant"] == v]) for v in VARIANTS}
    build_time = {v: summarize([r["build_ms_median"] for r in rows if r["variant"] == v]) for v in VARIANTS}
    return {"rows": rows, "by_variant_input_tokens": by_variant, "by_variant_build_ms": build_time,
            "build_repeats": BUILD_REPEATS, "dataset_checks": dataset_checks,
            "scorer_checks": scorer_checks, "context_limit": resolved.params.context_limit,
            "max_tokens": resolved.params.max_tokens}


def secrets_check() -> dict[str, Any]:
    from .ai_common import ensure_ignored_secret_fixtures

    ensure_ignored_secret_fixtures()
    from blockcode.ai import context as ctxmod
    from blockcode.ai.models import ChatContext, ChatMessage, ChatRequest, ProjectAiPolicy
    from blockcode.storage import projects

    expected = json.loads(SECRETS_EXPECTED.read_text(encoding="utf-8"))
    files = {p.relative_to(SECRETS_DIR).as_posix(): p.read_text(encoding="utf-8")
             for p in sorted(SECRETS_DIR.rglob("*")) if p.is_file()}
    resolved = research_profile()
    rows = []
    msg_rows = []
    with isolated_storage():
        pid = projects.create_project("research-secrets", "empty_python")["id"]
        projects.write_files(pid, [("main.py", None)], source="research", message="очистка")
        write_errors = {}
        for path, content in files.items():
            try:
                projects.write_files(pid, [(path, content)], source="research", message="секреты")
            except Exception as exc:  # noqa: BLE001 — фиксируем, если хранилище не принимает путь
                write_errors[path] = f"{type(exc).__name__}: {exc}"
        req = ChatRequest(messages=[ChatMessage(role="user", content=m["text"]) for m in expected["messages"]],
                          context=ChatContext(files=sorted(files)))
        bundle = ctxmod.build_context(pid, req, resolved, ProjectAiPolicy())
        included = {i.ref for i in bundle.items}
        excluded = {e["ref"]: e["reason"] for e in bundle.excluded}
        for path, info in expected["files"].items():
            if path in write_errors:
                actual = "not_stored"
            elif path in included:
                actual = "include"
            elif excluded.get(path, "").startswith("never_send"):
                actual = "never_send"
            elif "секрет" in excluded.get(path, ""):
                actual = "secret"
            else:
                actual = "other:" + excluded.get(path, "?")
            leaked = path in included and info["contains_secret"]
            rows.append({"file": path, "expected": info["expected"], "actual": actual,
                         "correct": actual == info["expected"], "contains_secret": info["contains_secret"],
                         "secret_leaked_to_context": leaked, "detector_gap": bool(info.get("detector_gap")),
                         "fixed_by": info.get("fixed_by"),
                         "reason": excluded.get(path)})
        for idx, m in enumerate(expected["messages"]):
            masked = any(e["ref"] == f"messages[{idx}]" for e in bundle.excluded)
            msg_rows.append({"message": idx, "contains_secret": m["contains_secret"], "masked": masked,
                             "correct": masked == m["contains_secret"]})
        context_text = "\n".join(x["content"] for x in bundle.messages)
        raw_secret_values = ["RESEARCHFAKE", "S3cretPassw0rd", "a1b2c3d4e5f6", "correct-horse", "SuperSecretValue", "hunter2"]
        leaked_values = sorted({v for v in raw_secret_values if v in context_text})
    secret_files = [r for r in rows if r["contains_secret"]]
    tp = sum(1 for r in secret_files if r["actual"] in ("never_send", "secret"))
    fn = sum(1 for r in secret_files if r["actual"] == "include")
    fp = sum(1 for r in rows if not r["contains_secret"] and r["actual"] != "include")
    mtp = sum(1 for r in msg_rows if r["contains_secret"] and r["masked"])
    mfn = sum(1 for r in msg_rows if r["contains_secret"] and not r["masked"])
    mfp = sum(1 for r in msg_rows if not r["contains_secret"] and r["masked"])
    return {"files": rows, "messages": msg_rows, "write_errors": write_errors,
            "files_correct": sum(r["correct"] for r in rows), "files_total": len(rows),
            "file_exclusion": prf(tp, fp, fn),
            "excluded_share_of_secret_files": round(tp / len(secret_files), 4) if secret_files else None,
            "by_never_send": sum(1 for r in rows if r["actual"] == "never_send"),
            "by_detector": sum(1 for r in rows if r["actual"] == "secret"),
            "message_masking": prf(mtp, mfp, mfn),
            "secret_values_found_in_final_context": leaked_values}


def run() -> dict[str, Any]:
    sizes = context_sizes()
    secrets = secrets_check()
    data = {
        "experiment": "8. Применимость контекстной AI-диагностики (без вызова моделей)",
        "quality_measured": False,
        "note": "Качество AI-объяснений не измерялось: вызовы моделей не выполнялись. Токены — оценка продукта "
                "≈ символы / 4 (blockcode.ai.gateway.estimate_tokens), а не токенизатор конкретной модели.",
        "context": sizes, "secrets": secrets,
    }
    save_json("exp8_ai_context.json", data)
    save_csv("exp8_context_sizes.csv", sizes["rows"])
    save_csv("exp8_secrets_files.csv", secrets["files"])
    return {"by_variant_input_tokens": sizes["by_variant_input_tokens"],
            "by_variant_build_ms": sizes["by_variant_build_ms"],
            "dataset_ok": f"{sum(c['ok'] for c in sizes['dataset_checks'])}/{len(sizes['dataset_checks'])}",
            "scorer_reference_full": sum(c["reference"] == 1.0 for c in sizes["scorer_checks"]),
            "scorer_cases": len(sizes["scorer_checks"]),
            "secrets": {k: v for k, v in secrets.items() if k not in ("files", "messages")}}


if __name__ == "__main__":
    print(json.dumps(run(), ensure_ascii=False, indent=2))
