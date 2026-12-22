/** Входящие: кнопка в шапке и всплывающий список уведомлений. */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { IconButton, StatusDot, EmptyState, Button } from '../ds';
import { useInbox } from '../api/hooks';
import { useLayer } from '../ds/layers';
import { useNotifications } from '../state/notifications';

/** Кнопка «Входящие» в шапке: уведомления и события сервера (бывшая полоса иконок слева убрана). */
export function InboxButton() {
  const { t } = useTranslation();
  const unread = useNotifications((s) => s.inbox.filter((i) => !i.read).length);
  const serverInbox = useInbox();
  const inboxCount = unread + (serverInbox.data?.length ?? 0);
  const [inboxOpen, setInboxOpen] = useState(false);
  const inboxBtn = useRef<HTMLButtonElement>(null);
  return (
    <span className="bc-inbox-btn">
      <IconButton ref={inboxBtn} icon={Inbox} label={t('rail.inbox')} pressed={inboxOpen} onClick={() => setInboxOpen((v) => !v)} />
      {inboxCount > 0 && <span className="bc-rail__badge" aria-hidden="true">{inboxCount > 99 ? '99+' : inboxCount}</span>}
      {inboxOpen && <InboxPopover anchor={inboxBtn.current} onClose={() => setInboxOpen(false)} />}
    </span>
  );
}

function InboxPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const local = useNotifications((s) => s.inbox);
  const markAllRead = useNotifications((s) => s.markAllRead);
  const server = useInbox();
  const ref = useRef<HTMLDivElement>(null);
  useLayer(true, () => {
    onClose();
    anchor?.focus();
  });
  useEffect(() => {
    ref.current?.focus();
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDoc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      markAllRead();
    };
  }, [anchor, onClose, markAllRead]);
  const r = anchor?.getBoundingClientRect();
  const items = server.data ?? [];
  return (
    <div
      ref={ref}
      className="bc-inbox"
      role="dialog"
      aria-label={t('rail.inbox')}
      tabIndex={-1}
      style={{ right: Math.max(8, window.innerWidth - (r?.right ?? window.innerWidth - 8)), top: (r?.bottom ?? 40) + 6 }}
    >
      <div className="bc-label" style={{ padding: '4px 8px' }}>{t('inbox.title')}</div>
      {server.error && <div className="bc-inbox__item bc-faint">{t('inbox.serverUnavailable')}</div>}
      {items.map((i) => (
        <div key={i.id} className="bc-inbox__item">
          <StatusDot status={i.kind === 'run_failed' ? 'err' : i.kind === 'approval' ? 'warn' : 'acc'}>{i.title}</StatusDot>
          <span className="bc-faint bc-mono" style={{ fontSize: 11 }}>
            {i.project_id} · {new Date(i.at).toLocaleString()}
          </span>
          <Button size="sm" variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { onClose(); navigate(`/p/${encodeURIComponent(i.project_id)}/${i.kind === 'approval' ? 'agents' : i.kind === 'run_failed' ? 'exec' : 'code'}`); }}>
            {t('inbox.open')}
          </Button>
        </div>
      ))}
      {local.map((i) => (
        <div key={i.id} className="bc-inbox__item">
          <StatusDot status={i.kind === 'err' ? 'err' : i.kind === 'warn' ? 'warn' : i.kind === 'ok' ? 'ok' : 'acc'}>{i.title}</StatusDot>
          {i.detail && <span className="bc-faint">{i.detail}</span>}
          <span className="bc-faint bc-mono" style={{ fontSize: 11 }}>{new Date(i.at).toLocaleTimeString()}</span>
        </div>
      ))}
      {items.length === 0 && local.length === 0 && <EmptyState icon={Inbox} title={t('inbox.empty')} />}
    </div>
  );
}
