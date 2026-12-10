import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Icon, type LucideIcon } from './Icon';
import { IconButton } from './Button';
import { Kbd } from './Badges';
import { useFocusTrap, useLayer } from './layers';

/* ------------------------------------------------------------------ Menu */

export interface MenuItem {
  id: string;
  label: ReactNode;
  icon?: LucideIcon;
  kbd?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Причина недоступности — показывается под пунктом. */
  reason?: string;
  onSelect?: () => void;
}

export type MenuEntry = MenuItem | { separator: true; id: string } | { group: ReactNode; id: string };

function isItem(e: MenuEntry): e is MenuItem {
  return !('separator' in e) && !('group' in e);
}

export interface MenuProps {
  items: MenuEntry[];
  onClose: () => void;
  /** Позиция в координатах окна. */
  position: { x: number; y: number };
  label: string;
}

/** Меню (role=menu): ↑/↓, Home/End, Enter, Esc; неактивные пункты показывают причину. */
export function Menu({ items, onClose, position, label }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(position);
  const [active, setActive] = useState<number>(() => items.findIndex((i) => isItem(i)));
  useLayer(true, onClose);

  // Удержание меню в пределах окна.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = Math.max(8, Math.min(position.x, window.innerWidth - r.width - 8));
    const y = Math.max(8, Math.min(position.y, window.innerHeight - r.height - 8));
    setPos({ x, y });
  }, [position.x, position.y]);

  useEffect(() => {
    ref.current?.focus();
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', onDoc), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDoc);
    };
  }, [onClose]);

  const indices = items.map((e, i) => (isItem(e) ? i : -1)).filter((i) => i >= 0);
  const move = (dir: 1 | -1) => {
    const pos2 = indices.indexOf(active);
    const next = indices[(pos2 + dir + indices.length) % indices.length];
    if (next !== undefined) setActive(next);
  };
  const choose = (e: MenuEntry | undefined) => {
    if (!e || !isItem(e) || e.disabled) return;
    onClose();
    e.onSelect?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(indices[0] ?? -1);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(indices[indices.length - 1] ?? -1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(items[active]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
    }
  };
  const baseId = useId();

  return createPortal(
    <div
      ref={ref}
      className="bc-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={onKey}
      aria-activedescendant={active >= 0 ? `${baseId}-${active}` : undefined}
    >
      {items.map((e, i) => {
        if ('separator' in e) return <div key={e.id} className="bc-menu__sep" role="separator" />;
        if ('group' in e) return <div key={e.id} className="bc-menu__group bc-label">{e.group}</div>;
        return (
          <div
            key={e.id}
            id={`${baseId}-${i}`}
            role="menuitem"
            aria-disabled={e.disabled || undefined}
            className={`bc-menu__item${e.danger ? ' bc-menu__item--danger' : ''}`}
            data-active={i === active}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(e)}
          >
            {e.icon ? <Icon icon={e.icon} size={14} /> : <span style={{ width: 14 }} />}
            <span className="bc-menu__text">
              <span>{e.label}</span>
              {e.disabled && e.reason && <span className="bc-menu__reason">{e.reason}</span>}
            </span>
            {e.kbd && (
              <span className="bc-menu__kbd">
                <Kbd>{e.kbd}</Kbd>
              </span>
            )}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

/** Состояние меню, открываемого кнопкой: позиционируется под якорем. */
export function useMenuAnchor<T extends HTMLElement>(): {
  ref: RefObject<T | null>;
  open: boolean;
  position: { x: number; y: number };
  toggle: () => void;
  close: () => void;
} {
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const toggle = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPosition({ x: r.left, y: r.bottom + 4 });
    setOpen((v) => !v);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    ref.current?.focus();
  }, []);
  return { ref, open, position, toggle, close };
}

/** Контекстное меню по правому щелчку или Shift+F10. */
export function useContextMenu(): {
  state: { x: number; y: number; target: string } | null;
  openAt: (e: ReactMouseEvent, target: string) => void;
  close: () => void;
} {
  const [state, setState] = useState<{ x: number; y: number; target: string } | null>(null);
  const openAt = useCallback((e: ReactMouseEvent, target: string) => {
    e.preventDefault();
    setState({ x: e.clientX, y: e.clientY, target });
  }, []);
  const close = useCallback(() => setState(null), []);
  return { state, openAt, close };
}

export function ContextMenu({ state, items, onClose, label }: { state: { x: number; y: number } | null; items: MenuEntry[]; onClose: () => void; label: string }) {
  if (!state) return null;
  return <Menu items={items} onClose={onClose} position={state} label={label} />;
}

/* ---------------------------------------------------------------- Dialog */

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** Описание для aria-describedby. */
  description?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  /** Запрет закрытия (например, во время операции). */
  dismissible?: boolean;
}

/** Модальный диалог: радиус 8, тень --shadow, фокус-ловушка, Esc, возврат фокуса. */
export function Dialog({ open, onClose, title, children, footer, width = 480, description, initialFocus, dismissible = true }: DialogProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const safeClose = useCallback(() => {
    if (dismissible) onClose();
  }, [dismissible, onClose]);
  useLayer(open, safeClose);
  useFocusTrap(ref, open, initialFocus);
  if (!open) return null;
  return createPortal(
    <div className="bc-scrim" onMouseDown={(e) => e.target === e.currentTarget && safeClose()}>
      <div
        ref={ref}
        className="bc-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        style={{ '--dialog-w': `${width}px` } as CSSProperties}
      >
        <div className="bc-dialog__head">
          <h2 id={titleId} className="bc-dialog__title">
            {title}
          </h2>
          {dismissible && <IconButton icon={X} label={t('common.close')} size="sm" onClick={onClose} tooltip={false} />}
        </div>
        <div className="bc-dialog__body">
          {description && (
            <p id={descId} className="bc-muted" style={{ margin: 0 }}>
              {description}
            </p>
          )}
          {children}
        </div>
        {footer && <div className="bc-dialog__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ----------------------------------------------------------------- Sheet */

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

/** Нижний лист для мобильной версии: те же правила фокуса и Esc, что у диалога. */
export function Sheet({ open, onClose, title, children, footer }: SheetProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLayer(open, onClose);
  useFocusTrap(ref, open);
  if (!open) return null;
  return createPortal(
    <div className="bc-scrim bc-scrim--sheet" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="bc-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="bc-sheet__grip" aria-hidden="true" />
        <div className="bc-dialog__head">
          <h2 id={titleId} className="bc-dialog__title">
            {title}
          </h2>
          <IconButton icon={X} label={t('common.close')} onClick={onClose} tooltip={false} style={{ width: 44, height: 44 }} />
        </div>
        <div className="bc-dialog__body">{children}</div>
        {footer && <div className="bc-dialog__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
