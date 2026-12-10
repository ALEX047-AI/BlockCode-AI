/** Общие действия над проектами: открыть, экспортировать, текст ошибки. Используются Hub и настройками. */
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import { useOpenProject } from '../../api/hooks';
import { toast } from '../../state/notifications';
import { useProjectStore } from '../../state/project';
import type { Projection } from '../../state/types';
import { studioPath } from '../../shell/studios';

/** Человекочитаемый текст ошибки API (сообщение backend уже локализовано). */
export function errorText(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Открыть проект: отметка «недавние» на backend, затем переход в студию. */
export function useOpenAndGo() {
  const navigate = useNavigate();
  const open = useOpenProject();
  const setActive = useProjectStore((s) => s.setActiveProject);
  const mutateAsync = open.mutateAsync;
  return useCallback(
    async (pid: string, studio: Projection = 'code', name?: string) => {
      setActive(pid, name ?? null);
      try {
        await mutateAsync(pid);
      } catch {
        // Отметка «недавние» не критична: проект всё равно открываем.
      }
      navigate(studioPath(pid, studio));
    },
    [mutateAsync, navigate, setActive],
  );
}

/** Скачать .bcproj.zip с тостом об ошибке. */
export function useExportProject() {
  const { t } = useTranslation();
  return useCallback(
    async (pid: string) => {
      try {
        await api.exportProject(pid);
        toast.ok(t('hub.export.done'), { message: `${pid}.bcproj.zip` });
      } catch (e) {
        toast.err(t('hub.export.failed'), { message: errorText(e) });
      }
    },
    [t],
  );
}
