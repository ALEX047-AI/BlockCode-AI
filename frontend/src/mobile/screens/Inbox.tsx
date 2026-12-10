/**
 * Mob-1 / Mob-4: Входящие — всё, что требует решения (/inbox: changesets на ревью, упавшие запуски,
 * ожидающие одобрения агенты) и уведомления этой сессии; настройки уведомлений по типам.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, Check, Inbox, RefreshCw, Sparkles, X } from 'lucide-react';
import { Banner, Button, EmptyState, SegmentedControl, SkeletonRows, StatusDot, Switch } from '../../ds';
import { api } from '../../api/api';
import { qk, useInbox } from '../../api/hooks';
import type { InboxItem } from '../../api/types';
import { useNotifications } from '../../state/notifications';
import { safeStorage } from '../../state/storage';
import { useMt } from '../i18n';
import { AppBar, ListRow, SectionTitle, errText } from '../ui';

type Filter = 'all' | 'review' | 'errors' | 'notes';

export const NOTIFY_KEY = 'bc.mobile.notify.v1';
export type NotifyPrefs = Record<InboxItem['kind'] | 'ai_status', boolean>;
const DEFAULT_PREFS: NotifyPrefs = { changeset: true, run_failed: true, approval: true, ai_status: false };

function readPrefs(): Partial<NotifyPrefs> {
  try {
    const raw = safeStorage.getItem(NOTIFY_KEY);
    return typeof raw === 'string' ? (JSON.parse(raw) as Partial<NotifyPrefs>) : {};
  } catch {
    return {};
  }
}

export function filterInbox(items: InboxItem[], f: Filter, prefs: NotifyPrefs): InboxItem[] {
  return items.filter((i) => prefs[i.kind] !== false && (f === 'all' || (f === 'review' && (i.kind === 'changeset' || i.kind === 'approval')) || (f === 'errors' && i.kind === 'run_failed')));
}

export default function InboxScreen() {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const inbox = useInbox();
  const local = useNotifications((s) => s.inbox);
  const markAllRead = useNotifications((s) => s.markAllRead);
  const [filter, setFilter] = useState<Filter>('all');
  const [prefs, setPrefs] = useState<NotifyPrefs>(() => ({ ...DEFAULT_PREFS, ...readPrefs() }));
  const approve = useMutation({
    mutationFn: ({ id, ok }: { id: string; ok: boolean }) => api.approveWorkflowRun(id, ok),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.inbox }),
  });
  const items = filterInbox(inbox.data ?? [], filter, prefs);
  const setPref = (k: keyof NotifyPrefs, v: boolean) => {
    const next = { ...prefs, [k]: v };
    setPrefs(next);
    void safeStorage.setItem(NOTIFY_KEY, JSON.stringify(next));
  };
  const openItem = (i: InboxItem) => {
    const base = `/p/${encodeURIComponent(i.project_id)}`;
    if (i.kind === 'changeset') navigate(`${base}/code?tab=ai&cs=${encodeURIComponent(i.ref)}`);
    else if (i.kind === 'run_failed') navigate(`${base}/exec?run=${encodeURIComponent(i.ref)}`);
    else navigate(`${base}/agents`);
  };
  const count = (inbox.data ?? []).length;
  return (
    <div className="bc-m-screen" data-testid="m-inbox">
      <AppBar title={mt('inbox.title')} subtitle={mt('inbox.count', { count })} actions={<Button size="lg" icon={RefreshCw} aria-label={mt('common.refresh')} onClick={() => void inbox.refetch()} />} />
      <div className="bc-m-pad">
        <SegmentedControl
          label={mt('inbox.filter')}
          value={filter}
          onChange={(v) => {
            setFilter(v);
            if (v === 'notes') markAllRead();
          }}
          options={[
            { value: 'all', label: mt('inbox.all') },
            { value: 'review', label: mt('inbox.review') },
            { value: 'errors', label: mt('inbox.errors') },
            { value: 'notes', label: mt('inbox.notes') },
          ]}
        />
      </div>
      <div className="bc-m-scroll" data-m-scroll>
        {filter !== 'notes' && (
          <>
            {inbox.isLoading && <div className="bc-m-pad"><SkeletonRows rows={4} height={40} /></div>}
            {inbox.error && <div className="bc-m-pad"><Banner kind="err" title={mt('inbox.failed')}>{errText(inbox.error)}</Banner></div>}
            {!inbox.isLoading && !inbox.error && items.length === 0 && <EmptyState icon={Inbox} title={mt('inbox.empty')} />}
            <div role="list" data-testid="m-inbox-list">
              {items.map((i) => (
                <div key={i.id} role="listitem">
                  <ListRow
                    icon={i.kind === 'changeset' ? Sparkles : i.kind === 'run_failed' ? Activity : Bot}
                    title={<StatusDot status={i.kind === 'run_failed' ? 'err' : 'warn'}>{i.title}</StatusDot>}
                    subtitle={`${mt(`inbox.kind.${i.kind}`)} · ${i.project_id}${i.at ? ` · ${new Date(i.at).toLocaleString()}` : ''}`}
                    trailing={i.kind === 'changeset' ? <span className="bc-m-ai-tag">AI</span> : undefined}
                    chevron
                    onTap={() => openItem(i)}
                  />
                  {i.kind === 'approval' && (
                    <div className="bc-m-pad bc-m-sheetactions">
                      <Button size="lg" icon={X} variant="danger" loading={approve.isPending} onClick={() => approve.mutate({ id: i.ref, ok: false })}>{mt('inbox.reject')}</Button>
                      <Button size="lg" icon={Check} variant="primary" loading={approve.isPending} onClick={() => approve.mutate({ id: i.ref, ok: true })}>{mt('inbox.approve')}</Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {approve.error && <div className="bc-m-pad"><Banner kind="err">{errText(approve.error)}</Banner></div>}
          </>
        )}
        {filter === 'notes' && (
          <>
            {local.length === 0 && <EmptyState icon={Inbox} title={mt('inbox.noNotes')} />}
            {local.map((n) => (
              <ListRow key={n.id} title={<StatusDot status={n.kind === 'err' ? 'err' : n.kind === 'warn' ? 'warn' : n.kind === 'ok' ? 'ok' : 'acc'}>{n.title}</StatusDot>} subtitle={[n.detail, new Date(n.at).toLocaleTimeString()].filter(Boolean).join(' · ')} />
            ))}
            <SectionTitle>{mt('inbox.settings')}</SectionTitle>
            <div className="bc-m-pad bc-m-stack" data-testid="m-notify-prefs">
              {(Object.keys(DEFAULT_PREFS) as (keyof NotifyPrefs)[]).map((k) => (
                <Switch key={k} checked={prefs[k]} onChange={(v) => setPref(k, v)} label={mt(`inbox.pref.${k}`)} />
              ))}
              <p className="bc-faint bc-m-para">{mt('inbox.pushNote')}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
