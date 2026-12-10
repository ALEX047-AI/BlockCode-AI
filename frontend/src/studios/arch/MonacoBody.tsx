/** Тело фрейма кода на Monaco (грузится лениво; при сбое загрузки остаётся простой текст). */
import { useEffect, useRef } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import { ensureMonaco, languageOf } from '../../editor/monaco';

export interface MonacoBodyProps {
  text: string;
  file: string;
  from: number;
  onOpenLine: (line: number) => void;
}

export default function MonacoBody({ text, file, from, onOpenLine }: MonacoBodyProps) {
  const openRef = useRef(onOpenLine);
  openRef.current = onOpenLine;
  useEffect(() => {
    ensureMonaco();
  }, []);
  const onMount: OnMount = (editor) => {
    editor.onMouseDown((e) => {
      const line = e.target.position?.lineNumber;
      if (line && e.event.browserEvent.detail >= 2) {
        e.event.preventDefault();
        openRef.current(from + line - 1);
      }
    });
  };
  return (
    <Editor
      value={text}
      language={languageOf(file)}
      theme="bc"
      onMount={onMount}
      options={{
        readOnly: true,
        domReadOnly: true,
        minimap: { enabled: false },
        lineNumbers: (ln: number) => String(ln + from - 1),
        lineNumbersMinChars: 3,
        scrollBeyondLastLine: false,
        renderLineHighlight: 'none',
        folding: false,
        glyphMargin: false,
        contextmenu: false,
        fontSize: 11.5,
        lineHeight: 18,
        overviewRulerLanes: 0,
        scrollbar: { vertical: 'hidden', horizontal: 'hidden', handleMouseWheel: false, alwaysConsumeMouseWheel: false },
        automaticLayout: true,
      }}
    />
  );
}
