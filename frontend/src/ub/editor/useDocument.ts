/**
 * Документ блоков файла проекта. Источник истины — текстовая модель файла (та же, что в редакторе кода):
 * правка блоков записывает код в модель, любое изменение модели (из блоков, из редактора кода, отмена)
 * заново разбирается в блоки. Поэтому блоки и код всегда совпадают, а отмена общая.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { fromCode } from '../fromCode';
import { applyCustomBlocks, compileDefs, type CustomBlockDef } from '../custom';
import { toCode } from '../toCode';
import { langForPath, type LangSpec } from '../languages';
import type { UDocument } from '../model';
import { getModel, getSaved, replaceModelText } from '../../editor/models';
import { loadFile } from '../../studios/code/fileOps';
import { useProjectStore } from '../../state/project';

export type DocStatus = 'idle' | 'loading' | 'ready' | 'unsupported' | 'error';

export interface UbDocumentState {
  status: DocStatus;
  doc: UDocument | null;
  spec: LangSpec | null;
  error: string | null;
  /** Записать новую версию документа в файл (через модель). */
  write: (next: UDocument) => void;
  /** Записать готовый текст файла (одно действие отмены). */
  writeText: (text: string) => void;
  undo: () => void;
  redo: () => void;
  retry: () => void;
  /** Номер изменения модели (растёт при каждом повторном разборе). */
  revision: number;
}

export function useUbDocument(pid: string, path: string | null, customDefs: CustomBlockDef[] = []): UbDocumentState {
  const spec = path ? langForPath(path) : null;
  const [state, setState] = useState<{ status: DocStatus; doc: UDocument | null; error: string | null; revision: number; docPath?: string }>({
    status: 'idle', doc: null, error: null, revision: 0,
  });
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);
  const defsRef = useRef(customDefs);
  defsRef.current = customDefs;
  const defsKey = customDefs.map((d) => `${d.id}:${d.lang}:${d.template}`).join('|');

  useEffect(() => {
    if (!path) {
      setState({ status: 'idle', doc: null, error: null, revision: 0 });
      return;
    }
    if (!spec) {
      setState({ status: 'unsupported', doc: null, error: null, revision: 0 });
      return;
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sub: { dispose: () => void } | null = null;
    setState((s) => ({ ...s, status: s.doc && s.doc.lang === spec.id ? s.status : 'loading', doc: null }));

    const parse = async () => {
      const model = getModel(pid, path);
      if (!model || model.isDisposed()) return;
      const my = ++seq.current;
      try {
        const parsed = await fromCode(model.getValue(), spec);
        // Свои блоки распознаются после разбора: совпавшие инструкции показываются одним блоком.
        const doc = applyCustomBlocks(parsed, await compileDefs(defsRef.current, spec.id));
        if (disposed || my !== seq.current) return;
        setState((s) => ({ status: 'ready', doc, error: null, revision: s.revision + 1, docPath: path }));
      } catch (e) {
        if (disposed || my !== seq.current) return;
        setState((s) => ({ ...s, status: 'error', error: e instanceof Error ? e.message : String(e) }));
      }
    };

    void loadFile(pid, path)
      .then(() => {
        if (disposed) return;
        const model = getModel(pid, path);
        if (!model) throw new Error('model not found');
        // Файл, открытый в блоках, открыт и в редакторе кода: одна вкладка, общий признак «не сохранено».
        const store = useProjectStore.getState();
        const prevActive = store.activeFile;
        if (!store.openFiles.some((f) => f.path === path)) {
          store.openFile(path, { preview: false, baseVersion: getSaved(pid, path)?.version ?? null });
          if (prevActive && prevActive !== path) useProjectStore.getState().setActiveFile(prevActive);
        }
        sub = model.onDidChangeContent(() => {
          const saved = getSaved(pid, path);
          const text = model.getValue();
          const st = useProjectStore.getState();
          if (st.openFiles.some((f) => f.path === path)) {
            if (saved && saved.content === text) st.markSaved(path, saved.version);
            else st.setBuffer(path, text);
          }
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => void parse(), 90);
        });
        return parse();
      })
      .catch((e: unknown) => {
        if (!disposed) setState((s) => ({ ...s, status: 'error', error: e instanceof Error ? e.message : String(e) }));
      });

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      sub?.dispose();
    };
    // spec определяется путём
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, path, attempt, defsKey]);

  const write = useCallback(
    (next: UDocument) => {
      if (!path) return;
      const model = getModel(pid, path);
      if (!model) return;
      replaceModelText(model, toCode(next));
    },
    [pid, path],
  );

  const writeText = useCallback(
    (text: string) => {
      const model = path ? getModel(pid, path) : null;
      if (model) replaceModelText(model, text);
    },
    [pid, path],
  );

  const undo = useCallback(() => {
    if (path) void getModel(pid, path)?.undo();
  }, [pid, path]);
  const redo = useCallback(() => {
    if (path) void getModel(pid, path)?.redo();
  }, [pid, path]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // Документ отдаётся только для своего файла: сразу после смены файла старый документ не виден.
  const doc = state.docPath === path ? state.doc : null;
  const { docPath: _docPath, ...rest } = state;
  void _docPath;
  return { ...rest, doc, spec, write, writeText, undo, redo, retry };
}
