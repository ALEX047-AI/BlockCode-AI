/**
 * Поиск блока по «/» (INTERACTION_SPEC §3): Enter вставляет под выделенным, Shift Enter оборачивает
 * выделенное (блоком с телом). Ищет по типу, заголовку словаря, категории и шаблону Python.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFocusTrap, useLayer, Kbd } from '../../ds';
import { VOCABULARY, type BlockSpec } from './vocabulary';
import { categoryName } from './blockly/toolbox';

export interface BlockSearchProps {
  open: boolean;
  onClose: () => void;
  onPick: (type: string, wrap: boolean) => void;
  canWrap: boolean;
}

export function searchBlocks(query: string, limit = 30): BlockSpec[] {
  const q = query.trim().toLowerCase();
  const pool = VOCABULARY.blocks.filter((b) => b.type !== 'bc_raw_python');
  if (!q) return pool.slice(0, limit);
  const scored: [number, BlockSpec][] = [];
  for (const b of pool) {
    const hay = [b.type, b.title, b.python, b.category, categoryName(b.category)].join(' ').toLowerCase();
    if (!hay.includes(q)) continue;
    const score = b.type.toLowerCase().startsWith(q) || b.title.toLowerCase().startsWith(q) ? 0 : b.python.toLowerCase().includes(q) ? 1 : 2;
    scored.push([score, b]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, b]) => b);
}

export function BlockSearch({ open, onClose, onPick, canWrap }: BlockSearchProps) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayer(open, onClose);
  useFocusTrap(ref, open, input);
  const results = useMemo(() => searchBlocks(q), [q]);
  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
    }
  }, [open]);
  if (!open) return null;
  const pick = (wrap: boolean) => {
    const b = results[idx];
    if (!b) return;
    onPick(b.type, wrap);
    onClose();
  };
  return (
    <div className="bc-block-search" ref={ref} role="dialog" aria-label={t('bcBlocks:search.title')} data-testid="block-search">
      <input
        ref={input}
        className="bc-input bc-input--sans"
        placeholder={t('bcBlocks:search.placeholder')}
        aria-label={t('bcBlocks:search.title')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setIdx(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIdx((i) => Math.min(results.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(e.shiftKey && canWrap);
          }
        }}
      />
      <ul role="listbox" className="bc-block-search__list">
        {results.map((b, i) => (
          <li key={b.type} role="option" aria-selected={i === idx}>
            <button type="button" className={`bc-block-search__item${i === idx ? ' is-active' : ''}`} onMouseEnter={() => setIdx(i)} onClick={() => pick(false)}>
              <span className="bc-mono">{b.type}</span>
              <span className="bc-faint">{b.title || categoryName(b.category)}</span>
              <span className="bc-mono bc-faint bc-block-search__py">{b.python.split('\n')[0]}</span>
            </button>
          </li>
        ))}
        {!results.length && <li className="bc-faint" style={{ padding: 8 }}>{t('bcBlocks:search.none')}</li>}
      </ul>
      <div className="bc-faint bc-block-search__hint">
        <Kbd>Enter</Kbd> {t('bcBlocks:search.insert')} · <Kbd>Shift Enter</Kbd> {canWrap ? t('bcBlocks:search.wrap') : t('bcBlocks:search.wrapNeedsSel')} · <Kbd>Esc</Kbd>
      </div>
    </div>
  );
}
