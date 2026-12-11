/**
 * Типизированный клиент API v2. Каждый метод соответствует строке docs/API/CONTRACT.md.
 * Все методы принимают необязательный AbortSignal.
 */
import { downloadFile, http, uploadWithProgress } from './http';
import { streamSse } from './sse';
import type {
  AiProfile,
  AiProfileInput,
  AiStatus,
  AnalysisResult,
  AppModel,
  BlockState,
  BlocksFromPythonResult,
  Changeset,
  ChatRequest,
  ChatStreamEvent,
  ConnectionLogEntry,
  ConnectionTestResult,
  ContextPreview,
  CreateChangesetInput,
  CreateProjectInput,
  EstimateInput,
  EstimateResult,
  ExecuteInput,
  ExportCheck,
  FeatureAssignment,
  FileContent,
  FileMeta,
  GeneratedFiles,
  GlobalSettings,
  HealthPayload,
  InboxItem,
  IntegrityReport,
  ModelList,
  NodeType,
  OutlineSymbol,
  PatchProjectInput,
  Project,
  ProjectAiPolicy,
  ProjectGraphResponse,
  ProjectRunInput,
  ProjectSort,
  ProjectSummary,
  ProviderInfo,
  PutFileInput,
  Revision,
  RunResult,
  RunStreamEvent,
  RunControlState,
  RunSummary,
  Snapshot,
  SnapshotContent,
  Template,
  UPGEdge,
  ValidationIssue,
  Workflow,
  WorkflowRun,
} from './types';

type Sig = AbortSignal | undefined;
const enc = encodeURIComponent;
const p = (pid: string) => `/projects/${enc(pid)}`;

export const api = {
  /* ------------------------------------------------------------- health */
  health: (signal?: Sig) => http<HealthPayload>('GET', '/health', { signal, timeoutMs: 4000 }),

  /* ----------------------------------------------------------- проекты */
  templates: (signal?: Sig) => http<Template[]>('GET', '/templates', { signal }),
  listProjects: (params: { query?: string; sort?: ProjectSort } = {}, signal?: Sig) =>
    http<ProjectSummary[]>('GET', '/projects', { query: params, signal }),
  createProject: (input: CreateProjectInput) => http<Project>('POST', '/projects', { body: input }),
  getProject: (pid: string, signal?: Sig) => http<Project>('GET', p(pid), { signal }),
  patchProject: (pid: string, input: PatchProjectInput) => http<Project>('PATCH', p(pid), { body: input }),
  duplicateProject: (pid: string, name: string) => http<Project>('POST', `${p(pid)}/duplicate`, { body: { name } }),
  deleteProject: (pid: string, confirm: string) =>
    http<{ deleted: boolean }>('DELETE', p(pid), { query: { confirm } }),
  openProject: (pid: string) => http<Project>('POST', `${p(pid)}/open`),
  exportProject: (pid: string) => downloadFile(`${p(pid)}/export`, `${pid}.bcproj.zip`),
  importProject: (file: File, onProgress?: (f: number) => void, signal?: Sig) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return uploadWithProgress<Project>('/projects/import', form, onProgress, signal);
  },
  integrity: (pid: string, signal?: Sig) => http<IntegrityReport>('GET', `${p(pid)}/integrity`, { signal }),
  revisions: (pid: string, signal?: Sig) => http<Revision[]>('GET', `${p(pid)}/revisions`, { signal }),
  restoreRevision: (pid: string, revision: number) =>
    http<Project>('POST', `${p(pid)}/restore`, { body: { revision } }),

  /* ------------------------------------------------------------- файлы */
  listFiles: (pid: string, signal?: Sig) => http<FileMeta[]>('GET', `${p(pid)}/files`, { signal }),
  readFile: (pid: string, path: string, signal?: Sig) =>
    http<FileContent>('GET', `${p(pid)}/files/content`, { query: { path }, signal }),
  writeFile: (pid: string, input: PutFileInput) => http<FileMeta>('PUT', `${p(pid)}/files/content`, { body: input }),
  renameFile: (pid: string, path: string, newPath: string) =>
    http<FileMeta>('POST', `${p(pid)}/files/rename`, { body: { path, new_path: newPath } }),
  deleteFile: (pid: string, path: string) => http<{ deleted: boolean }>('DELETE', `${p(pid)}/files`, { query: { path } }),
  fileHistory: (pid: string, path: string, signal?: Sig) =>
    http<Snapshot[]>('GET', `${p(pid)}/files/history`, { query: { path }, signal }),
  fileSnapshot: (pid: string, snapshotId: string, signal?: Sig) =>
    http<SnapshotContent>('GET', `${p(pid)}/files/history/${enc(snapshotId)}`, { signal }),

  /* ------------------------------------------------------------- блоки */
  getBlocks: (pid: string, path: string, signal?: Sig) =>
    http<BlockState>('GET', `${p(pid)}/blocks`, { query: { path }, signal }),
  putBlocks: (pid: string, path: string, state: Omit<BlockState, 'path'>) =>
    http<BlockState>('PUT', `${p(pid)}/blocks`, { query: { path }, body: state }),
  blocksFromPython: (code: string, path?: string) =>
    http<BlocksFromPythonResult>('POST', '/blocks/from-python', { body: { code, path } }),
  blocksSupported: (signal?: Sig) => http<unknown>('GET', '/blocks/supported', { signal }),

  /* --------------------------------------------------------- анализ/UPG */
  analyze: (files: Record<string, string>, projectId?: string) =>
    http<AnalysisResult>('POST', '/analyze', { body: { files, project_id: projectId }, timeoutMs: 60_000 }),
  analyzeProject: (pid: string) => http<AnalysisResult>('POST', `${p(pid)}/analyze`, { timeoutMs: 60_000 }),
  graph: (pid: string, signal?: Sig) => http<ProjectGraphResponse>('GET', `${p(pid)}/graph`, { signal }),
  outline: (pid: string, path: string, signal?: Sig) =>
    http<OutlineSymbol[]>('GET', `${p(pid)}/graph/outline`, { query: { path }, signal }),
  reviewEdge: (pid: string, edgeId: string, decision: 'confirm' | 'reject') =>
    http<UPGEdge>('POST', `${p(pid)}/graph/edges/${enc(edgeId)}/review`, { body: { decision } }),
  exportGraph: (pid: string) => downloadFile(`${p(pid)}/graph/export`, `${pid}.upg.json`),

  /* --------------------------------------------------------- исполнение */
  execute: (input: ExecuteInput) => http<RunResult>('POST', '/execute', { body: input, timeoutMs: 60_000 }),
  runProject: (pid: string, input: ProjectRunInput = {}) =>
    http<RunResult>('POST', `${p(pid)}/runs`, { body: input, timeoutMs: 120_000 }),
  streamRun: (pid: string, input: ProjectRunInput, onEvent: (e: RunStreamEvent) => void, signal?: Sig) =>
    streamSse<RunStreamEvent>(`${p(pid)}/runs/stream`, { body: input, onEvent, signal }),
  cancelRun: (runId: string) => http<{ cancelled: boolean }>('POST', `/runs/${enc(runId)}/cancel`),
  pauseRun: (pid: string, runId: string) => http<RunControlState>('POST', `${p(pid)}/runs/${enc(runId)}/pause`),
  resumeRun: (pid: string, runId: string) => http<RunControlState>('POST', `${p(pid)}/runs/${enc(runId)}/resume`),
  listRuns: (pid: string, signal?: Sig) => http<RunSummary[]>('GET', `${p(pid)}/runs`, { signal }),
  getRun: (pid: string, runId: string, signal?: Sig) =>
    http<RunResult>('GET', `${p(pid)}/runs/${enc(runId)}`, { signal }),
  exportRun: (pid: string, runId: string) => downloadFile(`${p(pid)}/runs/${enc(runId)}/export`, `${runId}.json`),

  /* ---------------------------------------------------------------- AI */
  aiProviders: (signal?: Sig) => http<ProviderInfo[]>('GET', '/ai/providers', { signal }),
  aiStatus: (signal?: Sig) => http<AiStatus>('GET', '/ai/status', { signal }),
  aiEnable: () => http<AiStatus>('POST', '/ai/enable'),
  aiDisable: () => http<AiStatus>('POST', '/ai/disable'),
  aiProfiles: (signal?: Sig) => http<AiProfile[]>('GET', '/ai/profiles', { signal }),
  createAiProfile: (input: AiProfileInput) => http<AiProfile>('POST', '/ai/profiles', { body: input }),
  updateAiProfile: (id: string, input: AiProfileInput) => http<AiProfile>('PUT', `/ai/profiles/${enc(id)}`, { body: input }),
  deleteAiProfile: (id: string) => http<{ deleted: boolean }>('DELETE', `/ai/profiles/${enc(id)}`),
  duplicateAiProfile: (id: string) => http<AiProfile>('POST', `/ai/profiles/${enc(id)}/duplicate`),
  activateAiProfile: (id: string) => http<AiProfile>('POST', `/ai/profiles/${enc(id)}/activate`),
  /** Ключ уходит только в теле запроса; клиент его нигде не хранит и не логирует. */
  setAiKey: (id: string, apiKey: string, storage: 'session' | 'server_secret') =>
    http<AiProfile>('PUT', `/ai/profiles/${enc(id)}/key`, { body: { api_key: apiKey, storage } }),
  deleteAiKey: (id: string) => http<AiProfile>('DELETE', `/ai/profiles/${enc(id)}/key`),
  exportAiProfiles: () => downloadFile('/ai/profiles/export', 'ai-profiles.json'),
  aiModels: (id: string, refresh = false, signal?: Sig) =>
    http<ModelList>('GET', `/ai/profiles/${enc(id)}/models`, { query: { refresh: refresh ? 1 : undefined }, signal, timeoutMs: 30_000 }),
  testAiProfile: (id: string, body: { model?: string; include_generation: boolean }) =>
    http<ConnectionTestResult>('POST', `/ai/profiles/${enc(id)}/test`, { body, timeoutMs: 60_000 }),
  aiAssignments: (signal?: Sig) => http<FeatureAssignment[]>('GET', '/ai/assignments', { signal }),
  putAiAssignments: (items: FeatureAssignment[]) => http<FeatureAssignment[]>('PUT', '/ai/assignments', { body: items }),
  aiLogs: (signal?: Sig) => http<ConnectionLogEntry[]>('GET', '/ai/logs', { signal }),
  aiEstimate: (input: EstimateInput) => http<EstimateResult>('POST', '/ai/estimate', { body: input }),
  aiPolicy: (pid: string, signal?: Sig) => http<ProjectAiPolicy>('GET', `${p(pid)}/ai-policy`, { signal }),
  putAiPolicy: (pid: string, policy: ProjectAiPolicy) => http<ProjectAiPolicy>('PUT', `${p(pid)}/ai-policy`, { body: policy }),
  contextPreview: (pid: string, req: ChatRequest) =>
    http<ContextPreview>('POST', `${p(pid)}/ai/context-preview`, { body: req }),
  chat: (pid: string, req: ChatRequest, onEvent: (e: ChatStreamEvent) => void, signal?: Sig) =>
    streamSse<ChatStreamEvent>(`${p(pid)}/ai/chat`, { body: req, onEvent, signal }),
  cancelAiRequest: (requestId: string) => http<{ cancelled: boolean }>('POST', `/ai/requests/${enc(requestId)}/cancel`),

  /* ---------------------------------------------------------- changesets */
  createChangeset: (pid: string, input: CreateChangesetInput) =>
    http<Changeset>('POST', `${p(pid)}/changesets`, { body: input }),
  listChangesets: (pid: string, signal?: Sig) => http<Changeset[]>('GET', `${p(pid)}/changesets`, { signal }),
  getChangeset: (pid: string, cid: string, signal?: Sig) =>
    http<Changeset>('GET', `${p(pid)}/changesets/${enc(cid)}`, { signal }),
  applyChangeset: (pid: string, cid: string, hunkIds?: string[]) =>
    http<Changeset>('POST', `${p(pid)}/changesets/${enc(cid)}/apply`, { body: hunkIds ? { hunk_ids: hunkIds } : {} }),
  rejectChangeset: (pid: string, cid: string) => http<Changeset>('POST', `${p(pid)}/changesets/${enc(cid)}/reject`),
  revertChangeset: (pid: string, cid: string) => http<Changeset>('POST', `${p(pid)}/changesets/${enc(cid)}/revert`),

  /* ----------------------------------------------------------- workflows */
  nodeTypes: (signal?: Sig) => http<NodeType[]>('GET', '/workflows/node-types', { signal }),
  listWorkflows: (pid: string, signal?: Sig) => http<Workflow[]>('GET', `${p(pid)}/workflows`, { signal }),
  createWorkflow: (pid: string, wf: Workflow) => http<Workflow>('POST', `${p(pid)}/workflows`, { body: wf }),
  getWorkflow: (pid: string, wid: string, signal?: Sig) =>
    http<Workflow>('GET', `${p(pid)}/workflows/${enc(wid)}`, { signal }),
  putWorkflow: (pid: string, wid: string, wf: Workflow) =>
    http<Workflow>('PUT', `${p(pid)}/workflows/${enc(wid)}`, { body: wf }),
  deleteWorkflow: (pid: string, wid: string) => http<{ deleted: boolean }>('DELETE', `${p(pid)}/workflows/${enc(wid)}`),
  validateWorkflow: (pid: string, wid: string) =>
    http<{ ok: boolean; issues: ValidationIssue[] }>('POST', `${p(pid)}/workflows/${enc(wid)}/validate`),
  runWorkflow: (pid: string, wid: string, input: unknown) =>
    http<WorkflowRun>('POST', `${p(pid)}/workflows/${enc(wid)}/runs`, { body: { input }, timeoutMs: 120_000 }),
  workflowRuns: (pid: string, wid: string, signal?: Sig) =>
    http<WorkflowRun[]>('GET', `${p(pid)}/workflows/${enc(wid)}/runs`, { signal }),
  approveWorkflowRun: (rid: string, approved: boolean, comment?: string) =>
    http<WorkflowRun>('POST', `/workflow-runs/${enc(rid)}/approve`, { body: { approved, comment } }),
  cancelWorkflowRun: (rid: string) => http<WorkflowRun>('POST', `/workflow-runs/${enc(rid)}/cancel`),
  importWorkflow: (pid: string, json: unknown) => http<Workflow>('POST', `${p(pid)}/workflows/import`, { body: json }),
  exportWorkflow: (pid: string, wid: string) =>
    downloadFile(`${p(pid)}/workflows/${enc(wid)}/export`, `${wid}.workflow.json`),

  /* --------------------------------------------------------- App Builder */
  getApp: (pid: string, signal?: Sig) => http<AppModel>('GET', `${p(pid)}/app`, { signal }),
  putApp: (pid: string, model: AppModel) => http<AppModel>('PUT', `${p(pid)}/app`, { body: model }),
  validateApp: (pid: string) => http<{ ok: boolean; issues: ValidationIssue[] }>('POST', `${p(pid)}/app/validate`),
  generateApp: (pid: string) => http<GeneratedFiles>('POST', `${p(pid)}/app/generate`, { timeoutMs: 60_000 }),
  appOpenapi: (pid: string, signal?: Sig) => http<Record<string, unknown>>('GET', `${p(pid)}/app/openapi`, { signal }),
  appPreview: (pid: string, page?: string, signal?: Sig) =>
    http<{ html: string }>('GET', `${p(pid)}/app/preview`, { query: { page }, signal }),
  appExportCheck: (pid: string) => http<ExportCheck>('POST', `${p(pid)}/app/export/check`),
  appExport: (pid: string) => downloadFile(`${p(pid)}/app/export`, `${pid}-app.zip`, 'POST'),
  appWrite: (pid: string) => http<Changeset>('POST', `${p(pid)}/app/write`),

  /* ---------------------------------------------------- настройки и прочее */
  settings: (signal?: Sig) => http<GlobalSettings>('GET', '/settings', { signal }),
  putSettings: (s: GlobalSettings) => http<GlobalSettings>('PUT', '/settings', { body: s }),
  inbox: (signal?: Sig) => http<InboxItem[]>('GET', '/inbox', { signal }),
} as const;

export type Api = typeof api;
