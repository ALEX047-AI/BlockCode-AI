"""Шаблон модели calc_web (DEMO_DATA.app): калькулятор с историей вычислений."""

from __future__ import annotations

from typing import Any

from .model import AppModel


def _ui(nid: str, type_: str, props: dict[str, Any] | None = None, children: list[Any] | None = None,
        **extra: Any) -> dict[str, Any]:
    return {"id": nid, "type": type_, "props": props or {}, "children": children or [], **extra}


def _key(label: str) -> dict[str, Any]:
    nid = "Key_" + {"+": "plus", "-": "minus", "*": "mul", "/": "div", "(": "lp", ")": "rp", ".": "dot"}.get(
        label, label)
    return _ui(nid, "Button", {"text": label, "variant": "secondary"},
               events={"on_click": {"action": "set_text", "target": "ExpressionInput", "value": label,
                                    "append": True}})


def demo_app_model() -> AppModel:
    keypad_rows = ["789/", "456*", "123-", "0.()+"]
    return AppModel.model_validate({
        "version": 1,
        "name": "calc_web",
        "ui": {"pages": [{
            "id": "calc", "name": "Калькулятор", "route": "/",
            "root": _ui("CalcScreen", "Container", {}, [
                _ui("Header", "Heading", {"text": "Калькулятор", "level": 1}),
                _ui("CalcCard", "Card", {"title": "Выражение"}, [
                    _ui("ExpressionInput", "Input", {"name": "expression", "placeholder": "2 * (3 + 4)",
                                                     "label": "Выражение"}),
                    _ui("ErrorAlert", "Text", {"role": "error"}),
                    _ui("Keypad", "Container", {"direction": "row"}, [_key(ch) for row in keypad_rows for ch in row],
                        style={"gap": "6px"}, responsive={"mobile": {"gap": "4px"}}),
                    _ui("Actions", "Container", {"direction": "row"}, [
                        _ui("EvaluateButton", "Button", {"text": "Вычислить"},
                            events={"on_click": {"action": "call_api", "route_id": "evaluate",
                                                 "target": "ResultText", "format": "{expression} = {result}"}}),
                        _ui("ClearButton", "Button", {"text": "Очистить", "variant": "secondary"},
                            events={"on_click": {"action": "set_text", "target": "ExpressionInput", "value": ""}}),
                    ]),
                    _ui("ResultText", "Text", {"text": ""}, style={"font_size": "1.4rem", "font_weight": "600"}),
                ]),
                _ui("HistoryCard", "Card", {"title": "История"}, [
                    _ui("RefreshHistory", "Button", {"text": "Обновить историю", "variant": "secondary"},
                        events={"on_click": {"action": "call_api", "route_id": "history_list",
                                             "target": "HistoryList"}}),
                    _ui("HistoryList", "Table", {"columns": [
                        {"field": "expression", "label": "Выражение"}, {"field": "result", "label": "Результат"},
                        {"field": "error", "label": "Ошибка"}, {"field": "created_at", "label": "Время"}]}),
                ]),
            ], style={"max_width": "720px"}),
        }]},
        "backend": {"services": [
            {"id": "calc_service", "name": "CalcService", "functions": [{
                "id": "evaluate", "name": "evaluate", "returns": "History",
                "description": "Проверяет выражение, вычисляет его и сохраняет результат или ошибку в историю.",
                "params": [{"name": "expression", "type": "text"}],
                "logic": {"steps": [
                    {"op": "validate_non_empty", "param": "expression", "message": "Введите выражение"},
                    {"op": "validate_max_length", "param": "expression", "max": 200},
                    {"op": "arith_eval", "param": "expression", "into": "result", "error_into": "error"},
                    {"op": "insert", "entity": "history", "into": "record",
                     "values": {"expression": "$expression", "result": "$result", "error": "$error"}},
                    {"op": "return", "value": "$record"},
                ]},
            }]},
            {"id": "system", "name": "SystemService", "functions": [{
                "id": "health", "name": "health", "description": "Состояние сервиса и базы данных.",
                "logic": {"steps": [{"op": "db_health", "into": "db_ok"},
                                    {"op": "return_expression",
                                     "expression": "{'status': 'ok' if db_ok else 'degraded', 'db': db_ok}"}]},
            }]},
        ]},
        "api": {"routes": [
            {"id": "evaluate", "method": "POST", "path": "/api/evaluate", "summary": "Вычислить выражение",
             "response_model": "History",
             "errors": [{"status": 422, "description": "Пустое или слишком длинное выражение"}],
             "handler": {"kind": "service", "service_id": "calc_service", "function_id": "evaluate"}},
            {"id": "history_list", "method": "GET", "path": "/api/history", "summary": "История вычислений",
             "params": [{"name": "session_id", "location": "query", "type": "uuid", "required": False}],
             "handler": {"kind": "crud", "entity": "history", "op": "list"}},
            {"id": "history_delete", "method": "DELETE", "path": "/api/history/{id}",
             "summary": "Удалить запись истории", "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Запись не найдена"}],
             "handler": {"kind": "crud", "entity": "history", "op": "delete"}},
            {"id": "health", "method": "GET", "path": "/api/health", "summary": "Проверка состояния",
             "handler": {"kind": "service", "service_id": "system", "function_id": "health"}},
        ]},
        "db": {"entities": [
            {"id": "sessions", "name": "Session", "table": "sessions", "fields": [
                {"name": "id", "type": "uuid", "primary_key": True},
                {"name": "client", "type": "text", "nullable": True},
                {"name": "created_at", "type": "datetime", "default": "now"}]},
            {"id": "history", "name": "History", "table": "history", "fields": [
                {"name": "id", "type": "uuid", "primary_key": True},
                {"name": "session_id", "type": "uuid", "nullable": True,
                 "foreign_key": {"entity": "sessions", "field": "id"}},
                {"name": "expression", "type": "text"},
                {"name": "result", "type": "float", "nullable": True},
                {"name": "error", "type": "text", "nullable": True},
                {"name": "created_at", "type": "datetime", "default": "now"}]},
        ]},
    })
