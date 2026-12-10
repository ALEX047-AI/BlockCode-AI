/** Клиент маршрутов Agent Studio (backend/blockcode/api/routes_workflows.py). */
import { http } from '../../api/http';
import type { NodeTypeSpec, ValidationResult, Workflow, WorkflowRun } from './types';

const enc = encodeURIComponent;
const p = (pid: string) => `/projects/${enc(pid)}`;
type Sig = AbortSignal | undefined;

export const wfApi = {
  nodeTypes: (signal?: Sig) => http<NodeTypeSpec[]>('GET', '/workflows/node-types', { signal }),
  list: (pid: string, signal?: Sig) => http<Workflow[]>('GET', `${p(pid)}/workflows`, { signal }),
  get: (pid: string, wid: string, signal?: Sig) => http<Workflow>('GET', `${p(pid)}/workflows/${enc(wid)}`, { signal }),
  create: (pid: string, wf: Workflow) => http<Workflow>('POST', `${p(pid)}/workflows`, { body: wf }),
  put: (pid: string, wf: Workflow) => http<Workflow>('PUT', `${p(pid)}/workflows/${enc(wf.id)}`, { body: wf }),
  remove: (pid: string, wid: string) => http<{ deleted: boolean }>('DELETE', `${p(pid)}/workflows/${enc(wid)}`),
  demos: (pid: string) => http<Workflow[]>('POST', `${p(pid)}/workflows/demos`),
  importJson: (pid: string, payload: unknown) => http<Workflow>('POST', `${p(pid)}/workflows/import`, { body: payload }),
  /** Валидация черновика без сохранения (на лету). */
  validateDraft: (wf: Workflow, signal?: Sig) => http<ValidationResult>('POST', '/workflows/validate', { body: wf, signal }),
  /** Запуск в фоне: состояние опрашивается через getRun. */
  start: (pid: string, wid: string, input: unknown) =>
    http<WorkflowRun>('POST', `${p(pid)}/workflows/${enc(wid)}/runs`, { body: { input, wait: false }, timeoutMs: 30_000 }),
  runs: (pid: string, wid: string, signal?: Sig) => http<WorkflowRun[]>('GET', `${p(pid)}/workflows/${enc(wid)}/runs`, { signal }),
  getRun: (rid: string, signal?: Sig) => http<WorkflowRun>('GET', `/workflow-runs/${enc(rid)}`, { signal }),
  approve: (rid: string, approved: boolean, comment?: string) =>
    http<WorkflowRun>('POST', `/workflow-runs/${enc(rid)}/approve`, { body: { approved, comment: comment || null } }),
  cancel: (rid: string) => http<WorkflowRun>('POST', `/workflow-runs/${enc(rid)}/cancel`),
};
