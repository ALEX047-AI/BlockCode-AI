/**
 * Подсказки для переходов между проекциями, когда в UPG ещё нет узла (например, блок создан в Block
 * Studio и проект не переанализирован): студия-источник кладёт файл и строки, студия-цель берёт их,
 * если в графе узла не нашлось. Живут 30 с.
 * Подсказка с exact: true — точная строка (например, строка события трассы в Live Execution):
 * студия-цель предпочитает её диапазону сущности UPG и удаляет после использования.
 */

export interface RevealHint {
  path: string;
  line: number;
  endLine?: number;
  blockId?: string;
  /** Точная строка важнее диапазона сущности (переход к строке события, а не к началу функции). */
  exact?: boolean;
}

const hints = new Map<string, { hint: RevealHint; at: number }>();
const TTL = 30_000;

export function setRevealHint(entityId: string, hint: RevealHint): void {
  hints.set(entityId, { hint, at: Date.now() });
}

export function getRevealHint(entityId: string): RevealHint | null {
  const h = hints.get(entityId);
  if (!h) return null;
  if (Date.now() - h.at > TTL) {
    hints.delete(entityId);
    return null;
  }
  return h.hint;
}

/** Удалить подсказку (точная подсказка одноразовая). */
export function clearRevealHint(entityId: string): void {
  hints.delete(entityId);
}
