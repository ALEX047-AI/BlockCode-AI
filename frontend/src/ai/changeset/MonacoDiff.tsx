/** Monaco DiffEditor (только чтение) — грузится лениво, после ensureMonaco(). */
import { useEffect, useRef } from 'react';
import { DiffEditor, type DiffOnMount } from '@monaco-editor/react';
import { ensureMonaco } from '../../editor/monaco';
import { useUiStore } from '../../state/ui';

ensureMonaco();

type DiffInstance = Parameters<DiffOnMount>[0];

export default function MonacoDiff({ original, modified, language, sideBySide }: { original: string; modified: string; language: string; sideBySide: boolean }) {
  const fontSize = useUiStore((s) => s.editor.font_size);
  const ref = useRef<DiffInstance | null>(null);
  // Модели освобождаем сами и в правильном порядке: сначала отвязываем их от виджета,
  // иначе Monaco бросает «TextModel got disposed before DiffEditorWidget model got reset».
  useEffect(
    () => () => {
      const ed = ref.current;
      if (!ed) return;
      const m = ed.getModel();
      ed.setModel(null);
      m?.original.dispose();
      m?.modified.dispose();
      ref.current = null;
    },
    [],
  );
  return (
    <DiffEditor
      original={original}
      modified={modified}
      language={language}
      theme="bc"
      height="100%"
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      onMount={(ed) => {
        ref.current = ed;
      }}
      options={{
        readOnly: true,
        originalEditable: false,
        renderSideBySide: sideBySide,
        minimap: { enabled: false },
        fontSize,
        scrollBeyondLastLine: false,
        automaticLayout: true,
        renderOverviewRuler: false,
      }}
    />
  );
}
