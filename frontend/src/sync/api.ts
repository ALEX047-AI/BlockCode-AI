/**
 * Клиент маршрутов Block ⇄ Code Sync (backend/blockcode/api/routes_blocks.py, docs/OPE/BLOCK_CODE_SYNC.md §5),
 * которых нет в общем `api/api.ts`: check, import, history, to-python, vocabulary. GET/PUT BlockState и
 * from-python берутся из общего клиента.
 */
import { http } from '../api/http';
import { api } from '../api/api';
import type { BlockState, JsonValue, SourceMapEntry, UnsupportedConstruct } from '../api/types';

const enc = encodeURIComponent;

export type SyncState = 'in_sync' | 'code_edited' | 'blocks_edited' | 'conflict' | 'unsupported';
export type DivergenceAction = 'import_to_blocks' | 'keep_code_block' | 'revert_code' | 'ai_suggest_blocks';

export interface CheckDetails {
  reason?: string;
  code_changed?: boolean | null;
  blocks_changed?: boolean | null;
  ast_equivalent?: boolean;
  formatting_only?: boolean;
  code_version?: string;
  stored_code_version?: string | null;
  generated_hash?: string;
  stored_generated_hash?: string | null;
  last_source?: 'blocks' | 'code' | null;
  workspace_version?: number;
  raw_blocks?: number;
  base?: 'history' | 'generated';
  generation_suspended: boolean;
  actions: DivergenceAction[];
  unsupported?: UnsupportedConstruct[];
}

export interface CheckResult {
  path: string;
  workspace_version: number;
  state: SyncState;
  details: CheckDetails;
  manual_edit_lines: number[];
}

export interface ImportResult {
  block_state: BlockState;
  previous_workspace_version: number;
  unsupported: UnsupportedConstruct[];
  coverage: { supported_statements: number; total_statements: number; ratio?: number };
  upg: { block_nodes: number; maps_to_edges: number; dropped_edges: number };
}

export interface BlockHistoryEntry {
  id: number | string;
  workspace_version: number;
  reason: string;
  saved_at: string;
  code_version?: string | null;
  last_source?: 'blocks' | 'code' | null;
  workspace: JsonValue | null;
}

export interface ToPythonResult {
  code: string;
  source_map: SourceMapEntry[];
  warnings: { block_id: string | null; code: string; message: string }[];
  requires: string[];
}

export const syncApi = {
  getState: (pid: string, path: string, signal?: AbortSignal) => api.getBlocks(pid, path, signal),
  putState: (pid: string, path: string, state: Omit<BlockState, 'path'>) => api.putBlocks(pid, path, state),
  check: (pid: string, path: string) =>
    http<CheckResult>('POST', `/projects/${enc(pid)}/blocks/check`, { query: { path } }),
  importFromCode: (pid: string, path: string, workspaceVersion?: number) =>
    http<ImportResult>('POST', `/projects/${enc(pid)}/blocks/import`, {
      query: { path },
      body: workspaceVersion === undefined ? {} : { workspace_version: workspaceVersion },
      timeoutMs: 60_000,
    }),
  history: (pid: string, path: string, signal?: AbortSignal) =>
    http<BlockHistoryEntry[]>('GET', `/projects/${enc(pid)}/blocks/history`, { query: { path }, signal }),
  fromPython: (code: string, path: string, projectId?: string) =>
    http<{ workspace: JsonValue; source_map: SourceMapEntry[]; unsupported: UnsupportedConstruct[]; coverage: { supported_statements: number; total_statements: number } }>(
      'POST', '/blocks/from-python', { body: { code, path, project_id: projectId }, timeoutMs: 60_000 }),
  toPython: (workspace: JsonValue | null) => http<ToPythonResult>('POST', '/blocks/to-python', { body: { workspace } }),
};
