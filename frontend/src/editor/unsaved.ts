/**
 * Защита несохранённых правок и согласование открытых моделей с сервером (OPE-005, аудит Code Studio).
 *
 * * Модели Monaco живут вне студий, поэтому переключение студий правок не теряет. Перед закрытием вкладки
 *   браузера с несохранёнными правками показывается стандартное предупреждение (`beforeunload`,
 *   editor/unsavedGuard.ts; проверка моделей регистрируется при загрузке этого модуля).
 * * Файл могут изменить другие подсистемы (Block Studio, принятый AI changeset, App Builder, восстановление
 *   ревизии, мобильная версия). {@link reconcileModels} сравнивает версию модели с версией сервера:
 *   модель без правок обновляется до серверного текста (через undo-стек, так что правку можно отменить);
 *   модель с правками не трогается — она помечается как «изменён на сервере», а сохранение вернёт 409 и
 *   откроет сравнение «моя / их».
 */
import type * as Monaco from 'monaco-editor';
import { ensureMonaco } from './monaco';
import { getSaved, replaceModelText, setSaved } from './models';
import { registerDirtyCheck } from './unsavedGuard';

export interface ServerFile {
  path: string;
  version: string;
}

export interface ReconcileResult {
  /** Модели без правок, обновлённые до серверной версии. */
  refreshed: string[];
  /** Модели с правками, файл которых изменён на сервере (сохранение даст конфликт). */
  conflicted: string[];
}

function projectModels(pid: string): Monaco.editor.ITextModel[] {
  const monaco = ensureMonaco();
  return monaco.editor.getModels().filter((m) => m.uri.scheme === 'bc' && m.uri.authority === pid && !m.isDisposed());
}

const pathOf = (m: Monaco.editor.ITextModel) => m.uri.path.slice(1);

/** Пути файлов проекта (или всех проектов), у которых текст модели отличается от сохранённого. */
export function dirtyPaths(pid?: string): { pid: string; path: string }[] {
  const monaco = ensureMonaco();
  const out: { pid: string; path: string }[] = [];
  for (const m of monaco.editor.getModels()) {
    if (m.uri.scheme !== 'bc' || m.isDisposed()) continue;
    const p = m.uri.authority;
    if (pid && p !== pid) continue;
    const saved = getSaved(p, pathOf(m));
    if (saved && saved.content !== m.getValue()) out.push({ pid: p, path: pathOf(m) });
  }
  return out;
}

/**
 * Согласовать модели проекта со списком файлов сервера. ``read`` загружает текст новой версии.
 * Возвращает обновлённые и конфликтующие пути.
 */
export async function reconcileModels(
  pid: string,
  files: ServerFile[],
  read: (path: string) => Promise<{ content: string; version: string }>,
): Promise<ReconcileResult> {
  const byPath = new Map(files.map((f) => [f.path, f.version]));
  const result: ReconcileResult = { refreshed: [], conflicted: [] };
  for (const model of projectModels(pid)) {
    const path = pathOf(model);
    const saved = getSaved(pid, path);
    const server = byPath.get(path);
    if (!saved || !server || server === saved.version) continue;
    if (model.getValue() !== saved.content) {
      result.conflicted.push(path);
      continue;
    }
    const fresh = await read(path);
    // Пока шёл запрос, пользователь мог начать правку — тогда это уже конфликт, текст не заменяем.
    if (model.isDisposed()) continue;
    if (model.getValue() !== saved.content) {
      result.conflicted.push(path);
      continue;
    }
    setSaved(pid, path, fresh.content, fresh.version);
    replaceModelText(model, fresh.content);
    result.refreshed.push(path);
  }
  return result;
}

// Проверка для предупреждения beforeunload (editor/unsavedGuard.ts)
registerDirtyCheck(() => dirtyPaths().length > 0);
