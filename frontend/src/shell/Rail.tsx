/** Rail 44: Проект, Поиск, UPG, Git (неактивен с причиной), AI, Входящие, Настройки. */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Folder, GitBranch, Inbox, Network, Search, Settings, Sparkles } from 'lucide-react';
import { IconButton, StatusDot, EmptyState, Button } from '../ds';
import { useAiStatus, useInbox } from '../api/hooks';
import { useLayer } from '../ds/layers';
import { useNotifications } from '../state/notifications';
import { getSelection } from '../upg/selection';
import { useDockRegistry } from './dockRegistry';
import { BC_EVENTS, emitBcEvent, openAiConnectionManager, openCommandPalette } from './events';
import { useShellLocation } from './useShellLocation';

export function Rail() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pid, routePid, studio } = useShellLocation();
  const ai = useAiStatus();
  const inWorkspace = !!routePid && studio !== 'settings';
  const aiConnected = !!ai.data?.enabled && !!ai.data.profile;
  const aiPanel = useDockRegistry((s) => Object.values(s.panels).find((p) => p.region === 'right' && p.id.startsWith('ai')));
  const unread = useNotifications((s) => s.inbox.filter((i) => !i.read).length);
  const serverInbox = useInbox();
  const inboxCount = unread + (serverInbox.data?.length ?? 0);
  const [inboxOpen, setInboxOpen] = useState(false);
  const inboxBtn = useRef<HTMLButtonElement>(null);

  const noWorkspace = inWorkspace ? undefined : t('rail.needWorkspace');

  return (
    <nav className="bc-rail" aria-label={t('rail.label')}>
      <IconButton
        icon={Folder}
        label={t('rail.project')}
        disabledReason={noWorkspace}
        onClick={() => emitBcEvent(BC_EVENTS.toggleRegion, { region: 'left', panelId: 'project' })}
      />
      <IconButton icon={Search} label={t('rail.search')} onClick={() => openCommandPalette('')} />
      <IconButton
        icon={Network}
        label={t('rail.upg')}
        disabledReason={pid ? undefined : t('shell.openProjectFirst')}
        onClick={() => {
          const sel = getSelection();
          if (sel) emitBcEvent(BC_EVENTS.openAllProjections, { entityId: sel.entityId });
          else openCommandPalette('@');
        }}
      />
      <IconButton icon={GitBranch} label={t('rail.git')} disabledReason={t('rail.gitUnavailable')} />
      <IconButton
        icon={Sparkles}
        label={t('rail.ai')}
        onClick={() => {
          if (aiConnected && aiPanel && inWorkspace) emitBcEvent(BC_EVENTS.toggleRegion, { region: 'right', panelId: aiPanel.id });
          else openAiConnectionManager();
        }}
      />
      <span style={{ position: 'relative' }}>
        <IconButton ref={inboxBtn} icon={Inbox} label={t('rail.inbox')} pressed={inboxOpen} onClick={() => setInboxOpen((v) => !v)} />
        {inboxCount > 0 && <span className="bc-rail__badge" aria-hidden="true">{inboxCount > 99 ? '99+' : inboxCount}</span>}
      </span>
      <span className="bc-rail__sep" />
      <IconButton
        icon={Settings}
        label={t('rail.settings')}
        onClick={() => navigate(routePid ? `/p/${encodeURIComponent(routePid)}/settings` : '/settings')}
      />
      {inboxOpen && <InboxPopover anchor={inboxBtn.current} onClose={() => setInboxOpen(false)} />}
    </nav>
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
      style={{ left: (r?.right ?? 44) + 6, top: Math.max(8, Math.min((r?.top ?? 100) - 40, window.innerHeight - 320)) }}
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
