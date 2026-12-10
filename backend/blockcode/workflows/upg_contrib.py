"""Вклад Agent Studio в Unified Project Graph (Origin.WORKFLOW)."""

from __future__ import annotations

import logging
from urllib.parse import urlsplit

from ..core.upg import EdgeKind, NodeKind, Origin, UPGEdge, UPGGraph, UPGNode, edge_id, node_id
from .model import Workflow

log = logging.getLogger("blockcode.workflows")


def build_contribution(pid: str, workflows: list[Workflow]) -> UPGGraph:
    nodes: dict[str, UPGNode] = {}
    edges: dict[str, UPGEdge] = {}

    def add_edge(kind: EdgeKind, src: str, dst: str, **attrs: object) -> None:
        eid = edge_id(kind, src, dst)
        edges[eid] = UPGEdge(id=eid, kind=kind, source=src, target=dst, origin=Origin.WORKFLOW, attrs=dict(attrs))

    for wf in workflows:
        wid = node_id(NodeKind.WORKFLOW, pid, wf.id)
        nodes[wid] = UPGNode(id=wid, kind=NodeKind.WORKFLOW, name=wf.name, qualname=wf.id, project_id=pid,
                             origin=Origin.WORKFLOW,
                             attrs={"workflow_id": wf.id, "version": wf.version, "nodes": len(wf.nodes)})
        llm_nodes = [n for n in wf.nodes if n.type == "LLM"]
        agent_id = None
        if llm_nodes:
            agent_id = node_id(NodeKind.AGENT, pid, wf.id)
            nodes[agent_id] = UPGNode(id=agent_id, kind=NodeKind.AGENT, name=f"{wf.name} (агент)",
                                      qualname=f"{wf.id}.agent", project_id=pid, origin=Origin.WORKFLOW,
                                      parent=wid, attrs={"llm_nodes": [n.id for n in llm_nodes]})
            add_edge(EdgeKind.USES, wid, agent_id)
        for n in wf.nodes:
            if n.type == "Tool" and n.config.get("tool"):
                tname = str(n.config["tool"])
                tid = node_id(NodeKind.TOOL, pid, tname)
                nodes.setdefault(tid, UPGNode(id=tid, kind=NodeKind.TOOL, name=tname, qualname=f"tools.{tname}",
                                              project_id=pid, origin=Origin.WORKFLOW,
                                              attrs={"builtin": True}))
                add_edge(EdgeKind.USES, agent_id or wid, tid, workflow_node=n.id)
            elif n.type == "API Request" and isinstance(n.config.get("url"), str):
                parts = urlsplit(n.config["url"])
                method = str(n.config.get("method", "GET")).upper()
                # ребро сохранится, только если App Builder описал такой эндпоинт
                target = node_id(NodeKind.API_ENDPOINT, pid, "app", method, parts.path or "/")
                add_edge(EdgeKind.CONNECTS_TO, wid, target, workflow_node=n.id, host=parts.hostname or "")
    return UPGGraph(project_id=pid, nodes=list(nodes.values()), edges=list(edges.values()))


def publish_contribution(pid: str) -> bool:
    """Передаёт вклад всех workflows проекта в хранилище UPG. False — хранилище недоступно."""
    from . import store

    try:
        from ..storage import projects
        merge = projects.merge_graph_contribution
    except (ImportError, AttributeError):
        return False
    try:
        merge(pid, build_contribution(pid, store.list_workflows(pid)), Origin.WORKFLOW)
    except Exception as exc:  # noqa: BLE001 — граф вторичен, сохранение workflow не должно падать
        log.warning("Не удалось обновить UPG проекта %s: %s", pid, type(exc).__name__)
        return False
    return True
