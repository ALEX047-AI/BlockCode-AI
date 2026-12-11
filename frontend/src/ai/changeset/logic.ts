/** Логика ревью changeset: статистика ханков, частичный выбор, последствия (ImpactList), конфликт ревизии. */
import { ApiError } from '../../api/errors';
import type { Changeset, ChangesetHunk, UPGGraph } from '../../api/types';

export function hunkStats(h: ChangesetHunk): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of h.lines) {
    if (l.startsWith('+')) added++;
    else if (l.startsWith('-')) removed++;
  }
  return { added, removed };
}

export function fileStats(cs: Changeset, path: string): { added: number; removed: number; hunks: number } {
  const hs = cs.hunks.filter((h) => h.path === path);
  return hs.reduce((a, h) => {
    const s = hunkStats(h);
    return { added: a.added + s.added, removed: a.removed + s.removed, hunks: a.hunks + 1 };
  }, { added: 0, removed: 0, hunks: 0 });
}

export function totalStats(cs: Changeset): { added: number; removed: number } {
  return cs.hunks.reduce((a, h) => {
    const s = hunkStats(h);
    return { added: a.added + s.added, removed: a.removed + s.removed };
  }, { added: 0, removed: 0 });
}

/** Начальный выбор: для ожидающего — все ханки, для обработанного — принятые. */
export function initialSelection(cs: Changeset): Set<string> {
  if (cs.status === 'pending' || cs.status === 'conflict') return new Set(cs.hunks.map((h) => h.id));
  return new Set(cs.hunks.filter((h) => h.accepted).map((h) => h.id));
}

/** hunk_ids для apply: undefined — все (атомарно целиком), иначе выбранные. */
export function applyPayload(cs: Changeset, selected: Set<string>): string[] | undefined {
  if (selected.size === cs.hunks.length) return undefined;
  return cs.hunks.filter((h) => selected.has(h.id)).map((h) => h.id);
}

export function toggleFile(cs: Changeset, selected: Set<string>, path: string, on: boolean): Set<string> {
  const next = new Set(selected);
  for (const h of cs.hunks) {
    if (h.path !== path) continue;
    if (on) next.add(h.id);
    else next.delete(h.id);
  }
  return next;
}

export function isTestPath(p: string): boolean {
  return /(^|\/)tests?\//.test(p) || /(^|\/)test_[^/]*\.py$/.test(p) || /_test\.py$/.test(p);
}

export interface ImpactLine {
  kind: 'blocks' | 'map' | 'tests' | 'delete' | 'add' | 'origin';
  key: string;
  vars: Record<string, string | number>;
}

/** Последствия принятия — честно из файлов changeset и графа UPG (если он построен). */
export function impactOf(cs: Changeset, graph: UPGGraph | null | undefined): ImpactLine[] {
  const out: ImpactLine[] = [];
  for (const f of cs.files) {
    if (f.status === 'deleted') out.push({ kind: 'delete', key: 'impact.delete', vars: { path: f.path } });
    if (f.status === 'added') out.push({ kind: 'add', key: 'impact.add', vars: { path: f.path } });
    if (f.path.endsWith('.py') && !isTestPath(f.path)) out.push({ kind: 'blocks', key: 'impact.blocks', vars: { path: f.path } });
    if (graph) {
      const n = graph.nodes.filter((x) => x.file === f.path).length;
      if (n > 0) out.push({ kind: 'map', key: 'impact.map', vars: { path: f.path, n } });
    }
  }
  if (!graph && cs.files.some((f) => f.path.endsWith('.py'))) out.push({ kind: 'map', key: 'impact.mapUnknown', vars: {} });
  const tests = cs.files.filter((f) => isTestPath(f.path));
  if (tests.length) out.push({ kind: 'tests', key: 'impact.tests', vars: { n: tests.length } });
  if (cs.origin.kind === 'ai') out.push({ kind: 'origin', key: 'impact.origin', vars: { model: cs.origin.model ?? '—' } });
  return out;
}

export interface ConflictInfo {
  path?: string;
  message: string;
}

/** 409 revision_conflict → сведения для честного диалога. */
export function conflictOf(e: unknown): ConflictInfo | null {
  if (!(e instanceof ApiError) || e.status !== 409 || e.code !== 'revision_conflict') return null;
  const d = (e.details ?? {}) as { path?: string; paths?: string[] };
  return { path: d.path ?? d.paths?.[0], message: e.message };
}

export function langOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return { py: 'python', js: 'javascript', ts: 'typescript', tsx: 'typescript', json: 'json', md: 'markdown', html: 'html', css: 'css', yml: 'yaml', yaml: 'yaml', toml: 'ini' }[ext] ?? 'plaintext';
}

/** Событие для студий: changeset применён/откатан — перечитать файлы и граф. */
export const CHANGESET_EVENT = 'bc:changeset-applied';
export interface ChangesetEventDetail {
  projectId: string;
  changesetId: string;
  action: 'applied' | 'reverted';
  paths: string[];
  revision?: number | null;
}

export function emitChangesetEvent(d: ChangesetEventDetail): void {
  window.dispatchEvent(new CustomEvent<ChangesetEventDetail>(CHANGESET_EVENT, { detail: d }));
}

/** Подписка студий: onChangesetApplied((d) => refetch(d.paths)). */
export function onChangesetApplied(fn: (d: ChangesetEventDetail) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<ChangesetEventDetail>).detail);
  window.addEventListener(CHANGESET_EVENT, h);
  return () => window.removeEventListener(CHANGESET_EVENT, h);
}
