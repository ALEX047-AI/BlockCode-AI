/**
 * StatusBar 22: проблемы, позиция, «из: … ← назад», интерпретатор, backend, язык и переключатели панелей.
 * Индикатор AI один — в шапке; Git и кодировка не показываются (служебные детали).
 */
import { useTranslation } from 'react-i18next';
import { CircleExclamationPoint, TriangleExclamationPoint, ArrowLeft, PanelBottom, PanelLeft, PanelRight } from 'lucide-react';
import { Icon, StatusDot } from '../ds';
import { useBackendStore } from '../api/health';
import { useProjectStore } from '../state/project';
import { useUiStore } from '../state/ui';
import { goBack, useRevealStore } from '../upg/reveal';
import { studioMeta } from './studios';
import { BC_EVENTS, emitBcEvent } from './events';
import { regionHidden, type SideRegion } from './regions';
import { useDockMode } from '../responsive/ResponsiveShell';
import { WORKSPACE_STUDIOS } from '../state/types';
import { useShellLocation } from './useShellLocation';

export function StatusBar() {
  const { t } = useTranslation();
  const { routePid, studio } = useShellLocation();
  const problems = useProjectStore((s) => s.problems);
  const cursor = useProjectStore((s) => s.cursor);
  const backend = useBackendStore();
  const cameFrom = useRevealStore((s) => s.cameFrom);
  const canBack = useRevealStore((s) => s.back.length > 0);
  const lang = useUiStore((s) => s.language);

  return (
    <footer className="bc-statusbar" aria-label={t('status.label')}>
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
      <span className="bc-statusbar__item">{lang.toUpperCase()}</span>
      {routePid && studio && (WORKSPACE_STUDIOS as readonly string[]).includes(studio) && <PanelToggles studio={studio as (typeof WORKSPACE_STUDIOS)[number]} />}
    </footer>
  );
}

const TOGGLES: { region: SideRegion; icon: typeof PanelLeft }[] = [
  { region: 'left', icon: PanelLeft },
  { region: 'bottom', icon: PanelBottom },
  { region: 'right', icon: PanelRight },
];

/** Показать/скрыть дерево проекта, нижнюю панель и инспектор (состояние запоминается по разделу). */
function PanelToggles({ studio }: { studio: (typeof WORKSPACE_STUDIOS)[number] }) {
  const { t } = useTranslation();
  const collapsed = useUiStore((s) => s.collapsed[studio]);
  const compact = useDockMode() === 'compact';
  return (
    <span className="bc-statusbar__toggles" role="group" aria-label={t('dock.toggles')}>
      {TOGGLES.map(({ region, icon }) => {
        const open = !regionHidden(collapsed, studio, region, compact);
        return (
          <button
            key={region}
            type="button"
            className="bc-statusbar__item bc-statusbar__toggle"
            aria-pressed={open}
            title={t(`dock.toggle.${region}`)}
            aria-label={t(`dock.toggle.${region}`)}
            data-testid={`toggle-${region}`}
            onClick={() => emitBcEvent(BC_EVENTS.toggleRegion, { region })}
          >
            <Icon icon={icon} size={14} />
          </button>
        );
      })}
    </span>
  );
}
