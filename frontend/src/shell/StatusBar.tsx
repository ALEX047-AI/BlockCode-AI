/** StatusBar 22: ветка, проблемы, позиция, AI-профиль, интерпретатор, «из: … ← назад», backend. */
import { useTranslation } from 'react-i18next';
import { CircleExclamationPoint, GitBranch, TriangleExclamationPoint, ArrowLeft } from 'lucide-react';
import { Icon, StatusDot, Tooltip } from '../ds';
import { useAiStatus } from '../api/hooks';
import { useBackendStore } from '../api/health';
import { useProjectStore } from '../state/project';
import { useUiStore } from '../state/ui';
import { goBack, useRevealStore } from '../upg/reveal';
import { studioMeta } from './studios';
import { statusTone } from './AiChip';
import { BC_EVENTS, emitBcEvent, openAiConnectionManager } from './events';
import { useShellLocation } from './useShellLocation';

export function StatusBar() {
  const { t } = useTranslation();
  const { routePid } = useShellLocation();
  const problems = useProjectStore((s) => s.problems);
  const cursor = useProjectStore((s) => s.cursor);
  const ai = useAiStatus();
  const backend = useBackendStore();
  const cameFrom = useRevealStore((s) => s.cameFrom);
  const canBack = useRevealStore((s) => s.back.length > 0);
  const lang = useUiStore((s) => s.language);

  return (
    <footer className="bc-statusbar" aria-label={t('status.label')}>
      <Tooltip content={t('status.gitUnavailable')}>
        <span className="bc-statusbar__item" tabIndex={0}>
          <Icon icon={GitBranch} size={12} />
          {t('status.noGit')}
        </span>
      </Tooltip>
      {routePid && (
        <button
          type="button"
          className="bc-statusbar__item"
          onClick={() => emitBcEvent(BC_EVENTS.toggleRegion, { region: 'bottom', panelId: 'problems' })}
          aria-label={t('status.problems', { errors: problems.errors, warnings: problems.warnings })}
        >
          <Icon icon={CircleExclamationPoint} size={12} />
          {problems.errors}
          <Icon icon={TriangleExclamationPoint} size={12} />
          {problems.warnings}
        </button>
      )}
      {cursor && (
        <span className="bc-statusbar__item">{t('status.position', { line: cursor.line, col: cursor.col })}</span>
      )}
      {cameFrom && canBack && cameFrom.studio && (
        <button type="button" className="bc-statusbar__item bc-statusbar__from" onClick={() => goBack()} aria-keyshortcuts="Alt+ArrowLeft">
          {t('status.cameFrom', { studio: t(studioMeta(cameFrom.studio).labelKey) })}
          <Icon icon={ArrowLeft} size={12} />
          {t('status.back')}
        </button>
      )}
      <span className="bc-statusbar__spacer" />
      <button type="button" className="bc-statusbar__item" onClick={() => openAiConnectionManager()}>
        {ai.data?.enabled && ai.data.profile ? (
          <StatusDot status={statusTone(ai.data.status)}>
            {ai.data.profile.name} · {ai.data.profile.default_model}
          </StatusDot>
        ) : (
          <StatusDot status="fg3">{t('ai.chip.off')}</StatusDot>
        )}
      </button>
      <span className="bc-statusbar__item">
        {backend.payload ? t('status.python', { version: backend.payload.python }) : t('status.pythonUnknown')}
      </span>
      <span className="bc-statusbar__item">
        {backend.state === 'online' ? (
          <StatusDot status="ok">{t('status.backendOnline')}</StatusDot>
        ) : backend.state === 'offline' ? (
          <StatusDot status="err">{t('status.backendOffline')}</StatusDot>
        ) : (
          <StatusDot status="fg3">{t('status.backendChecking')}</StatusDot>
        )}
      </span>
      <span className="bc-statusbar__item">UTF-8</span>
      <span className="bc-statusbar__item">{lang.toUpperCase()}</span>
    </footer>
  );
}
