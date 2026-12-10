/** История changesets проекта (все источники: AI, пользователь, App Builder). */
import { RefreshCw } from 'lucide-react';
import { AiBadge, Button, EmptyState, SkeletonRows } from '../../ds';
import { useAiT } from '../i18n';
import { useChangesets } from '../queries';
import { useAiUi } from '../store';
import { totalStats } from './logic';

export function ChangesetHistory({ pid }: { pid: string }) {
  const tr = useAiT();
  const q = useChangesets(pid);
  const openReview = useAiUi((s) => s.openReview);
  if (q.isLoading) return <SkeletonRows rows={5} />;
  const list = [...(q.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <div className="ai-thread" data-testid="cs-history">
      <div className="ai-row ai-row--between ai-pad">
        <span className="ai-small ai-muted">{tr('cs.historyNote')}</span>
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void q.refetch()}>
          {tr('log.refresh')}
        </Button>
      </div>
      {!list.length ? (
        <EmptyState title={tr('cs.historyEmpty')} />
      ) : (
        <ul className="ai-list">
          {list.map((cs) => {
            const s = totalStats(cs);
            return (
              <li key={cs.id}>
                <button type="button" className="ai-list__item" onClick={() => openReview(pid, cs.id)} data-testid={`cs-item-${cs.id}`}>
                  {cs.origin.kind === 'ai' && <AiBadge />}
                  <span className="ai-grow bc-ellipsis">
                    {cs.title}
                    <span className="ai-small ai-muted ai-block">
                      {cs.origin.model ?? cs.origin.kind} · {new Date(cs.created_at).toLocaleString()} · {tr('cs.filesShort', { n: cs.files.length })} · +{s.added} −{s.removed}
                    </span>
                  </span>
                  <span className={`ai-tag ai-tag--${cs.status}`}>{tr(`cs.status.${cs.status}`)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
