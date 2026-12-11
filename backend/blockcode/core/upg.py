"""Unified Project Graph (UPG).

Central typed model of program entities and their relations, shared by the
analysis engine, Architecture Map, Code Studio navigation, Live Execution,
Block Studio source mapping, AI context, Agent Studio and App Builder.

Key properties:
* stable identifiers derived from (kind, project, file, qualified name);
* schema version + migrations;
* source coordinates and provenance (``origin``) for every node and edge;
* static vs dynamic relations and confirmed vs inferred confidence;
* file-version binding so that stale analysis is detected and never shown as current.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterable
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field

UPG_SCHEMA_VERSION = "upg/1.1"
SUPPORTED_SCHEMAS = ("upg/0.1", "upg/1.0", UPG_SCHEMA_VERSION)


class NodeKind(StrEnum):
    PROJECT = "Project"
    FILE = "File"
    MODULE = "Module"
    PACKAGE = "Package"
    CLASS = "Class"
    FUNCTION = "Function"
    METHOD = "Method"
    VARIABLE = "Variable"
    PARAMETER = "Parameter"
    BLOCK = "Block"
    IMPORT = "Import"
    EXPRESSION = "Expression"
    EXECUTION_EVENT = "ExecutionEvent"
    API_ENDPOINT = "APIEndpoint"
    DATA_MODEL = "DataModel"
    AGENT = "Agent"
    TOOL = "Tool"
    WORKFLOW = "Workflow"
    UI_COMPONENT = "UIComponent"


class EdgeKind(StrEnum):
    CONTAINS = "CONTAINS"
    IMPORTS = "IMPORTS"
    CALLS = "CALLS"
    DEPENDS_ON = "DEPENDS_ON"
    INHERITS = "INHERITS"
    IMPLEMENTS = "IMPLEMENTS"
    READS = "READS"
    WRITES = "WRITES"
    GENERATED_FROM = "GENERATED_FROM"
    MAPS_TO = "MAPS_TO"
    EXECUTES = "EXECUTES"
    USES = "USES"
    CONNECTS_TO = "CONNECTS_TO"


class Origin(StrEnum):
    STATIC_ANALYSIS = "static_analysis"
    BLOCKS = "blocks"
    EXECUTION = "execution"
    WORKFLOW = "workflow"
    APP_BUILDER = "app_builder"
    PROJECT = "project"


class Confidence(StrEnum):
    CONFIRMED = "confirmed"
    INFERRED = "inferred"


class SourceRange(BaseModel):
    file: str
    line: int
    col: int = 0
    end_line: int | None = None
    end_col: int | None = None


class UPGNode(BaseModel):
    id: str
    kind: NodeKind
    name: str
    qualname: str = ""
    project_id: str
    file: str | None = None
    range: SourceRange | None = None
    origin: Origin = Origin.STATIC_ANALYSIS
    confidence: Confidence = Confidence.CONFIRMED
    file_version: str | None = None
    parent: str | None = None
    attrs: dict[str, Any] = Field(default_factory=dict)


class UPGEdge(BaseModel):
    id: str
    kind: EdgeKind
    source: str
    target: str
    origin: Origin = Origin.STATIC_ANALYSIS
    dynamic: bool = False
    confidence: Confidence = Confidence.CONFIRMED
    range: SourceRange | None = None
    file_version: str | None = None
    attrs: dict[str, Any] = Field(default_factory=dict)


class UPGGraph(BaseModel):
    schema_version: str = UPG_SCHEMA_VERSION
    project_id: str
    generated_at: str = Field(default_factory=lambda: datetime.now(UTC).isoformat())
    file_versions: dict[str, str] = Field(default_factory=dict)
    nodes: list[UPGNode] = Field(default_factory=list)
    edges: list[UPGEdge] = Field(default_factory=list)

    # ------------------------------------------------------------------ helpers
    def node_map(self) -> dict[str, UPGNode]:
        return {n.id: n for n in self.nodes}

    def add_node(self, node: UPGNode) -> UPGNode:
        existing = {n.id for n in self.nodes}
        if node.id not in existing:
            self.nodes.append(node)
        return node

    def add_edge(self, edge: UPGEdge) -> UPGEdge:
        existing = {e.id for e in self.edges}
        if edge.id not in existing:
            self.edges.append(edge)
        return edge

    def stats(self) -> dict[str, Any]:
        by_kind: dict[str, int] = {}
        for n in self.nodes:
            by_kind[n.kind.value] = by_kind.get(n.kind.value, 0) + 1
        by_edge: dict[str, int] = {}
        for e in self.edges:
            by_edge[e.kind.value] = by_edge.get(e.kind.value, 0) + 1
        return {"nodes": len(self.nodes), "edges": len(self.edges), "node_kinds": by_kind, "edge_kinds": by_edge}


# ---------------------------------------------------------------------- identity

def file_version(content: str) -> str:
    """Content hash used to bind analysis results to a concrete file revision."""
    return "sha256:" + hashlib.sha256(content.encode("utf-8")).hexdigest()[:16]


def node_id(kind: NodeKind | str, project_id: str, *parts: str) -> str:
    """Stable, human-readable identifier.

    The id depends only on the entity kind, project and its qualified location, so
    re-analysis of an unchanged entity yields the same id.
    """
    k = kind.value if isinstance(kind, NodeKind) else kind
    return f"{k.lower()}:{project_id}:" + "::".join(p for p in parts if p)


def edge_id(kind: EdgeKind | str, source: str, target: str, discriminator: str = "") -> str:
    k = kind.value if isinstance(kind, EdgeKind) else kind
    raw = f"{k}|{source}|{target}|{discriminator}"
    return f"e:{k.lower()}:" + hashlib.sha1(raw.encode("utf-8")).hexdigest()[:14]


# -------------------------------------------------------------------- validation

class UPGIssue(BaseModel):
    level: str  # "error" | "warning"
    code: str
    message: str
    ref: str | None = None


def validate_graph(graph: UPGGraph) -> list[UPGIssue]:
    issues: list[UPGIssue] = []
    if graph.schema_version != UPG_SCHEMA_VERSION:
        issues.append(UPGIssue(level="error", code="schema_version",
                               message=f"unsupported schema {graph.schema_version}"))
    seen: set[str] = set()
    for n in graph.nodes:
        if n.id in seen:
            issues.append(UPGIssue(level="error", code="duplicate_node", message="duplicate node id", ref=n.id))
        seen.add(n.id)
        if n.project_id != graph.project_id:
            issues.append(UPGIssue(level="error", code="foreign_node",
                                   message="node belongs to another project", ref=n.id))
        if n.parent and n.parent not in {m.id for m in graph.nodes}:
            issues.append(UPGIssue(level="warning", code="dangling_parent", message="parent not found", ref=n.id))
        if n.file and n.origin == Origin.STATIC_ANALYSIS and n.file not in graph.file_versions:
            issues.append(UPGIssue(level="warning", code="unversioned_file",
                                   message=f"file {n.file} has no recorded version", ref=n.id))
    edge_ids: set[str] = set()
    for e in graph.edges:
        if e.id in edge_ids:
            issues.append(UPGIssue(level="error", code="duplicate_edge", message="duplicate edge id", ref=e.id))
        edge_ids.add(e.id)
        if e.source not in seen:
            issues.append(UPGIssue(level="error", code="dangling_source", message="edge source missing", ref=e.id))
        if e.target not in seen:
            issues.append(UPGIssue(level="error", code="dangling_target", message="edge target missing", ref=e.id))
        if e.dynamic and e.origin == Origin.STATIC_ANALYSIS:
            issues.append(UPGIssue(level="warning", code="dynamic_static_mix",
                                   message="dynamic edge produced by static analysis", ref=e.id))
    return issues


# ----------------------------------------------------------------- freshness

def stale_files(graph: UPGGraph, current_versions: dict[str, str]) -> dict[str, str]:
    """Return {file: reason} for files whose analysis no longer matches the content."""
    out: dict[str, str] = {}
    for path, ver in graph.file_versions.items():
        cur = current_versions.get(path)
        if cur is None:
            out[path] = "deleted"
        elif cur != ver:
            out[path] = "modified"
    for path in current_versions:
        if path not in graph.file_versions:
            out[path] = "not_analyzed"
    return out


def replace_file_contributions(graph: UPGGraph, partial: UPGGraph, files: Iterable[str]) -> UPGGraph:
    """Incremental update: drop entities originating from ``files`` and merge ``partial``.

    Edges whose endpoints disappeared are removed, so obsolete entities never survive
    an update.
    """
    files = set(files)
    keep_nodes = [n for n in graph.nodes
                  if not (n.origin == Origin.STATIC_ANALYSIS and n.file in files)]
    node_ids = {n.id for n in keep_nodes}
    for n in partial.nodes:
        if n.id not in node_ids:
            keep_nodes.append(n)
            node_ids.add(n.id)
    keep_edges = [e for e in graph.edges
                  if not (e.origin == Origin.STATIC_ANALYSIS and e.range is not None and e.range.file in files)]
    edge_ids = {e.id for e in keep_edges}
    for e in partial.edges:
        if e.id not in edge_ids:
            keep_edges.append(e)
            edge_ids.add(e.id)
    keep_edges = [e for e in keep_edges if e.source in node_ids and e.target in node_ids]
    versions = {k: v for k, v in graph.file_versions.items() if k not in files}
    versions.update(partial.file_versions)
    return UPGGraph(project_id=graph.project_id, file_versions=versions, nodes=keep_nodes, edges=keep_edges)


def merge_contribution(graph: UPGGraph, contribution: UPGGraph, origin: Origin) -> UPGGraph:
    """Replace all nodes/edges of a given non-static origin (blocks, execution, app builder...).

    Edges of other origins whose endpoints disappeared with the replaced nodes are dropped as well,
    so the merged graph never contains dangling edges.
    """
    nodes = [n for n in graph.nodes if n.origin != origin]
    ids = {n.id for n in nodes}
    for n in contribution.nodes:
        if n.id not in ids:
            nodes.append(n)
            ids.add(n.id)
    edges = [e for e in graph.edges if e.origin != origin]
    eids = {e.id for e in edges}
    for e in contribution.edges:
        if e.id not in eids and e.source in ids and e.target in ids:
            edges.append(e)
            eids.add(e.id)
    edges = [e for e in edges if e.source in ids and e.target in ids]
    return UPGGraph(project_id=graph.project_id, file_versions=dict(graph.file_versions), nodes=nodes, edges=edges)


# ------------------------------------------------------------------ migrations

_LEGACY_KIND = {
    "project": NodeKind.PROJECT, "file": NodeKind.FILE, "module": NodeKind.MODULE,
    "class": NodeKind.CLASS, "function": NodeKind.FUNCTION, "variable": NodeKind.VARIABLE,
    "import": NodeKind.IMPORT, "endpoint": NodeKind.API_ENDPOINT, "agent": NodeKind.AGENT,
    "tool": NodeKind.TOOL,
}


def migrate_graph(data: dict[str, Any]) -> UPGGraph:
    """Load a graph from any supported schema version.

    * ``upg/0.1`` — the Base44 prototype format: ``{nodes:[{id,type,label,parent,fileId}],
      edges:[{from,to,type}]}``. Everything is marked *inferred* because the prototype
      data was hand-made, not produced by analysis.
    * ``upg/1.0`` — first 2.0 format without ``file_version`` on edges.
    """
    version = data.get("schema_version") or ("upg/0.1" if "schema_version" not in data else None)
    if version not in SUPPORTED_SCHEMAS:
        raise ValueError(f"Unsupported UPG schema: {version}")
    if version == "upg/0.1":
        pid = str(data.get("project_id") or "legacy")
        nodes = []
        for raw in data.get("nodes", []):
            kind = _LEGACY_KIND.get(str(raw.get("type", "")).lower(), NodeKind.EXPRESSION)
            nodes.append(UPGNode(id=str(raw["id"]), kind=kind, name=str(raw.get("label", raw["id"])),
                                 project_id=pid, parent=raw.get("parent"), file=raw.get("fileId"),
                                 origin=Origin.PROJECT, confidence=Confidence.INFERRED,
                                 attrs={"migrated_from": "upg/0.1"}))
        edges = []
        for raw in data.get("edges", []):
            kind_name = str(raw.get("type", "DEPENDS_ON")).upper()
            ekind = EdgeKind(kind_name) if kind_name in EdgeKind.__members__ else EdgeKind.DEPENDS_ON
            edges.append(UPGEdge(id=edge_id(ekind, raw["from"], raw["to"]), kind=ekind, source=raw["from"],
                                 target=raw["to"], origin=Origin.PROJECT, confidence=Confidence.INFERRED))
        return UPGGraph(project_id=pid, nodes=nodes, edges=edges)
    if version == "upg/1.0":
        data = dict(data)
        data["schema_version"] = UPG_SCHEMA_VERSION
        return UPGGraph.model_validate(data)
    return UPGGraph.model_validate(data)
