/** Активация панелей дока студии после их ленивой регистрации (общая для Агентов и Приложения). */
import { i18n } from '../../i18n';
import { BC_EVENTS, emitBcEvent } from '../../shell/events';

/**
 * Вывести свои панели дока на передний план, когда dockview их добавит (панели студии
 * регистрируются лениво — после построения дока). Событие шлётся только для уже
 * существующей вкладки: иначе toggle-region свернул бы область.
 */
export function activateDockPanels(list: ['left' | 'right' | 'bottom', string, string][]): () => void {
  const pending = new Map(list.map(([region, id, key]) => [id, { region, title: i18n.t(key) }]));
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('.dv-tab'));
    for (const [id, p] of pending) {
      if (tabs.some((t) => t.textContent?.trim() === p.title)) {
        emitBcEvent(BC_EVENTS.toggleRegion, { region: p.region, panelId: id });
        pending.delete(id);
      }
    }
    if (!pending.size || tries > 40) clearInterval(timer);
  }, 100);
  return () => clearInterval(timer);
}

