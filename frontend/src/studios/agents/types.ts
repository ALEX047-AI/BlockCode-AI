/** Типы Agent Studio — по фактическим моделям backend (blockcode/workflows/model.py, nodes.py). */

export type PortType = 'text' | 'json' | 'bool' | 'any';

export interface Port {
  name: string;
  type: string;
}

export interface JsonSchema {
  type?: string;
  enum?: unknown[];
  default?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minItems?: number;
  pattern?: string;
  [k: string]: unknown;
}

export interface NodeTypeSpec {
  type: string;
  title: string;
  category: string;
  description: string;
  inputs: Port[];
  outputs: Port[];
  config_schema: JsonSchema;
  requires: string[];
}

export interface WfNode {
  id: string;
  type: string;
  title?: string | null;
  config: Record<string, unknown>;
  position: { x: number; y: number };
}

export interface WfEdge {
  id: string;
  source: string;
  source_port: string;
  target: string;
  target_port: string;
}

export interface Permissions {
  tools: string[];
  api_hosts: string[];
  allow_llm: boolean;
  allow_restricted_code: boolean;
  allow_http_localhost?: boolean;
}

export interface Limits {
  max_steps: number;
  timeout_s: number;
  max_llm_calls: number;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  version: number;
  nodes: WfNode[];
  edges: WfEdge[];
  permissions: Permissions;
  limits: Limits;
}

export interface Issue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  node_id?: string | null;
  edge_id?: string | null;
}

export interface ValidationResult {
  ok: boolean;
  issues: Issue[];
}

export type NodeStatus = 'pending' | 'running' | 'ok' | 'error' | 'skipped' | 'waiting' | 'blocked';
export type RunStatus = 'running' | 'ok' | 'error' | 'cancelled' | 'awaiting_approval' | 'blocked';

export interface NodeState {
  status: NodeStatus;
  started_ms?: number | null;
  ended_ms?: number | null;
  output?: unknown;
  error?: string | null;
}

export interface LogEntry {
  t_ms: number;
  node_id?: string | null;
  level: 'info' | 'warning' | 'error';
  message: string;
}

export interface WorkflowRun {
  id: string;
  workflow_id: string;
  project_id?: string | null;
  status: RunStatus;
  input: unknown;
  output?: unknown;
  node_states: Record<string, NodeState>;
  log: LogEntry[];
  started_at: string;
  finished_at?: string | null;
  steps: number;
  llm_calls: number;
  blocked_reason?: string | null;
  error?: string | null;
  awaiting_node?: string | null;
}

/** Состояние AI для честных пометок в инспекторе. */
export interface AiAvailability {
  ready: boolean;
  reason: string | null;
}
