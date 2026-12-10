/**
 * RecoveryPanel: восстановление проекта из ревизии (GET /revisions, POST /restore).
 * Восстановление не стирает историю — backend создаёт новую ревизию.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, RefreshCw, RotateCcw } from 'lucide-react';
import { Banner, Button, Dialog, EmptyState, SkeletonRows, Chip } from '../../ds';
import { useProject, useRestoreRevision, useRevisions } from '../../api/hooks';
import { useUiStore } from '../../state/ui';
import { toast } from '../../state/notifications';
import { errorText } from './actions';
import { formatFull } from './format';

export interface RecoveryPanelProps {
  pid: string | null;
  open: boolean;
  onClose: () => void;
}

export function RecoveryPanel({ pid, open, onClose }: RecoveryPanelProps) {
  const { t } = useTranslation();
  const lang = useUiStore((s) => s.language);
  const revisions = useRevisions(open ? pid : null);
  const project = useProject(open ? pid : null);
  const restore = useRestoreRevision();
  const [selected, setSelected] = useState<number | null>(null);
  const current = project.data?.revision ?? null;
  const list = useMemo(() => [...(revisions.data ?? [])].sort((a, b) => b.revision - a.revision), [revisions.data]);
  const reset = restore.reset;

  useEffect(() => {
    if (open) {
      setSelected(null);
      reset();
    }
  }, [open, pid, reset]);

  if (!pid) return null;
  const chosen = list.find((r) => r.revision === selected) ?? null;

  const doRestore = async () => {
    if (!chosen) return;
    try {
      const p = await restore.mutateAsync({ pid, revision: chosen.revision });
      toast.ok(t('hub.recovery.done', { rev: chosen.revision }), { message: t('hub.recovery.newRevision', { rev: p.revision }) });
      onClose();
    } catch {
      /* ошибка показана в панели */
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('hub.recovery.title', { pid })}
      description={t('hub.recovery.desc')}
      width={640}
      dismissible={!restore.isPending}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            icon={RotateCcw}
            loading={restore.isPending}
            disabledReason={!chosen ? t('hub.recovery.pick') : chosen.revision === current ? t('hub.recovery.isCurrent') : undefined}
            onClick={() => void doRestore()}
            data-testid="restore-submit"
          >
            {chosen ? t('hub.recovery.restoreRev', { rev: chosen.revision }) : t('hub.recovery.restore')}
          </Button>
        </>
      }
    >
      {revisions.isLoading && <SkeletonRows rows={4} />}
      {revisions.error && (
        <Banner kind="err" title={t('hub.recovery.loadFailed')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void revisions.refetch()}>{t('common.retry')}</Button>}>
          {errorText(revisions.error)}
        </Banner>
      )}
      {revisions.data && list.length === 0 && <EmptyState icon={History} title={t('hub.recovery.empty')} />}
      {list.length > 0 && (
        <div className="bc-hub-revs" role="radiogroup" aria-label={t('hub.recovery.list')}>
          {list.map((r) => (
            <label key={r.revision} className="bc-hub-rev" data-selected={selected === r.revision || undefined}>
              <input type="radio" name="bc-revision" checked={selected === r.revision} onChange={() => setSelected(r.revision)} />
              <span className="bc-hub-rev__main">
                <span className="bc-hub-rev__head">
                  <span className="bc-mono">#{r.revision}</span>
                  <span className="bc-ellipsis">{r.message || t('hub.recovery.noMessage')}</span>
                  {r.revision === current && <Chip dot="ok">{t('hub.recovery.current')}</Chip>}
                </span>
                <span className="bc-faint">
                  {formatFull(r.at, lang)} · {t(`hub.recovery.source.${r.source}`, { defaultValue: r.source })} · {t('hub.recovery.files', { count: r.files.length })}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      {chosen && chosen.files.length > 0 && (
        <div className="bc-hub-rev-files">
          <div className="bc-label">{t('hub.recovery.filesOf', { rev: chosen.revision })}</div>
          <ul className="bc-hub-problems">
            {chosen.files.slice(0, 30).map((f) => (
              <li key={f} className="bc-mono">{f}</li>
            ))}
            {chosen.files.length > 30 && <li className="bc-faint">{t('hub.recovery.more', { count: chosen.files.length - 30 })}</li>}
          </ul>
        </div>
      )}
      {restore.error && <Banner kind="err" title={t('hub.recovery.failed')}>{errorText(restore.error)}</Banner>}
    </Dialog>
  );
}
