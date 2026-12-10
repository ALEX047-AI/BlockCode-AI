/**
 * Сравнение двух текстов в Monaco DiffEditor (история файла, конфликт 409, предпросмотр перезаписи
 * кодом из блоков). Правая сторона может быть редактируемой (слияние вручную).
 */
import { useEffect, useRef } from 'react';
import type * as Monaco from 'monaco-editor';
import { ensureMonaco } from './monaco';
import { useUiStore } from '../state/ui';
import './editor.css';

export interface DiffViewProps {
  original: string;
  modified: string;
  language: string;
  /** Подписи сторон (над редактором). */
  originalLabel?: string;
  modifiedLabel?: string;
  editable?: boolean;
  onModifiedChange?: (text: string) => void;
  height?: number | string;
  /** Встроенный вид (одна колонка) — для узких окон. */
  inline?: boolean;
}

let diffSeq = 0;

export function DiffView({ original, modified, language, originalLabel, modifiedLabel, editable = false, onModifiedChange, height = 360, inline }: DiffViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const models = useRef<{ a: Monaco.editor.ITextModel; b: Monaco.editor.ITextModel } | null>(null);
  const onChange = useRef(onModifiedChange);
  onChange.current = onModifiedChange;
  const theme = useUiStore((s) => s.theme);
  const fontSize = useUiStore((s) => s.editor.font_size);

  useEffect(() => {
    const monaco = ensureMonaco();
    if (!host.current) return;
    const n = ++diffSeq;
    const a = monaco.editor.createModel(original, language, monaco.Uri.parse(`bc-diff://diff/${n}/original`));
    const b = monaco.editor.createModel(modified, language, monaco.Uri.parse(`bc-diff://diff/${n}/modified`));
    const ed = monaco.editor.createDiffEditor(host.current, {
      theme: 'bc',
      automaticLayout: true,
      readOnly: !editable,
      originalEditable: false,
      renderSideBySide: !inline,
      minimap: { enabled: false },
      fontSize,
      scrollBeyondLastLine: false,
      renderOverviewRuler: false,
    });
    ed.setModel({ original: a, modified: b });
    const sub = b.onDidChangeContent(() => onChange.current?.(b.getValue()));
    editorRef.current = ed;
    models.current = { a, b };
    return () => {
      sub.dispose();
      ed.dispose();
      // Модели освобождаются с задержкой: незавершённый расчёт diff в web-worker иначе падает
      // с «no diff result available» (модель уже удалена, а отмена в Monaco не выставлена).
      setTimeout(() => {
        a.dispose();
        b.dispose();
      }, 3000);
      editorRef.current = null;
      models.current = null;
    };
    // Модели создаются один раз; обновления текста — эффектом ниже.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, editable, inline]);

  useEffect(() => {
    const m = models.current;
    if (m && m.a.getValue() !== original) m.a.setValue(original);
  }, [original]);
  useEffect(() => {
    const m = models.current;
    if (m && m.b.getValue() !== modified) m.b.setValue(modified);
  }, [modified]);
  useEffect(() => {
    ensureMonaco().editor.setTheme('bc');
  }, [theme]);

  return (
    <div className="bc-diffview">
      {(originalLabel || modifiedLabel) && (
        <div className="bc-diffview__labels">
          <span>{originalLabel}</span>
          <span>{modifiedLabel}</span>
        </div>
      )}
      <div ref={host} className="bc-diffview__host" style={{ height }} data-testid="diff-view" />
    </div>
  );
}
