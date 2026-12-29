/**
 * Данные Mobile/Tablet Workspace: TanStack Query поверх типизированного клиента api (те же ключи
 * и кэш, что у десктопа — состояние проекта общее), плюс методы контракта, которых нет в api.ts
 * (демо workflow и приложения, чат с профилем).
 */
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/api';
import { http } from '../api/http';
import type { ChatRequest, ChatStreamEvent, Workflow } from '../api/types';
import { streamSse } from '../api/sse';

export const mapi = {
  demoWorkflows: (pid: string) => http<Workflow[]>('POST', `/projects/${encodeURIComponent(pid)}/workflows/demos`),
  demoApp: (pid: string) => http<unknown>('POST', `/projects/${encodeURIComponent(pid)}/app/demo`),
  /** Чат с явным профилем/моделью и request_id (поля ChatRequest backend). */
  chat: (pid: string, req: ChatRequest & { profile_id?: string; request_id?: string }, onEvent: (e: ChatStreamEvent) => void, signal?: AbortSignal) =>
    streamSse<ChatStreamEvent>(`/projects/${encodeURIComponent(pid)}/ai/chat`, { body: req, onEvent, signal }),
};

export const mk = {
  runs: (pid: string) => ['project', pid, 'runs'] as const,
  run: (pid: string, id: string) => ['project', pid, 'run', id] as const,
  changesets: (pid: string) => ['project', pid, 'changesets'] as const,
  changeset: (pid: string, id: string) => ['project', pid, 'changeset', id] as const,
  workflows: (pid: string) => ['project', pid, 'workflows'] as const,
  workflowRuns: (pid: string, wid: string) => ['project', pid, 'workflow-runs', wid] as const,
  preview: (pid: string, page: string) => ['project', pid, 'app-preview', page] as const,
  app: (pid: string) => ['project', pid, 'app'] as const,
  nodeTypes: ['workflows', 'node-types'] as const,
  providers: ['ai', 'providers'] as const,
  models: (id: string) => ['ai', 'models', id] as const,
};

export function useRuns(pid: string | null | undefined) {
  return useQuery({ queryKey: mk.runs(pid ?? ''), queryFn: ({ signal }) => api.listRuns(pid as string, signal), enabled: !!pid });
}

export function useRun(pid: string | null | undefined, id: string | null | undefined) {
  return useQuery({
    queryKey: mk.run(pid ?? '', id ?? ''),
    queryFn: ({ signal }) => api.getRun(pid as string, id as string, signal),
    enabled: !!pid && !!id,
    staleTime: Infinity,
  });
}

export function useChangesets(pid: string | null | undefined) {
  return useQuery({ queryKey: mk.changesets(pid ?? ''), queryFn: ({ signal }) => api.listChangesets(pid as string, signal), enabled: !!pid });
}

export function useChangeset(pid: string | null | undefined, id: string | null | undefined) {
  return useQuery({
    queryKey: mk.changeset(pid ?? '', id ?? ''),
    queryFn: ({ signal }) => api.getChangeset(pid as string, id as string, signal),
    enabled: !!pid && !!id,
  });
}

export function useWorkflows(pid: string | null | undefined) {
  return useQuery({ queryKey: mk.workflows(pid ?? ''), queryFn: ({ signal }) => api.listWorkflows(pid as string, signal), enabled: !!pid });
}

export function useNodeTypes() {
  return useQuery({ queryKey: mk.nodeTypes, queryFn: ({ signal }) => api.nodeTypes(signal), staleTime: 10 * 60_000 });
}

export function useAiProviders() {
  return useQuery({ queryKey: mk.providers, queryFn: ({ signal }) => api.aiProviders(signal), staleTime: 10 * 60_000 });
}

export function useAiModels(profileId: string | null | undefined) {
  return useQuery({
    queryKey: mk.models(profileId ?? ''),
    queryFn: ({ signal }) => api.aiModels(profileId as string, false, signal),
    enabled: !!profileId,
    retry: false,
  });
}

export function useAppPreview(pid: string | null | undefined, page = '') {
  return useQuery({
    queryKey: mk.preview(pid ?? '', page),
    queryFn: ({ signal }) => api.appPreview(pid as string, page || undefined, signal),
    enabled: !!pid,
  });
}

export function useAppModel(pid: string | null | undefined) {
  return useQuery({ queryKey: mk.app(pid ?? ''), queryFn: ({ signal }) => api.getApp(pid as string, signal), enabled: !!pid });
}
