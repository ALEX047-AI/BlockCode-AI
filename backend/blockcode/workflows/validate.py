"""Статическая валидация графа workflow.

Проверки: дубликаты id, неизвестный тип узла, обязательные параметры и их типы, висячие рёбра,
неизвестные порты, совместимость типов портов, ровно один Trigger, наличие Output, недостижимые
узлы, циклы (запрещены), разрешения для LLM / Tool / API Request / Restricted Code.
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit

from .model import ValidationIssue, Workflow, WorkflowNode
from .nodes import NODE_TYPES, TRANSFORM_OPS, input_ports, output_ports, ports_compatible

_JSON_TYPES = {"string": str, "integer": int, "number": (int, float), "boolean": bool, "array": list,
               "object": dict}
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
_TEMPLATE_RE = re.compile(r"\{\{\s*[A-Za-z_][A-Za-z0-9_.]*\s*\}\}")


def _is_empty(v: Any) -> bool:
    return v is None or (isinstance(v, str | list | dict) and len(v) == 0)


def _check_value(prop: dict[str, Any], value: Any) -> str | None:
    t = prop.get("type")
    if t in _JSON_TYPES:
        py = _JSON_TYPES[t]
        if t in ("integer", "number") and isinstance(value, bool):
            return f"ожидается {t}"
        if not isinstance(value, py):  # type: ignore[arg-type]
            return f"ожидается {t}"
    if "enum" in prop and value not in prop["enum"]:
        return "допустимые значения: " + ", ".join(map(str, prop["enum"]))
    if isinstance(value, str) and "pattern" in prop and not re.fullmatch(prop["pattern"], value):
        return "значение не соответствует формату"
    if isinstance(value, str) and "maxLength" in prop and len(value) > prop["maxLength"]:
        return f"длина больше {prop['maxLength']}"
    if isinstance(value, list) and "minItems" in prop and len(value) < prop["minItems"]:
        return f"нужно не меньше {prop['minItems']} элементов"
    if isinstance(value, int | float) and not isinstance(value, bool):
        if "minimum" in prop and value < prop["minimum"]:
            return f"минимум {prop['minimum']}"
        if "maximum" in prop and value > prop["maximum"]:
            return f"максимум {prop['maximum']}"
    return None


def check_api_url(url: str, wf: Workflow) -> str | None:
    """Проверка URL узла API Request по разрешениям. Возвращает текст ошибки или None."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return "некорректный URL"
    host = (parts.hostname or "").lower()
    if not host:
        return "в URL нет хоста"
    if parts.username or parts.password:
        return "учётные данные в URL запрещены"
    if parts.scheme == "http":
        if host not in _LOCAL_HOSTS or not wf.permissions.allow_http_localhost:
            return "разрешён только https (http — только для localhost при allow_http_localhost)"
    elif parts.scheme != "https":
        return f"схема {parts.scheme or '(нет)'} запрещена: только https"
    allowed = {h.lower().strip() for h in wf.permissions.api_hosts}
    if host not in allowed:
        return f"хост {host} не входит в permissions.api_hosts"
    return None


def _node_config_issues(node: WorkflowNode, wf: Workflow) -> list[ValidationIssue]:
    nt = NODE_TYPES[node.type]
    issues: list[ValidationIssue] = []
    schema = nt.config_schema
    props: dict[str, Any] = schema.get("properties", {})
    for key in schema.get("required", []):
        if _is_empty(node.config.get(key)):
            issues.append(ValidationIssue(code="missing_config", node_id=node.id,
                                          message=f"Узел «{node.title or node.id}»: не задан обязательный "
                                                  f"параметр «{key}»"))
    for key, value in node.config.items():
        prop = props.get(key)
        if prop is None or value is None:
            continue
        err = _check_value(prop, value)
        if err:
            issues.append(ValidationIssue(code="invalid_config", node_id=node.id,
                                          message=f"Узел «{node.title or node.id}»: параметр «{key}» — {err}"))
    cfg = node.config
    if node.type == "Transform":
        for i, op in enumerate(cfg.get("ops") or []):
            if not isinstance(op, dict) or op.get("op") not in TRANSFORM_OPS:
                issues.append(ValidationIssue(code="invalid_config", node_id=node.id,
                                              message=f"Transform: операция #{i + 1} не поддерживается"))
    elif node.type == "Router":
        routes = cfg.get("routes") or []
        if any(not isinstance(r, str) or not r for r in routes) or len(set(map(str, routes))) != len(routes):
            issues.append(ValidationIssue(code="invalid_config", node_id=node.id,
                                          message="Router: ключи маршрутов должны быть непустыми и уникальными"))
        if "default" in routes:
            issues.append(ValidationIssue(code="invalid_config", node_id=node.id,
                                          message="Router: ключ «default» зарезервирован"))
    elif node.type == "Structured Output":
        sch = cfg.get("schema")
        if isinstance(sch, dict):
            if not isinstance(sch.get("required", []), list) or not isinstance(sch.get("properties", {}), dict):
                issues.append(ValidationIssue(code="invalid_config", node_id=node.id,
                                              message="Structured Output: schema.required — список, "
                                                      "schema.properties — объект"))
    # разрешения
    perms = wf.permissions
    if node.type == "LLM" and not perms.allow_llm:
        issues.append(ValidationIssue(code="permission_denied", node_id=node.id,
                                      message="LLM-узел требует разрешения permissions.allow_llm"))
    if node.type == "Tool" and cfg.get("tool") and cfg.get("tool") not in perms.tools:
        issues.append(ValidationIssue(code="permission_denied", node_id=node.id,
                                      message=f"Инструмент «{cfg.get('tool')}» не разрешён в permissions.tools"))
    if node.type == "Restricted Code" and not perms.allow_restricted_code:
        issues.append(ValidationIssue(code="permission_denied", node_id=node.id,
                                      message="Restricted Code требует permissions.allow_restricted_code"))
    if node.type == "API Request" and isinstance(cfg.get("url"), str) and cfg["url"]:
        url = cfg["url"]
        if _TEMPLATE_RE.search(urlsplit(url).netloc if "://" in url else url):
            issues.append(ValidationIssue(level="warning", code="dynamic_host", node_id=node.id,
                                          message="Хост URL задан шаблоном — проверка выполнится при запуске"))
        else:
            err = check_api_url(url, wf)
            if err:
                issues.append(ValidationIssue(code="permission_denied", node_id=node.id,
                                              message=f"API Request: {err}"))
    return issues


def find_cycles(node_ids: list[str], adj: dict[str, list[str]]) -> list[list[str]]:
    """Сильно связные компоненты размера > 1 и петли (алгоритм Тарьяна, итеративно)."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    result: list[list[str]] = []
    counter = 0
    for root in node_ids:
        if root in index:
            continue
        work: list[tuple[str, int]] = [(root, 0)]
        while work:
            v, i = work.pop()
            if i == 0:
                index[v] = low[v] = counter
                counter += 1
                stack.append(v)
                on_stack.add(v)
            succ = adj.get(v, [])
            if i < len(succ):
                work.append((v, i + 1))
                w = succ[i]
                if w not in index:
                    work.append((w, 0))
                elif w in on_stack:
                    low[v] = min(low[v], index[w])
                continue
            if low[v] == index[v]:
                comp: list[str] = []
                while True:
                    w = stack.pop()
                    on_stack.discard(w)
                    comp.append(w)
                    if w == v:
                        break
                if len(comp) > 1 or v in adj.get(v, []):
                    result.append(sorted(comp))
            if work:
                parent = work[-1][0]
                low[parent] = min(low[parent], low[v])
    return result


def validate_workflow(wf: Workflow) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    nodes: dict[str, WorkflowNode] = {}
    for n in wf.nodes:
        if n.id in nodes:
            issues.append(ValidationIssue(code="duplicate_id", node_id=n.id, message=f"Повторяющийся id узла {n.id}"))
            continue
        nodes[n.id] = n
    known = {nid: n for nid, n in nodes.items() if n.type in NODE_TYPES}
    for n in nodes.values():
        if n.type not in NODE_TYPES:
            issues.append(ValidationIssue(code="unknown_type", node_id=n.id,
                                          message=f"Неизвестный тип узла «{n.type}»"))
        else:
            issues.extend(_node_config_issues(n, wf))

    adj: dict[str, list[str]] = {nid: [] for nid in nodes}
    edge_ids: set[str] = set()
    for e in wf.edges:
        if e.id in edge_ids:
            issues.append(ValidationIssue(code="duplicate_id", edge_id=e.id, message=f"Повторяющийся id ребра {e.id}"))
        edge_ids.add(e.id)
        missing = [x for x in (e.source, e.target) if x not in nodes]
        if missing:
            issues.append(ValidationIssue(code="dangling_edge", edge_id=e.id,
                                          message=f"Ребро {e.id} ссылается на несуществующий узел: "
                                                  + ", ".join(missing)))
            continue
        adj[e.source].append(e.target)
        src, dst = known.get(e.source), known.get(e.target)
        if src is None or dst is None:
            continue
        outs, ins = output_ports(src), input_ports(dst)
        if e.source_port not in outs:
            issues.append(ValidationIssue(code="unknown_port", edge_id=e.id, node_id=src.id,
                                          message=f"У узла {src.id} нет выходного порта «{e.source_port}»"))
            continue
        if e.target_port not in ins:
            issues.append(ValidationIssue(code="unknown_port", edge_id=e.id, node_id=dst.id,
                                          message=f"У узла {dst.id} нет входного порта «{e.target_port}»"))
            continue
        if not ports_compatible(outs[e.source_port], ins[e.target_port]):
            issues.append(ValidationIssue(code="port_type_mismatch", edge_id=e.id,
                                          message=f"Несовместимые типы портов: {src.id}.{e.source_port} "
                                                  f"({outs[e.source_port]}) → {dst.id}.{e.target_port} "
                                                  f"({ins[e.target_port]})"))

    triggers = [n for n in nodes.values() if n.type == "Trigger"]
    if len(triggers) != 1:
        issues.append(ValidationIssue(code="trigger_count",
                                      message=f"Нужен ровно один узел Trigger (найдено: {len(triggers)})"))
    if not any(n.type == "Output" for n in nodes.values()):
        issues.append(ValidationIssue(code="no_output", message="В workflow нет узла Output"))

    for cyc in find_cycles(list(nodes), adj):
        issues.append(ValidationIssue(code="cycle", node_id=cyc[0],
                                      message="Цикл запрещён: " + " → ".join(cyc)))

    if len(triggers) == 1:
        for e in wf.edges:
            if e.target == triggers[0].id:
                issues.append(ValidationIssue(code="trigger_has_input", edge_id=e.id,
                                              message="У узла Trigger не может быть входящих рёбер"))
        seen = {triggers[0].id}
        queue = [triggers[0].id]
        while queue:
            cur = queue.pop()
            for nxt in adj.get(cur, []):
                if nxt not in seen:
                    seen.add(nxt)
                    queue.append(nxt)
        for nid in nodes:
            if nid not in seen:
                issues.append(ValidationIssue(code="unreachable", node_id=nid,
                                              message=f"Узел {nid} недостижим от Trigger"))
    return issues


def has_errors(issues: list[ValidationIssue]) -> bool:
    return any(i.level == "error" for i in issues)
