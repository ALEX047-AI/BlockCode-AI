/**
 * Рантайм оболочки (монтируется один раз внутри Router): глобальные команды и сочетания,
 * навигатор для reveal, хост окна «Все проекции», честные уведомления о неподключённых AI-окнах.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useUiStore } from '../state/ui';
import { toast } from '../state/notifications';
import { registerCommands } from './commands';
import { installHotkeys } from './hotkeys';
import { BC_EVENTS, emitBcEvent, onBcEvent, openAiConnectionManager, openCommandPalette, setAiUnavailableNotice } from './events';
import { STUDIOS, studioPath, parseLocation } from './studios';
import { useProjectStore } from '../state/project';
import { setRevealNavigator } from '../upg/reveal';
import { registerUpgCommands } from '../upg/commands';
import { RevealMenu } from '../upg/RevealMenu';
import { useProjectGraph } from '../upg/graph';
import type { Projection } from '../state/types';
import { closeTopLayer } from '../ds/layers';
import { appPathname, openDocs } from '../basePath';

export function ShellRuntime() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation();

  // Навигатор для reveal (вызывается и вне React).
  useEffect(() => {
    setRevealNavigator({ navigate, currentPath: () => appPathname() });
    return () => setRevealNavigator(null);
  }, [navigate]);

  useEffect(() => installHotkeys(), []);

  useEffect(() => {
    setAiUnavailableNotice((what) =>
      toast.info(t(`ai.pending.${what}`), { message: t('ai.pending.desc') }),
    );
  }, [t]);

  useEffect(() => registerUpgCommands(), []);

  // Глобальные команды оболочки.
  useEffect(() => {
    const pid = () => parseLocation(appPathname()).pid ?? useProjectStore.getState().activeProjectId;
    const goStudio = (s: Projection) => {
      const p = pid();
      if (!p) {
        toast.info(t('shell.openProjectFirst'));
        return;
      }
      navigate(studioPath(p, s));
    };
    const studioCmds = STUDIOS.filter((s) => s.hotkey !== null).map((s) => ({
      id: `studio.${s.id}`,
      title: s.labelKey,
      titleKey: true,
      category: 'commands.cat.studios',
      keybinding: `Alt+${s.hotkey}`,
      run: () => goStudio(s.id as Projection),
    }));
    return registerCommands([
      ...studioCmds,
      { id: 'shell.palette', title: 'commands.palette', titleKey: true, category: 'commands.cat.general', keybinding: 'Ctrl+K', run: () => openCommandPalette() },
      { id: 'shell.hub', title: 'commands.hub', titleKey: true, category: 'commands.cat.general', run: () => navigate('/') },
      { id: 'shell.settings', title: 'commands.settings', titleKey: true, category: 'commands.cat.general', keybinding: 'Ctrl+,', run: () => navigate('/settings') },
      { id: 'shell.onboarding', title: 'commands.onboarding', titleKey: true, category: 'commands.cat.general', run: () => navigate('/onboarding') },
      { id: 'shell.toggleLeft', title: 'commands.toggleLeft', titleKey: true, category: 'commands.cat.view', keybinding: 'Ctrl+B', run: () => void emitBcEvent(BC_EVENTS.toggleRegion, { region: 'left' }) },
      { id: 'shell.toggleBottom', title: 'commands.toggleBottom', titleKey: true, category: 'commands.cat.view', keybinding: 'Ctrl+J', run: () => void emitBcEvent(BC_EVENTS.toggleRegion, { region: 'bottom' }) },
      { id: 'shell.toggleRight', title: 'commands.toggleRight', titleKey: true, category: 'commands.cat.view', keybinding: 'Ctrl+Alt+B', run: () => void emitBcEvent(BC_EVENTS.toggleRegion, { region: 'right' }) },
      {
        id: 'shell.theme.toggle',
        title: 'commands.toggleTheme',
        titleKey: true,
        category: 'commands.cat.view',
        run: () => {
          const s = useUiStore.getState();
          s.setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
        },
      },
      { id: 'shell.resetLayout', title: 'commands.resetLayout', titleKey: true, category: 'commands.cat.view', run: () => useUiStore.getState().resetLayouts() },
      { id: 'shell.docs', title: 'commands.docs', titleKey: true, category: 'commands.cat.general', run: () => openDocs(i18n.language) },
      { id: 'ai.openManager', title: 'commands.openAicm', titleKey: true, category: 'AI', run: () => openAiConnectionManager() },
      { id: 'shell.closeLayer', title: 'commands.closeLayer', titleKey: true, category: 'commands.cat.general', run: () => void closeTopLayer() },
    ]);
  }, [navigate, t]);

  // Активный проект — из маршрута.
  const routePid = parseLocation(location.pathname).pid;
  const setActive = useProjectStore((s) => s.setActiveProject);
  useEffect(() => {
    if (routePid) setActive(routePid);
  }, [routePid, setActive]);

  return <AllProjectionsHost />;
}

/** Окно «Все проекции» (Ctrl Alt U) — меню RevealMenu по центру экрана. */
function AllProjectionsHost() {
  const [entity, setEntity] = useState<string | null>(null);
  const pid = useProjectStore((s) => s.activeProjectId);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  useEffect(() => onBcEvent(BC_EVENTS.openAllProjections, ({ entityId }) => setEntity(entityId)), []);
  if (!entity || !pid) return null;
  return (
    <RevealMenu
      entityId={entity}
      graph={graph}
      pid={pid}
      position={{ x: Math.max(8, window.innerWidth / 2 - 130), y: Math.max(8, window.innerHeight / 3) }}
      onClose={() => setEntity(null)}
    />
  );
}
