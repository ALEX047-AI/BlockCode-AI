/** Клиент маршрутов App Builder (backend/blockcode/api/routes_app.py). */
import { downloadFile, http } from '../../api/http';
import type { Changeset } from '../../api/types';
import type { AppIssue, AppModel, ExportCheckResult, GeneratedFile } from './types';

const enc = encodeURIComponent;
const p = (pid: string) => `/projects/${enc(pid)}`;
type Sig = AbortSignal | undefined;

export const appApi = {
  get: (pid: string, signal?: Sig) => http<AppModel>('GET', `${p(pid)}/app`, { signal }),
  put: (pid: string, model: AppModel) => http<AppModel>('PUT', `${p(pid)}/app`, { body: model }),
  /** Шаблон calc_web на стороне backend (blockcode/appbuilder/demo.py). */
  demo: (pid: string) => http<AppModel>('POST', `${p(pid)}/app/demo`),
  validate: (pid: string, signal?: Sig) => http<{ ok: boolean; issues: AppIssue[] }>('POST', `${p(pid)}/app/validate`, { signal }),
  generate: (pid: string) => http<{ files: GeneratedFile[]; diagnostics: AppIssue[] }>('POST', `${p(pid)}/app/generate`, { timeoutMs: 60_000 }),
  openapi: (pid: string, signal?: Sig) => http<Record<string, unknown>>('GET', `${p(pid)}/app/openapi`, { signal }),
  preview: (pid: string, page?: string, signal?: Sig) =>
    http<{ html: string; sandbox: string; note: string }>('GET', `${p(pid)}/app/preview`, { query: { page }, signal }),
  exportCheck: (pid: string) => http<ExportCheckResult>('POST', `${p(pid)}/app/export/check`, { timeoutMs: 60_000 }),
  exportZip: (pid: string) => downloadFile(`${p(pid)}/app/export`, `${pid}-app.zip`, 'POST'),
  write: (pid: string) => http<Changeset>('POST', `${p(pid)}/app/write`, { timeoutMs: 60_000 }),
  applyChangeset: (pid: string, cid: string) => http<Changeset>('POST', `${p(pid)}/changesets/${enc(cid)}/apply`, { body: {} }),
  rejectChangeset: (pid: string, cid: string) => http<Changeset>('POST', `${p(pid)}/changesets/${enc(cid)}/reject`),
};
