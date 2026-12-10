/** Клиент Unified Project Graph: загрузка /projects/{pid}/graph, stale, поиск и сводка. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/api';
import { isApiError } from '../api/errors';
import { qk } from '../api/hooks';
import type { ProjectGraphResponse, UPGEdge, UPGGraph, UPGNode } from '../api/types';

/** Граф проекта; null — граф ещё не построен (404). */
export function useProjectGraph(pid: string | null | undefined) {
  return useQuery<ProjectGraphResponse | null>({
    queryKey: qk.graph(pid ?? ''),
    enabled: !!pid,
    queryFn: async ({ signal }) => {
      try {
        return await api.graph(pid as string, signal);
      } catch (e) {
        if (isApiError(e) && e.status === 404 && e.code !== 'project_not_found') return null;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

export function useAnalyzeProject(pid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.analyzeProject(pid),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.graph(pid) }),
  });
}

export interface GraphSummary {
  files: number;
  classes: number;
  functions: number;
  edges: number;
  aiInferred: number;
  dynamic: number;
  stale: number;
}

export function summarizeGraph(res: ProjectGraphResponse | null | undefined): GraphSummary | null {
  if (!res) return null;
  const g = res.graph;
  const count = (pred: (n: UPGNode) => boolean) => g.nodes.filter(pred).length;
  return {
    files: count((n) => n.kind === 'File' || n.kind === 'Module'),
    classes: count((n) => n.kind === 'Class'),
    functions: count((n) => n.kind === 'Function' || n.kind === 'Method'),
    edges: g.edges.filter((e) => e.kind !== 'CONTAINS').length,
    aiInferred: g.edges.filter((e) => e.attrs?.ai_inferred === true).length,
    dynamic: g.edges.filter((e) => e.dynamic).length,
    stale: Object.keys(res.stale ?? {}).length,
  };
}

export function findNode(graph: UPGGraph | null | undefined, id: string): UPGNode | null {
  return graph?.nodes.find((n) => n.id === id) ?? null;
}

export function edgesOf(graph: UPGGraph | null | undefined, id: string): UPGEdge[] {
  if (!graph) return [];
  return graph.edges.filter((e) => e.source === id || e.target === id);
}

/** Поиск сущностей по имени/qualname (для Ctrl K с префиксом @). */
export function searchNodes(graph: UPGGraph | null | undefined, query: string, limit = 30): UPGNode[] {
  if (!graph) return [];
  const q = query.trim().toLowerCase();
  const interesting = graph.nodes.filter((n) => n.kind !== 'Expression' && n.kind !== 'Parameter' && n.kind !== 'Import');
  if (!q) return interesting.slice(0, limit);
  const scored: [number, UPGNode][] = [];
  for (const n of interesting) {
    const name = n.name.toLowerCase();
    const qual = (n.qualname || '').toLowerCase();
    let score = -1;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.includes(q)) score = 2;
    else if (qual.includes(q)) score = 3;
    if (score >= 0) scored.push([score, n]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name));
  return scored.slice(0, limit).map((x) => x[1]);
}

/** Крошка UPG: calculator › evaluator › Evaluator › evaluate. */
export function breadcrumb(node: UPGNode | null): string[] {
  if (!node) return [];
  const q = node.qualname || node.name;
  return q.split('.').filter(Boolean);
}
