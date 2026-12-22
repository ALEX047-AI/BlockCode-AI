/**
 * Видимость боковых областей дока. По умолчанию открыты только дерево проекта и рабочая область:
 * инспектор (справа) и нижняя панель открываются по требованию (вывод программы показывает сам раздел
 * «Запуск»). Явный выбор пользователя запоминается по разделам.
 */
import type { CollapsedRegions } from '../state/ui';
import type { StudioId } from '../state/types';

export type SideRegion = 'left' | 'right' | 'bottom';

export function regionHidden(collapsed: CollapsedRegions | undefined, studio: StudioId, region: SideRegion, compact = false): boolean {
  const v = collapsed?.[region];
  if (v !== undefined) return v;
  if (region === 'left') return compact;
  void studio;
  return true;
}
