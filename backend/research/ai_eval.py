"""Оценка качества контекстной AI-диагностики на контрольных примерах (``datasets/ai_cases/cases.json``).

ВНИМАНИЕ: в режиме оценки выполняются ПЛАТНЫЕ запросы к модели выбранного профиля AI. Поэтому скрипт
по умолчанию отказывается работать; запуск возможен только с явным флагом и профилем::

    python -m research.ai_eval --allow-paid --profile <id профиля> [--model <модель>] [--variant case]
                               [--cases id1,id2] [--max-tokens 800]

Профиль берётся из обычного хранилища BlockCode (``BLOCKCODE_DATA_DIR`` или ``~/.blockcode``); его ключ
должен храниться как ``server_secret`` (ключ ``session`` живёт только в памяти сервера и скрипту недоступен).
Контекст каждого примера собирается тем же ``build_context``, что и в чате проекта, во временном
изолированном хранилище; затем сообщения отправляются через ``gateway.generate`` (без чата и без changeset).
Флаг ``--allow-paid`` является явным согласием на передачу контекста примеров (только учебный код набора,
без данных пользователя) выбранному провайдеру.

Режимы без затрат:

* ``--dry-run`` — собрать контексты, показать оценку токенов и проверить критерии на эталонных объяснениях;
* ``--smoke-test-provider`` — полный путь (контекст → gateway → оценка) через встроенный тестовый
  провайдер-эхо ``test`` во временном хранилище: проверка стенда, а не качества модели.

Результат: ``docs/RESEARCH/results/exp8_ai_eval_<режим>_<время UTC>.json`` — ответ, оценка по критериям,
задержка, использование токенов. Оценка — сумма весов выполненных критериев / сумма весов (``score_answer``);
это автоматическая эвристика по ключевым словам, её следует дополнять экспертной оценкой по эталону.
"""

from __future__ import annotations

import argparse
import asyncio
import statistics
import sys
import time
from datetime import UTC, datetime
from typing import Any

from .ai_common import (
    chat_request,
    create_case_project,
    isolated_storage,
    load_cases,
    research_profile,
    score_answer,
)
from .common import save_json

REFUSAL = ("Отказ: ai_eval выполняет платные запросы к модели. Запустите с явным флагом --allow-paid и "
           "профилем --profile <id>, либо используйте бесплатные режимы --dry-run / --smoke-test-provider.")


def build_bundles(case_ids: list[str] | None, variant: str) -> list[dict[str, Any]]:
    """Сообщения для модели по каждому примеру (во временном хранилище; данные пользователя не читаются)."""
    from blockcode.ai import context as ctxmod
    from blockcode.ai.models import ProjectAiPolicy
    from blockcode.storage import projects

    spec = load_cases()
    out = []
    with isolated_storage():
        runs: dict[str, dict[str, Any]] = {}
        ctxmod.set_run_loader(lambda pid, rid: runs.get(rid))
        try:
            for case in spec["cases"]:
                if case_ids and case["id"] not in case_ids:
                    continue
                pid = create_case_project(case, runs)
                projects.analyze_and_store(pid)
                question = case.get("question") or spec["question_default"]
                bundle = ctxmod.build_context(pid, chat_request(case, question, variant), research_profile(),
                                              ProjectAiPolicy())
                out.append({"case": case, "messages": bundle.messages, "input_tokens": bundle.input_tokens,
                            "excluded": bundle.excluded})
        finally:
            ctxmod.set_run_loader(None)
    return out


async def _generate_all(bundles: list[dict[str, Any]], profile_id: str, model: str | None,
                        max_tokens: int) -> list[dict[str, Any]]:
    from blockcode.ai import gateway

    rows = []
    for b in bundles:
        t0 = time.perf_counter()
        try:
            res = await gateway.generate(b["messages"], feature="assistant_chat", profile_id=profile_id, model=model,
                                         max_tokens=max_tokens)
            answer, used_model = res.text, res.model
            usage = res.usage.model_dump(mode="json") if res.usage else None
            error = None
        except Exception as exc:  # noqa: BLE001 — ошибка провайдера фиксируется в результатах
            answer, used_model, usage, error = "", model, None, f"{type(exc).__name__}: {exc}"
        latency = round((time.perf_counter() - t0) * 1000, 1)
        scored = score_answer(answer, b["case"]["criteria"])
        rows.append({"case": b["case"]["id"], "input_tokens_estimate": b["input_tokens"], "model": used_model,
                     "latency_ms": latency, "usage": usage, "error": error, "answer": answer, **scored})
    return rows


def evaluate(bundles: list[dict[str, Any]], profile_id: str, model: str | None, max_tokens: int) -> dict[str, Any]:
    rows = asyncio.run(_generate_all(bundles, profile_id, model, max_tokens))
    scores = [r["score"] for r in rows if r["error"] is None and r["score"] is not None]
    return {"rows": rows, "cases": len(rows), "errors": sum(r["error"] is not None for r in rows),
            "mean_score": round(statistics.mean(scores), 4) if scores else None,
            "median_score": round(statistics.median(scores), 4) if scores else None}


def smoke_test(case_ids: list[str] | None = None, variant: str = "case", save: bool = False) -> dict[str, Any]:
    """Полный путь через тестовый провайдер-эхо (без сети и без затрат)."""
    from blockcode.ai import profiles
    from blockcode.ai.models import AiProfileInput

    bundles = build_bundles(case_ids, variant)
    with isolated_storage(enable_test_provider=True):
        profiles.set_enabled(True)
        prof = profiles.create_profile(AiProfileInput(name="research smoke", provider="test",
                                                      default_model="test-echo"))
        result = evaluate(bundles, prof.id, "test-echo", 256)
    data = {"mode": "smoke_test_provider", "quality_measured": False,
            "note": "Тестовый провайдер возвращает эхо запроса; оценка не отражает качество модели.", **result}
    if save:
        save_json("exp8_ai_eval_smoke.json", data)
    return data


def dry_run(case_ids: list[str] | None, variant: str) -> dict[str, Any]:
    bundles = build_bundles(case_ids, variant)
    rows = [{"case": b["case"]["id"], "input_tokens_estimate": b["input_tokens"],
             "reference_score": score_answer(b["case"]["reference"], b["case"]["criteria"])["score"]}
            for b in bundles]
    return {"mode": "dry_run", "variant": variant, "rows": rows,
            "total_input_tokens_estimate": sum(r["input_tokens_estimate"] for r in rows)}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Оценка AI-диагностики на контрольных примерах (платно!)")
    ap.add_argument("--allow-paid", action="store_true", help="явное согласие на платные запросы к модели")
    ap.add_argument("--profile", help="id профиля AI BlockCode (ключ server_secret)")
    ap.add_argument("--model", help="модель (по умолчанию — модель профиля)")
    ap.add_argument("--variant", default="case", choices=("minimal", "case", "maximal"))
    ap.add_argument("--cases", help="id примеров через запятую")
    ap.add_argument("--max-tokens", type=int, default=800)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--smoke-test-provider", action="store_true")
    args = ap.parse_args(argv)
    case_ids = args.cases.split(",") if args.cases else None
    import json

    if args.dry_run:
        print(json.dumps(dry_run(case_ids, args.variant), ensure_ascii=False, indent=2))
        return 0
    if args.smoke_test_provider:
        data = smoke_test(case_ids, args.variant, save=True)
        print(json.dumps({k: v for k, v in data.items() if k != "rows"}, ensure_ascii=False, indent=2))
        return 0
    if not args.allow_paid or not args.profile:
        print(REFUSAL, file=sys.stderr)
        return 2
    bundles = build_bundles(case_ids, args.variant)
    print(f"Примеров: {len(bundles)}, оценка входных токенов: {sum(b['input_tokens'] for b in bundles)} "
          f"(+ до {args.max_tokens} выходных на пример). Профиль: {args.profile}.", file=sys.stderr)
    result = evaluate(bundles, args.profile, args.model, args.max_tokens)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    path = save_json(f"exp8_ai_eval_paid_{stamp}.json",
                     {"mode": "paid", "profile": args.profile, "model": args.model, "variant": args.variant,
                      "quality_measured": True, **result})
    print(json.dumps({k: v for k, v in result.items() if k != "rows"}, ensure_ascii=False, indent=2))
    print(f"Сохранено: {path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
