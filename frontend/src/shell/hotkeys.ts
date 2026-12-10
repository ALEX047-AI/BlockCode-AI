/**
 * Глобальные сочетания клавиш. Формат: "Ctrl+Alt+U", "Alt+1", "F4", "Alt+ArrowLeft".
 * Cmd на macOS трактуется как Ctrl.
 */

export type HotkeyHandler = (e: KeyboardEvent) => void | boolean;

interface Binding {
  combo: string;
  handler: HotkeyHandler;
  id: number;
}

const bindings: Binding[] = [];
let seq = 0;
let installed = false;

const KEY_ALIASES: Record<string, string> = {
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  Escape: 'Escape',
  Enter: 'Enter',
  ' ': 'Space',
  Backslash: '\\',
};

/** Нормализованный ключ события: учитывает раскладку через e.code для букв и цифр. */
export function eventKey(e: KeyboardEvent): string {
  if (e.code?.startsWith('Key')) return e.code.slice(3).toUpperCase();
  if (e.code?.startsWith('Digit')) return e.code.slice(5);
  if (e.code === 'Backslash') return '\\';
  const k = KEY_ALIASES[e.key] ?? e.key;
  return k.length === 1 ? k.toUpperCase() : k;
}

export function eventCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const key = eventKey(e);
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(key)) parts.push(key);
  return parts.join('+');
}

/** Привести запись сочетания к каноническому виду. */
export function normalizeCombo(combo: string): string {
  const parts = combo.split('+').map((p) => p.trim()).filter(Boolean);
  const mods = new Set(parts.slice(0, -1).map((m) => (m === 'Cmd' || m === 'Meta' || m === 'Mod' ? 'Ctrl' : m)));
  let key = parts[parts.length - 1] ?? '';
  if (key.length === 1) key = key.toUpperCase();
  if (key === '←') key = 'ArrowLeft';
  if (key === '→') key = 'ArrowRight';
  const out: string[] = [];
  for (const m of ['Ctrl', 'Alt', 'Shift']) if (mods.has(m)) out.push(m);
  out.push(key);
  return out.join('+');
}

/** Подпись для UI: Alt+ArrowLeft → «Alt ←». */
export function formatCombo(combo: string): string {
  return normalizeCombo(combo)
    .replace('ArrowLeft', '←')
    .replace('ArrowRight', '→')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
    .split('+')
    .join(' ');
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return;
  const combo = eventCombo(e);
  // Последняя регистрация имеет приоритет (студия может переопределить сочетание).
  for (let i = bindings.length - 1; i >= 0; i--) {
    const b = bindings[i];
    if (b.combo !== combo) continue;
    const res = b.handler(e);
    if (res !== false) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
}

export function installHotkeys(target: Window = window): () => void {
  if (installed) return () => undefined;
  installed = true;
  target.addEventListener('keydown', onKeyDown);
  return () => {
    target.removeEventListener('keydown', onKeyDown);
    installed = false;
  };
}

/** Зарегистрировать сочетание. Обработчик может вернуть false, чтобы пропустить событие дальше. */
export function registerHotkey(combo: string, handler: HotkeyHandler): () => void {
  const b: Binding = { combo: normalizeCombo(combo), handler, id: ++seq };
  bindings.push(b);
  return () => {
    const i = bindings.findIndex((x) => x.id === b.id);
    if (i !== -1) bindings.splice(i, 1);
  };
}

/** Для тестов: смоделировать нажатие. */
export function dispatchHotkeyForTest(e: KeyboardEvent): void {
  onKeyDown(e);
}
