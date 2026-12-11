/**
 * Правая часть split-режима: сгенерированный из блоков Python в Monaco только для чтения. Выделенный блок
 * подсвечивает свои строки; щелчок по строке выделяет блок (через onLine, с дебаунсом у вызывающего).
 */
import { useEffect, useRef } from 'react';
import type * as Monaco from 'monaco-editor';
import { CODE_LINE_HEIGHT, ensureMonaco } from '../../editor/monaco';
import { useUiStore } from '../../state/ui';
import '../../editor/editor.css';

export interface PythonPaneProps {
  code: string;
  highlight: [number, number] | null;
  /** Строки с ✎ (ручная правка в файле) — только информативно, в сгенерированном коде их нет. */
  errorLines?: number[];
  onLine: (line: number) => void;
}

let seq = 0;

export function PythonPane({ code, highlight, errorLines = [], onLine }: PythonPaneProps) {
  const host = useRef<HTMLDivElement>(null);
  const ed = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const deco = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const onLineRef = useRef(onLine);
  onLineRef.current = onLine;
  const programmatic = useRef(false);
  const fontSize = useUiStore((s) => s.editor.font_size);
  const theme = useUiStore((s) => s.theme);

  useEffect(() => {
    const monaco = ensureMonaco();
    if (!host.current) return;
    const model = monaco.editor.createModel('', 'python', monaco.Uri.parse(`bc-gen://blocks/${++seq}.py`));
    const editor = monaco.editor.create(host.current, {
      model,
      theme: 'bc',
      readOnly: true,
      domReadOnly: true,
      automaticLayout: true,
      minimap: { enabled: false },
      glyphMargin: true,
      fontSize: useUiStore.getState().editor.font_size,
      lineHeight: CODE_LINE_HEIGHT,
      scrollBeyondLastLine: false,
      renderLineHighlight: 'none',
    });
    ed.current = editor;
    deco.current = editor.createDecorationsCollection();
    const sub = editor.onDidChangeCursorPosition((e) => {
      if (programmatic.current || e.source === 'api') return;
      onLineRef.current(e.position.lineNumber);
    });
    return () => {
      sub.dispose();
      editor.dispose();
      model.dispose();
    };
  }, []);

  useEffect(() => {
    const model = ed.current?.getModel();
    if (model && model.getValue() !== code) {
      programmatic.current = true;
      model.setValue(code);
      programmatic.current = false;
    }
  }, [code]);

  useEffect(() => {
    ed.current?.updateOptions({ fontSize });
    ensureMonaco().editor.setTheme('bc');
  }, [fontSize, theme]);

  useEffect(() => {
    const editor = ed.current;
    if (!editor) return;
    const monaco = ensureMonaco();
    const decorations: Monaco.editor.IModelDeltaDecoration[] = [];
    if (highlight) {
      decorations.push({
        range: new monaco.Range(highlight[0], 1, highlight[1], 1),
        options: { isWholeLine: true, className: 'bc-line--linked', glyphMarginClassName: 'bc-glyph bc-linked-glyph' },
      });
    }
    for (const l of errorLines) decorations.push({ range: new monaco.Range(l, 1, l, 1), options: { isWholeLine: true, glyphMarginClassName: 'bc-glyph bc-glyph--error' } });
    deco.current?.set(decorations);
    if (highlight) {
      programmatic.current = true;
      editor.revealLinesInCenterIfOutsideViewport(highlight[0], highlight[1]);
      programmatic.current = false;
    }
  }, [highlight, errorLines, code]);

  return <div ref={host} className="bc-python-pane" data-testid="python-pane" />;
}
