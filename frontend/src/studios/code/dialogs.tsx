/**
 * Диалоги Code Studio: конфликт сохранения 409 (моя / входящая / обе / AI: объяснить), история файла
 * (DiffEditor «было/стало» и восстановление), закрытие несохранённой вкладки, peek-карточка F12.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Blocks, GitMerge, Map as MapIcon, RotateCcw, Sparkles } from 'lucide-react';
import { Banner, Button, Chip, Dialog, SkeletonRows } from '../../ds';
import { useFocusTrap, useLayer } from '../../ds';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import { askAi } from '../../shell/events';
import { availability, reveal, useProjectGraph } from '../../upg';
import { DiffView } from '../../editor/DiffView';
import { languageOf } from '../../editor/monaco';
import { getModel, replaceModelText } from '../../editor/models';
import { mergeBoth } from '../../sync';
import { useCodeStudio } from './store';
import { acceptTheirs, openPath, resolveConflictWith, saveFile } from './fileOps';

/* ------------------------------------------------------------ конфликт 409 */

export function ConflictDialog({ pid }: { pid: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const conflict = useCodeStudio((s) => s.conflict);
  const setConflict = useCodeStudio((s) => s.setConflict);
  const [merged, setMerged] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edited = useRef<string | null>(null);
  useEffect(() => {
    setMerged(null);
    edited.current = null;
  }, [conflict]);
  if (!conflict) return null;
  const close = () => setConflict(null);
  const right = merged ?? conflict.mine;
  const saveRight = async () => {
    setBusy(true);
    const ok = await resolveConflictWith(pid, qc, edited.current ?? right, conflict.theirs.version, conflict.path);
    setBusy(false);
    if (ok) close();
  };
  return (
    <Dialog
      open
      onClose={close}
      width={980}
      title={t('bcCode:conflict.title', { path: conflict.path })}
      description={t('bcCode:conflict.desc')}
      footer={
        <>
          <Button icon={Sparkles} variant="ai" onClick={() => askAi(t('bcCode:conflict.askAi', { path: conflict.path }))}>{t('bcCode:conflict.explain')}</Button>
          <span style={{ flex: 1 }} />
          <Button onClick={() => { acceptTheirs(pid, conflict.path, conflict.theirs); close(); }}>{t('bcCode:conflict.theirs')}</Button>
          <Button icon={GitMerge} onClick={() => { const m = mergeBoth(conflict.theirs.content, conflict.mine); edited.current = m; setMerged(m); }}>{t('bcCode:conflict.both')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void saveRight()}>{merged ? t('bcCode:conflict.saveMerged') : t('bcCode:conflict.mine')}</Button>
        </>
      }
    >
      {merged && <Banner kind="info">{t('bcCode:conflict.mergedNote')}</Banner>}
      <DiffView
        original={conflict.theirs.content}
        modified={right}
        language={languageOf(conflict.path)}
        originalLabel={t('bcCode:conflict.theirsLabel')}
        modifiedLabel={merged ? t('bcCode:conflict.mergedLabel') : t('bcCode:conflict.mineLabel')}
        editable
        onModifiedChange={(v) => { edited.current = v; }}
        height={420}
      />
    </Dialog>
  );
}

/* -------------------------------------------------------- история файла */

export function HistoryDialog({ pid }: { pid: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = useCodeStudio((s) => s.historyFor);
  const setKey = useCodeStudio((s) => s.setHistoryFor);
  const [path, snapshotId] = key?.includes('\u0000') ? key.split('\u0000') : [key, null];
  const list = useQuery({
    queryKey: ['project', pid, 'file-history-dialog', path],
    queryFn: ({ signal }) => api.fileHistory(pid, path as string, signal),
    enabled: !!path && !snapshotId,
  });
  const chosen = snapshotId ?? (list.data ? [...list.data].sort((a, b) => b.at.localeCompare(a.at))[0]?.id ?? null : null);
  const snap = useQuery({
    queryKey: ['project', pid, 'snapshot', chosen],
    queryFn: ({ signal }) => api.fileSnapshot(pid, String(chosen), signal),
    enabled: !!chosen,
  });
  const [busy, setBusy] = useState(false);
  if (!key || !path) return null;
  const current = getModel(pid, path)?.getValue() ?? '';
  const restore = async () => {
    const model = getModel(pid, path);
    if (!model || !snap.data) return;
    setBusy(true);
    replaceModelText(model, snap.data.content);
    await saveFile(pid, path, qc, { force: true });
    setBusy(false);
    setKey(null);
  };
  return (
    <Dialog
      open
      onClose={() => setKey(null)}
      width={980}
      title={t('bcCode:history.dialogTitle', { path })}
      description={snap.data ? t('bcCode:history.dialogDesc', { at: new Date(snap.data.at).toLocaleString(), source: snap.data.source }) : undefined}
      footer={
        <>
          <Button onClick={() => setKey(null)}>{t('common.close')}</Button>
          <Button variant="primary" icon={RotateCcw} loading={busy} disabledReason={snap.data ? undefined : t('bcCode:history.nothing')} onClick={() => void restore()}>
            {t('bcCode:history.restore')}
          </Button>
        </>
      }
    >
      {(list.isLoading || snap.isLoading) && <SkeletonRows rows={6} />}
      {!chosen && list.data && <Banner kind="info">{t('bcCode:history.empty')}</Banner>}
      {snap.error && <Banner kind="err" title={t('bcCode:history.failed')}>{isApiError(snap.error) ? snap.error.message : ''}</Banner>}
      {snap.data && (
        <DiffView
          original={snap.data.content}
          modified={current}
          language={languageOf(path)}
          originalLabel={t('bcCode:history.was')}
          modifiedLabel={t('bcCode:history.now')}
          height={440}
        />
      )}
    </Dialog>
  );
}

/* --------------------------------------------- закрытие несохранённой вкладки */

export function CloseDirtyDialog({ path, onSave, onDiscard, onCancel }: { path: string; onSave: () => void; onDiscard: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onClose={onCancel}
      title={t('bcCode:closeDirty.title')}
      footer={
        <>
          <Button onClick={onCancel}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={onDiscard}>{t('bcCode:closeDirty.discard')}</Button>
          <Button variant="primary" onClick={onSave}>{t('common.save')}</Button>
        </>
      }
    >
      <p style={{ margin: 0 }}>{t('bcCode:closeDirty.text', { path })}</p>
    </Dialog>
  );
}

/* ---------------------------------------------------------- peek F12 */

export function PeekCard({ pid }: { pid: string }) {
  const { t } = useTranslation();
  const peek = useCodeStudio((s) => s.peek);
  const setPeek = useCodeStudio((s) => s.setPeek);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  const ref = useRef<HTMLDivElement>(null);
  useLayer(!!peek, () => setPeek(null));
  useFocusTrap(ref, !!peek);
  useEffect(() => {
    if (!peek) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setPeek(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [peek, setPeek]);
  if (!peek) return null;
  const { node } = peek;
  const map = availability('map', node.id, graph);
  const blocks = availability('blocks', node.id, graph);
  const reason = (a: true | string) => (a === true ? undefined : t(a));
  const left = Math.min(peek.x, window.innerWidth - 380);
  const top = Math.min(peek.y, window.innerHeight - 200);
  return (
    <div ref={ref} className="bc-peek" role="dialog" aria-label={t('bcCode:peek.title')} style={{ left, top }} data-testid="peek-card">
      <div className="bc-peek__head">
        <Chip>{node.kind}</Chip>
        <strong className="bc-mono">{node.qualname || node.name}</strong>
      </div>
      <div className="bc-mono bc-faint" style={{ fontSize: 12 }}>
        {node.file}:{node.range?.line ?? 1}
      </div>
      {peek.preview && <pre className="bc-peek__code">{peek.preview}</pre>}
      <div className="bc-peek__actions">
        <Button size="sm" variant="primary" icon={ArrowRight} onClick={() => { setPeek(null); if (node.file) openPath(node.file, { line: node.range?.line ?? 1 }); }}>
          {t('bcCode:peek.go')}
        </Button>
        <Button size="sm" icon={MapIcon} disabledReason={reason(map)} onClick={() => { setPeek(null); void reveal(node.id, 'map', { pid }); }}>
          {t('bcCode:peek.onMap')}
        </Button>
        <Button size="sm" icon={Blocks} disabledReason={reason(blocks)} onClick={() => { setPeek(null); void reveal(node.id, 'blocks', { pid }); }}>
          {t('bcCode:peek.inBlocks')}
        </Button>
      </div>
      <div className="bc-faint" style={{ fontSize: 11 }}>{t('bcCode:peek.via')}</div>
    </div>
  );
}
