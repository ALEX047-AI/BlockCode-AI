/**
 * Примитивы Mobile Workspace: AppBar, ListRow (≥ 44), длительное касание, нижний лист-инспектор,
 * который не перекрывает выбранный элемент, панель действий у нижнего края.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, type HTMLAttributes, type PointerEvent as RPointerEvent, type ReactNode, type MouseEvent as RMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Icon, IconButton, useFocusTrap, useLayer, type LucideIcon } from '../ds';
import { useMt } from './i18n';

/* ---------------------------------------------------------------- AppBar */

export function AppBar({ title, subtitle, onBack, actions }: { title: ReactNode; subtitle?: ReactNode; onBack?: () => void; actions?: ReactNode }) {
  const mt = useMt();
  return (
    <div className="bc-m-appbar" data-testid="m-appbar">
      {onBack && (
        <button type="button" className="bc-m-appbar__back" onClick={onBack} aria-label={mt('common.back')}>
          <Icon icon={ChevronLeft} size={20} />
        </button>
      )}
      <div className="bc-m-appbar__title">
        <span className="bc-ellipsis">{title}</span>
        {subtitle && <span className="bc-m-appbar__sub bc-ellipsis">{subtitle}</span>}
      </div>
      {actions && <div className="bc-m-appbar__actions">{actions}</div>}
    </div>
  );
}

/* ------------------------------------------------------- длительное касание */

export const LONG_PRESS_MS = 500;

/**
 * Касание — onTap, длительное касание (≥ 500 мс без сдвига) или правый щелчок — onLongPress.
 * После длительного касания последующий click подавляется.
 */
export function useLongPress(onLongPress: (pos: { x: number; y: number }) => void, ms = LONG_PRESS_MS) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => clear, [clear]);
  return {
    onPointerDown: (e: RPointerEvent) => {
      if (e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      clear();
      timer.current = setTimeout(() => {
        fired.current = true;
        onLongPress(start.current ?? { x: 0, y: 0 });
      }, ms);
    },
    onPointerMove: (e: RPointerEvent) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: RMouseEvent) => {
      e.preventDefault();
      clear();
      fired.current = true;
      onLongPress({ x: e.clientX, y: e.clientY });
    },
    onClickCapture: (e: RMouseEvent) => {
      if (fired.current) {
        e.stopPropagation();
        e.preventDefault();
        fired.current = false;
      }
    },
  };
}

/* --------------------------------------------------------------- ListRow */

export interface ListRowProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  leading?: ReactNode;
  trailing?: ReactNode;
  chevron?: boolean;
  selected?: boolean;
  onTap?: () => void;
  onLongPress?: (pos: { x: number; y: number }) => void;
  depth?: number;
  'data-testid'?: string;
}

/** Строка списка: высота ≥ 44, касание — действие/лист, длительное касание — контекстное меню. */
export function ListRow({ title, subtitle, icon, leading, trailing, chevron, selected, onTap, onLongPress, depth = 0, className, style, ...rest }: ListRowProps) {
  const lp = useLongPress((pos) => onLongPress?.(pos));
  const handlers = onLongPress ? lp : {};
  const content = (
    <>
      {leading}
      {icon && <Icon icon={icon} size={16} className="bc-m-row__icon" />}
      <span className="bc-m-row__text">
        <span className="bc-m-row__title">{title}</span>
        {subtitle && <span className="bc-m-row__sub">{subtitle}</span>}
      </span>
      {trailing && <span className="bc-m-row__trail">{trailing}</span>}
      {chevron && <Icon icon={ChevronRight} size={16} className="bc-m-row__chev" />}
    </>
  );
  const cls = `bc-m-row${selected ? ' bc-m-row--selected' : ''}${className ? ` ${className}` : ''}`;
  const st = depth ? { ...style, paddingLeft: `calc(var(--space-5) + ${depth} * var(--space-5))` } : style;
  if (onTap) {
    return (
      <button type="button" className={cls} style={st} onClick={onTap} aria-current={selected || undefined} {...handlers} {...rest}>
        {content}
      </button>
    );
  }
  return (
    <div className={cls} style={st} {...handlers} {...rest}>
      {content}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="bc-m-section">
      <span className="bc-label">{children}</span>
      {action}
    </div>
  );
}

/** Панель основных действий у нижнего края экрана (над TabBar). */
export function BottomActions({ children }: { children: ReactNode }) {
  return <div className="bc-m-actions">{children}</div>;
}

/* -------------------------------------------------------------- MSheet */

/**
 * Прокрутить контейнер так, чтобы элемент оказался над верхним краем листа (лист не перекрывает
 * выбранный элемент). Возвращает величину прокрутки (для тестов).
 */
export function keepAboveSheet(target: HTMLElement | null, sheet: HTMLElement | null, margin = 8): number {
  if (!target || !sheet) return 0;
  const scroller = target.closest<HTMLElement>('[data-m-scroll]');
  if (!scroller) return 0;
  const sheetTop = sheet.getBoundingClientRect().top;
  const r = target.getBoundingClientRect();
  const sr = scroller.getBoundingClientRect();
  let delta = 0;
  if (r.bottom > sheetTop - margin) delta = r.bottom - (sheetTop - margin);
  if (r.top - delta < sr.top + margin) delta = r.top - (sr.top + margin);
  if (delta !== 0) scroller.scrollTop += delta;
  return delta;
}

export interface MSheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Элемент, который лист не должен перекрывать. */
  anchor?: HTMLElement | null;
  'data-testid'?: string;
}

/**
 * Лист-инспектор: без затемняющей подложки над выбранным элементом, высота до 60 % экрана.
 * Пока лист открыт, у прокручиваемой области появляется нижний отступ высотой с лист —
 * так выбранный элемент можно прокрутить выше листа даже в конце списка.
 */
export function MSheet({ open, onClose, title, children, footer, anchor, 'data-testid': testId }: MSheetProps) {
  const mt = useMt();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLayer(open, onClose);
  useFocusTrap(ref, open);
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const h = ref.current.getBoundingClientRect().height;
    const root = document.documentElement;
    root.style.setProperty('--m-sheet-pad', `${Math.round(h)}px`);
    keepAboveSheet(anchor ?? null, ref.current);
    return () => {
      root.style.removeProperty('--m-sheet-pad');
    };
  }, [open, anchor]);
  if (!open) return null;
  return createPortal(
    <div className="bc-m-sheetlayer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="bc-sheet bc-m-sheet" role="dialog" aria-modal="false" aria-labelledby={titleId} tabIndex={-1} data-testid={testId}>
        <div className="bc-sheet__grip" aria-hidden="true" />
        <div className="bc-dialog__head">
          <h2 id={titleId} className="bc-dialog__title">
            {title}
          </h2>
          <IconButton icon={X} label={mt('common.close')} onClick={onClose} tooltip={false} className="bc-m-touch" />
        </div>
        <div className="bc-dialog__body">{children}</div>
        {footer && <div className="bc-dialog__foot bc-m-sheet__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Сообщение ошибки API или текста. */
export function errText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') return (e as { message: string }).message;
  return String(e);
}
