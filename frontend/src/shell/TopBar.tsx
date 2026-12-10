/** TopBar 40: логотип и проект, StudioTabs (Alt 1…6), Ctrl K, AI-чип, настройки, Run. */
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Blocks, Play, Search, Settings } from 'lucide-react';
import { Button, Icon, IconButton, Kbd, Tooltip } from '../ds';
import { useProject } from '../api/hooks';
import { useBackendStore } from '../api/health';
import { STUDIOS, studioPath } from './studios';
import { AiChip } from './AiChip';
import { useShellLocation } from './useShellLocation';
import { BC_EVENTS, emitBcEvent, openCommandPalette } from './events';
import { toast } from '../state/notifications';
import type { Projection } from '../state/types';

export function StudioTabs() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { studio, pid } = useShellLocation();
  return (
    <nav className="bc-studio-tabs" aria-label={t('shell.studios')}>
      {STUDIOS.map((s) => {
        const active = studio === s.id;
        const disabled = s.id !== 'hub' && !pid;
        const label = t(s.labelKey);
        const hint = s.hotkey ? `Alt ${s.hotkey}` : undefined;
        const tab = (
          <button
            key={s.id}
            type="button"
            className="bc-studio-tab"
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

export function RunButton() {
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
      disabledReason={reason}
      onClick={() => {
        if (!pid) return;
        const handled = emitBcEvent(BC_EVENTS.runRequest, { projectId: pid, entry });
        navigate(studioPath(pid, 'exec'));
        if (!handled) toast.info(t('shell.run.pendingStudio'), { message: t('shell.run.pendingStudioDesc') });
      }}
    >
      <span className="bc-ellipsis" style={{ maxWidth: 160 }}>
        {t('shell.run.label', { entry })}
      </span>
    </Button>
  );
}

export function TopBar() {
  const { t } = useTranslation();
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
      <button type="button" className="bc-cmdk" onClick={() => openCommandPalette()} aria-keyshortcuts="Control+K">
        <Icon icon={Search} size={14} />
        <span className="bc-cmdk__text">{t('shell.cmdk.placeholder')}</span>
        <Kbd>Ctrl K</Kbd>
      </button>
      <AiChip />
      <IconButton
        icon={Settings}
        label={t('shell.settings')}
        onClick={() => navigate(routePid ? `/p/${encodeURIComponent(routePid)}/settings` : '/settings')}
      />
      <RunButton />
    </header>
  );
}
