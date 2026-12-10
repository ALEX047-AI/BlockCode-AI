"""Вклад App Builder в UPG (Origin.APP_BUILDER): UIComponent / APIEndpoint / DataModel.

Рёбра:
* UIComponent —CONNECTS_TO→ APIEndpoint (событие call_api);
* APIEndpoint —USES→ DataModel (CRUD-обработчик или операции LogicSpec над сущностью);
* DataModel —DEPENDS_ON→ DataModel (внешний ключ);
* сгенерированный код —GENERATED_FROM→ элемент модели: файлы ``app/backend/*.py`` и функции
  ``route_<id>`` (узлы появляются после записи приложения в проект и анализа; до этого такие рёбра
  отбрасываются при слиянии).
"""

from __future__ import annotations

import logging

from ..core.analyzer import module_name_for
from ..core.upg import EdgeKind, NodeKind, Origin, UPGEdge, UPGGraph, UPGNode, edge_id, node_id
from .gen_backend import effective_routes
from .model import AppModel, walk_ui

log = logging.getLogger("blockcode.appbuilder")
APP_PREFIX = "app/"


def endpoint_id(pid: str, method: str, path: str) -> str:
    return node_id(NodeKind.API_ENDPOINT, pid, "app", method.upper(), path)


def build_contribution(pid: str, model: AppModel) -> UPGGraph:
    nodes: dict[str, UPGNode] = {}
    edges: dict[str, UPGEdge] = {}

    def add_edge(kind: EdgeKind, src: str, dst: str) -> None:
        eid = edge_id(kind, src, dst)
        edges[eid] = UPGEdge(id=eid, kind=kind, source=src, target=dst, origin=Origin.APP_BUILDER)

    ent_ids: dict[str, str] = {}
    for ent in model.db.entities:
        did = node_id(NodeKind.DATA_MODEL, pid, "app", ent.id)
        ent_ids[ent.id] = did
        nodes[did] = UPGNode(id=did, kind=NodeKind.DATA_MODEL, name=ent.name, qualname=f"app.db.{ent.table}",
                             project_id=pid, origin=Origin.APP_BUILDER, file=APP_PREFIX + "backend/schema.sql",
                             attrs={"table": ent.table, "fields": [f.name for f in ent.fields]})
    for ent in model.db.entities:
        for f in ent.fields:
            if f.foreign_key and f.foreign_key.entity in ent_ids:
                add_edge(EdgeKind.DEPENDS_ON, ent_ids[ent.id], ent_ids[f.foreign_key.entity])
    main_mod = module_name_for(APP_PREFIX + "backend/main.py")
    main_file = node_id(NodeKind.FILE, pid, APP_PREFIX + "backend/main.py")
    models_file = node_id(NodeKind.FILE, pid, APP_PREFIX + "backend/models.py")
    route_ids: dict[str, str] = {}
    for r in effective_routes(model):
        rid = endpoint_id(pid, r.method, r.path)
        route_ids[r.id] = rid
        nodes[rid] = UPGNode(id=rid, kind=NodeKind.API_ENDPOINT, name=f"{r.method} {r.path}", qualname=r.id,
                             project_id=pid, origin=Origin.APP_BUILDER, file=APP_PREFIX + "backend/main.py",
                             attrs={"method": r.method, "path": r.path, "handler": r.handler.model_dump()})
        add_edge(EdgeKind.GENERATED_FROM, main_file, rid)
        add_edge(EdgeKind.GENERATED_FROM, node_id(NodeKind.FUNCTION, pid, main_mod, f"route_{r.id}"), rid)
        h = r.handler
        used: set[str] = set()
        if h.kind == "crud" and h.entity:
            used.add(h.entity)
        elif h.kind == "service":
            fn = model.function(h.service_id or "", h.function_id or "")
            if fn:
                used |= {str(s.get("entity")) for s in fn.logic.get("steps", []) if isinstance(s, dict)
                         and s.get("entity")}
        for e in used:
            if e in ent_ids:
                add_edge(EdgeKind.USES, rid, ent_ids[e])
    for did in ent_ids.values():
        add_edge(EdgeKind.GENERATED_FROM, models_file, did)
    for page in model.ui.pages:
        for n in walk_ui(page.root):
            uid = node_id(NodeKind.UI_COMPONENT, pid, "app", page.id, n.id)
            nodes[uid] = UPGNode(id=uid, kind=NodeKind.UI_COMPONENT, name=n.id, qualname=f"{page.id}.{n.id}",
                                 project_id=pid, origin=Origin.APP_BUILDER, file=APP_PREFIX + "frontend/index.html",
                                 attrs={"type": n.type, "page": page.id})
            ev = n.events.get("on_click")
            if ev and ev.action == "call_api" and ev.route_id in route_ids:
                add_edge(EdgeKind.CONNECTS_TO, uid, route_ids[ev.route_id])
    for page in model.ui.pages:
        root_id = node_id(NodeKind.UI_COMPONENT, pid, "app", page.id, page.root.id)
        for n in walk_ui(page.root):
            for ch in n.children:
                add_edge(EdgeKind.CONTAINS, node_id(NodeKind.UI_COMPONENT, pid, "app", page.id, n.id),
                         node_id(NodeKind.UI_COMPONENT, pid, "app", page.id, ch.id))
        nodes[root_id].attrs["route"] = page.route
    return UPGGraph(project_id=pid, nodes=list(nodes.values()), edges=list(edges.values()))


def publish_contribution(pid: str, model: AppModel) -> bool:
    try:
        from ..storage import projects
        merge = projects.merge_graph_contribution
    except (ImportError, AttributeError):
        return False
    try:
        merge(pid, build_contribution(pid, model), Origin.APP_BUILDER)
    except Exception as exc:  # noqa: BLE001 — граф вторичен
        log.warning("Не удалось обновить UPG проекта %s: %s", pid, type(exc).__name__)
        return False
    return True
