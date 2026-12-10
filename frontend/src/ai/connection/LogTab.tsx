/** Вкладка «Журнал»: время, профиль, операция, статус, длительность — без промптов, кода и ключей. */
import { RefreshCw } from 'lucide-react';
import { Button, EmptyState, SkeletonRows } from '../../ds';
import { useAiT } from '../i18n';
import type { AiProfileX } from '../aiApi';
import { useLogs } from '../queries';
import { statusTone } from './model';

export function LogTab({ profiles }: { profiles: AiProfileX[] }) {
  const tr = useAiT();
  const q = useLogs(true);
  const name = (id?: string | null) => (id ? profiles.find((p) => p.id === id)?.name ?? id : '—');
  return (
    <div className="ai-form" data-testid="aicm-tab-log">
      <div className="ai-row ai-row--between">
        <p className="ai-small ai-muted">{tr('log.note')}</p>
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void q.refetch()}>
          {tr('log.refresh')}
        </Button>
      </div>
      {q.isLoading ? (
        <SkeletonRows rows={6} />
      ) : !q.data?.length ? (
        <EmptyState title={tr('log.empty')} />
      ) : (
        <div className="bc-table-wrap">
          <table className="bc-table" aria-label={tr('log.table')}>
            <thead>
              <tr>
                <th scope="col">{tr('log.col.at')}</th>
                <th scope="col">{tr('log.col.profile')}</th>
                <th scope="col">{tr('log.col.op')}</th>
                <th scope="col">{tr('log.col.status')}</th>
                <th scope="col" style={{ textAlign: 'right' }}>{tr('log.col.ms')}</th>
                <th scope="col">{tr('log.col.detail')}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((e, i) => (
                <tr key={e.id ?? i}>
                  <td className="ai-mono ai-nowrap">{formatTime(e.at)}</td>
                  <td>{name(e.profile_id)}</td>
                  <td className="ai-mono">{e.operation}</td>
                  <td>
                    <span className={`bc-dot bc-dot--${statusTone(e.status)}`} aria-hidden="true" /> {e.status}
                  </td>
                  <td className="ai-mono" style={{ textAlign: 'right' }}>{e.latency_ms ?? '—'}</td>
                  <td className="ai-small ai-muted">{e.detail ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === today.toDateString()) return hm;
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`;
}
