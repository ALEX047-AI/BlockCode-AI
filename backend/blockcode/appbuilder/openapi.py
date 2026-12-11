"""OpenAPI 3.1 из AppModel (тот же набор путей и operationId, что и у сгенерированного main.py)."""

from __future__ import annotations

from typing import Any

from .gen_backend import (
    auto_fields,
    effective_routes,
    is_builtin_health,
    patched_entities,
    request_model_name,
    service_body_params,
)
from .model import AppModel, Entity, Route

JSON_TYPES: dict[str, dict[str, Any]] = {
    "uuid": {"type": "string", "format": "uuid"}, "int": {"type": "integer"}, "float": {"type": "number"},
    "text": {"type": "string"}, "bool": {"type": "boolean"}, "datetime": {"type": "string", "format": "date-time"},
    "json": {},
}


def _entity_schema(ent: Entity, *, create: bool) -> dict[str, Any]:
    props: dict[str, Any] = {}
    required: list[str] = []
    auto = set(auto_fields(ent)) if create else set()
    for f in ent.fields:
        if f.name in auto:
            continue
        sch = dict(JSON_TYPES.get(f.type, {}))
        if f.nullable:
            sch = {"anyOf": [sch, {"type": "null"}]}
        if f.default is not None and f.default != "now":
            sch["default"] = f.default
        props[f.name] = sch
        if not f.nullable and (f.default is None or f.default == "now") or f.primary_key:
            required.append(f.name)
    return {"type": "object", "title": ent.name + ("Create" if create else ""), "properties": props,
            "required": required}


def _update_schema(ent: Entity) -> dict[str, Any]:
    auto = set(auto_fields(ent))
    props = {f.name: {"anyOf": [dict(JSON_TYPES.get(f.type, {})), {"type": "null"}]}
             for f in ent.fields if f.name not in auto}
    return {"type": "object", "title": ent.name + "Update", "properties": props, "required": []}


def _ref(name: str) -> dict[str, Any]:
    return {"$ref": f"#/components/schemas/{name}"}


def _response_schema(route: Route, model: AppModel) -> dict[str, Any] | None:
    rm = route.response_model
    if rm:
        if rm.startswith("list[") and rm.endswith("]"):
            return {"type": "array", "items": _ref(rm[5:-1])}
        return _ref(rm)
    h = route.handler
    if h.kind == "crud":
        ent = model.entity(h.entity or "")
        if ent is None:
            return None
        if h.op == "list":
            return {"type": "array", "items": _ref(ent.name)}
        if h.op in ("get", "create", "update"):
            return _ref(ent.name)
    return None


def build_openapi(model: AppModel) -> dict[str, Any]:
    schemas: dict[str, Any] = {}
    for ent in model.db.entities:
        schemas[ent.name] = _entity_schema(ent, create=False)
        schemas[ent.name + "Create"] = _entity_schema(ent, create=True)
        if ent.id in patched_entities(model):
            schemas[ent.name + "Update"] = _update_schema(ent)
    paths: dict[str, Any] = {}
    for r in effective_routes(model):
        op: dict[str, Any] = {"operationId": r.id, "summary": r.summary or f"{r.method} {r.path}"}
        params = [{"name": p.name, "in": p.location, "required": True if p.location == "path" else p.required,
                   "schema": JSON_TYPES.get(p.type, {})} for p in r.params]
        h = r.handler
        if h.kind == "crud" and h.op == "list":
            names = {p.name for p in r.params}
            if "limit" not in names:
                params.append({"name": "limit", "in": "query", "required": False,
                               "schema": {"type": "integer", "minimum": 1, "maximum": 1000, "default": 100}})
            if "offset" not in names:
                params.append({"name": "offset", "in": "query", "required": False,
                               "schema": {"type": "integer", "minimum": 0, "default": 0}})
        if params:
            op["parameters"] = params
        body_ref: str | None = None
        if h.kind == "crud" and h.op in ("create", "update"):
            body_ent = model.entity(h.entity or "")
            suffix = "Update" if h.op == "update" and r.method == "PATCH" else "Create"
            body_ref = body_ent.name + suffix if body_ent else None
        elif h.kind == "service" and not is_builtin_health(r) and r.method != "GET":
            bparams = service_body_params(r, model)
            if bparams:
                body_ref = request_model_name(r)
                schemas[body_ref] = {"type": "object", "title": body_ref,
                                     "properties": {n: JSON_TYPES.get(t, {}) for n, t in bparams},
                                     "required": [n for n, _ in bparams]}
        if body_ref:
            op["requestBody"] = {"required": True, "content": {"application/json": {"schema": _ref(body_ref)}}}
        ok_status = "201" if h.kind == "crud" and h.op == "create" else "200"
        resp_schema = _response_schema(r, model) or {}
        responses: dict[str, Any] = {ok_status: {"description": "Успешный ответ",
                                                 "content": {"application/json": {"schema": resp_schema}}}}
        for e in r.errors:
            responses[str(e.status)] = {"description": e.description or f"Ошибка {e.status}"}
        if params or body_ref:
            responses.setdefault("422", {"description": "Ошибка валидации"})
        op["responses"] = responses
        paths.setdefault(r.path, {})[r.method.lower()] = op
    return {"openapi": "3.1.0", "info": {"title": model.name, "version": "1.0.0",
                                         "description": "Сгенерировано BlockCode App Builder из модели приложения."},
            "paths": paths, "components": {"schemas": schemas}}
