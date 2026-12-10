"""Модели данных Agent Studio: Workflow и WorkflowRun (docs/API/CONTRACT.md §5)."""

from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

PortType = Literal["text", "json", "bool", "any"]
RunStatus = Literal["running", "ok", "error", "cancelled", "awaiting_approval", "blocked"]
NodeStatus = Literal["pending", "running", "ok", "error", "skipped", "waiting", "blocked"]


def new_workflow_id() -> str:
    return "wf_" + uuid.uuid4().hex[:12]


def new_run_id() -> str:
    return "wfr_" + uuid.uuid4().hex[:12]


class Position(BaseModel):
    x: float = 0
    y: float = 0


class WorkflowNode(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=64)
    type: str
    title: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)
    position: Position = Field(default_factory=Position)


class WorkflowEdge(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=64)
    source: str
    source_port: str = "out"
    target: str
    target_port: str = "in"


class Permissions(BaseModel):
    tools: list[str] = Field(default_factory=list)
    api_hosts: list[str] = Field(default_factory=list)
    allow_llm: bool = False
    allow_restricted_code: bool = False
    # Расширение контракта: http:// разрешён только для localhost и только при явном флаге
    allow_http_localhost: bool = False


class Limits(BaseModel):
    max_steps: int = Field(default=100, ge=1, le=10_000)
    timeout_s: float = Field(default=30.0, gt=0, le=600)
    max_llm_calls: int = Field(default=5, ge=0, le=100)


class Workflow(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(default_factory=new_workflow_id, min_length=1, max_length=64)
    name: str = Field(default="Новый workflow", max_length=200)
    description: str = Field(default="", max_length=4000)
    version: int = 1
    nodes: list[WorkflowNode] = Field(default_factory=list, max_length=500)
    edges: list[WorkflowEdge] = Field(default_factory=list, max_length=2000)
    permissions: Permissions = Field(default_factory=Permissions)
    limits: Limits = Field(default_factory=Limits)


class ValidationIssue(BaseModel):
    level: Literal["error", "warning"] = "error"
    code: str
    message: str
    node_id: str | None = None
    edge_id: str | None = None


class NodeState(BaseModel):
    status: NodeStatus = "pending"
    started_ms: float | None = None
    ended_ms: float | None = None
    output: Any = None
    error: str | None = None


class LogEntry(BaseModel):
    t_ms: float
    node_id: str | None = None
    level: Literal["info", "warning", "error"] = "info"
    message: str


class WorkflowRun(BaseModel):
    id: str = Field(default_factory=new_run_id)
    workflow_id: str
    project_id: str | None = None
    status: RunStatus = "running"
    input: Any = None
    output: Any = None
    node_states: dict[str, NodeState] = Field(default_factory=dict)
    log: list[LogEntry] = Field(default_factory=list)
    started_at: str
    finished_at: str | None = None
    steps: int = 0
    llm_calls: int = 0
    blocked_reason: str | None = None
    error: str | None = None
    awaiting_node: str | None = None
