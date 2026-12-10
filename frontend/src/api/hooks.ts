/** Хуки TanStack Query для проектов, файлов, настроек, health, AI-статуса и входящих. */
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { isApiError } from './errors';
import type {
  CreateProjectInput,
  GlobalSettings,
  PatchProjectInput,
  ProjectAiPolicy,
  ProjectSort,
  PutFileInput,
} from './types';

export const qk = {
  health: ['health'] as const,
  templates: ['templates'] as const,
  projects: (query = '', sort: ProjectSort = 'updated') => ['projects', { query, sort }] as const,
  projectsAll: ['projects'] as const,
  project: (pid: string) => ['project', pid] as const,
  revisions: (pid: string) => ['project', pid, 'revisions'] as const,
  integrity: (pid: string) => ['project', pid, 'integrity'] as const,
  files: (pid: string) => ['project', pid, 'files'] as const,
  file: (pid: string, path: string) => ['project', pid, 'file', path] as const,
  graph: (pid: string) => ['project', pid, 'graph'] as const,
  aiPolicy: (pid: string) => ['project', pid, 'ai-policy'] as const,
  settings: ['settings'] as const,
  aiStatus: ['ai', 'status'] as const,
  aiProfiles: ['ai', 'profiles'] as const,
  inbox: ['inbox'] as const,
};

/** Общий QueryClient: не повторяем 4xx, сеть — один повтор. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, err) => {
          if (isApiError(err) && err.status >= 400 && err.status < 500) return false;
          return count < 1;
        },
        refetchOnWindowFocus: false,
        staleTime: 10_000,
      },
      mutations: { retry: false },
    },
  });
}

/* ------------------------------------------------------------------ health */

export function useHealth(intervalMs: number) {
  return useQuery({
    queryKey: qk.health,
    queryFn: ({ signal }) => api.health(signal),
    refetchInterval: intervalMs,
    refetchIntervalInBackground: false,
    retry: false,
    staleTime: 0,
  });
}

/* ----------------------------------------------------------------- проекты */

export function useTemplates() {
  return useQuery({ queryKey: qk.templates, queryFn: ({ signal }) => api.templates(signal), staleTime: 5 * 60_000 });
}

export function useProjects(query = '', sort: ProjectSort = 'updated') {
  return useQuery({
    queryKey: qk.projects(query, sort),
    queryFn: ({ signal }) => api.listProjects({ query: query || undefined, sort }, signal),
    placeholderData: (prev) => prev,
  });
}

export function useProject(pid: string | null | undefined) {
  return useQuery({
    queryKey: qk.project(pid ?? ''),
    queryFn: ({ signal }) => api.getProject(pid as string, signal),
    enabled: !!pid,
  });
}

export function useRevisions(pid: string | null | undefined) {
  return useQuery({
    queryKey: qk.revisions(pid ?? ''),
    queryFn: ({ signal }) => api.revisions(pid as string, signal),
    enabled: !!pid,
  });
}

function useInvalidateProjects() {
  const qc = useQueryClient();
  return (pid?: string) => {
    void qc.invalidateQueries({ queryKey: qk.projectsAll });
    if (pid) void qc.invalidateQueries({ queryKey: qk.project(pid) });
  };
}

export function useCreateProject() {
  const inv = useInvalidateProjects();
  return useMutation({ mutationFn: (input: CreateProjectInput) => api.createProject(input), onSuccess: () => inv() });
}

export function usePatchProject() {
  const inv = useInvalidateProjects();
  return useMutation({
    mutationFn: ({ pid, input }: { pid: string; input: PatchProjectInput }) => api.patchProject(pid, input),
    onSuccess: (p) => inv(p.id),
  });
}

export function useDuplicateProject() {
  const inv = useInvalidateProjects();
  return useMutation({
    mutationFn: ({ pid, name }: { pid: string; name: string }) => api.duplicateProject(pid, name),
    onSuccess: () => inv(),
  });
}

export function useDeleteProject() {
  const inv = useInvalidateProjects();
  return useMutation({
    mutationFn: ({ pid, confirm }: { pid: string; confirm: string }) => api.deleteProject(pid, confirm),
    onSuccess: () => inv(),
  });
}

export function useOpenProject() {
  const inv = useInvalidateProjects();
  return useMutation({ mutationFn: (pid: string) => api.openProject(pid), onSuccess: (p) => inv(p.id) });
}

export function useImportProject() {
  const inv = useInvalidateProjects();
  return useMutation({
    mutationFn: ({ file, onProgress }: { file: File; onProgress?: (f: number) => void }) =>
      api.importProject(file, onProgress),
    onSuccess: () => inv(),
  });
}

export function useRestoreRevision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pid, revision }: { pid: string; revision: number }) => api.restoreRevision(pid, revision),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['project', p.id] });
      void qc.invalidateQueries({ queryKey: qk.projectsAll });
    },
  });
}

/* ------------------------------------------------------------------- файлы */

export function useFiles(pid: string | null | undefined) {
  return useQuery({
    queryKey: qk.files(pid ?? ''),
    queryFn: ({ signal }) => api.listFiles(pid as string, signal),
    enabled: !!pid,
  });
}

export function useFileContent(pid: string | null | undefined, path: string | null | undefined) {
  return useQuery({
    queryKey: qk.file(pid ?? '', path ?? ''),
    queryFn: ({ signal }) => api.readFile(pid as string, path as string, signal),
    enabled: !!pid && !!path,
  });
}

export function useSaveFile(pid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PutFileInput) => api.writeFile(pid, input),
    onSuccess: (meta) => {
      void qc.invalidateQueries({ queryKey: qk.files(pid) });
      void qc.invalidateQueries({ queryKey: qk.file(pid, meta.path) });
      void qc.invalidateQueries({ queryKey: qk.graph(pid) });
    },
  });
}

/* --------------------------------------------------------------- настройки */

export function useSettings() {
  return useQuery({ queryKey: qk.settings, queryFn: ({ signal }) => api.settings(signal), staleTime: 60_000 });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: GlobalSettings) => api.putSettings(s),
    onSuccess: (s) => qc.setQueryData(qk.settings, s),
  });
}

export function useAiPolicy(pid: string | null | undefined) {
  return useQuery({
    queryKey: qk.aiPolicy(pid ?? ''),
    queryFn: ({ signal }) => api.aiPolicy(pid as string, signal),
    enabled: !!pid,
  });
}

export function useSaveAiPolicy(pid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (policy: ProjectAiPolicy) => api.putAiPolicy(pid, policy),
    onSuccess: (pol) => qc.setQueryData(qk.aiPolicy(pid), pol),
  });
}

/* ---------------------------------------------------------- AI и входящие */

export function useAiStatus() {
  return useQuery({
    queryKey: qk.aiStatus,
    queryFn: ({ signal }) => api.aiStatus(signal),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

export function useAiProfiles() {
  return useQuery({ queryKey: qk.aiProfiles, queryFn: ({ signal }) => api.aiProfiles(signal) });
}

export function useInbox() {
  return useQuery({ queryKey: qk.inbox, queryFn: ({ signal }) => api.inbox(signal), refetchInterval: 60_000 });
}
