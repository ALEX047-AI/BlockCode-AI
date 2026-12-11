/**
 * Стек слоёв: Esc закрывает только верхний слой (диалог, меню, палитра, лист, оверлей).
 *
 * Шкала z-index (CSS использует эти же числа):
 *   док (dockview)        0   — изолированный контекст (.bc-dock, isolation: isolate); внутренние
 *                               z-index dockview (разделители 99, зоны сброса 9999) не выходят наружу
 *   панели внутри дока    ≤40 — оверлей правой/нижней области, кнопки «восстановить»
 *   поповеры, peek         60
 *   модальные окна, листы  70–72 (ds Dialog/Sheet, AICM, QuickSwitch)
 *   инбокс, меню           75–80
 *   тосты                  90
 *   подсказки              95
 */
import { useEffect, useRef, type RefObject } from 'react';

export const Z_LAYERS = {
  dock: 0,
  dockOverlay: 40,
  popover: 60,
  modal: 70,
  inbox: 75,
  menu: 80,
  toast: 90,
  tooltip: 95,
} as const;

interface Layer {
  id: number;
  close: () => void;
}

const stack: Layer[] = [];
let seq = 0;
let installed = false;

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || stack.length === 0) return;
  const top = stack[stack.length - 1];
  e.preventDefault();
  e.stopPropagation();
  top.close();
}

function install(): void {
  if (installed || typeof window === 'undefined') return;
  window.addEventListener('keydown', onKeyDown, true);
  installed = true;
}

export function pushLayer(close: () => void): () => void {
  install();
  const layer: Layer = { id: ++seq, close };
  stack.push(layer);
  return () => {
    const i = stack.findIndex((l) => l.id === layer.id);
    if (i !== -1) stack.splice(i, 1);
  };
}

export function layerCount(): number {
  return stack.length;
}

/** Закрыть верхний слой программно (например, из общего обработчика Esc). */
export function closeTopLayer(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

/** Регистрирует слой, пока active === true. onClose берётся актуальным. */
export function useLayer(active: boolean, onClose: () => void): void {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!active) return;
    return pushLayer(() => ref.current());
  }, [active]);
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/**
 * Фокус-ловушка: Tab/Shift+Tab циклично внутри контейнера, начальный фокус,
 * возврат фокуса на прежний элемент при закрытии.
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  initialFocus?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;
    const previous = document.activeElement as HTMLElement | null;
    const first = initialFocus?.current ?? root.querySelector<HTMLElement>('[data-autofocus]') ?? focusableIn(root)[0] ?? root;
    first.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = focusableIn(root);
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const activeEl = document.activeElement;
      if (e.shiftKey && (activeEl === firstEl || !root.contains(activeEl))) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && (activeEl === lastEl || !root.contains(activeEl))) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    root.addEventListener('keydown', onKey);
    return () => {
      root.removeEventListener('keydown', onKey);
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialFocus — ref, он стабилен
  }, [active, ref]);
}
