/**
 * Палитра Ctrl K: одно поле для команды, поиска и вопроса AI.
 * Префиксы: «>» — команда, «@» — сущность UPG, «?» — вопрос AI. Без префикса — всё сразу.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, FileCode, Network, Sparkles, SquareTerminal, type LucideIcon } from 'lucide-react';
import { Icon, Kbd } from '../ds';
import { useFocusTrap, useLayer } from '../ds/layers';
import { useFiles } from '../api/hooks';
import { useProjectStore } from '../state/project';
import { searchNodes, useProjectGraph } from '../upg/graph';
import { selectEntity } from '../upg/selection';
import { availability, reveal } from '../upg/reveal';
import { useCommandsStore, type Command } from './commands';
import { formatCombo } from './hotkeys';
import { askAi, BC_EVENTS, onBcEvent } from './events';
import { useShellLocation } from './useShellLocation';

export type PaletteMode = 'all' | 'command' | 'entity' | 'ask';

export function parsePaletteQuery(text: string): { mode: PaletteMode; query: string } {
  const first = text.charAt(0);
  if (first === '>') return { mode: 'command', query: text.slice(1).trim() };
  if (first === '@') return { mode: 'entity', query: text.slice(1).trim() };
  if (first === '?') return { mode: 'ask', query: text.slice(1).trim() };
  return { mode: 'all', query: text.trim() };
}

/** Простое нечёткое совпадение: все символы запроса по порядку. */
export function fuzzyMatch(text: string, query: string): boolean {
  if (!query) return true;
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  if (t.includes(q)) return true;
  let i = 0;
  for (const ch of t) if (ch === q[i]) i++;
  return i === q.length;
}

interface PaletteItem {
  id: string;
  icon: LucideIcon;
  label: string;
  meta?: string;
  kbd?: string;
  disabledReason?: string | null;
  run: () => void;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [initial, setInitial] = useState('');
  useEffect(
    () =>
      onBcEvent(BC_EVENTS.openCommandPalette, ({ initial: init }) => {
        setInitial(init ?? '');
        setOpen(true);
      }),
    [],
  );
  if (!open) return null;
  return <PaletteDialog initial={initial} onClose={() => setOpen(false)} />;
}

function PaletteDialog({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayer(true, onClose);
  useFocusTrap(ref, true, input);

  const { pid } = useShellLocation();
  const commands = useCommandsStore((s) => s.commands);
  const files = useFiles(pid);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  const openFile = useProjectStore((s) => s.openFile);
  const { mode, query } = parsePaletteQuery(text);

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    const cmdItems = (limit: number) =>
      Object.values(commands)
        .filter((c: Command) => !c.when || c.when())
        .map((c) => ({ c, title: c.titleKey ? t(c.title) : c.title }))
        .filter(({ title }) => fuzzyMatch(title, query))
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, limit)
        .map(({ c, title }) => ({
          id: `cmd:${c.id}`,
          icon: SquareTerminal,
          label: title,
          meta: c.category ? (c.titleKey ? t(c.category, { defaultValue: c.category }) : c.category) : undefined,
          kbd: c.keybinding ? formatCombo(c.keybinding) : undefined,
          disabledReason: c.disabledReason?.() ?? null,
          run: () => void c.run(),
        }));
    const entityItems = (limit: number) =>
      searchNodes(graph, query, limit).map((n) => {
        const target = availability('code', n.id, graph) === true ? 'code' : 'map';
        return {
          id: `ent:${n.id}`,
          icon: Network,
          label: n.qualname || n.name,
          meta: n.kind,
          run: () => {
            selectEntity(n.id, 'palette');
            if (pid) void reveal(n.id, target, { pid, graph });
          },
        };
      });
    const fileItems = (limit: number) =>
      (files.data ?? [])
        .filter((f) => fuzzyMatch(f.path, query))
        .slice(0, limit)
        .map((f) => ({
          id: `file:${f.path}`,
          icon: FileCode,
          label: f.path,
          meta: t('palette.file'),
          run: () => openFile(f.path, { baseVersion: f.version }),
        }));

    if (mode === 'command') out.push(...cmdItems(50));
    else if (mode === 'entity') {
      if (!pid) return [];
      out.push(...entityItems(40));
    } else if (mode === 'ask') {
      if (query)
        out.push({ id: 'ask', icon: Sparkles, label: t('palette.askAi', { q: query }), run: () => askAi(query) });
    } else {
      out.push(...cmdItems(6));
      if (pid) {
        out.push(...fileItems(6));
        out.push(...entityItems(6));
      }
      if (query) out.push({ id: 'ask', icon: Sparkles, label: t('palette.askAi', { q: query }), run: () => askAi(query) });
    }
    return out;
  }, [commands, query, mode, graph, files.data, pid, t, openFile]);

  useEffect(() => setActive(0), [text]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item || item.disabledReason) return;
    onClose();
    item.run();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(items[active]);
    }
  };

  const emptyText =
    mode === 'entity' && !pid
      ? t('palette.noProject')
      : mode === 'entity' && !graph
        ? t('palette.noGraph')
        : mode === 'ask' && !query
          ? t('palette.askHint')
          : t('palette.nothing');

  return createPortal(
    <div className="bc-scrim bc-scrim--palette" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="bc-palette" role="dialog" aria-modal="true" aria-label={t('palette.title')}>
        <input
          ref={input}
          className="bc-palette__input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={t('shell.cmdk.placeholder')}
          role="combobox"
          aria-expanded="true"
          aria-controls="bc-palette-list"
          aria-activedescendant={items[active] ? `bc-pal-${active}` : undefined}
          aria-label={t('palette.title')}
          spellCheck={false}
          autoComplete="off"
        />
        <ul id="bc-palette-list" className="bc-palette__list" role="listbox" aria-label={t('palette.results')}>
          {items.length === 0 && <li className="bc-palette__item bc-faint" role="presentation">{emptyText}</li>}
          {items.map((it, i) => (
            <li
              key={it.id}
              id={`bc-pal-${i}`}
              role="option"
              className="bc-palette__item"
              aria-selected={i === active}
              aria-disabled={it.disabledReason ? true : undefined}
              title={it.disabledReason ?? undefined}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(it)}
            >
              <Icon icon={it.icon} size={14} />
              <span className="bc-ellipsis">{it.label}</span>
              <span className="bc-palette__meta">
                {it.disabledReason && <span>{it.disabledReason}</span>}
                {it.meta && <span>{it.meta}</span>}
                {it.kbd && <Kbd>{it.kbd}</Kbd>}
              </span>
            </li>
          ))}
        </ul>
        <div className="bc-palette__hint">
          <span><Kbd>&gt;</Kbd> {t('palette.prefixCommand')}</span>
          <span><Kbd>@</Kbd> {t('palette.prefixEntity')}</span>
          <span><Kbd>?</Kbd> {t('palette.prefixAsk')}</span>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Icon icon={ChevronRight} size={12} /> Enter · Esc
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
