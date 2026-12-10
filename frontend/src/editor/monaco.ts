/**
 * Единая настройка Monaco Editor для всех студий: локальный пакет monaco-editor (без CDN),
 * web-workers через Vite, темы из токенов дизайна. Импортируйте `ensureMonaco()` до первого
 * рендера <Editor>/<DiffEditor> из @monaco-editor/react.
 */
import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

let configured = false;

/** Читает значение CSS-токена (тема переключается через data-theme). */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

/** Определяет/обновляет темы bc-dark и bc-light по текущим токенам. */
export function defineBcThemes(): void {
  const base = (document.documentElement.dataset.theme === 'light' ? 'vs' : 'vs-dark') as 'vs' | 'vs-dark';
  const strip = (v: string) => v.replace('#', '');
  monaco.editor.defineTheme('bc', {
    base,
    inherit: true,
    rules: [
      { token: 'keyword', foreground: strip(token('kw')) },
      { token: 'string', foreground: strip(token('st')) },
      { token: 'number', foreground: strip(token('nu')) },
      { token: 'comment', foreground: strip(token('cm')), fontStyle: 'italic' },
      { token: 'type', foreground: strip(token('ty')) },
      { token: 'identifier.function', foreground: strip(token('fn')) },
    ],
    colors: {
      'editor.background': token('panel'),
      'editor.foreground': token('fg'),
      'editorLineNumber.foreground': token('gut'),
      'editorLineNumber.activeForeground': token('fg2'),
      'editor.selectionBackground': token('sel'),
      'editor.lineHighlightBackground': token('raised'),
      'editorCursor.foreground': token('acc'),
      'editorWidget.background': token('raised'),
      'editorWidget.border': token('line2'),
      'minimap.background': token('panel'),
    },
  });
}

export function ensureMonaco(): typeof monaco {
  if (!configured) {
    (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
      getWorker(_id: string, label: string) {
        if (label === 'json') return new JsonWorker();
        if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
        if (label === 'html') return new HtmlWorker();
        if (label === 'typescript' || label === 'javascript') return new TsWorker();
        return new EditorWorker();
      },
    };
    loader.config({ monaco });
    configured = true;
  }
  defineBcThemes();
  return monaco;
}

export { languageOf } from './language';
