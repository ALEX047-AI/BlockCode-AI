/**
 * Mobile Workspace (< 768) — БАЗОВАЯ оболочка фундамента.
 * Отдельный shell: AppBar сверху, 5 вкладок снизу (Проекты · Входящие · Код · Карта · AI).
 * Мобильные студии (Mob-1…7) реализует инженер мобильной версии; до этого рабочие
 * маршруты проекта показывают честную заглушку, а Hub и настройки работают как есть.
 */
import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Code, FolderOpen, Inbox, Map as MapIcon, Smartphone, Sparkles } from 'lucide-react';
import { Button, EmptyState, Icon, Sheet, StatusDot, ToastViewport, type LucideIcon } from '../ds';
import { useInbox } from '../api/hooks';
import { useNotifications } from '../state/notifications';
import { BackendBanner } from '../shell/BackendBanner';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { openAiConnectionManager } from '../shell/events';
import { useShellLocation } from '../shell/useShellLocation';
import { studioMeta } from '../shell/studios';
import '../shell/shell.css';
import './mobile.css';

type TabId = 'projects' | 'inbox' | 'code' | 'map' | 'ai';

interface TabDef {
  id: TabId;
  icon: LucideIcon;
  labelKey: string;
}

const TABS: TabDef[] = [
  { id: 'projects', icon: FolderOpen, labelKey: 'mobile.tabs.projects' },
  { id: 'inbox', icon: Inbox, labelKey: 'mobile.tabs.inbox' },
  { id: 'code', icon: Code, labelKey: 'mobile.tabs.code' },
  { id: 'map', icon: MapIcon, labelKey: 'mobile.tabs.map' },
  { id: 'ai', icon: Sparkles, labelKey: 'mobile.tabs.ai' },
];

export default function MobileShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { studio, routePid, pid } = useShellLocation();
  const [inboxOpen, setInboxOpen] = useState(false);
  const inWorkspace = !!routePid && studio !== 'settings';

  const active: TabId | null = inboxOpen
    ? 'inbox'
    : studio === 'hub'
      ? 'projects'
      : studio === 'code'
        ? 'code'
        : studio === 'map'
          ? 'map'
          : null;

  const onTab = (id: TabId) => {
    if (id === 'projects') navigate('/');
    else if (id === 'inbox') setInboxOpen(true);
    else if (id === 'ai') openAiConnectionManager();
    else if (pid) navigate(`/p/${encodeURIComponent(pid)}/${id}`);
    else navigate('/');
  };

  const title = inWorkspace && studio && studio !== 'onboarding' ? `${t(studioMeta(studio).labelKey)} · ${routePid}` : 'BlockCode';

  return (
    <div className="bc-shell bc-mobile" data-shell="mobile">
      <header className="bc-mobile__appbar">
        <span className="bc-ellipsis">{title}</span>
      </header>
      <BackendBanner />
      <main className="bc-mobile__content" id="bc-main">
        <ErrorBoundary resetKey={location.pathname}>
          {inWorkspace ? (
            <EmptyState
              icon={Smartphone}
              title={t('mobile.pendingTitle')}
              description={t('mobile.pendingDesc')}
              actions={<Button onClick={() => navigate('/')}>{t('workspace.toHub')}</Button>}
            />
          ) : (
            <Outlet />
          )}
        </ErrorBoundary>
      </main>
      <nav className="bc-mobile__tabs" aria-label={t('mobile.tabsLabel')}>
        {TABS.map((tab) => {
          const needsProject = (tab.id === 'code' || tab.id === 'map') && !pid;
          return (
            <button
              key={tab.id}
              type="button"
              className="bc-mobile__tab"
              aria-current={active === tab.id ? 'page' : undefined}
              aria-disabled={needsProject || undefined}
              title={needsProject ? t('shell.openProjectFirst') : undefined}
              onClick={() => {
                if (!needsProject) onTab(tab.id);
              }}
            >
              <Icon icon={tab.icon} size={20} />
              <span>{t(tab.labelKey)}</span>
            </button>
          );
        })}
      </nav>
      <MobileInbox open={inboxOpen} onClose={() => setInboxOpen(false)} />
      <ToastViewport />
    </div>
  );
}

/** Входящие на телефоне: нижний лист со списком (локальные уведомления и /inbox). */
function MobileInbox({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const local = useNotifications((s) => s.inbox);
  const server = useInbox();
  const items = server.data ?? [];
  return (
    <Sheet open={open} onClose={onClose} title={t('inbox.title')}>
      {server.error && <p className="bc-faint">{t('inbox.serverUnavailable')}</p>}
      {items.map((i) => (
        <div key={i.id} className="bc-mobile__row">
          <StatusDot status={i.kind === 'run_failed' ? 'err' : i.kind === 'approval' ? 'warn' : 'acc'}>{i.title}</StatusDot>
          <span className="bc-faint bc-mono">{i.project_id}</span>
        </div>
      ))}
      {local.map((i) => (
        <div key={i.id} className="bc-mobile__row">
          <StatusDot status={i.kind === 'err' ? 'err' : i.kind === 'warn' ? 'warn' : i.kind === 'ok' ? 'ok' : 'acc'}>{i.title}</StatusDot>
          {i.detail && <span className="bc-faint">{i.detail}</span>}
        </div>
      ))}
      {items.length === 0 && local.length === 0 && <EmptyState icon={Inbox} title={t('inbox.empty')} />}
    </Sheet>
  );
}
