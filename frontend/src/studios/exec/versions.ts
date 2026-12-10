/**
 * VersionBadge и сопоставление строк (BC-TC-076): если file_versions запуска ≠ текущим версиям,
 * берём исходную версию файла из истории (GET files/history → snapshot), анализируем обе версии
 * (POST /analyze, без сохранения) и сопоставляем строки через UPG (функция → смещение).
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/api';
import { useFiles } from '../../api/hooks';
import type { UPGGraph } from '../../api/types';
import { changedFiles, deletedFiles, mapLine, type LineMapping, type RunState } from './model';

export function useVersionDiff(pid: string, run: RunState) {
  const files = useFiles(pid);
  return useMemo(() => {
    const list = files.data ?? [];
    if (!run.runId || list.length === 0) return { changed: [] as string[], deleted: [] as string[] };
    return { changed: changedFiles(run, list), deleted: deletedFiles(run, list) };
  }, [files.data, run]);
}

export interface FileMappingState {
  loading: boolean;
  oldGraph: UPGGraph | null;
  curGraph: UPGGraph | null;
  noSnapshot: boolean;
  map: (func: string, line: number) => LineMapping;
}

/** Графы старой и текущей версии одного файла для сопоставления строк. */
export function useFileMapping(pid: string, file: string | null, oldVersion: string | null, enabled: boolean): FileMappingState {
  const q = useQuery({
    queryKey: ['exec', 'version-map', pid, file, oldVersion],
    enabled: enabled && !!file && !!oldVersion,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const path = file as string;
      const [history, current] = await Promise.all([api.fileHistory(pid, path, signal), api.readFile(pid, path, signal)]);
      const snap = history.find((h) => h.version === oldVersion);
      const curRes = await api.analyze({ [path]: current.content }, pid);
      if (!snap) return { old: null as UPGGraph | null, cur: curRes.graph, noSnapshot: true };
      const old = await api.fileSnapshot(pid, String(snap.id), signal);
      const oldRes = await api.analyze({ [path]: old.content }, pid);
      return { old: oldRes.graph, cur: curRes.graph, noSnapshot: false };
    },
  });
  return useMemo(() => {
    const oldGraph = q.data?.old ?? null;
    const curGraph = q.data?.cur ?? null;
    return {
      loading: q.isLoading && q.fetchStatus !== 'idle',
      oldGraph,
      curGraph,
      noSnapshot: !!q.data?.noSnapshot,
      map: (func: string, line: number) => mapLine(oldGraph, curGraph, file ?? '', func, line),
    };
  }, [q.data, q.isLoading, q.fetchStatus, file]);
}
