"""Живая приёмка AI через AI Gateway (OPE-005 E) — сценарий для координатора.

Все запросы идут через маршруты и функции BlockCode (``/api/v2/ai/...``, ``ai/gateway.py``, чат ассистента,
changeset, LLM-узел Agent Studio), а не напрямую к провайдеру. Профиль — Mistral
(``https://api.mistral.ai/v1``); в среде координатора прокси сам подставляет ключ, поэтому ``api_key="dummy"``
(как в ``tests/test_ai_live.py``). Сертификат прокси: ``SSL_CERT_FILE=~/.ccr/ca-bundle.crt`` (задаётся
автоматически, если файл есть и переменная не задана).

Ограничения (жёсткие):
* счётчик HTTP-запросов к провайдеру: не больше ``--max-requests`` (по умолчанию 30) за запуск. Каждый вызов
  ``httpx.AsyncClient.send`` в процессе учитывается; сверх лимита запрос не отправляется (ошибка транспорта),
  а шаги, которым не хватает бюджета, пропускаются заранее;
* ``max_tokens`` ≤ 200 в каждом запросе генерации (запрос с большим значением не отправляется);
* модель по умолчанию ``mistral-small-latest``.

Шаги: список моделей, проверка авторизации, короткая генерация, потоковая генерация, отмена потока, ошибка
(несуществующая модель), structured output (JSON-режим, если адаптер поддерживает; иначе — JSON по инструкции
и проверка схемы), AI changeset через ассистента на временном проекте (запрос → changeset → diff → применение →
откат), LLM-узел Agent Studio.

Запуск (только координатор, расходует платные токены):
    cd backend && ../.venv/bin/python -m research.live_ai_acceptance --live
Проверка логики без сети (имитация HTTP API Mistral, тот же код Gateway и адаптера):
    cd backend && ../.venv/bin/python -m research.live_ai_acceptance --mock --out /tmp/live_ai_mock.json

Сырые результаты (без ключей и заголовков): ``backend/research/results/live_ai_acceptance.json``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import tempfile
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

DEFAULT_OUT = BACKEND / "research" / "results" / "live_ai_acceptance.json"
MISTRAL_URL = "https://api.mistral.ai/v1"
MAX_TOKENS_CAP = 200
V2 = "/api/v2"
SAMPLE_MAIN = 'def add(a, b):\n    return a + b\n\n\nprint(add(2, 3))\n'


class BudgetExhausted(httpx.TransportError):
    """Запрос не отправлен: исчерпан лимит запросов или превышен max_tokens."""


@dataclass
class RequestBudget:
    limit: int
    sent: int = 0
    refused: int = 0
    log: list[dict[str, Any]] = field(default_factory=list)

    @property
    def remaining(self) -> int:
        return self.limit - self.sent

    def admit(self, request: httpx.Request) -> None:
        entry: dict[str, Any] = {"n": self.sent + 1, "method": request.method, "host": request.url.host,
                                 "path": request.url.path}
        if request.method == "POST" and request.content:
            try:
                body = json.loads(request.content)
            except ValueError:
                body = {}
            if isinstance(body, dict):
                entry.update({"model": body.get("model"), "max_tokens": body.get("max_tokens"),
                              "stream": body.get("stream")})
                if isinstance(body.get("max_tokens"), int) and body["max_tokens"] > MAX_TOKENS_CAP:
                    self.refused += 1
                    entry["refused"] = f"max_tokens {body['max_tokens']} > {MAX_TOKENS_CAP}"
                    self.log.append(entry)
                    raise BudgetExhausted(entry["refused"], request=request)
        if self.sent >= self.limit:
            self.refused += 1
            entry["refused"] = f"лимит запросов {self.limit} исчерпан"
            self.log.append(entry)
            raise BudgetExhausted(entry["refused"], request=request)
        self.sent += 1
        self.log.append(entry)


def install_budget(budget: RequestBudget) -> Callable[[], None]:
    """Каждый httpx.AsyncClient.send в процессе проходит через бюджет. Возвращает функцию отмены."""
    original = httpx.AsyncClient.send

    async def counted(self: httpx.AsyncClient, request: httpx.Request, **kwargs: Any) -> httpx.Response:
        budget.admit(request)
        return await original(self, request, **kwargs)

    httpx.AsyncClient.send = counted  # type: ignore[method-assign]

    def restore() -> None:
        httpx.AsyncClient.send = original  # type: ignore[method-assign]

    return restore


# ------------------------------------------------------------------------------- имитация API Mistral (--mock)

def mistral_mock(model: str) -> httpx.MockTransport:
    """Имитация HTTP API Mistral для проверки логики сценария без сети и без расходов."""

    async def slow_sse(chunks: list[str]) -> AsyncIterator[bytes]:
        for chunk in chunks:
            await asyncio.sleep(0.05)
            yield f"data: {json.dumps({'choices': [{'delta': {'content': chunk}}]})}\n\n".encode()
        yield b'data: {"choices": [], "usage": {"prompt_tokens": 9, "completion_tokens": 8}}\n\n'
        yield b"data: [DONE]\n\n"

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.headers.get("authorization") != "Bearer dummy":
            return httpx.Response(401, json={"message": "Unauthorized"})
        if request.url.path == "/v1/models":
            return httpx.Response(200, json={"object": "list", "data": [
                {"id": model, "max_context_length": 32768, "capabilities": {"completion_chat": True}},
                {"id": "codestral-latest", "capabilities": {"completion_chat": True, "completion_fim": True}}]})
        if request.url.path != "/v1/chat/completions":
            return httpx.Response(404, json={"message": "not found"})
        body = json.loads(request.content)
        if body.get("model") != model:
            return httpx.Response(400, json={"message": f"Invalid model: {body.get('model')}"})
        prompt = body["messages"][-1]["content"]
        if "path=main.py" in prompt:
            text = ("Добавляю функцию mul.\n```python path=main.py\n" + SAMPLE_MAIN.replace(
                "\n\nprint", "\n\ndef mul(a, b):\n    return a * b\n\n\nprint") + "```\n")
        elif "JSON" in prompt:
            text = '```json\n{"answer": 4, "explanation": "2+2=4"}\n```'
        else:
            text = "Привет! Это ответ имитации API Mistral."
        if body.get("stream"):
            if "path=main.py" in prompt:
                words = [text[i:i + 40] for i in range(0, len(text), 40)]
            else:
                words = [w + " " for w in ("раз два три четыре пять шесть семь восемь девять десять " * 3).split()]
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=slow_sse(words))
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}],
                                         "usage": {"prompt_tokens": 12, "completion_tokens": 9}})

    return httpx.MockTransport(handler)


# ------------------------------------------------------------------------------- сценарий

@dataclass
class Runner:
    client: Any
    budget: RequestBudget
    model: str
    max_tokens: int
    steps: list[dict[str, Any]] = field(default_factory=list)
    profile_id: str = ""
    project_id: str = ""

    def step(self, step_id: str, title: str, needs: int, fn: Callable[[], dict[str, Any]]) -> dict[str, Any]:
        rec: dict[str, Any] = {"id": step_id, "title": title, "planned_requests": needs}
        if self.budget.remaining < needs:
            rec.update(status="skipped", detail=f"недостаточно бюджета запросов ({self.budget.remaining} < {needs})")
            self.steps.append(rec)
            print(f"  [skipped] {step_id}: {title} ({rec['detail']})")
            return rec
        before = self.budget.sent
        t0 = time.monotonic()
        try:
            result = fn()
            rec.update(status=result.pop("_status", "ok"), result=result)
        except AssertionError as exc:
            rec.update(status="failed", detail=f"проверка не пройдена: {exc}")
        except Exception as exc:  # noqa: BLE001 — шаг фиксирует любую ошибку и сценарий продолжается
            rec.update(status="failed", detail=f"{type(exc).__name__}: {exc}"[:500])
        rec["requests"] = self.budget.sent - before
        rec["latency_ms"] = int((time.monotonic() - t0) * 1000)
        self.steps.append(rec)
        print(f"  [{rec['status']:7}] {step_id}: {title} (запросов: {rec['requests']})")
        return rec

    def api(self, method: str, url: str, **kw: Any) -> Any:
        resp = self.client.request(method, V2 + url, **kw)
        if resp.status_code >= 400:
            raise RuntimeError(f"{method} {url} → {resp.status_code}: {resp.text[:300]}")
        ctype = resp.headers.get("content-type", "")
        return resp.json() if "json" in ctype else resp.text

    # ---------------------------------------------------------------- шаги
    def setup(self) -> dict[str, Any]:
        prof = self.api("POST", "/ai/profiles", json={
            "name": "Live · Mistral", "provider": "mistral", "base_url": MISTRAL_URL, "api_key": "dummy",
            "default_model": self.model, "params": {"max_tokens": self.max_tokens, "retries": 0, "timeout_sec": 60,
                                                    "stream": True, "temperature": 0.2}})
        self.profile_id = prof["id"]
        self.api("POST", f"/ai/profiles/{self.profile_id}/activate")
        self.api("POST", "/ai/enable")
        from blockcode.storage import projects

        self.project_id = projects.create_project("Live AI acceptance", "empty_python")["id"]
        projects.write_files(self.project_id, [("main.py", SAMPLE_MAIN)], source="code", message="live: исходник")
        pol = self.api("GET", f"/projects/{self.project_id}/ai-policy")
        pol.update(external_consent_given=True)  # согласие дано владельцем, запустившим сценарий
        self.api("PUT", f"/projects/{self.project_id}/ai-policy", json=pol)
        assert prof["kind"] == "external" and prof["has_key"] is True
        return {"profile_id": self.profile_id, "kind": prof["kind"], "project_id": self.project_id}

    def models(self) -> dict[str, Any]:
        data = self.api("GET", f"/ai/profiles/{self.profile_id}/models", params={"refresh": 1})
        ids = [m["id"] for m in data["models"]]
        assert ids, "пустой список моделей"
        assert self.model in ids, f"модель {self.model} отсутствует в списке"
        return {"count": len(ids), "state": data["state"], "has_default_model": True, "sample": ids[:10]}

    def auth(self) -> dict[str, Any]:
        res = self.api("POST", f"/ai/profiles/{self.profile_id}/test", json={"include_generation": False})
        assert res["status"] == "ok", res
        return {"status": res["status"], "stages": res["stages"]}

    def generate(self) -> dict[str, Any]:
        from blockcode.ai import gateway

        out = asyncio.run(gateway.generate([{"role": "user", "content": "Ответь одним коротким предложением: "
                                             "что такое функция в Python?"}],
                                           feature="assistant_chat", project_id=self.project_id,
                                           max_tokens=min(self.max_tokens, 80)))
        assert out.text.strip(), "пустой ответ"
        return {"text": out.text, "model": out.model, "usage": out.usage.model_dump() if out.usage else None}

    def _stream(self, cancel_after: int | None) -> dict[str, Any]:
        from blockcode.ai import gateway

        resolved = gateway.resolve("assistant_chat", project_id=self.project_id)
        request_id = f"req_live{int(time.time() * 1000) % 10**10}"
        messages = [{"role": "user", "content": "Перечисли числа от одного до тридцати словами через пробел."}]

        async def run() -> dict[str, Any]:
            outcome = gateway.StreamOutcome()
            deltas: list[str] = []
            cancelled = False
            try:
                async for delta in gateway.stream_chat(resolved, messages, request_id, outcome):
                    deltas.append(delta)
                    if cancel_after is not None and len(deltas) == cancel_after:
                        assert gateway.cancel_request(request_id) is True
            except gateway.RequestCancelled:
                cancelled = True
            return {"deltas": len(deltas), "text": "".join(deltas), "cancelled": cancelled,
                    "usage": outcome.usage.model_dump() if outcome.usage else None}

        return asyncio.run(run())

    def stream(self) -> dict[str, Any]:
        res = self._stream(None)
        assert res["deltas"] >= 2 and not res["cancelled"], res
        return res

    def stream_cancel(self) -> dict[str, Any]:
        res = self._stream(cancel_after=2)
        assert res["cancelled"] is True, "поток не отменён"
        from blockcode.ai import profiles

        logged = any(e.status == "cancelled" for e in profiles.list_logs())
        assert logged, "отмена не записана в журнал"
        return res

    def bad_model(self) -> dict[str, Any]:
        from blockcode.ai import gateway

        try:
            asyncio.run(gateway.generate([{"role": "user", "content": "ping"}], feature="assistant_chat",
                                         model="blockcode-nonexistent-model", project_id=self.project_id,
                                         max_tokens=5))
        except gateway.AiUnavailable as exc:
            assert exc.conn_status == "model_unavailable", f"ожидался model_unavailable, получен {exc.conn_status}"
            return {"conn_status": exc.conn_status, "message": exc.message}
        raise AssertionError("несуществующая модель не дала ошибку")

    def structured(self) -> dict[str, Any]:
        from blockcode.ai import gateway
        from blockcode.ai.models import AiParams
        from blockcode.ai.providers import create_adapter
        from blockcode.workflows.engine import schema_problems

        probe = create_adapter("mistral", base_url=MISTRAL_URL, api_key="dummy", kind="external")
        body = probe.chat_body([{"role": "user", "content": "x"}], self.model, AiParams(), False)
        json_mode = "response_format" in body
        out = asyncio.run(gateway.generate([{"role": "user", "content": (
            'Ответь только JSON без пояснений по схеме {"answer": целое число, "explanation": строка}. '
            "Сколько будет 2+2?")}], feature="assistant_chat", project_id=self.project_id,
            max_tokens=min(self.max_tokens, 60)))
        text = out.text.strip()
        fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
        data = json.loads(fence.group(1) if fence else text)
        schema = {"type": "object", "required": ["answer"], "properties": {"answer": {"type": "integer"},
                                                                              "explanation": {"type": "string"}}}
        problems = schema_problems(data, schema)
        assert not problems, problems
        assert data["answer"] == 4, data
        return {"json_mode": "supported" if json_mode else "not_supported_by_adapter (JSON по инструкции)",
                "raw": out.text, "parsed": data}

    def changeset(self) -> dict[str, Any]:
        before = self.api("GET", f"/projects/{self.project_id}/files/content", params={"path": "main.py"})
        text = ("Добавь в main.py функцию mul(a, b), возвращающую произведение. Верни ПОЛНОЕ новое содержимое "
                "файла одним блоком кода с заголовком ```python path=main.py и ничего больше.")
        raw = self.api("POST", f"/projects/{self.project_id}/ai/chat", json={
            "feature": "assistant_chat", "messages": [{"role": "user", "content": text}],
            "context": {"files": ["main.py"]}})
        events = []
        for block in str(raw).strip().split("\n\n"):
            lines = block.splitlines()
            name = next((x[7:] for x in lines if x.startswith("event: ")), "")
            data = next((x[6:] for x in lines if x.startswith("data: ")), "{}")
            events.append((name, json.loads(data)))
        kinds = [e[0] for e in events]
        done = next((d for n, d in events if n == "done"), None)
        assert done is not None, f"нет события done: {kinds} {events[-1] if events else ''}"
        proposals = done.get("proposals") or []
        assert proposals and proposals[0]["path"] == "main.py", f"нет предложения для main.py: {done.get('text')!r}"
        new_content = proposals[0]["content"]
        cs = self.api("POST", f"/projects/{self.project_id}/changesets", json={
            "title": "Live: функция mul", "explanation": "AI (живая приёмка)",
            "origin": {"kind": "ai", "model": self.model, "profile_id": self.profile_id},
            "files": [{"path": "main.py", "base_version": before["version"], "new_content": new_content}]})
        assert cs["status"] == "pending" and cs["hunks"], "changeset без изменений"
        diff = [line for h in cs["hunks"] for line in h["lines"]]
        assert any(line.startswith("+") and "mul" in line for line in diff), "в diff нет функции mul"
        applied = self.api("POST", f"/projects/{self.project_id}/changesets/{cs['id']}/apply", json={})
        assert applied["status"] == "applied"
        now = self.api("GET", f"/projects/{self.project_id}/files/content", params={"path": "main.py"})
        assert now["content"] == new_content
        reverted = self.api("POST", f"/projects/{self.project_id}/changesets/{cs['id']}/revert")
        assert reverted["status"] == "reverted"
        back = self.api("GET", f"/projects/{self.project_id}/files/content", params={"path": "main.py"})
        assert back["content"] == before["content"], "откат не восстановил файл"
        return {"sse_events": kinds, "assistant_text": done.get("text"), "hunks": len(cs["hunks"]),
                "diff": diff[:40], "changeset_id": cs["id"], "applied": True, "reverted": True}

    def llm_node(self) -> dict[str, Any]:
        wf = {"id": "wf_live_llm", "name": "Live LLM", "nodes": [
            {"id": "t", "type": "Trigger", "config": {}, "position": {"x": 0, "y": 0}},
            {"id": "p", "type": "Prompt", "config": {"template": "Одним словом: столица Франции? {{input}}"},
             "position": {"x": 200, "y": 0}},
            {"id": "l", "type": "LLM", "config": {"max_tokens": min(self.max_tokens, 20)},
             "position": {"x": 400, "y": 0}},
            {"id": "o", "type": "Output", "config": {"name": "answer"}, "position": {"x": 600, "y": 0}}],
            "edges": [{"id": "e1", "source": "t", "source_port": "out", "target": "p", "target_port": "in"},
                      {"id": "e2", "source": "p", "source_port": "out", "target": "l", "target_port": "in"},
                      {"id": "e3", "source": "l", "source_port": "out", "target": "o", "target_port": "in"}],
            "permissions": {"allow_llm": True}, "limits": {"max_llm_calls": 1, "timeout_s": 90}}
        self.api("POST", f"/projects/{self.project_id}/workflows", json=wf)
        run = self.api("POST", f"/projects/{self.project_id}/workflows/wf_live_llm/runs", json={"input": ""})
        assert run["status"] == "ok", f"статус {run['status']}: {run.get('blocked_reason') or run.get('error')}"
        assert run["llm_calls"] == 1 and str(run["output"]).strip()
        return {"status": run["status"], "output": run["output"], "llm_calls": run["llm_calls"]}

    def logs_without_secrets(self) -> dict[str, Any]:
        logs = self.client.get(V2 + "/ai/logs")
        assert "dummy" not in logs.text and "Bearer" not in logs.text
        ops = [e["operation"] for e in logs.json()]
        return {"entries": len(ops), "operations": sorted(set(ops))}


PLAN: list[tuple[str, str, int, str]] = [
    ("setup", "профиль Mistral, временный проект, согласие", 0, "setup"),
    ("models", "список моделей (GET /models)", 1, "models"),
    ("auth", "проверка авторизации (этапы reachability/auth/model)", 3, "auth"),
    ("generate", "короткая генерация через Gateway", 1, "generate"),
    ("stream", "потоковая генерация", 1, "stream"),
    ("stream_cancel", "отмена потока", 1, "stream_cancel"),
    ("bad_model", "ошибка: несуществующая модель → model_unavailable", 1, "bad_model"),
    ("structured", "structured output (JSON)", 1, "structured"),
    ("changeset", "AI changeset через ассистента: запрос → diff → применение → откат", 1, "changeset"),
    ("llm_node", "LLM-узел Agent Studio", 1, "llm_node"),
    ("logs", "журнал без ключей", 0, "logs_without_secrets"),
]


def run(argv: list[str] | None = None) -> dict[str, Any]:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--live", action="store_true", help="реальные запросы к Mistral через прокси среды")
    mode.add_argument("--mock", action="store_true", help="имитация HTTP API Mistral (без сети и расходов)")
    ap.add_argument("--model", default="mistral-small-latest")
    ap.add_argument("--max-requests", type=int, default=30)
    ap.add_argument("--max-tokens", type=int, default=200)
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--only", default="", help="через запятую: id шагов (setup выполняется всегда)")
    args = ap.parse_args(argv)
    if not 1 <= args.max_tokens <= MAX_TOKENS_CAP:
        ap.error(f"--max-tokens должен быть от 1 до {MAX_TOKENS_CAP}")
    if args.max_requests < 1:
        ap.error("--max-requests должен быть положительным")
    out_path: Path = args.out or (DEFAULT_OUT if args.live else Path(tempfile.gettempdir()) / "live_ai_mock.json")

    if args.live:
        ca = Path("~/.ccr/ca-bundle.crt").expanduser()
        if ca.is_file():
            os.environ.setdefault("SSL_CERT_FILE", str(ca))
    data_dir = Path(tempfile.mkdtemp(prefix="bc-live-ai-"))
    os.environ["BLOCKCODE_DATA_DIR"] = str(data_dir)

    from fastapi.testclient import TestClient

    from blockcode import __version__ as bc_version
    from blockcode.ai import netpolicy, secrets
    from blockcode.ai.providers import base as pbase
    from blockcode.api.app import create_app
    from blockcode.config import Settings, set_settings
    from blockcode.storage.db import reset_connections

    reset_connections()
    set_settings(Settings(data_dir=data_dir, enable_test_provider=False))
    secrets.reset_process_state()
    budget = RequestBudget(limit=args.max_requests)
    restore = install_budget(budget)
    if args.mock:
        pbase.set_transport_override(mistral_mock(args.model))

        async def resolver(host: str) -> list[str]:
            return ["93.184.216.34"]

        netpolicy.set_resolver_override(resolver)
    started = datetime.now(UTC).isoformat()
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    print(f"Живая приёмка AI ({'LIVE' if args.live else 'MOCK'}), модель {args.model}, "
          f"лимит запросов {args.max_requests}, max_tokens ≤ {args.max_tokens}")
    try:
        with TestClient(create_app()) as client:
            runner = Runner(client=client, budget=budget, model=args.model, max_tokens=args.max_tokens)
            for step_id, title, needs, method in PLAN:
                if only and step_id not in only and step_id != "setup":
                    continue
                rec = runner.step(step_id, title, needs, getattr(runner, method))
                if step_id == "setup" and rec["status"] != "ok":
                    break
    finally:
        restore()
        pbase.set_transport_override(None)
        netpolicy.set_resolver_override(None)
        reset_connections()

    summary = {s: sum(1 for x in runner.steps if x["status"] == s) for s in ("ok", "failed", "skipped")}
    report = {
        "meta": {"started_at": started, "finished_at": datetime.now(UTC).isoformat(),
                 "mode": "live" if args.live else "mock", "provider": "mistral", "base_url": MISTRAL_URL,
                 "model": args.model, "max_requests": args.max_requests, "max_tokens": args.max_tokens,
                 "blockcode_version": bc_version, "via": "BlockCode AI Gateway (API /api/v2, ai/gateway.py)",
                 "note": ("Имитация HTTP API Mistral: проверка логики сценария, не подтверждение провайдера"
                          if args.mock else "Реальные запросы к Mistral через прокси среды")},
        "requests": {"sent": budget.sent, "refused": budget.refused, "log": budget.log},
        "steps": runner.steps,
        "summary": summary,
    }
    text = json.dumps(report, ensure_ascii=False, indent=2)
    for secret in ("Bearer ", "dummy"):
        assert secret not in text, "в результатах не должно быть ключей и заголовков авторизации"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(text + "\n", encoding="utf-8")
    print(f"Итог: {summary}; запросов отправлено {budget.sent}, отклонено {budget.refused}. Результаты: {out_path}")
    return report


def main(argv: list[str] | None = None) -> int:
    report = run(argv)
    return 0 if report["summary"]["failed"] == 0 and report["summary"]["skipped"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
