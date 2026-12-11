/**
 * ChangesetReview: файлы, последствия (ImpactList), Monaco DiffEditor, флажок на каждом ханке,
 * «Принять N из M» (атомарно, hunk_ids), «Отклонить», после применения — «Откатить changeset».
 * Конфликт ревизии 409 — честный диалог: ничего не применено. Никакого автоприменения и автоисполнения.
 */
import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, RotateCcw, X } from 'lucide-react';
import { AiBadge, Banner, Button, Checkbox, Dialog, IconButton, SegmentedControl, SkeletonRows, Spinner, useFocusTrap, useLayer } from '../../ds';
import { api } from '../../api/api';
import { ApiError } from '../../api/errors';
import { qk } from '../../api/hooks';
import type { Changeset } from '../../api/types';
import { useProjectGraph } from '../../upg';
import { toast } from '../../state/notifications';
import { useAiT } from '../i18n';
import { aiq } from '../queries';
import { useAiUi } from '../store';
import { applyPayload, conflictOf, emitChangesetEvent, fileStats, hunkStats, impactOf, initialSelection, langOf, toggleFile, totalStats, type ConflictInfo } from './logic';

const MonacoDiff = lazy(() => import('./MonacoDiff'));

/** Если Monaco не загрузился, ревью продолжает работать по ханкам ниже (без падения окна). */
class DiffBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    /* причина уже видна пользователю в fallback; текст ошибки не логируем */
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function ChangesetReviewHost() {
  const review = useAiUi((s) => s.review);
  if (!review) return null;
  return <ChangesetReview key={review.changesetId} pid={review.pid} cid={review.changesetId} />;
}

function ChangesetReview({ pid, cid }: { pid: string; cid: string }) {
  const tr = useAiT();
  const qc = useQueryClient();
  const close = useAiUi((s) => s.closeReview);
  const openReview = useAiUi((s) => s.openReview);
  const q = useQuery({ queryKey: aiq.changeset(pid, cid), queryFn: ({ signal }) => api.getChangeset(pid, cid, signal) });
  const graph = useProjectGraph(pid).data?.graph ?? null;
  const cs = q.data;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<string | null>(null);
  const [sideBySide, setSideBySide] = useState<'side' | 'inline'>('side');
  const [busy, setBusy] = useState<null | 'apply' | 'reject' | 'revert' | 'recreate'>(null);
  const [conflict, setConflict] = useState<ConflictInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useLayer(!conflict, close);
  useFocusTrap(ref, true);

  useEffect(() => {
    if (!cs) return;
    setSelected(initialSelection(cs));
    setFile((f) => f ?? cs.files[0]?.path ?? null);
    // перечитываем выбор только при смене статуса
  }, [cs?.id, cs?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const editable = cs?.status === 'pending' || cs?.status === 'conflict';
  const impact = useMemo(() => (cs ? impactOf(cs, graph) : []), [cs, graph]);
  const current = cs?.files.find((f) => f.path === file) ?? null;

  const afterChange = (next: Changeset, action: 'applied' | 'reverted') => {
    qc.setQueryData(aiq.changeset(pid, cid), next);
    void qc.invalidateQueries({ queryKey: aiq.changesets(pid), exact: true });
    void qc.invalidateQueries({ queryKey: qk.files(pid) });
    void qc.invalidateQueries({ queryKey: ['project', pid, 'file'] });
    void qc.invalidateQueries({ queryKey: qk.graph(pid) });
    void qc.invalidateQueries({ queryKey: qk.project(pid), exact: true });
    void qc.invalidateQueries({ queryKey: qk.revisions(pid) });
    emitChangesetEvent({ projectId: pid, changesetId: cid, action, paths: next.files.map((f) => f.path), revision: next.revision_after });
  };

  const apply = async () => {
    if (!cs) return;
    setBusy('apply');
    setError(null);
    try {
      const next = await api.applyChangeset(pid, cid, applyPayload(cs, selected));
      afterChange(next, 'applied');
      const n = next.hunks.filter((h) => h.accepted).length;
      toast.ok(tr('cs.applied', { n, m: next.hunks.length }), {
        message: tr('cs.appliedDesc', { model: cs.origin.model ?? 'AI' }),
        action: { label: tr('cs.revert'), run: () => void revert() },
      });
    } catch (e) {
      const c = conflictOf(e);
      if (c) {
        setConflict(c);
        void qc.invalidateQueries({ queryKey: aiq.changeset(pid, cid) });
      } else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    setBusy('reject');
    setError(null);
    try {
      const next = await api.rejectChangeset(pid, cid);
      qc.setQueryData(aiq.changeset(pid, cid), next);
      void qc.invalidateQueries({ queryKey: aiq.changesets(pid), exact: true });
      toast.info(tr('cs.rejected'));
      setConflict(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  async function revert() {
    setBusy('revert');
    setError(null);
    try {
      const next = await api.revertChangeset(pid, cid);
      afterChange(next, 'reverted');
      toast.ok(tr('cs.reverted'));
    } catch (e) {
      const c = conflictOf(e);
      setError(c ? tr('cs.revertConflict', { path: c.path ?? '' }) : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  /** Пересоздать на текущей версии файлов — снова только на ревью. */
  const recreate = async () => {
    if (!cs) return;
    setBusy('recreate');
    try {
      const fresh = await api.createChangeset(pid, {
        title: cs.title,
        explanation: cs.explanation,
        origin: cs.origin,
        files: cs.files.map((f) => ({ path: f.path, new_content: f.new_content })),
      });
      await api.rejectChangeset(pid, cid).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: aiq.changesets(pid), exact: true });
      setConflict(null);
      openReview(pid, fresh.id);
    } catch (e) {
      setConflict(null);
      setError(e instanceof ApiError && e.code === 'no_changes' ? tr('cs.noChangesNow') : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const total = cs?.hunks.length ?? 0;
  const stats = cs ? totalStats(cs) : { added: 0, removed: 0 };

  return createPortal(
    <div className="bc-scrim ai-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} className="ai-review" role="dialog" aria-modal="true" aria-labelledby="cs-title" data-testid="cs-review" tabIndex={-1}>
        <header className="ai-aicm__head">
          <AiBadge />
          <h2 id="cs-title" className="ai-aicm__title bc-ellipsis">
            {tr('cs.title', { title: cs?.title ?? cid })}
          </h2>
          {cs && (
            <span className="ai-small ai-muted">
              {cs.origin.model ?? cs.origin.kind} · {new Date(cs.created_at).toLocaleString()} · <span className="ai-mono">+{stats.added} −{stats.removed}</span>
            </span>
          )}
          {cs && <span className={`ai-tag ai-tag--${cs.status}`} data-testid="cs-status">{tr(`cs.status.${cs.status}`)}</span>}
          <span className="ai-grow" />
          <IconButton icon={X} label={tr('common.close')} onClick={close} />
        </header>
        {!cs ? (
          <div className="ai-pad">{q.error ? <Banner kind="err">{(q.error as Error).message}</Banner> : <SkeletonRows rows={8} />}</div>
        ) : (
          <div className="ai-review__body">
            <aside className="ai-review__left">
              <h3 className="ai-h3">{tr('cs.files', { n: cs.files.length })}</h3>
              <ul className="ai-list" data-testid="cs-files">
                {cs.files.map((f) => {
                  const s = fileStats(cs, f.path);
                  const ids = cs.hunks.filter((h) => h.path === f.path).map((h) => h.id);
                  const on = ids.filter((id) => selected.has(id)).length;
                  return (
                    <li key={f.path} className="ai-row">
                      {editable && (
                        <input
                          type="checkbox"
                          aria-label={tr('cs.fileToggle', { path: f.path })}
                          checked={on === ids.length && ids.length > 0}
                          ref={(el) => {
                            if (el) el.indeterminate = on > 0 && on < ids.length;
                          }}
                          onChange={(e) => setSelected(toggleFile(cs, selected, f.path, e.target.checked))}
                        />
                      )}
                      <button type="button" className="ai-list__item" aria-current={f.path === file} onClick={() => setFile(f.path)}>
                        <span className="ai-grow ai-mono bc-ellipsis">{f.path}</span>
                        <span className="ai-small ai-mono">
                          <span className="ai-ok">+{s.added}</span> <span className="ai-err">−{s.removed}</span>
                        </span>
                        <span className="ai-small ai-muted">{tr(`cs.fileStatus.${f.status}`)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <h3 className="ai-h3">{tr('cs.impact')}</h3>
              <ul className="ai-impact ai-small" data-testid="cs-impact">
                {impact.map((l, i) => (
                  <li key={i}>• {tr(l.key, l.vars)}</li>
                ))}
              </ul>
              <p className="ai-small ai-muted">{tr('cs.partialNote')}</p>
              {cs.explanation && (
                <>
                  <h3 className="ai-h3">
                    {tr('cs.explanation')} <AiBadge />
                  </h3>
                  <p className="ai-small ai-pre" data-testid="cs-explanation">{cs.explanation}</p>
                </>
              )}
            </aside>
            <main className="ai-review__center">
              <div className="ai-row ai-row--between">
                <span className="ai-mono ai-small">{current?.path}</span>
                <SegmentedControl<'side' | 'inline'>
                  label={tr('cs.view')}
                  value={sideBySide}
                  onChange={setSideBySide}
                  options={[
                    { value: 'side', label: tr('cs.side') },
                    { value: 'inline', label: tr('cs.inline') },
                  ]}
                />
              </div>
              <div className="ai-review__diff" data-testid="cs-diff">
                {current && (
                  <DiffBoundary fallback={<p className="ai-small ai-muted ai-pad">{tr('cs.diffUnavailable')}</p>}>
                    <Suspense fallback={<Spinner size={16} label={tr('common.loading')} />}>
                      <MonacoDiff original={current.old_content ?? ''} modified={current.new_content ?? ''} language={langOf(current.path)} sideBySide={sideBySide === 'side'} />
                    </Suspense>
                  </DiffBoundary>
                )}
              </div>
              <div className="ai-hunks" data-testid="cs-hunks">
                {cs.hunks
                  .filter((h) => h.path === file)
                  .map((h) => {
                    const s = hunkStats(h);
                    return (
                      <section key={h.id} className={`ai-hunk${selected.has(h.id) ? '' : ' ai-hunk--off'}`} data-testid={`hunk-${h.id}`}>
                        <div className="ai-row">
                          {editable ? (
                            <Checkbox
                              checked={selected.has(h.id)}
                              onChange={(v) => {
                                const next = new Set(selected);
                                if (v) next.add(h.id);
                                else next.delete(h.id);
                                setSelected(next);
                              }}
                              label={<span className="ai-mono">{h.header}</span>}
                              data-testid={`hunk-toggle-${h.id}`}
                            />
                          ) : (
                            <span className="ai-mono ai-small">
                              {h.accepted ? '✓ ' : '✕ '}
                              {h.header}
                            </span>
                          )}
                          <span className="ai-grow" />
                          <span className="ai-small ai-mono">
                            <span className="ai-ok">+{s.added}</span> <span className="ai-err">−{s.removed}</span>
                          </span>
                        </div>
                        <pre className="ai-hunk__lines ai-mono">
                          {h.lines.map((l, i) => (
                            <span key={i} className={l.startsWith('+') ? 'ai-l-add' : l.startsWith('-') ? 'ai-l-del' : 'ai-l-ctx'}>
                              {l}
                              {'\n'}
                            </span>
                          ))}
                        </pre>
                      </section>
                    );
                  })}
              </div>
            </main>
          </div>
        )}
        {cs && (
          <footer className="ai-aicm__foot">
            {error && (
              <Banner kind="err" flush>
                {error}
              </Banner>
            )}
            <span className="ai-small ai-muted">{tr('cs.noAuto')}</span>
            <span className="ai-grow" />
            {editable ? (
              <>
                <Button onClick={() => void reject()} loading={busy === 'reject'} disabled={!!busy} data-testid="cs-reject">
                  {tr('cs.reject')}
                </Button>
                <Button
                  variant="primary"
                  icon={Check}
                  onClick={() => void apply()}
                  loading={busy === 'apply'}
                  disabled={!!busy || selected.size === 0}
                  data-testid="cs-apply"
                >
                  {tr('cs.accept', { n: selected.size, m: total })}
                </Button>
              </>
            ) : cs.status === 'applied' || cs.status === 'partially_applied' ? (
              <Button icon={RotateCcw} onClick={() => void revert()} loading={busy === 'revert'} disabled={!!busy} data-testid="cs-revert">
                {tr('cs.revert')}
              </Button>
            ) : (
              <Button onClick={close}>{tr('common.close')}</Button>
            )}
          </footer>
        )}
      </div>
      <Dialog
        open={!!conflict}
        onClose={() => setConflict(null)}
        title={tr('cs.conflictTitle')}
        description={tr('cs.conflictDesc', { path: conflict?.path ?? '' })}
        footer={
          <>
            <Button onClick={() => setConflict(null)}>{tr('common.close')}</Button>
            <Button variant="danger" onClick={() => void reject()} loading={busy === 'reject'}>
              {tr('cs.reject')}
            </Button>
            <Button variant="primary" onClick={() => void recreate()} loading={busy === 'recreate'} data-testid="cs-recreate">
              {tr('cs.recreate')}
            </Button>
          </>
        }
      >
        <p className="ai-small" data-testid="cs-conflict">{conflict?.message}</p>
        <p className="ai-small ai-muted">{tr('cs.conflictNote')}</p>
      </Dialog>
    </div>,
    document.body,
  );
}
