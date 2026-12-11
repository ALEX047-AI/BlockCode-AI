"""Исполнитель workflow.

Порядок — топологический (параллелизм 1). Узел выполняется, если хотя бы одно входящее ребро
активно (источник выполнен и выдал значение в этот порт); иначе узел пропускается (skipped) —
так реализованы неактивные ветки Condition/Router/Human Approval.

Лимиты: ``max_steps`` (число выполненных узлов), ``timeout_s`` (активное время, без ожидания
подтверждения), ``max_llm_calls``. Отмена — между узлами и внутри песочницы (threading.Event).
Состояние запуска и контекст (значения портов, переменные, run-память) сохраняются в SQLite,
поэтому Human Approval переживает перезапуск backend.

Никаких имитаций: если AI Gateway или песочница недоступны, узел и запуск получают статус
``blocked`` с причиной.
"""

from __future__ import annotations

import asyncio
import json
import re
import threading
import time
from collections.abc import Callable, Coroutine
from typing import Any
from urllib.parse import urlsplit

from ..accounts.context import spawn_context
from ..errors import Conflict, ValidationFailed
from . import store
from .model import LogEntry, NodeState, Workflow, WorkflowNode, WorkflowRun
from .tools import TOOLS, ToolBlocked, ToolError, extract_path
from .validate import check_api_url, has_errors, validate_workflow

MAX_RESPONSE_BYTES = 256 * 1024
MAX_STORED_OUTPUT = 64 * 1024

# Тестовый хук: транспорт httpx (в продукте None — реальная сеть)
_http_transport: Any = None

_cancel_events: dict[str, threading.Event] = {}
_threads: dict[str, threading.Thread] = {}
_registry_lock = threading.Lock()


class NodeError(Exception):
    pass


class NodeBlocked(Exception):
    pass


class _WaitApproval(Exception):
    pass


class _StopRun(Exception):
    def __init__(self, status: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# ------------------------------------------------------------------ helpers

def stringify(value: Any) -> str:
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, default=str)


_VAR_RE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)((?:\.[A-Za-z0-9_]+)*)\s*\}\}")


def render_template(template: str, value: Any, variables: dict[str, Any], *, input_name: str = "input") -> str:
    def repl(m: re.Match[str]) -> str:
        name, path = m.group(1), m.group(2).lstrip(".")
        if name in (input_name, "value"):
            base = value
        elif name in variables:
            base = variables[name]
        else:
            raise NodeError(f"Переменная «{name}» не определена")
        try:
            return stringify(extract_path(base, path) if path else base)
        except ToolError as exc:
            raise NodeError(f"Шаблон {{{{{m.group(1)}{m.group(2)}}}}}: {exc}") from exc
    return _VAR_RE.sub(repl, template)


def _preview(value: Any) -> Any:
    try:
        data = json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        return repr(value)[:2000]
    if len(data) <= MAX_STORED_OUTPUT:
        return value
    return {"truncated": True, "preview": data[:2000]}


def _default_http_transport(kind: str) -> Any:
    """Транспорт API Request: соединение только с IP, прошедшим netpolicy (DNS rebinding, SEC-02)."""
    from ..ai import netpolicy

    return netpolicy.PinnedTransport(kind)


def _run_coro(coro: Coroutine[Any, Any, Any]) -> Any:
    """Выполнить корутину из синхронного кода (в т.ч. если в потоке уже есть цикл событий)."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    box: dict[str, Any] = {}

    def target() -> None:
        try:
            box["result"] = asyncio.run(coro)
        except BaseException as exc:  # noqa: BLE001 — пробрасываем в вызывающий поток
            box["error"] = exc
    t = threading.Thread(target=spawn_context(target), daemon=True)
    t.start()
    t.join()
    if "error" in box:
        raise box["error"]
    return box.get("result")


def topo_order(wf: Workflow) -> list[str]:
    index = {n.id: i for i, n in enumerate(wf.nodes)}
    indeg = {n.id: 0 for n in wf.nodes}
    adj: dict[str, list[str]] = {n.id: [] for n in wf.nodes}
    for e in wf.edges:
        if e.source in adj and e.target in indeg:
            adj[e.source].append(e.target)
            indeg[e.target] += 1
    ready = sorted([n for n, d in indeg.items() if d == 0], key=index.__getitem__)
    order: list[str] = []
    while ready:
        cur = ready.pop(0)
        order.append(cur)
        for nxt in adj[cur]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                ready.append(nxt)
                ready.sort(key=index.__getitem__)
    return order


# --------------------------------------------------------------- execution

class _Executor:
    def __init__(self, wf: Workflow, run: WorkflowRun, ctx: dict[str, Any], cancel: threading.Event) -> None:
        self.wf = wf
        self.run = run
        self.ctx = ctx
        self.cancel = cancel
        self.nodes = {n.id: n for n in wf.nodes}
        self.pid = run.project_id or ""
        self.segment_start = time.monotonic()
        self.base_active_ms = float(ctx.get("active_ms", 0.0))

    # время
    def t_ms(self) -> float:
        return round((time.time() - float(self.ctx["started_epoch"])) * 1000, 2)

    def active_s(self) -> float:
        return self.base_active_ms / 1000 + (time.monotonic() - self.segment_start)

    def remaining_s(self) -> float:
        return max(0.0, self.wf.limits.timeout_s - self.active_s())

    def log(self, message: str, node_id: str | None = None, level: str = "info") -> None:
        self.run.log.append(LogEntry(t_ms=self.t_ms(), node_id=node_id, level=level,  # type: ignore[arg-type]
                                     message=message))

    def persist(self) -> None:
        self.ctx["active_ms"] = self.active_s() * 1000
        store.save_run(self.run, self.ctx)

    @property
    def emitted(self) -> dict[str, dict[str, Any]]:
        return self.ctx.setdefault("emitted", {})  # type: ignore[no-any-return,unused-ignore]

    @property
    def variables(self) -> dict[str, Any]:
        return self.ctx.setdefault("vars", {})  # type: ignore[no-any-return,unused-ignore]

    def _inputs_for(self, nid: str) -> dict[str, Any]:
        """Значения активных входящих рёбер: порт → значение (первое активное ребро)."""
        out: dict[str, Any] = {}
        for e in self.wf.edges:
            if e.target != nid:
                continue
            src = self.emitted.get(e.source)
            if src is not None and e.source_port in src and e.target_port not in out:
                out[e.target_port] = src[e.source_port]
        return out

    def execute(self) -> WorkflowRun:
        self.run.status = "running"
        try:
            for nid in topo_order(self.wf):
                state = self.run.node_states[nid]
                if state.status in ("ok", "skipped", "error", "blocked"):
                    continue
                node = self.nodes[nid]
                if node.type == "Trigger":
                    value: Any = self.run.input
                else:
                    ins = self._inputs_for(nid)
                    if not ins:
                        state.status = "skipped"
                        continue
                    value = ins.get("in", next(iter(ins.values())))
                if self.cancel.is_set():
                    raise _StopRun("cancelled", "Запуск отменён пользователем")
                if self.active_s() > self.wf.limits.timeout_s:
                    raise _StopRun("error", f"Превышен лимит времени {self.wf.limits.timeout_s} с")
                if self.run.steps >= self.wf.limits.max_steps:
                    raise _StopRun("error", f"Превышен лимит шагов ({self.wf.limits.max_steps})")
                self.run.steps += 1
                self._run_node(node, value, state)
            self._finish_ok()
        except _WaitApproval:
            self.run.status = "awaiting_approval"
        except _StopRun as stop:
            self.run.status = stop.status  # type: ignore[assignment]
            if stop.status == "blocked":
                self.run.blocked_reason = stop.message
            elif stop.status == "error":
                self.run.error = stop.message
            self.log(stop.message, level="warning" if stop.status == "cancelled" else "error")
            self.run.finished_at = store.now_iso()
        self.persist()
        return self.run

    def _finish_ok(self) -> None:
        outputs = self.ctx.get("outputs", {})
        if outputs:
            self.run.output = next(iter(outputs.values())) if len(outputs) == 1 else outputs
            self.run.status = "ok"
            self.log("Запуск завершён")
        elif self.ctx.get("rejected"):
            self.run.status = "cancelled"
            self.log("Запуск отклонён на шаге подтверждения", level="warning")
        else:
            self.run.status = "ok"
            self.log("Запуск завершён: ни один узел Output не выполнен", level="warning")
        self.run.finished_at = store.now_iso()

    def _run_node(self, node: WorkflowNode, value: Any, state: NodeState) -> None:
        state.status = "running"
        state.started_ms = self.t_ms()
        self.log(f"Старт узла {node.title or node.id} ({node.type})", node.id)
        self.persist()
        try:
            emitted = self._dispatch(node, value)
        except _WaitApproval:
            state.status = "waiting"
            self.run.awaiting_node = node.id
            msg = str(node.config.get("message") or "Требуется подтверждение")
            self.log(f"Ожидание подтверждения: {msg}", node.id)
            raise
        except NodeBlocked as exc:
            state.status = "blocked"
            state.error = str(exc)
            state.ended_ms = self.t_ms()
            raise _StopRun("blocked", f"Узел {node.id} заблокирован: {exc}") from exc
        except (NodeError, ToolError) as exc:
            state.status = "error"
            state.error = str(exc)
            state.ended_ms = self.t_ms()
            self.log(f"Ошибка: {exc}", node.id, "error")
            raise _StopRun("error", f"Ошибка в узле {node.id}: {exc}") from exc
        except _StopRun:
            state.status = "error"
            state.ended_ms = self.t_ms()
            raise
        except Exception as exc:  # noqa: BLE001 — непредвиденная ошибка узла не должна ронять backend
            state.status = "error"
            state.error = f"{type(exc).__name__}: {exc}"
            state.ended_ms = self.t_ms()
            self.log(f"Внутренняя ошибка: {state.error}", node.id, "error")
            raise _StopRun("error", f"Ошибка в узле {node.id}: {state.error}") from exc
        if self.active_s() > self.wf.limits.timeout_s:
            state.status = "error"
            state.error = "превышен лимит времени"
            state.ended_ms = self.t_ms()
            raise _StopRun("error", f"Превышен лимит времени {self.wf.limits.timeout_s} с (узел {node.id})")
        if self.cancel.is_set():
            state.status = "error"
            state.error = "отменено"
            state.ended_ms = self.t_ms()
            raise _StopRun("cancelled", "Запуск отменён пользователем")
        self.emitted[node.id] = emitted
        state.status = "ok"
        state.ended_ms = self.t_ms()
        state.output = _preview(emitted.get("out", next(iter(emitted.values()), None)) if emitted else None)
        self.log(f"Готово за {round(state.ended_ms - state.started_ms, 1)} мс", node.id)

    # ----------------------------------------------------------- handlers
    def _dispatch(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        handler: Callable[[WorkflowNode, Any], dict[str, Any]] = getattr(
            self, "_n_" + node.type.lower().replace(" ", "_"))
        return handler(node, value)

    def _n_trigger(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        return {"out": value}

    def _n_input(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        cfg = node.config
        if value is None or value == "":
            if "default" in cfg:
                value = cfg["default"]
            elif cfg.get("required", True):
                raise NodeError(f"Не передан обязательный вход «{cfg.get('name')}»")
        kind = cfg.get("type", "any")
        if kind == "text" and value is not None:
            value = stringify(value)
        elif kind == "json" and isinstance(value, str):
            try:
                value = json.loads(value)
            except json.JSONDecodeError as exc:
                raise NodeError(f"Вход «{cfg.get('name')}» не является JSON: {exc.msg}") from exc
        self.variables[str(cfg["name"])] = value
        return {"out": value}

    def _n_prompt(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        return {"out": render_template(str(node.config["template"]), value, self.variables)}

    def _n_llm(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        if not self.wf.permissions.allow_llm:
            raise NodeBlocked("LLM не разрешён в permissions.allow_llm")
        if self.run.llm_calls >= self.wf.limits.max_llm_calls:
            raise _StopRun("error", f"Превышен лимит вызовов LLM ({self.wf.limits.max_llm_calls})")
        try:
            from ..ai import gateway
        except ImportError as exc:
            raise NodeBlocked("AI Gateway недоступен в этой сборке") from exc
        try:
            available = gateway.ai_available("agents_llm")
        except Exception as exc:  # noqa: BLE001
            raise NodeBlocked(f"AI недоступен: {exc}") from exc
        if not available:
            raise NodeBlocked("AI не подключён или отключён для функции agents_llm — ответ не сгенерирован")
        cfg = node.config
        messages: list[dict[str, Any]] = []
        if cfg.get("system"):
            messages.append({"role": "system", "content": str(cfg["system"])})
        messages.append({"role": "user", "content": stringify(value)})
        self.run.llm_calls += 1
        try:
            result = _run_coro(gateway.generate(messages, feature="agents_llm", profile_id=cfg.get("profile_id"),
                                                model=cfg.get("model"), project_id=self.pid or None,
                                                max_tokens=cfg.get("max_tokens")))
        except Exception as exc:  # noqa: BLE001
            if type(exc).__name__ == "AiUnavailable":
                status = getattr(exc, "conn_status", "") or getattr(exc, "status", "")
                raise NodeBlocked(f"AI недоступен ({status}): {getattr(exc, 'message', exc)}") from exc
            raise NodeError(f"Ошибка AI: {exc}") from exc
        text = getattr(result, "text", None)
        if text is None and isinstance(result, dict):
            text = result.get("text")
        return {"out": str(text or "")}

    def _n_tool(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        name = str(node.config.get("tool"))
        if name not in self.wf.permissions.tools:
            raise NodeError(f"Инструмент «{name}» не разрешён")
        fn = TOOLS.get(name)
        if fn is None:
            raise NodeError(f"Инструмент «{name}» не входит в белый список")
        try:
            return {"out": fn(value, dict(node.config.get("args") or {}))}
        except ToolBlocked as exc:
            raise NodeBlocked(str(exc)) from exc

    def _n_memory(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        cfg = node.config
        key, op, scope = str(cfg["key"]), cfg.get("op", "set"), cfg.get("scope", "run")
        run_mem: dict[str, Any] = self.ctx.setdefault("run_memory", {})
        if scope == "workflow":
            found, current = store.memory_get(self.pid, self.wf.id, key)
        else:
            found, current = key in run_mem, run_mem.get(key)
        if op == "get":
            result = current if found else cfg.get("default")
            self.variables[key] = result
            return {"out": result}
        if op == "append":
            lst = list(current) if found and isinstance(current, list) else ([] if not found else [current])
            lst.append(value)
            new = lst[-100:]
        else:
            new = value
        if scope == "workflow":
            try:
                store.memory_set(self.pid, self.wf.id, key, new)
            except ValueError as exc:
                raise NodeError(str(exc)) from exc
        else:
            run_mem[key] = new
        self.variables[key] = new
        return {"out": value}

    def _n_condition(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        cfg = node.config
        target = extract_path(value, str(cfg["path"])) if cfg.get("path") else value
        op, ref = cfg["op"], cfg.get("value")
        try:
            if op == "equals":
                ok = target == ref
            elif op == "not_equals":
                ok = target != ref
            elif op == "contains":
                ok = ref in target if isinstance(target, str | list | dict) else False
            elif op in ("gt", "lt", "gte", "lte"):
                a, b = float(target), float(ref)  # type: ignore[arg-type]
                ok = {"gt": a > b, "lt": a < b, "gte": a >= b, "lte": a <= b}[op]
            elif op == "truthy":
                ok = bool(target)
            elif op == "is_empty":
                ok = target is None or (isinstance(target, str | list | dict) and len(target) == 0)
            elif op == "matches":
                ok = re.search(str(ref), stringify(target)[:50_000]) is not None
            else:
                raise NodeError(f"Неизвестная операция условия {op}")
        except (TypeError, ValueError, re.error) as exc:
            raise NodeError(f"Условие {op} не применимо: {exc}") from exc
        self.log(f"Условие → {'true' if ok else 'false'}", node.id)
        return {"true" if ok else "false": value}

    def _n_router(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        cfg = node.config
        key = extract_path(value, str(cfg["path"])) if cfg.get("path") else value
        routes = [str(r) for r in cfg.get("routes") or []]
        port = str(key) if isinstance(key, str | int | bool) and str(key) in routes else "default"
        self.log(f"Маршрут → {port}", node.id)
        return {port: value}

    def _n_transform(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        cur = value
        for step in node.config.get("ops") or []:
            op, arg = step.get("op"), step.get("arg")
            if op in ("upper", "lower", "trim"):
                if not isinstance(cur, str):
                    raise NodeError(f"Transform {op}: ожидается текст")
                cur = cur.upper() if op == "upper" else cur.lower() if op == "lower" else cur.strip()
            elif op == "json_parse":
                if not isinstance(cur, str):
                    raise NodeError("Transform json_parse: ожидается текст")
                try:
                    cur = json.loads(cur)
                except json.JSONDecodeError as exc:
                    raise NodeError(f"Transform json_parse: {exc.msg}") from exc
            elif op == "json_stringify":
                cur = json.dumps(cur, ensure_ascii=False, default=str)
            elif op == "template":
                cur = render_template(str(arg or ""), cur, self.variables, input_name="value")
            elif op == "split":
                if not isinstance(cur, str):
                    raise NodeError("Transform split: ожидается текст")
                cur = cur.split(arg) if arg else cur.split()
            elif op == "join":
                if not isinstance(cur, list):
                    raise NodeError("Transform join: ожидается список")
                cur = (" " if arg is None else str(arg)).join(stringify(x) for x in cur)
            elif op == "length":
                if not isinstance(cur, str | list | dict):
                    raise NodeError("Transform length: ожидается текст, список или объект")
                cur = len(cur)
            else:
                raise NodeError(f"Неизвестная операция Transform: {op}")
        return {"out": cur}

    def _n_structured_output(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        data = value
        if isinstance(value, str):
            text = value.strip()
            fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
            if fence:
                text = fence.group(1).strip()
            try:
                data = json.loads(text)
            except json.JSONDecodeError as exc:
                raise NodeError(f"Ответ не является JSON: {exc.msg} (строка {exc.lineno})") from exc
        schema = node.config.get("schema") or {}
        problems = schema_problems(data, schema)
        if problems:
            raise NodeError("Не соответствует схеме: " + "; ".join(problems))
        return {"out": data}

    def _n_api_request(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        import httpx

        cfg = node.config
        url = render_template(str(cfg["url"]), value, self.variables)
        err = check_api_url(url, self.wf)
        if err:
            raise NodeError(f"Запрос запрещён: {err}")
        # Сетевая политика AI Gateway: DNS-разрешение и проверка каждого IP (частные сети, link-local,
        # метаданные облака запрещены; loopback — только при allow_http_localhost).
        from ..ai import netpolicy

        host = (urlsplit(url).hostname or "").lower()
        kind = "local" if netpolicy.is_loopback_host(host) and self.wf.permissions.allow_http_localhost \
            else "external"
        try:
            _run_coro(netpolicy.check_url(url.split("?", 1)[0].split("#", 1)[0], kind))
        except netpolicy.NetPolicyError as exc:
            raise NodeError(f"Запрос запрещён сетевой политикой: {exc}") from exc
        method = str(cfg.get("method", "GET")).upper()
        timeout = min(float(cfg.get("timeout_s", 10)), max(0.1, self.remaining_s()))
        headers = {str(k): str(v) for k, v in (cfg.get("headers") or {}).items()
                   if str(k).lower() not in ("host", "content-length")}
        kwargs: dict[str, Any] = {"headers": headers}
        if method != "GET" and cfg.get("send_input", True):
            kwargs["json"] = value
        try:
            transport = _http_transport or _default_http_transport(kind)
            with httpx.Client(follow_redirects=False, timeout=timeout, transport=transport) as client:
                with client.stream(method, url, **kwargs) as resp:
                    chunks: list[bytes] = []
                    size = 0
                    for chunk in resp.iter_bytes():
                        size += len(chunk)
                        if size > MAX_RESPONSE_BYTES:
                            raise NodeError("Ответ больше 256 КБ")
                        chunks.append(chunk)
                    status = resp.status_code
                    ctype = resp.headers.get("content-type", "")
        except httpx.TimeoutException as exc:
            raise NodeError(f"Таймаут запроса ({timeout:.1f} с)") from exc
        except httpx.HTTPError as exc:
            raise NodeError(f"Сетевая ошибка: {type(exc).__name__}") from exc
        if 300 <= status < 400:
            raise NodeError(f"HTTP {status}: перенаправления запрещены")
        body_bytes = b"".join(chunks)
        body: Any = body_bytes.decode("utf-8", errors="replace")
        if "json" in ctype:
            try:
                body = json.loads(body)
            except json.JSONDecodeError:
                pass
        if status >= 400:
            raise NodeError(f"HTTP {status}")
        return {"out": {"status": status, "content_type": ctype, "body": body}}

    def _n_restricted_code(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        if not self.wf.permissions.allow_restricted_code:
            raise NodeError("Restricted Code не разрешён")
        try:
            from ..core.sandbox import Limits as SandboxLimits
            from ..core.sandbox import run_isolated
        except ImportError as exc:
            raise NodeBlocked("Песочница исполнения (core.sandbox) недоступна") from exc
        payload = json.dumps(value, ensure_ascii=False, default=str)
        literal = repr(json.loads(payload))
        code = f"INPUT = {literal}\n" + str(node.config["code"])
        timeout = min(float(node.config.get("timeout_s", 5)), max(0.1, self.remaining_s()))
        from ..accounts.quotas import QuotaExceeded, RateLimited, run_slot

        try:
            # Квоты запусков облачного режима действуют и для кода из workflow (SEC-06)
            with run_slot():
                result = run_isolated({"main.py": code}, "main.py", stdin=[payload],
                                      limits=SandboxLimits(timeout_s=timeout), cancel=self.cancel)
        except (RateLimited, QuotaExceeded) as exc:
            raise NodeError(f"Квота запусков кода: {exc.message}") from exc
        data = result.model_dump(mode="json") if hasattr(result, "model_dump") else dict(result)
        status = data.get("status")
        if status != "ok":
            if status == "cancelled":
                raise _StopRun("cancelled", "Запуск отменён пользователем")
            err = data.get("error") or {}
            detail = err.get("message") if isinstance(err, dict) else None
            if status == "unsupported" and data.get("unsupported"):
                detail = "; ".join(str(u.get("message")) for u in data["unsupported"][:3])
            etype = err.get("type") if isinstance(err, dict) else None
            raise NodeError(f"Код завершился со статусом {status}" + (f" ({etype})" if etype else "")
                            + (f": {detail}" if detail else ""))
        lines = [ln for ln in (data.get("stdout") or "").splitlines() if ln.strip()]
        if not lines:
            return {"out": None}
        last = lines[-1].strip()
        try:
            return {"out": json.loads(last)}
        except json.JSONDecodeError:
            import ast as _ast
            try:
                return {"out": _ast.literal_eval(last)}
            except (ValueError, SyntaxError):
                return {"out": last}

    def _n_human_approval(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        decision = self.ctx.setdefault("approvals", {}).get(node.id)
        if decision is None:
            self.ctx.setdefault("pending_values", {})[node.id] = value
            raise _WaitApproval()
        if decision["approved"]:
            return {"approved": value}
        self.ctx["rejected"] = True
        return {"rejected": value}

    def _n_output(self, node: WorkflowNode, value: Any) -> dict[str, Any]:
        name = str(node.config.get("name") or node.id)
        self.ctx.setdefault("outputs", {})[name] = value
        return {"out": value}


_PY_TYPES: dict[str, Any] = {"string": str, "number": (int, float), "integer": int, "boolean": bool,
                             "array": list, "object": dict, "null": type(None)}


def schema_problems(data: Any, schema: dict[str, Any]) -> list[str]:
    """Упрощённая проверка JSON по схеме: type, required, properties.*.type, enum."""
    problems: list[str] = []
    stype = schema.get("type", "object" if ("properties" in schema or "required" in schema) else None)
    if stype and stype in _PY_TYPES:
        py = _PY_TYPES[stype]
        if not isinstance(data, py) or (stype in ("number", "integer") and isinstance(data, bool)):
            return [f"ожидается {stype}"]
    if isinstance(data, dict):
        for key in schema.get("required", []):
            if key not in data:
                problems.append(f"нет обязательного поля «{key}»")
        for key, prop in (schema.get("properties") or {}).items():
            if key in data and isinstance(prop, dict):
                for p in schema_problems(data[key], prop):
                    problems.append(f"{key}: {p}")
    if "enum" in schema and data not in schema["enum"]:
        problems.append("значение не из списка enum")
    return problems


# ------------------------------------------------------------------ public

def _new_run(pid: str, wf: Workflow, input_value: Any) -> tuple[WorkflowRun, dict[str, Any]]:
    run = WorkflowRun(workflow_id=wf.id, project_id=pid, input=input_value, started_at=store.now_iso(),
                      node_states={n.id: NodeState() for n in wf.nodes})
    ctx: dict[str, Any] = {"started_epoch": time.time(), "active_ms": 0.0, "emitted": {}, "vars": {},
                           "run_memory": {}, "outputs": {}, "approvals": {}, "workflow": wf.model_dump(mode="json")}
    return run, ctx


def _execute(wf: Workflow, run: WorkflowRun, ctx: dict[str, Any]) -> WorkflowRun:
    with _registry_lock:
        cancel = _cancel_events.setdefault(run.id, threading.Event())
    try:
        return _Executor(wf, run, ctx, cancel).execute()
    finally:
        with _registry_lock:
            if run.status != "running":
                _cancel_events.pop(run.id, None)
                _threads.pop(run.id, None)


def start_run(pid: str, wf: Workflow, input_value: Any, *, wait: bool = True) -> WorkflowRun:
    """Создать и исполнить запуск. wait=False — исполнение в фоновом потоке."""
    issues = validate_workflow(wf)
    if has_errors(issues):
        raise ValidationFailed("Workflow содержит ошибки и не может быть запущен", code="workflow_invalid",
                               details={"issues": [i.model_dump() for i in issues]})
    run, ctx = _new_run(pid, wf, input_value)
    run.log.append(LogEntry(t_ms=0.0, message=f"Запуск workflow «{wf.name}» (v{wf.version})"))
    store.save_run(run, ctx)
    if wait:
        return _execute(wf, run, ctx)
    with _registry_lock:
        _cancel_events[run.id] = threading.Event()
        t = threading.Thread(target=spawn_context(_execute), args=(wf, run.model_copy(deep=True), ctx),
                             daemon=True,
                             name=f"workflow-{run.id}")
        _threads[run.id] = t
    t.start()
    return run


def wait_run(rid: str, timeout: float = 30.0) -> WorkflowRun:
    t = _threads.get(rid)
    if t is not None:
        t.join(timeout)
    return store.get_run(rid)[0]


def cancel_run(rid: str) -> WorkflowRun:
    run, ctx = store.get_run(rid)
    with _registry_lock:
        ev = _cancel_events.get(rid)
        thread = _threads.get(rid)
    if run.status == "running" and ev is not None:
        ev.set()
        if thread is not None:
            thread.join(10)
        return store.get_run(rid)[0]
    if run.status in ("running", "awaiting_approval"):
        # запуск ждёт подтверждения (или процесс был перезапущен) — отменяем напрямую
        for st in run.node_states.values():
            if st.status in ("waiting", "running"):
                st.status = "skipped"
        run.status = "cancelled"
        run.awaiting_node = None
        run.finished_at = store.now_iso()
        started = float((ctx or {}).get("started_epoch", time.time()))
        run.log.append(LogEntry(t_ms=round((time.time() - started) * 1000, 2), level="warning",
                                message="Запуск отменён пользователем"))
        store.save_run(run, ctx)
    return run


def approve_run(rid: str, approved: bool, comment: str | None = None) -> WorkflowRun:
    run, ctx = store.get_run(rid)
    if run.status != "awaiting_approval" or not run.awaiting_node or ctx is None:
        raise Conflict("Запуск не ожидает подтверждения", code="not_awaiting_approval",
                       details={"status": run.status})
    wf = Workflow.model_validate(ctx["workflow"])
    nid = run.awaiting_node
    ctx.setdefault("approvals", {})[nid] = {"approved": approved, "comment": comment}
    run.node_states[nid].status = "pending"
    run.awaiting_node = None
    started = float(ctx.get("started_epoch", time.time()))
    run.log.append(LogEntry(t_ms=round((time.time() - started) * 1000, 2), node_id=nid,
                            message=("Подтверждено" if approved else "Отклонено")
                            + (f": {comment}" if comment else "")))
    # Узел выполнится заново, получив решение; шаг уже был засчитан
    run.steps = max(0, run.steps - 1)
    return _execute(wf, run, ctx)

