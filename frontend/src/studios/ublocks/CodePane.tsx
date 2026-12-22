/**
 * Код рядом с блоками: редактор Monaco на той же модели файла. Выделенный блок подсвечивает свои строки,
 * курсор в коде выделяет блок. Правка кода сразу перестраивает блоки.
 */
import { useEffect, useRef } from 'react';
import type * as Monaco from 'monaco-editor';
import { CODE_LINE_HEIGHT, ensureMonaco } from '../../editor/monaco';
import { getModel } from '../../editor/models';
import { useUiStore } from '../../state/ui';

export interface CodePaneProps {
  pid: string;
  path: string;
  /** Строки выделенного блока (с 1). */
  range: { line: number; endLine: number } | null;
  /** Перемещение курсора пользователем — строка (с 1). */
  onCursorLine: (line: number) => void;
  /** Изменение модели (для повторного показа выделения). */
  revision: number;
}

export function CodePane({ pid, path, range, onCursorLine, revision }: CodePaneProps) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const deco = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const programmatic = useRef(false);
  const cb = useRef(onCursorLine);
  cb.current = onCursorLine;

  useEffect(() => {
    const monaco = ensureMonaco();
    if (!host.current) return;
    const ui = useUiStore.getState().editor;
    const ed = monaco.editor.create(host.current, {
      model: null,
      theme: 'bc',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: ui.font_size,
      lineHeight: CODE_LINE_HEIGHT,
      tabSize: ui.tab_size,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || undefined,
      scrollBeyondLastLine: false,
      renderLineHighlight: 'none',
      folding: true,
      showFoldingControls: 'mouseover',
      fixedOverflowWidgets: true,
      'semanticHighlighting.enabled': false,
    });
    editor.current = ed;
    deco.current = ed.createDecorationsCollection();
    const sub = ed.onDidChangeCursorPosition((e) => {
      if (programmatic.current || e.source === 'api') return;
      cb.current(e.position.lineNumber);
    });
    return () => {
      sub.dispose();
      ed.dispose();
      editor.current = null;
    };
  }, []);

  useEffect(() => {
    const ed = editor.current;
    if (!ed) return;
    const model = getModel(pid, path);
    if (ed.getModel() !== model) ed.setModel(model);
  }, [pid, path, revision]);

  useEffect(() => {
    const ed = editor.current;
    const monaco = ensureMonaco();
    if (!ed || !deco.current) return;
    if (!range) {
      deco.current.clear();
      return;
    }
    deco.current.set([
      {
        range: new monaco.Range(range.line, 1, range.endLine, 1),
        options: { isWholeLine: true, className: 'ubs-code-hl', linesDecorationsClassName: 'ubs-code-hl-gutter' },
      },
    ]);
    // Показать строки блока, не сдвигая курсор, если он уже внутри.
    const pos = ed.getPosition();
    if (!ed.hasTextFocus() || !pos || pos.lineNumber < range.line || pos.lineNumber > range.endLine) {
      programmatic.current = true;
      ed.revealLinesInCenterIfOutsideViewport(range.line, range.endLine);
      programmatic.current = false;
    }
  }, [range?.line, range?.endLine, revision, range]);

  return <div ref={host} className="ubs-code" data-testid="ub-code" />;
}
