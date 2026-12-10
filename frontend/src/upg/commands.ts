/**
 * Команды и сочетания UPG: F4 код, Alt+F7 карта, Alt+B блоки, Alt+T трасса,
 * Ctrl+Alt+U все проекции, Alt+←/→ история переходов.
 */
import { registerCommands } from '../shell/commands';
import { BC_EVENTS, emitBcEvent } from '../shell/events';
import { toast } from '../state/notifications';
import { i18n } from '../i18n';
import type { Projection } from '../state/types';
import { getSelection } from './selection';
import { goBack, goForward, reveal } from './reveal';

function revealSelected(projection: Projection): void {
  const sel = getSelection();
  if (!sel) {
    toast.info(i18n.t('reveal.nothingSelected'));
    return;
  }
  void reveal(sel.entityId, projection).then((r) => {
    if (!r.ok) toast.warn(i18n.t('reveal.failed'), { message: i18n.t(r.reason, { defaultValue: r.reason }) });
  });
}

export function registerUpgCommands(): () => void {
  return registerCommands([
    { id: 'upg.revealCode', title: 'reveal.in.code', titleKey: true, category: 'UPG', keybinding: 'F4', run: () => revealSelected('code') },
    { id: 'upg.revealMap', title: 'reveal.in.map', titleKey: true, category: 'UPG', keybinding: 'Alt+F7', run: () => revealSelected('map') },
    { id: 'upg.revealBlocks', title: 'reveal.in.blocks', titleKey: true, category: 'UPG', keybinding: 'Alt+B', run: () => revealSelected('blocks') },
    { id: 'upg.revealTrace', title: 'reveal.in.exec', titleKey: true, category: 'UPG', keybinding: 'Alt+T', run: () => revealSelected('exec') },
    {
      id: 'upg.allProjections',
      title: 'reveal.all',
      titleKey: true,
      category: 'UPG',
      keybinding: 'Ctrl+Alt+U',
      run: () => {
        const sel = getSelection();
        if (!sel) {
          toast.info(i18n.t('reveal.nothingSelected'));
          return;
        }
        emitBcEvent(BC_EVENTS.openAllProjections, { entityId: sel.entityId });
      },
    },
    { id: 'upg.back', title: 'reveal.back', titleKey: true, category: 'UPG', keybinding: 'Alt+ArrowLeft', run: () => void goBack() },
    { id: 'upg.forward', title: 'reveal.forward', titleKey: true, category: 'UPG', keybinding: 'Alt+ArrowRight', run: () => void goForward() },
  ]);
}
