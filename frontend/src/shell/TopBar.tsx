/** TopBar 40: логотип и проект, StudioTabs (Alt 1…6), Ctrl K, AI-чип, настройки, Run. */
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, Blocks, Play, Search, Settings } from 'lucide-react';
import { openDocs } from '../basePath';
import { Button, Icon, IconButton, Kbd, Tooltip } from '../ds';
import { useProject } from '../api/hooks';
import { useBackendStore } from '../api/health';
import { STUDIOS, studioPath } from './studios';
import { AiChip } from './AiChip';
import { InboxButton } from './Rail';
import { UserMenu } from '../account/UserMenu';
import { useShellLocation } from './useShellLocation';
import { BC_EVENTS, emitBcEvent, openCommandPalette } from './events';
import type { Projection } from '../state/types';

/**
 * Вкладки студий. compact — шапка планшета (768–1023, ландшафт, артборд Tab-Land): без вкладки Hub
 * (её роль у логотипа), с уменьшенными отступами, чтобы все 6 студий помещались без обрезки.
 */
export function StudioTabs({ compact = false }: { compact?: boolean } = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { studio, pid } = useShellLocation();
  return (
    <nav className={`bc-studio-tabs${compact ? ' bc-studio-tabs--compact' : ''}`} aria-label={t('shell.studios')}>
      {STUDIOS.filter((s) => !compact || s.id !== 'hub').map((s) => {
        const active = studio === s.id;
        const disabled = s.id !== 'hub' && !pid;
        const label = t(s.labelKey);
        const hint = s.hotkey ? `Alt ${s.hotkey}` : undefined;
        const tab = (
          <button
            key={s.id}
            type="button"
            className="bc-studio-tab"
            data-studio={s.id}
            aria-current={active ? 'page' : undefined}
            aria-disabled={disabled || undefined}
            aria-keyshortcuts={s.hotkey ? `Alt+${s.hotkey}` : undefined}
            onClick={() => {
              if (disabled) return;
              navigate(s.id === 'hub' ? '/' : studioPath(pid as string, s.id as Projection));
            }}
          >
            {label}
          </button>
        );
        return (
          <Tooltip key={s.id} content={disabled ? t('shell.openProjectFirst') : hint ? `${label} · ${hint}` : label}>
            {tab}
          </Tooltip>
        );
      })}
    </nav>
  );
}

/** Кнопка Run; short — подпись «Запуск» для узкой шапки планшета (полное имя файла — в подсказке). */
export function RunButton({ short = false }: { short?: boolean } = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pid } = useShellLocation();
  const project = useProject(pid);
  const backend = useBackendStore((s) => s.state);
  const entry = project.data?.settings?.execution?.entry ?? 'main.py';
  const reason = !pid ? t('shell.run.noProject') : backend === 'offline' ? t('shell.run.offline') : undefined;
  return (
    <Button
      variant="primary"
      icon={Play}
      title={short ? t('shell.run.label', { entry }) : undefined}
      disabledReason={reason}
      onClick={() => {
        if (!pid) return;
        // Если модуль студии ещё не загружен, запрос остаётся в очереди событий (events.ts)
        // и будет выполнен, как только Live Execution подпишется на runRequest.
        emitBcEvent(BC_EVENTS.runRequest, { projectId: pid, entry });
        navigate(studioPath(pid, 'exec'));
      }}
    >
      <span className="bc-ellipsis" style={{ maxWidth: 160 }}>
        {short ? t('shell.run.short') : t('shell.run.label', { entry })}
      </span>
    </Button>
  );
}

export function TopBar() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pid, routePid } = useShellLocation();
  const project = useProject(pid);
  return (
    <header className="bc-topbar">
      <Link to="/" className="bc-topbar__brand" aria-label={t('shell.home')}>
        <Icon icon={Blocks} size={20} />
      </Link>
      <div className="bc-topbar__project">
        {pid ? (
          <>
            <span className="bc-ellipsis" title={project.data?.name ?? pid}>
              {project.data?.name ?? pid}
            </span>
            <span className="bc-faint bc-mono bc-ellipsis" style={{ fontSize: 11 }}>
              {pid}
            </span>
          </>
        ) : (
          <span className="bc-ellipsis">BlockCode</span>
        )}
      </div>
      <StudioTabs />
      <div className="bc-topbar__spacer" />
      <button type="button" className="bc-cmdk" onClick={() => openCommandPalette()} aria-keyshortcuts="Control+K" aria-label={t('shell.cmdk.placeholder')} title={`${t('shell.cmdk.placeholder')} · Ctrl K`}>
        <Icon icon={Search} size={14} />
        <span className="bc-cmdk__text">{t('shell.cmdk.placeholder')}</span>
        <Kbd>Ctrl K</Kbd>
      </button>
      <AiChip />
      <InboxButton />
      <IconButton icon={BookOpen} label={t('shell.docs')} data-testid="topbar-docs" onClick={() => openDocs(i18n.language)} />
      <IconButton
        icon={Settings}
        label={t('shell.settings')}
        onClick={() => navigate(routePid ? `/p/${encodeURIComponent(routePid)}/settings` : '/settings')}
      />
      <UserMenu />
      <RunButton />
    </header>
  );
}
