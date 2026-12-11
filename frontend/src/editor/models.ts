/**
 * Модели Monaco по файлам проекта: одна модель на файл (разделённый редактор показывает ту же модель),
 * плюс «сохранённое» состояние (текст и версия сервера) для dirty-признака и base_version.
 */
import type * as Monaco from 'monaco-editor';
import { ensureMonaco, languageOf } from './monaco';

export interface SavedState {
  content: string;
  version: string;
}

const saved = new Map<string, SavedState>();

const key = (pid: string, path: string) => `${pid}\u0000${path}`;

export function modelUri(pid: string, path: string): Monaco.Uri {
  const monaco = ensureMonaco();
  return monaco.Uri.from({ scheme: 'bc', authority: pid, path: `/${path}` });
}

export function getModel(pid: string, path: string): Monaco.editor.ITextModel | null {
  const monaco = ensureMonaco();
  return monaco.editor.getModel(modelUri(pid, path));
}

/** Создать модель файла (или вернуть существующую) с сохранённым состоянием сервера. */
export function ensureModel(pid: string, path: string, content: string, version: string): Monaco.editor.ITextModel {
  const monaco = ensureMonaco();
  const existing = getModel(pid, path);
  if (existing) return existing;
  saved.set(key(pid, path), { content, version });
  const model = monaco.editor.createModel(content, languageOf(path), modelUri(pid, path));
  model.updateOptions({ insertSpaces: true });
  return model;
}

export function getSaved(pid: string, path: string): SavedState | null {
  return saved.get(key(pid, path)) ?? null;
}

export function setSaved(pid: string, path: string, content: string, version: string): void {
  saved.set(key(pid, path), { content, version });
}

/** Заменить содержимое модели программно (с записью в undo-стек). */
export function replaceModelText(model: Monaco.editor.ITextModel, text: string): void {
  if (model.getValue() === text) return;
  model.pushStackElement();
  model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
  model.pushStackElement();
}

export function disposeModel(pid: string, path: string): void {
  getModel(pid, path)?.dispose();
  saved.delete(key(pid, path));
}

/** Переименование: перенести текст в модель с новым путём. */
export function renameModel(pid: string, from: string, to: string): void {
  const model = getModel(pid, from);
  const s = saved.get(key(pid, from));
  if (!model || !s) return;
  const text = model.getValue();
  disposeModel(pid, from);
  ensureModel(pid, to, s.content, s.version);
  const next = getModel(pid, to);
  if (next && next.getValue() !== text) next.setValue(text);
}

/** Уничтожить модели проекта, кроме путей из ``keep`` (несохранённые правки). */
export function disposeProjectModels(pid: string, keep: ReadonlySet<string> = new Set()): void {
  const monaco = ensureMonaco();
  for (const m of monaco.editor.getModels()) {
    if (m.uri.scheme === 'bc' && m.uri.authority === pid && !keep.has(m.uri.path.slice(1))) m.dispose();
  }
  for (const k of [...saved.keys()]) {
    if (k.startsWith(`${pid}\u0000`) && !keep.has(k.slice(pid.length + 1))) saved.delete(k);
  }
}
