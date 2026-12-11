/**
 * Типы контракта API v2 (docs/API/CONTRACT.md).
 * Проводной формат — snake_case, фронтенд-типы повторяют его без маппинга.
 */

/* ------------------------------------------------------------------ общее */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Тело ошибки backend: HTTP-статус + {error: {...}}. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    request_id?: string | null;
  };
}

export interface HealthPayload {
  status: 'ok' | string;
  service: string;
  version: string;
  api_version: string;
  python: string;
  data_dir_writable: boolean;
}

/* -------------------------------------------------------- проекты и файлы */

export type TemplateId =
  | 'empty_python'
  | 'python_calculator'
  | 'algorithm'
  | 'multi_file'
  | 'architecture'
  | 'ai_agent'
  | 'agent_workflow'
  | 'web_app'
  | 'api_service'
  | 'database_app'
  | 'calc_engine';

export interface Template {
  id: TemplateId | string;
  name: string;
  description: string;
  kind: string;
  files: number;
  /** Демонстрационный проект (комплект OPE-005). */
  demo?: boolean;
  name_en?: string;
  description_en?: string;
  /** Исходники полностью преобразуются в блоки. */
  blocks?: boolean;
  /** Контрольная модель App Builder, загружаемая при создании проекта. */
  app_model?: string | null;
  /** Workflows Agent Studio, загружаемые при создании проекта. */
  workflows?: string[];
}

export type ProjectSort = 'updated' | 'name' | 'created' | 'opened';

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  version: string;
  template: string;
  created_at: string;
  updated_at: string;
  opened_at?: string | null;
  revision: number;
  file_count: number;
  demo: boolean;
}

export interface ExecutionSettings {
  timeout_s: number;
  max_steps: number;
  max_events: number;
  max_output_chars: number;
  entry: string;
}

export interface ProjectSettings {
  language: 'ru' | 'en';
  generation: { indent: number; debounce_ms: number };
  analysis: { include: string[]; exclude: string[] };
  execution: ExecutionSettings;
  autosave: { enabled: boolean; interval_ms: number };
}

export type FileSource = 'code' | 'blocks' | 'ai' | 'app_builder' | 'mobile';

export interface FileMeta {
  path: string;
  version: string;
  size: number;
  language: string;
  updated_at: string;
  origin: string;
}

export interface Project extends ProjectSummary {
  settings: ProjectSettings;
  files: FileMeta[];
}

export interface CreateProjectInput {
  name: string;
  template_id?: string;
  description?: string;
}

export interface PatchProjectInput {
  name?: string;
  description?: string;
  version?: string;
  settings?: Partial<ProjectSettings>;
  base_revision?: number;
}

export interface IntegrityReport {
  ok: boolean;
  problems: IntegrityProblem[];
  checked_files: number;
}

export type IntegrityProblem = string | { path?: string; code?: string; message: string };

export interface Revision {
  revision: number;
  at: string;
  source: string;
  message: string;
  changeset_id?: string | null;
  files: string[];
}

export interface FileContent {
  path: string;
  content: string;
  version: string;
  language: string;
}

export interface PutFileInput {
  path: string;
  content: string;
  base_version?: string;
  source?: FileSource;
}

export interface Snapshot {
  id: string;
  path: string;
  version: string;
  at: string;
  source: string;
  size: number;
}

export interface SnapshotContent {
  path: string;
  content: string;
  version: string;
  at: string;
  source: string;
}

/* ------------------------------------------------------------------ блоки */

export interface SourceMapEntry {
  block_id: string;
  line: number;
  end_line: number;
  upg_id?: string;
}

export interface BlockState {
  path: string;
  workspace: JsonValue | null;
  workspace_version: number;
  code_version?: string;
  generated_hash?: string;
  source_map: SourceMapEntry[];
  last_source: 'blocks' | 'code' | null;
}

export interface UnsupportedConstruct {
  line: number;
  end_line: number;
  construct: string;
  message: string;
}

export interface BlocksFromPythonResult {
  workspace: JsonValue;
  source_map: SourceMapEntry[];
  unsupported: UnsupportedConstruct[];
  coverage: { supported_statements: number; total_statements: number };
}

/* ------------------------------------------------------------- анализ/UPG */

export type UpgNodeKind =
  | 'Project'
  | 'File'
  | 'Module'
  | 'Package'
  | 'Class'
  | 'Function'
  | 'Method'
  | 'Variable'
  | 'Parameter'
  | 'Block'
  | 'Import'
  | 'Expression'
  | 'ExecutionEvent'
  | 'APIEndpoint'
  | 'DataModel'
  | 'Agent'
  | 'Tool'
  | 'Workflow'
  | 'UIComponent';

export type UpgEdgeKind =
  | 'CONTAINS'
  | 'IMPORTS'
  | 'CALLS'
  | 'DEPENDS_ON'
  | 'INHERITS'
  | 'IMPLEMENTS'
  | 'READS'
  | 'WRITES'
  | 'GENERATED_FROM'
  | 'MAPS_TO'
  | 'EXECUTES'
  | 'USES'
  | 'CONNECTS_TO';

export type UpgOrigin = 'static_analysis' | 'blocks' | 'execution' | 'workflow' | 'app_builder' | 'project';
export type UpgConfidence = 'confirmed' | 'inferred';

export interface SourceRange {
  file: string;
  line: number;
  col: number;
  end_line?: number | null;
  end_col?: number | null;
}

export interface UPGNode {
  id: string;
  kind: UpgNodeKind;
  name: string;
  qualname: string;
  project_id: string;
  file?: string | null;
  range?: SourceRange | null;
  origin: UpgOrigin;
  confidence: UpgConfidence;
  file_version?: string | null;
  parent?: string | null;
  attrs: Record<string, unknown>;
}

export interface UPGEdge {
  id: string;
  kind: UpgEdgeKind;
  source: string;
  target: string;
  origin: UpgOrigin;
  dynamic: boolean;
  confidence: UpgConfidence;
  range?: SourceRange | null;
  file_version?: string | null;
  attrs: Record<string, unknown>;
}

export interface UPGGraph {
  schema_version: string;
  project_id: string;
  generated_at: string;
  file_versions: Record<string, string>;
  nodes: UPGNode[];
  edges: UPGEdge[];
}

export type StaleState = 'modified' | 'deleted' | 'not_analyzed';

export interface ProjectGraphResponse {
  graph: UPGGraph;
  stale: Record<string, StaleState>;
  analyzed_revision: number | null;
}

export interface Diagnostic {
  file: string;
  line: number;
  col: number;
  end_line?: number | null;
  end_col?: number | null;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface AnalysisResult {
  project_id: string;
  graph: UPGGraph;
  diagnostics: Diagnostic[];
  cycles: string[][];
  unresolved_calls: { file: string; line: number; caller: string; expr: string }[];
  metrics: Record<string, unknown>;
}

export interface OutlineSymbol {
  id: string;
  kind: UpgNodeKind;
  name: string;
  qualname?: string;
  range?: SourceRange | null;
  children?: OutlineSymbol[];
}

/* -------------------------------------------------------------- исполнение */

export interface RunLimits {
  timeout_s?: number;
  max_steps?: number;
  max_events?: number;
  max_output_chars?: number;
  max_depth?: number;
  max_collection?: number;
  memory_mb?: number;
  /** Суммарная длительность пауз запуска, с (по умолчанию 120, максимум 600). */
  max_pause_s?: number;
}

export type RunStatus = 'ok' | 'error' | 'unsupported' | 'syntax_error' | 'timeout' | 'limit' | 'cancelled';

export type ExecEventKind =
  | 'start'
  | 'line'
  | 'call'
  | 'return'
  | 'assign'
  | 'branch'
  | 'loop'
  | 'stdout'
  | 'exception'
  | 'except'
  | 'end';

export interface ExecEvent {
  seq: number;
  kind: ExecEventKind;
  file: string;
  line: number;
  func: string;
  stack: string[];
  vars: Record<string, string>;
  text?: string;
  t_ms: number;
}

export interface RunError {
  type: string;
  message: string;
  file: string;
  line: number;
  traceback: { file: string; line: number; func: string }[];
}

export interface RunResult {
  run_id: string;
  project_id?: string | null;
  mode: 'live' | 'recorded';
  status: RunStatus;
  entry: string;
  stdout: string;
  error?: RunError | null;
  events: ExecEvent[];
  events_truncated: boolean;
  steps: number;
  duration_ms: number;
  unsupported: { file: string; line: number; construct: string; message: string }[];
  file_versions: Record<string, string>;
  revision?: number | null;
  calls: [string, string, number][];
  final_vars: Record<string, string>;
  limits: RunLimits;
  started_at: string;
  /** Суммарное время пауз, мс (не входит в duration_ms). */
  paused_ms?: number;
  pauses?: number;
}

/** Состояние управления активным запуском (пауза/продолжение). */
export type RunControlPhase = 'running' | 'pausing' | 'paused' | 'resuming' | 'finished';
export interface RunControlState {
  run_id: string;
  state: RunControlPhase;
  paused_ms: number;
}
/** Подтверждение исполнителя в SSE (event: control). */
export interface RunControlInfo {
  state: 'paused' | 'running';
  steps: number;
  file: string;
  line: number;
  events: number;
  paused_ms: number;
}

export type RunSummary = Pick<
  RunResult,
  'run_id' | 'mode' | 'status' | 'entry' | 'steps' | 'duration_ms' | 'started_at' | 'revision'
> & { label?: string | null };

export interface ExecuteInput {
  files: Record<string, string>;
  entry: string;
  stdin?: string[];
  limits?: RunLimits;
}

export interface ProjectRunInput {
  entry?: string;
  stdin?: string[];
  limits?: RunLimits;
  label?: string;
}

/** События SSE /projects/{pid}/runs/stream. */
export type RunStreamEvent =
  | { event: 'start'; data: { run_id: string; entry: string; mode: 'live' } & Record<string, unknown> }
  | { event: 'event'; data: ExecEvent }
  | { event: 'stdout'; data: { text: string } & Record<string, unknown> }
  | { event: 'control'; data: RunControlInfo }
  | { event: 'end'; data: RunResult }
  | { event: 'error'; data: { status?: number; code?: string; message: string } };

/* ---------------------------------------------------------------------- AI */

export type AiProvider = 'openrouter' | 'mistral' | 'openai' | 'openai_compatible' | 'ollama' | 'custom';
export type ConnectionKind = 'local' | 'custom_server' | 'external';
export type KeyStorage = 'session' | 'server_secret' | 'browser_encrypted';
export type ConnStatus =
  | 'unconfigured'
  | 'connecting'
  | 'ok'
  | 'invalid_key'
  | 'unreachable'
  | 'model_unavailable'
  | 'rate_limited'
  | 'network_error'
  | 'timeout'
  | 'provider_error'
  | 'disabled';

export interface AiParams {
  temperature: number;
  top_p: number;
  max_tokens: number;
  timeout_sec: number;
  retries: number;
  parallel: number;
  stream: boolean;
  context_limit: number;
}

export interface AiProfile {
  id: string;
  name: string;
  provider: AiProvider;
  kind: ConnectionKind;
  base_url: string;
  key_storage: KeyStorage;
  key_ref?: string | null;
  has_key: boolean;
  default_model: string;
  language: 'ui' | 'ru' | 'en';
  params: AiParams;
  custom?: { request_format: 'openai_chat'; auth_header?: string; headers?: Record<string, string> } | null;
  status: ConnStatus;
  last_checked_at?: string | null;
  latency_ms?: number | null;
}

export type AiProfileInput = Omit<AiProfile, 'id' | 'has_key' | 'status' | 'last_checked_at' | 'latency_ms' | 'key_ref'> & {
  id?: string;
};

export interface ProviderInfo {
  provider: AiProvider;
  title: string;
  default_base_url: string;
  kind: ConnectionKind;
  key_required: boolean;
  models_endpoint: string;
  docs_url: string;
}

export interface AiStatus {
  enabled: boolean;
  active_profile_id?: string | null;
  profile?: AiProfile | null;
  status: ConnStatus;
}

export interface ModelInfo {
  id: string;
  name?: string;
  context_length?: number;
  capabilities: string[];
  pricing?: { in_per_1m: number; out_per_1m: number };
  installed?: boolean;
  description?: string;
}

export interface ModelList {
  models: ModelInfo[];
  state: 'ok' | 'partial';
  fetched_at: string;
  cached: boolean;
}

export type TestStageId = 'reachability' | 'auth' | 'model' | 'generation';

export interface ConnectionTestResult {
  status: ConnStatus;
  stages: { id: TestStageId; status: 'ok' | 'failed' | 'skipped'; latency_ms?: number; detail?: string }[];
  latency_ms: number;
}

export type FeatureId =
  | 'assistant_chat'
  | 'changeset_review'
  | 'blocks_explain'
  | 'map_questions'
  | 'agents_llm'
  | 'app_generation'
  | 'project_summaries';

export interface FeatureAssignment {
  feature: FeatureId;
  profile_id: string;
  model?: string;
  params_override?: Partial<AiParams>;
}

export interface ConnectionLogEntry {
  at: string;
  profile_id: string;
  status: ConnStatus;
  latency_ms?: number;
  detail?: string;
}

export interface EstimateInput {
  profile_id?: string;
  model?: string;
  input_tokens: number;
  max_tokens: number;
}

export interface EstimateResult {
  input_tokens: number;
  max_tokens: number;
  cost_usd?: number | null;
  note: string;
}

export type FallbackPolicy = 'deny' | 'ask' | 'allow';

export interface ProjectAiPolicy {
  profile_id?: string | null;
  fallback_chain: string[];
  fallback: FallbackPolicy;
  never_send: string[];
  external_consent_given: boolean;
  require_review: true;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  feature: FeatureId;
  messages: ChatMessage[];
  context: {
    files?: string[];
    selection?: { path: string; start_line: number; end_line: number };
    entity_id?: string;
    include_graph?: boolean;
    include_diagnostics?: boolean;
    run_id?: string;
  };
  fallback_consent?: string;
}

export interface ContextPreview {
  profile: string;
  model: string;
  kind: ConnectionKind;
  destination: string;
  items: { type: string; ref: string; tokens: number }[];
  excluded: { ref: string; reason: string }[];
  input_tokens: number;
  cost: number | null;
}

export type ChatStreamEvent =
  | { event: 'meta'; data: { request_id: string; profile: string; model: string; kind: ConnectionKind } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'fallback_required'; data: Record<string, unknown> }
  | { event: 'consent_required'; data: Record<string, unknown> }
  | {
      event: 'done';
      data: { text: string; usage?: Record<string, number>; proposals: { path: string; content: string }[] };
    }
  | { event: 'error'; data: { status: ConnStatus | number; message: string } };

/* -------------------------------------------------------------- changesets */

export type ChangesetStatus = 'pending' | 'applied' | 'partially_applied' | 'rejected' | 'reverted' | 'conflict';

export interface ChangesetOrigin {
  kind: 'ai' | 'user' | 'app_builder';
  model?: string;
  profile_id?: string;
}

export interface ChangesetHunk {
  id: string;
  path: string;
  old_start: number;
  old_lines: number;
  new_start: number;
  new_lines: number;
  header: string;
  lines: string[];
  accepted?: boolean;
}

export interface Changeset {
  id: string;
  title: string;
  explanation: string;
  origin: ChangesetOrigin;
  status: ChangesetStatus;
  created_at: string;
  applied_at?: string | null;
  files: {
    path: string;
    base_version: string | null;
    old_content: string | null;
    new_content: string | null;
    status: 'added' | 'modified' | 'deleted';
  }[];
  hunks: ChangesetHunk[];
  revision_before?: number | null;
  revision_after?: number | null;
}

export interface CreateChangesetInput {
  title: string;
  explanation?: string;
  origin: ChangesetOrigin;
  files: { path: string; base_version?: string | null; new_content: string | null }[];
}

/* --------------------------------------------------------------- workflows */

export interface PortSpec {
  name: string;
  type: string;
}

export interface NodeType {
  type: string;
  title: string;
  category: string;
  inputs: PortSpec[];
  outputs: PortSpec[];
  config_schema: Record<string, unknown>;
  requires: string[];
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  version: number | string;
  nodes: { id: string; type: string; title?: string; config: Record<string, unknown>; position: { x: number; y: number } }[];
  edges: { id: string; source: string; source_port: string; target: string; target_port: string }[];
  permissions: { tools: string[]; api_hosts: string[]; allow_llm: boolean; allow_restricted_code: boolean };
  limits: { max_steps: number; timeout_s: number; max_llm_calls: number };
}

export interface ValidationIssue {
  level: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  node_id?: string;
  edge_id?: string;
}

export type WorkflowNodeStatus = 'pending' | 'running' | 'ok' | 'error' | 'skipped' | 'waiting' | 'blocked';

export interface WorkflowRun {
  id: string;
  workflow_id: string;
  status: 'running' | 'ok' | 'error' | 'cancelled' | 'awaiting_approval' | 'blocked';
  input: unknown;
  output?: unknown;
  node_states: Record<
    string,
    { status: WorkflowNodeStatus; started_ms?: number; ended_ms?: number; output?: unknown; error?: string }
  >;
  log: { t_ms: number; node_id: string; level: string; message: string }[];
  started_at: string;
  finished_at?: string | null;
}

/* ------------------------------------------------------------- App Builder */

export type UiNodeType =
  | 'Container'
  | 'Text'
  | 'Heading'
  | 'Button'
  | 'Input'
  | 'Textarea'
  | 'Select'
  | 'Checkbox'
  | 'Image'
  | 'Card'
  | 'Table'
  | 'Form'
  | 'Navigation';

export interface UiNode {
  id: string;
  type: UiNodeType;
  props: Record<string, unknown>;
  style: Record<string, unknown>;
  events: { on_click?: { action: 'call_api' | 'navigate' | 'set_text'; route_id?: string; target?: string } };
  responsive?: Record<string, unknown>;
  children: UiNode[];
}

export type FieldType = 'uuid' | 'int' | 'float' | 'text' | 'bool' | 'datetime';

export interface AppModel {
  version: 1;
  name: string;
  ui: { pages: { id: string; name: string; route: string; root: UiNode }[] };
  backend: {
    services: {
      id: string;
      name: string;
      functions: {
        id: string;
        name: string;
        params: { name: string; type: string }[];
        returns: string;
        logic: Record<string, unknown>;
        description: string;
      }[];
    }[];
  };
  api: {
    routes: {
      id: string;
      method: string;
      path: string;
      summary: string;
      params: { name: string; location: 'path' | 'query'; type: string; required: boolean }[];
      request_model?: string;
      response_model?: string;
      errors: { status: number; description: string }[];
      handler: { kind: 'crud' | 'service'; entity?: string; op?: string; service_id?: string; function_id?: string };
    }[];
  };
  db: {
    entities: {
      id: string;
      name: string;
      table: string;
      fields: {
        name: string;
        type: FieldType;
        primary_key: boolean;
        nullable: boolean;
        unique: boolean;
        default?: unknown;
        foreign_key?: { entity: string; field: string };
      }[];
    }[];
  };
}

export interface GeneratedFiles {
  files: { path: string; content: string; language: string }[];
  diagnostics: ValidationIssue[];
}

export interface ExportCheck {
  ok: boolean;
  checks: { id: string; status: 'ok' | 'warn' | 'error' | string; message: string }[];
}

/* ---------------------------------------------------- настройки и входящие */

export type ThemeSetting = 'dark' | 'light' | 'system';
export type Density = 'compact' | 'standard' | 'comfortable';
export type UiLanguage = 'ru' | 'en';

export interface EditorSettings {
  font_size: number;
  tab_size: number;
  word_wrap: boolean;
  minimap: boolean;
}

export interface GlobalSettings {
  theme: ThemeSetting;
  language: UiLanguage;
  density: Density;
  editor: EditorSettings;
  keymap: Record<string, string>;
  layout: Record<string, unknown>;
  privacy: { telemetry: false };
  onboarding_done: boolean;
}

export interface InboxItem {
  id: string;
  kind: 'approval' | 'run_failed' | 'changeset';
  project_id: string;
  title: string;
  at: string;
  ref: string;
}

/* -------------------------------------------------------- режим и учётные записи (CONTRACT §9) */

export type AppMode = 'local' | 'cloud';

export interface AccountUser {
  id: string;
  email: string;
  name: string;
  created_at: string;
  password_changed_at: string;
}

export interface SystemInfo {
  mode: AppMode;
  version: string;
  auth_required: boolean;
  user: AccountUser | null;
  features: {
    accounts: boolean;
    registration: boolean;
    password_reset_email: boolean;
    password_reset_admin: boolean;
    email_verification: boolean;
    test_provider: boolean;
    ai_loopback: boolean;
    ai_private_networks: boolean;
  };
  quotas: {
    projects: number;
    project_bytes: number;
    file_bytes: number;
    runs_per_minute: number;
    concurrent_runs: number;
  } | null;
  ignored_settings: string[];
}

export interface AccountSession {
  id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  user_agent: string;
  ip: string;
  current: boolean;
}
