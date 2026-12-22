/**
 * Проект целиком в Block Studio: указатель определений по всем файлам (строится при первой необходимости и
 * обновляется по версиям файлов), поиск по проекту и переход к определению.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Braces, Search } from 'lucide-react';
import { api } from '../../api/api';
import type { FileMeta } from '../../api/types';
import { getModel } from '../../editor/models';
import { indexStats, searchProject, updateIndex, type ProjectIndex, type ProjectSymbol } from '../../ub/project';

export interface IndexState {
  index: ProjectIndex | null;
  building: boolean;
  progress: { done: number; total: number } | null;
  /** Включить построение (лениво: при первом поиске или переходе к определению). */
  want: () => void;
  /** Дождаться актуального указателя. */
  ready: () => Promise<ProjectIndex>;
}

export function useProjectIndex(pid: string, files: FileMeta[] | undefined): IndexState {
  const [wanted, setWanted] = useState(false);
  const [index, setIndex] = useState<ProjectIndex | null>(null);
  const [building, setBuilding] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const current = useRef<Promise<ProjectIndex> | null>(null);
  const indexRef = useRef<ProjectIndex | null>(null);
  const sig = useMemo(() => (files ?? []).map((f) => `${f.path}@${f.version}`).join('|'), [files]);

  const build = useCallback(() => {
    const list = (files ?? []).map((f) => ({ path: f.path, version: f.version }));
    setBuilding(true);
    const p = updateIndex(
      indexRef.current,
      list,
      async (path) => getModel(pid, path)?.getValue() ?? (await api.readFile(pid, path)).content,
      { onProgress: (done, total) => setProgress({ done, total }) },
    ).then((ix) => {
      indexRef.current = ix;
      setIndex(ix);
      setBuilding(false);
      setProgress(null);
      return ix;
    });
    current.current = p;
    return p;
  }, [pid, files]);

  useEffect(() => {
    indexRef.current = null;
    setIndex(null);
  }, [pid]);
  useEffect(() => {
    if (wanted && files) void build();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, sig]);

  const want = useCallback(() => setWanted(true), []);
  return {
    index,
    building,
    progress,
    want,
    ready: () => {
      setWanted(true);
      return current.current ?? build();
    },
  };
}

export interface ProjectSearchProps {
  ix: IndexState;
  query: string;
  onQuery: (q: string) => void;
  onOpen: (file: string, line: number) => void;
}

export function ProjectSearch({ ix, query, onQuery, onOpen }: ProjectSearchProps) {
  const { t } = useTranslation();
  const { want } = ix;
  useEffect(() => want(), [want]);
  const [q, setQ] = useState(query);
  useEffect(() => setQ(query), [query]);
  // Поиск с небольшой задержкой: на больших проектах не на каждую букву.
  useEffect(() => {
    const id = setTimeout(() => onQuery(q), 150);
    return () => clearTimeout(id);
  }, [q, onQuery]);
  const res = useMemo(() => (ix.index ? searchProject(ix.index, query) : null), [ix.index, query]);
  const stats = ix.index ? indexStats(ix.index) : null;

  const sym = (s: ProjectSymbol) => (
    <button key={`${s.file}:${s.line}:${s.name}`} type="button" className="ubs-hit" onClick={() => onOpen(s.file, s.line)} data-testid="ub-search-symbol">
      {s.kind === 'type' ? <Box size={13} aria-hidden /> : <Braces size={13} aria-hidden />}
      <span className="ubs-hit-name">{s.owner ? <span className="ubs-hit-owner">{s.owner}.</span> : null}{s.name}</span>
      <span className="ubs-hit-loc">{s.file}:{s.line}</span>
    </button>
  );

  return (
    <aside className="ubs-palette ubs-search-panel" aria-label={t('bcUb:project.title')}>
      <label className="ubs-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          autoFocus
          value={q}
          placeholder={t('bcUb:project.placeholder')}
          aria-label={t('bcUb:project.placeholder')}
          data-testid="ub-project-search"
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      <div className="ubs-pal-list" role="list">
        {ix.building && (
          <div className="ubs-pal-none" role="status">
            {ix.progress ? t('bcUb:project.indexing', { done: ix.progress.done, total: ix.progress.total }) : t('bcUb:project.indexingStart')}
          </div>
        )}
        {stats && !query && <div className="ubs-pal-none" data-testid="ub-project-stats">{t('bcUb:project.stats', { count: stats.files, lines: stats.lines, symbols: stats.symbols })}</div>}
        {res && query && res.symbols.length === 0 && res.hits.length === 0 && <div className="ubs-pal-none">{t('bcUb:palette.none')}</div>}
        {res && res.symbols.length > 0 && (
          <>
            <div className="ubs-pack-kicker">{t('bcUb:project.definitions')}</div>
            {res.symbols.map(sym)}
          </>
        )}
        {res && res.hits.length > 0 && (
          <>
            <div className="ubs-pack-kicker">{t('bcUb:project.matches', { count: res.hits.length })}{res.more ? '+' : ''}</div>
            {res.hits.map((h) => (
              <button key={`${h.file}:${h.line}`} type="button" className="ubs-hit ubs-hit--text" onClick={() => onOpen(h.file, h.line)} data-testid="ub-search-hit">
                <span className="ubs-hit-loc">{h.file}:{h.line}</span>
                <code className="ubs-hit-text">{h.text}</code>
              </button>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}
