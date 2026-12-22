import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { Icon } from './Icon';
import { useLayer } from './layers';
import { Field } from './Input';

export interface SelectOption<V extends string = string> {
  value: V;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export interface SelectProps<V extends string = string> {
  value: V | null;
  options: SelectOption<V>[];
  onChange: (v: V) => void;
  placeholder?: string;
  /** Поле поиска в выпадающем списке. */
  searchable?: boolean;
  disabled?: boolean;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  id?: string;
  'aria-label'?: string;
}

/** Выпадающий список (listbox) с необязательным поиском и клавиатурной навигацией. */
export function Select<V extends string = string>({
  value,
  options,
  onChange,
  placeholder,
  searchable,
  disabled,
  label,
  hint,
  error,
  id,
  'aria-label': ariaLabel,
}: SelectProps<V>) {
  const { t } = useTranslation();
  const auto = useId();
  const triggerId = id ?? auto;
  const listId = `${triggerId}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
  }, [options, query]);

  const selected = options.find((o) => o.value === value) ?? null;

  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    if (refocus) trigger.current?.focus();
  };
  useLayer(open, () => close());

  useEffect(() => {
    if (!open) return;
    const idx = Math.max(0, filtered.findIndex((o) => o.value === value));
    setActive(idx);
    (searchable ? search.current : list.current)?.focus();
    const onDoc = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- открытие — единственный триггер
  }, [open]);

  const choose = (o: SelectOption<V> | undefined) => {
    if (!o || o.disabled) return;
    onChange(o.value);
    close();
  };

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(filtered.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(filtered[active]);
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const control = (
    <div className="bc-select" ref={root}>
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        className="bc-select__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className={`bc-select__value${selected ? '' : ' bc-select__placeholder'}`}>
          {selected ? selected.label : placeholder ?? t('ds.selectPlaceholder')}
        </span>
        <Icon icon={ChevronDown} size={14} />
      </button>
      {open && (
        <div className="bc-popover" style={{ left: 0, right: 0, top: 'calc(100% + 4px)' }}>
          {searchable && (
            <input
              ref={search}
              className="bc-input bc-input--sans bc-input--sm bc-select__search"
              placeholder={t('ds.search')}
              value={query}
              aria-label={t('ds.search')}
              aria-controls={listId}
              aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onListKey}
            />
          )}
          <div
            ref={list}
            id={listId}
            role="listbox"
            tabIndex={searchable ? -1 : 0}
            aria-labelledby={triggerId}
            aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
            onKeyDown={searchable ? undefined : onListKey}
          >
            {filtered.length === 0 && <div className="bc-empty-option">{t('ds.nothingFound')}</div>}
            {filtered.map((o, i) => (
              <div
                key={o.value}
                id={`${listId}-${i}`}
                role="option"
                data-value={o.value}
                className="bc-option"
                aria-selected={o.value === value}
                aria-disabled={o.disabled || undefined}
                data-active={i === active}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
              >
                <span style={{ width: 14, display: 'inline-flex' }}>{o.value === value && <Icon icon={Check} size={14} />}</span>
                <span className="bc-ellipsis">{o.label}</span>
                {o.hint && <span className="bc-option__hint">{o.hint}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
  if (!label && !hint && !error) return control;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={triggerId}>
      {control}
    </Field>
  );
}
