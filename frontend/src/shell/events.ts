/**
 * Глобальные события оболочки для слабой связи с модулями других инженеров:
 * AI Connection Manager, QuickSwitch, вопрос AI, запуск, палитра.
 * Используются DOM CustomEvent на window: подписаться можно из любого модуля.
 */

export const BC_EVENTS = {
  openAiConnectionManager: 'bc:open-aicm',
  openQuickSwitch: 'bc:open-quickswitch',
  askAi: 'bc:ask-ai',
  runRequest: 'bc:run-request',
  openCommandPalette: 'bc:open-command-palette',
  openAllProjections: 'bc:open-all-projections',
  toggleRegion: 'bc:toggle-region',
} as const;

export interface OpenAicmDetail {
  profileId?: string;
  /** Поле формы, на которое поставить фокус (например, 'api_key'). */
  field?: string;
}

export interface AskAiDetail {
  question: string;
  entityId?: string;
}

export interface RunRequestDetail {
  projectId: string;
  entry?: string;
}

export interface CommandPaletteDetail {
  /** Начальный текст (например, '>' или '@'). */
  initial?: string;
}

export interface ToggleRegionDetail {
  region: 'left' | 'right' | 'bottom';
  /** Открыть конкретную панель области. */
  panelId?: string;
}

interface EventMap {
  [BC_EVENTS.openAiConnectionManager]: OpenAicmDetail;
  [BC_EVENTS.openQuickSwitch]: Record<string, never>;
  [BC_EVENTS.askAi]: AskAiDetail;
  [BC_EVENTS.runRequest]: RunRequestDetail;
  [BC_EVENTS.openCommandPalette]: CommandPaletteDetail;
  [BC_EVENTS.openAllProjections]: { entityId: string };
  [BC_EVENTS.toggleRegion]: ToggleRegionDetail;
}

export type BcEventName = keyof EventMap;

const listenerCounts = new Map<string, number>();

/** Подписка на событие оболочки. Возвращает функцию отписки. */
export function onBcEvent<K extends BcEventName>(name: K, handler: (detail: EventMap[K]) => void): () => void {
  const wrapped = (e: Event) => handler((e as CustomEvent<EventMap[K]>).detail);
  window.addEventListener(name, wrapped);
  listenerCounts.set(name, (listenerCounts.get(name) ?? 0) + 1);
  return () => {
    window.removeEventListener(name, wrapped);
    listenerCounts.set(name, Math.max(0, (listenerCounts.get(name) ?? 1) - 1));
  };
}

/** Отправить событие. Возвращает true, если есть хотя бы один подписчик. */
export function emitBcEvent<K extends BcEventName>(name: K, detail: EventMap[K]): boolean {
  window.dispatchEvent(new CustomEvent(name, { detail }));
  return (listenerCounts.get(name) ?? 0) > 0;
}

export function hasBcListener(name: BcEventName): boolean {
  return (listenerCounts.get(name) ?? 0) > 0;
}

/* ------------------------------------------------- AI-окна (другой инженер) */

/** Отказ, если окно AICM ещё не подключено: оболочка покажет честное сообщение. */
let aiUnavailableNotice: (what: 'aicm' | 'quickswitch' | 'assistant') => void = () => undefined;
export function setAiUnavailableNotice(fn: (what: 'aicm' | 'quickswitch' | 'assistant') => void): void {
  aiUnavailableNotice = fn;
}

/** Открыть AI Connection Manager (полное окно). profileId/field — для перехода к конкретному полю. */
export function openAiConnectionManager(profileId?: string, field?: string): void {
  const handled = emitBcEvent(BC_EVENTS.openAiConnectionManager, { profileId, field });
  if (!handled) aiUnavailableNotice('aicm');
}

/** Открыть быстрый переключатель профиля/модели. */
export function openQuickSwitch(): void {
  const handled = emitBcEvent(BC_EVENTS.openQuickSwitch, {});
  if (!handled) aiUnavailableNotice('quickswitch');
}

/** Задать вопрос AI из палитры (?…). */
export function askAi(question: string, entityId?: string): void {
  const handled = emitBcEvent(BC_EVENTS.askAi, { question, entityId });
  if (!handled) aiUnavailableNotice('assistant');
}

export function openCommandPalette(initial?: string): void {
  emitBcEvent(BC_EVENTS.openCommandPalette, { initial });
}
