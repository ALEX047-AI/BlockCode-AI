/** Форматирование дат и сортировка для Hub (без зависимостей от React). */
import type { ProjectSort, ProjectSummary, Template } from '../../api/types';
import type { SortDir } from '../../ds';

type T = (key: string, opts: Record<string, unknown>) => string;

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** «сегодня, 14:52» · «вчера, 19:08» · «7 дек., 11:30» · «28 нояб. 2025». */
export function formatWhen(iso: string | null | undefined, lang: string, t: T, now: Date = new Date()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (sameDay(d, now)) return t('hub.when.today', { time });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return t('hub.when.yesterday', { time });
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.toLocaleDateString(lang, { day: 'numeric', month: 'short' })}, ${time}`;
  }
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Полная дата для инспектора. */
export function formatFull(iso: string | null | undefined, lang: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(lang, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Колонка таблицы → параметр sort backend. */
export const SORT_KEYS: Record<string, ProjectSort> = {
  name: 'name',
  updated: 'updated',
  created: 'created',
  opened: 'opened',
};

/** Направление, в котором backend отдаёт список по умолчанию. */
export function defaultDir(sort: ProjectSort): SortDir {
  return sort === 'name' ? 'asc' : 'desc';
}

/**
 * Клиентская сортировка (backend сортирует только в направлении по умолчанию,
 * а «недавние» без отметки открытия идут в конец).
 */
export function sortProjects(rows: ProjectSummary[], sort: ProjectSort, dir: SortDir): ProjectSummary[] {
  const key = (p: ProjectSummary): string => {
    switch (sort) {
      case 'name':
        return p.name.toLocaleLowerCase();
      case 'created':
        return p.created_at;
      case 'opened':
        return p.opened_at ?? '';
      default:
        return p.updated_at;
    }
  };
  const out = [...rows].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : a.id.localeCompare(b.id);
  });
  return dir === 'desc' ? out.reverse() : out;
}

/** Недавние: открывавшиеся проекты, последние сверху. */
export function recentProjects(rows: ProjectSummary[], limit = 10): ProjectSummary[] {
  return sortProjects(
    rows.filter((p) => !!p.opened_at),
    'opened',
    'desc',
  ).slice(0, limit);
}

/**
 * Локализованные имя и описание шаблона (BC-TC-070): backend отдаёт тексты на русском, интерфейс
 * берёт их из словаря hub.templates.items.<id>; для неизвестного id — текст backend как есть.
 */
export function templateText(tpl: Pick<Template, 'id' | 'name' | 'description'>, t: T): { name: string; description: string } {
  const base = `hub.templates.items.${tpl.id}`;
  return {
    name: t(`${base}.name`, { defaultValue: tpl.name }),
    description: t(`${base}.desc`, { defaultValue: tpl.description }),
  };
}
