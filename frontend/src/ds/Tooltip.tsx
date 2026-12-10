import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  /** Задержка показа, мс. */
  delay?: number;
  placement?: 'top' | 'bottom';
}

/**
 * Подсказка по наведению и фокусу. Оборачивает содержимое в span-якорь и связывает
 * его с подсказкой через aria-describedby (на якоре — для читалок экрана).
 */
export function Tooltip({ content, children, delay = 350, placement = 'bottom' }: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const show = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = Math.min(Math.max(8, r.left), window.innerWidth - 288);
      setPos({ x, y: placement === 'bottom' ? r.bottom + 6 : r.top - 6 });
    }, delay);
  }, [delay, placement]);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setPos(null);
  }, []);

  if (content === null || content === undefined || content === '') return <>{children}</>;

  return (
    <span
      ref={anchor}
      className="bc-tooltip-anchor"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={id}
    >
      {children}
      <span id={id} className="bc-sr-only">
        {content}
      </span>
      {pos &&
        createPortal(
          <div
            className="bc-tooltip"
            role="tooltip"
            aria-hidden="true"
            style={{ left: pos.x, top: pos.y, transform: placement === 'top' ? 'translateY(-100%)' : undefined }}
          >
            {content}
          </div>,
          document.body,
        )}
    </span>
  );
}
