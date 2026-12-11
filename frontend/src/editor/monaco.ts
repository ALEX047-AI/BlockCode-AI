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

/**
 * Приводит CSS-цвет к виду #rrggbb[aa], который понимает Monaco.
 * Нужен потому, что минификатор production-сборки сокращает #ffffff до #fff, а Monaco для цветов
 * токенов (и editor.foreground/background, из которых он строит правило по умолчанию) принимает
 * только 6/8-значный hex — иначе «Illegal value for token color: #fff» и падение редактора в светлой теме.
 */
/**
 * Межстрочный интервал кода — множитель из tokens.json › type.code [12.5, 400, 1.68].
 * Monaco трактует значения lineHeight меньше 8 как множитель размера шрифта.
 */
export const CODE_LINE_HEIGHT = 1.68;

export function toMonacoHex(value: string): string {
  const v = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/i.exec(v);
  if (short) return `#${short.slice(1).filter(Boolean).map((c) => c + c).join('')}`.toLowerCase();
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v.toLowerCase();
  // Прочие формы (rgb(), color-mix(), имена) — через вычисленный стиль.
  if (typeof document === 'undefined' || !v) return v;
  const probe = document.createElement('span');
  probe.style.color = v;
  document.body.appendChild(probe);
  const rgb = getComputedStyle(probe).color;
  probe.remove();
  const m = /rgba?\(([^)]+)\)/.exec(rgb);
  if (!m) return v;
  const [r, g, b, a] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  const hex = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}${a !== undefined && a < 1 ? hex(a * 255) : ''}`;
}

/** Читает значение CSS-токена (тема переключается через data-theme) в формате для Monaco. */
function token(name: string): string {
  return toMonacoHex(getComputedStyle(document.documentElement).getPropertyValue(`--${name}`));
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
