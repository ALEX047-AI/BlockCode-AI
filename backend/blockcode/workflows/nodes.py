"""Реестр 14 типов узлов Agent Studio: порты, схема конфигурации, требуемые разрешения."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from .model import WorkflowNode

TOOL_NAMES = ("python_analyze", "text_stats", "json_extract", "regex_find", "calc_evaluate")
TRANSFORM_OPS = ("upper", "lower", "trim", "json_parse", "json_stringify", "template", "split", "join", "length")
CONDITION_OPS = ("equals", "not_equals", "contains", "gt", "lt", "gte", "lte", "truthy", "is_empty", "matches")


class Port(BaseModel):
    name: str
    type: str  # text | json | bool | any


class NodeType(BaseModel):
    type: str
    title: str
    category: str
    description: str = ""
    inputs: list[Port] = Field(default_factory=list)
    outputs: list[Port] = Field(default_factory=list)
    config_schema: dict[str, Any] = Field(default_factory=dict)
    requires: list[str] = Field(default_factory=list)


def _schema(props: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required or [], "additionalProperties": True}


_STR = {"type": "string"}
_ANY_IN = [Port(name="in", type="any")]
_ANY_OUT = [Port(name="out", type="any")]

NODE_TYPES: dict[str, NodeType] = {t.type: t for t in [
    NodeType(type="Trigger", title="Триггер", category="flow",
             description="Точка входа: передаёт вход запуска дальше.",
             outputs=_ANY_OUT,
             config_schema=_schema({"kind": {"type": "string", "enum": ["manual"], "default": "manual"}})),
    NodeType(type="Input", title="Вход", category="data",
             description="Именованная переменная запуска с приведением типа.",
             inputs=_ANY_IN, outputs=_ANY_OUT,
             config_schema=_schema({"name": {"type": "string", "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,40}$"},
                                    "type": {"type": "string", "enum": ["text", "json", "any"], "default": "any"},
                                    "required": {"type": "boolean", "default": True},
                                    "default": {}}, ["name"])),
    NodeType(type="Prompt", title="Промпт", category="ai",
             description="Шаблон текста: {{input}} и {{имя_переменной}}.",
             inputs=_ANY_IN, outputs=[Port(name="out", type="text")],
             config_schema=_schema({"template": {"type": "string", "maxLength": 20000}}, ["template"])),
    NodeType(type="LLM", title="LLM", category="ai",
             description="Генерация через AI Gateway (feature agents_llm). Без AI — статус blocked.",
             inputs=[Port(name="in", type="text")], outputs=[Port(name="out", type="text")],
             config_schema=_schema({"system": _STR, "model": _STR, "profile_id": _STR,
                                    "max_tokens": {"type": "integer", "minimum": 1, "maximum": 32000}}),
             requires=["llm"]),
    NodeType(type="Tool", title="Инструмент", category="tools",
             description="Инструмент из белого списка; должен быть разрешён в permissions.tools.",
             inputs=_ANY_IN, outputs=_ANY_OUT,
             config_schema=_schema({"tool": {"type": "string", "enum": list(TOOL_NAMES)},
                                    "args": {"type": "object"}}, ["tool"]),
             requires=["tool"]),
    NodeType(type="Memory", title="Память", category="data",
             description="Key-value память: scope run (на запуск) или workflow (персистентно).",
             inputs=_ANY_IN, outputs=_ANY_OUT,
             config_schema=_schema({"op": {"type": "string", "enum": ["get", "set", "append"], "default": "set"},
                                    "key": {"type": "string", "pattern": r"^[A-Za-z0-9_.-]{1,64}$"},
                                    "scope": {"type": "string", "enum": ["run", "workflow"], "default": "run"},
                                    "default": {}}, ["key"])),
    NodeType(type="Condition", title="Условие", category="flow",
             description="Ветвление: значение уходит в порт true или false.",
             inputs=_ANY_IN, outputs=[Port(name="true", type="any"), Port(name="false", type="any")],
             config_schema=_schema({"op": {"type": "string", "enum": list(CONDITION_OPS)},
                                    "value": {}, "path": _STR}, ["op"])),
    NodeType(type="Router", title="Маршрутизатор", category="flow",
             description="Направляет значение в порт с именем ключа (или default).",
             inputs=_ANY_IN, outputs=[Port(name="default", type="any")],
             config_schema=_schema({"routes": {"type": "array", "items": _STR, "minItems": 1},
                                    "path": _STR}, ["routes"])),
    NodeType(type="Transform", title="Преобразование", category="data",
             description="Цепочка операций: " + ", ".join(TRANSFORM_OPS) + ".",
             inputs=_ANY_IN, outputs=_ANY_OUT,
             config_schema=_schema({"ops": {"type": "array", "items": {
                 "type": "object", "properties": {"op": {"type": "string", "enum": list(TRANSFORM_OPS)},
                                                  "arg": {}}, "required": ["op"]}}}, ["ops"])),
    NodeType(type="Structured Output", title="Структурированный вывод", category="data",
             description="Разбор JSON и проверка схемы (required, типы полей).",
             inputs=_ANY_IN, outputs=[Port(name="out", type="json")],
             config_schema=_schema({"schema": {"type": "object"}}, ["schema"])),
    NodeType(type="API Request", title="HTTP-запрос", category="tools",
             description="HTTPS-запрос только к хостам из permissions.api_hosts; ответ ≤ 256 КБ.",
             inputs=_ANY_IN, outputs=[Port(name="out", type="json")],
             config_schema=_schema({"method": {"type": "string", "enum": ["GET", "POST", "PUT", "PATCH", "DELETE"],
                                               "default": "GET"},
                                    "url": _STR, "headers": {"type": "object"},
                                    "send_input": {"type": "boolean", "default": True},
                                    "timeout_s": {"type": "number", "minimum": 0.1, "maximum": 30, "default": 10}},
                                   ["url"]),
             requires=["api"]),
    NodeType(type="Restricted Code", title="Ограниченный код", category="tools",
             description="Python в песочнице: вход в переменной INPUT, результат — последняя строка stdout.",
             inputs=_ANY_IN, outputs=_ANY_OUT,
             config_schema=_schema({"code": {"type": "string", "maxLength": 20000},
                                    "timeout_s": {"type": "number", "minimum": 0.1, "maximum": 30, "default": 5}},
                                   ["code"]),
             requires=["restricted_code"]),
    NodeType(type="Human Approval", title="Подтверждение человеком", category="flow",
             description="Пауза до решения пользователя: approved или rejected.",
             inputs=_ANY_IN, outputs=[Port(name="approved", type="any"), Port(name="rejected", type="any")],
             config_schema=_schema({"message": _STR})),
    NodeType(type="Output", title="Результат", category="flow",
             description="Результат запуска.",
             inputs=_ANY_IN,
             config_schema=_schema({"name": _STR})),
]}


def node_type(type_name: str) -> NodeType | None:
    return NODE_TYPES.get(type_name)


def output_ports(node: WorkflowNode) -> dict[str, str]:
    """Выходные порты узла с учётом динамических (Router: по одному на ключ)."""
    nt = NODE_TYPES.get(node.type)
    if nt is None:
        return {}
    ports = {p.name: p.type for p in nt.outputs}
    if node.type == "Router":
        for key in node.config.get("routes") or []:
            if isinstance(key, str):
                ports[key] = "any"
    return ports


def input_ports(node: WorkflowNode) -> dict[str, str]:
    nt = NODE_TYPES.get(node.type)
    return {p.name: p.type for p in nt.inputs} if nt else {}


def ports_compatible(src: str, dst: str) -> bool:
    """Совместимость типов: any совместим со всем, иначе типы должны совпадать."""
    return src == "any" or dst == "any" or src == dst


def list_node_types() -> list[dict[str, Any]]:
    return [t.model_dump() for t in NODE_TYPES.values()]
