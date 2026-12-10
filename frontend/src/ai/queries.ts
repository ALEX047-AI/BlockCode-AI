/** Запросы TanStack Query AI-модуля (ключи совместимы с api/hooks: qk.aiStatus, qk.aiProfiles). */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from '../api/api';
import { qk } from '../api/hooks';
import { aiApi, type AiProfileX } from './aiApi';

export const aiq = {
  providers: ['ai', 'providers'] as const,
  models: (id: string) => ['ai', 'models', id] as const,
  assignments: ['ai', 'assignments'] as const,
  logs: ['ai', 'logs'] as const,
  changesets: (pid: string) => ['project', pid, 'changesets'] as const,
  changeset: (pid: string, cid: string) => ['project', pid, 'changesets', cid] as const,
};

export function useProviders() {
  return useQuery({ queryKey: aiq.providers, queryFn: ({ signal }) => aiApi.providers(signal), staleTime: 10 * 60_000 });
}

export function useProfilesX() {
  return useQuery({ queryKey: qk.aiProfiles, queryFn: ({ signal }) => aiApi.profiles(signal) as Promise<AiProfileX[]> });
}

export function useModels(profileId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: aiq.models(profileId ?? ''),
    queryFn: ({ signal }) => aiApi.models(profileId as string, false, signal),
    enabled: !!profileId && enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useAssignments() {
  return useQuery({ queryKey: aiq.assignments, queryFn: ({ signal }) => api.aiAssignments(signal) });
}

export function useLogs(enabled: boolean) {
  return useQuery({ queryKey: aiq.logs, queryFn: ({ signal }) => aiApi.logs(signal), enabled, refetchInterval: enabled ? 15_000 : false });
}

export function useChangesets(pid: string | null | undefined) {
  return useQuery({
    queryKey: aiq.changesets(pid ?? ''),
    queryFn: ({ signal }) => api.listChangesets(pid as string, signal),
    enabled: !!pid,
  });
}

/** После изменения профилей/статуса — перечитать всё, что от них зависит. */
export function invalidateAi(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: qk.aiProfiles });
  void qc.invalidateQueries({ queryKey: qk.aiStatus });
  void qc.invalidateQueries({ queryKey: aiq.logs });
}
