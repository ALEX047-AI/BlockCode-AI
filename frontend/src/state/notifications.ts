/**
 * Уведомления: тосты (до 3 одновременно, ошибки не исчезают сами, у каждого — действие)
 * и локальные входящие (дополняют /api/v2/inbox).
 */
import { create } from 'zustand';

export type ToastKind = 'info' | 'ok' | 'warn' | 'err';

export interface ToastAction {
  label: string;
  /** Без run действие просто закрывает тост. */
  run?: () => void;
}

export interface Toast {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
  action: ToastAction;
  createdAt: number;
  /** Автоскрытие, мс; для ошибок всегда null. */
  timeoutMs: number | null;
}

export interface ToastInput {
  kind?: ToastKind;
  title: string;
  message?: string;
  action?: ToastAction;
  timeoutMs?: number;
}

export interface LocalInboxItem {
  id: string;
  title: string;
  detail?: string;
  at: number;
  read: boolean;
  kind: ToastKind;
}

export const MAX_VISIBLE_TOASTS = 3;
export const DEFAULT_TOAST_MS = 5000;

interface NotificationsState {
  toasts: Toast[];
  inbox: LocalInboxItem[];
  push: (t: ToastInput) => string;
  dismiss: (id: string) => void;
  clearToasts: () => void;
  addInbox: (item: Omit<LocalInboxItem, 'id' | 'at' | 'read'>) => void;
  markAllRead: () => void;
}

let seq = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Словарь подписи действия по умолчанию задаётся извне (i18n), чтобы стор не зависел от React. */
let defaultActionLabel = (): string => 'OK';
export function setDefaultToastActionLabel(fn: () => string): void {
  defaultActionLabel = fn;
}

export const useNotifications = create<NotificationsState>((set, get) => ({
  toasts: [],
  inbox: [],
  push: (input) => {
    const id = `t${++seq}`;
    const kind = input.kind ?? 'info';
    // Ошибки по умолчанию не исчезают сами; вызывающий может задать срок явно
    // (например, ошибка пользовательской программы: она остаётся в студии исполнения и во «Входящих»).
    const timeoutMs = kind === 'err' ? input.timeoutMs ?? null : input.timeoutMs ?? DEFAULT_TOAST_MS;
    const toast: Toast = {
      id,
      kind,
      title: input.title,
      message: input.message,
      action: input.action ?? { label: defaultActionLabel() },
      createdAt: Date.now(),
      timeoutMs,
    };
    set((s) => ({ toasts: [...s.toasts, toast] }));
    if (kind === 'err' || kind === 'warn') {
      get().addInbox({ title: input.title, detail: input.message, kind });
    }
    scheduleVisible();
    return id;
  },
  dismiss: (id) => {
    const t = timers.get(id);
    if (t) clearTimeout(t);
    timers.delete(id);
    set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
    scheduleVisible();
  },
  clearToasts: () => {
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
    set({ toasts: [] });
  },
  addInbox: (item) =>
    set((s) => ({
      inbox: [{ ...item, id: `i${++seq}`, at: Date.now(), read: false }, ...s.inbox].slice(0, 100),
    })),
  markAllRead: () => set((s) => ({ inbox: s.inbox.map((i) => ({ ...i, read: true })) })),
}));

/** Видимые тосты — первые 3; таймер автоскрытия запускается, только когда тост виден. */
export function visibleToasts(toasts: Toast[]): Toast[] {
  return toasts.slice(0, MAX_VISIBLE_TOASTS);
}

function scheduleVisible(): void {
  const { toasts, dismiss } = useNotifications.getState();
  for (const t of visibleToasts(toasts)) {
    if (t.timeoutMs === null || timers.has(t.id)) continue;
    timers.set(t.id, setTimeout(() => dismiss(t.id), t.timeoutMs));
  }
}

/** Удобные функции для вызова вне React. */
export const toast = {
  info: (title: string, o: Omit<ToastInput, 'title' | 'kind'> = {}) => useNotifications.getState().push({ ...o, title, kind: 'info' }),
  ok: (title: string, o: Omit<ToastInput, 'title' | 'kind'> = {}) => useNotifications.getState().push({ ...o, title, kind: 'ok' }),
  warn: (title: string, o: Omit<ToastInput, 'title' | 'kind'> = {}) => useNotifications.getState().push({ ...o, title, kind: 'warn' }),
  err: (title: string, o: Omit<ToastInput, 'title' | 'kind'> = {}) => useNotifications.getState().push({ ...o, title, kind: 'err' }),
};
