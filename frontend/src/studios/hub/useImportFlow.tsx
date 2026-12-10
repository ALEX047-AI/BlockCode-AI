/**
 * Импорт проекта (.bcproj.zip или legacy .json): multipart POST /projects/import,
 * прогресс отправки, при 422 — список details.problems[].
 */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useImportProject } from '../../api/hooks';
import { problemsOf } from '../../api/errors';
import type { Project } from '../../api/types';
import { toast } from '../../state/notifications';
import { errorText } from './actions';
import { ImportProblemsDialog } from './dialogs';

export const IMPORT_ACCEPT = '.zip,.bcproj,.json,application/zip,application/json';

export function isImportable(file: File): boolean {
  const n = file.name.toLowerCase();
  return n.endsWith('.zip') || n.endsWith('.bcproj') || n.endsWith('.json');
}

export interface ImportFlow {
  /** Открыть системный выбор файла. */
  pick: () => void;
  importFile: (file: File) => Promise<Project | null>;
  /** Текущий импорт: имя файла и доля отправки (0…1). */
  progress: { file: string; fraction: number } | null;
  /** Скрытый input и диалог ошибок — смонтировать один раз. */
  element: ReactNode;
}

export function useImportFlow(onImported: (p: Project) => void): ImportFlow {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const mutation = useImportProject();
  const [progress, setProgress] = useState<{ file: string; fraction: number } | null>(null);
  const [failure, setFailure] = useState<{ file: string; message: string; problems: string[] } | null>(null);
  const mutateAsync = mutation.mutateAsync;

  const importFile = useCallback(
    async (file: File): Promise<Project | null> => {
      if (!isImportable(file)) {
        setFailure({ file: file.name, message: t('hub.import.badType'), problems: [] });
        return null;
      }
      setProgress({ file: file.name, fraction: 0 });
      try {
        const p = await mutateAsync({ file, onProgress: (fraction) => setProgress({ file: file.name, fraction }) });
        toast.ok(t('hub.import.done', { name: p.name }), { message: p.id });
        onImported(p);
        return p;
      } catch (e) {
        setFailure({ file: file.name, message: errorText(e), problems: problemsOf(e) });
        return null;
      } finally {
        setProgress(null);
      }
    },
    [mutateAsync, onImported, t],
  );

  const pick = useCallback(() => input.current?.click(), []);

  const element = (
    <>
      <input
        ref={input}
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        data-testid="import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importFile(f);
        }}
      />
      <ImportProblemsDialog
        state={failure}
        onClose={() => setFailure(null)}
        onRetry={() => {
          setFailure(null);
          pick();
        }}
      />
    </>
  );

  return { pick, importFile, progress, element };
}
