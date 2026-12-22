/**
 * Палитра блоков: заготовки инструкций языка файла с поиском. Нажатие — вставить после выделенного
 * блока, перетаскивание — в любое место файла.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { snippetsFor, expandSnippet, type Snippet } from '../../ub/snippets';
import { DND_SNIPPET } from '../../ub/editor/BlockEditor';
import { tokenize } from '../../ub/highlight';
import { AiPalette, CustomPalette } from './CustomBlocks';

export interface PaletteProps {
  lang: string;
  indentUnit: string;
  onInsert: (s: Snippet) => void;
  /** Вставить готовый код (свой блок). */
  onInsertCode: (code: string) => void;
}

const ORDER = ['function', 'type', 'branch', 'loop', 'assign', 'call', 'jump', 'try', 'import', 'comment'];

export function Palette({ lang, indentUnit, onInsert, onInsertCode }: PaletteProps) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const items = useMemo(() => snippetsFor(lang), [lang]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? items.filter((s) => t(s.label).toLowerCase().includes(needle) || s.code.toLowerCase().includes(needle) || t(`bcUb:kind.${s.kind}`).toLowerCase().includes(needle))
      : items;
    return [...list].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  }, [items, q, t]);

  return (
    <aside className="ubs-palette" aria-label={t('bcUb:palette.title')}>
      <label className="ubs-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          value={q}
          placeholder={t('bcUb:palette.search')}
          aria-label={t('bcUb:palette.search')}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      <div className="ubs-pal-list" role="list">
        {shown.length === 0 && <div className="ubs-pal-none">{t('bcUb:palette.none')}</div>}
        {shown.map((s) => {
          const preview = expandSnippet(s, indentUnit).text.split('\n')[0];
          return (
            <button
              key={s.id}
              type="button"
              role="listitem"
              className={`ubs-pal-item ub-k-${s.kind}`}
              draggable
              title={t('bcUb:palette.hint')}
              data-testid={`ub-snippet-${s.id}`}
              onDragStart={(e) => {
                e.dataTransfer.setData(DND_SNIPPET, expandSnippet(s, indentUnit).text);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => onInsert(s)}
            >
              <span className="ubs-pal-label">{t(s.label)}</span>
              <code className="ubs-pal-code">
                {tokenize(preview, lang).map((tk, i) => (
                  <span key={i} className={tk.kind === 'text' ? undefined : `ub-t-${tk.kind}`}>{tk.text}</span>
                ))}
              </code>
            </button>
          );
        })}
        <AiPalette lang={lang} needle={q.trim().toLowerCase()} onInsert={onInsertCode} />
        <CustomPalette lang={lang} needle={q.trim().toLowerCase()} onInsert={onInsertCode} />
      </div>
    </aside>
  );
}
