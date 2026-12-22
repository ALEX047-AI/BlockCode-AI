/** TopBar 40: логотип и проект, разделы (Alt 1…6), Ctrl K, AI-чип, входящие, справка, настройки, Run. */
import { useTranslation } from 'react-i18next';
import type { RefObject } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, Blocks, ChevronDown, Play, Search, Settings } from 'lucide-react';
import { openDocs } from '../basePath';
import { Button, Icon, IconButton, Kbd, Menu, Tooltip, useMenuAnchor, type MenuEntry } from '../ds';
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
 * Разделы проекта в шапке: четыре основных (Блоки, Код, Карта, Запуск), редкие (Агенты, Приложение) — в меню
 * «Ещё»; открытый редкий раздел показывается рядом как вкладка. Без открытого проекта разделов нет: к списку
 * проектов ведёт логотип. compact — шапка планшета с уменьшенными отступами.
 */
export function StudioTabs({ compact = false }: { compact?: boolean } = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { studio, pid } = useShellLocation();
  const more = useMenuAnchor<HTMLButtonElement>();
  if (!pid) return null;
  const go = (id: Projection) => navigate(studioPath(pid, id));
  const shown = STUDIOS.filter((s) => s.id !== 'hub' && (s.primary || s.id === studio));
  const extra = STUDIOS.filter((s) => s.id !== 'hub' && !s.primary);
  const tab = (s: (typeof STUDIOS)[number]) => {
    const label = t(s.labelKey);
    const hint = s.hotkey ? `Alt ${s.hotkey}` : undefined;
    return (
      <Tooltip key={s.id} content={hint ? `${label} · ${hint}` : label}>
        <button
          type="button"
          className="bc-studio-tab"
          data-studio={s.id}
          aria-current={studio === s.id ? 'page' : undefined}
          aria-keyshortcuts={s.hotkey ? `Alt+${s.hotkey}` : undefined}
          onClick={() => go(s.id as Projection)}
        >
          {label}
        </button>
      </Tooltip>
    );
  };
  const items: MenuEntry[] = extra.map((s) => ({
    id: s.id,
    label: t(s.labelKey),
    icon: s.icon,
    kbd: s.hotkey ? `Alt ${s.hotkey}` : undefined,
    onSelect: () => go(s.id as Projection),
  }));
  return (
    <nav className={`bc-studio-tabs${compact ? ' bc-studio-tabs--compact' : ''}`} aria-label={t('shell.studios')}>
      {shown.map(tab)}
      <button
        ref={more.ref as RefObject<HTMLButtonElement>}
        type="button"
        className="bc-studio-tab bc-studio-tab--more"
        aria-haspopup="menu"
        aria-expanded={more.open}
        data-studio="more"
        onClick={more.toggle}
      >
        {t('studio.more')}
        <Icon icon={ChevronDown} size={12} />
      </button>
      {more.open && <Menu items={items} onClose={more.close} position={more.position} label={t('studio.more')} />}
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
  const reason = backend === 'offline' ? t('shell.run.offline') : undefined;
  // Без открытого проекта запускать нечего — кнопки нет (на странице проектов она только мешала).
  if (!pid) return null;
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
