/**
 * Маршрут /p/:pid/:studio — рабочая область проекта: док с центральной студией.
 * Студии загружаются лениво из src/studios/<x>/index.tsx (default-экспорт компонента).
 */
import { lazy, Suspense, useEffect, type ComponentType, type LazyExoticComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { FolderX, RefreshCw } from 'lucide-react';
import { Banner, Button, EmptyState, SkeletonRows } from '../ds';
import { useProject } from '../api/hooks';
import { isApiError } from '../api/errors';
import { isProjection, type Projection } from '../state/types';
import { useProjectStore } from '../state/project';
import { useDockMode } from '../responsive/ResponsiveShell';
import { Dock } from './Dock';
import { ErrorBoundary } from './ErrorBoundary';

export interface StudioProps {
  pid: string;
}

const STUDIO_MODULES: Record<Projection, LazyExoticComponent<ComponentType<StudioProps>>> = {
  blocks: lazy(() => import('../studios/ublocks')),
  code: lazy(() => import('../studios/code')),
  map: lazy(() => import('../studios/arch')),
  exec: lazy(() => import('../studios/exec')),
  agents: lazy(() => import('../studios/agents')),
  app: lazy(() => import('../studios/app')),
};

/**
 * Предзагрузка Live Execution: модуль регистрирует нижние вкладки (консоль, трасса, переменные) и
 * подписку на запрос Run из TopBar. Без неё до первого визита в студию в доке висели бы заглушки.
 * Запрос Run до загрузки модуля всё равно не теряется — его хранит очередь событий оболочки (events.ts).
 */
let execPreloaded = false;
function preloadExecStudio(): void {
  if (execPreloaded) return;
  execPreloaded = true;
  void import('../studios/exec').catch(() => {
    execPreloaded = false;
  });
}

export function StudioWorkspace() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pid = '', studio } = useParams();
  const project = useProject(pid);
  const setActive = useProjectStore((s) => s.setActiveProject);
  const mode = useDockMode();

  useEffect(() => {
    if (project.data) setActive(project.data.id, project.data.name);
  }, [project.data, setActive]);

  useEffect(() => {
    const id = window.setTimeout(preloadExecStudio, 300);
    return () => window.clearTimeout(id);
  }, []);

  if (!isProjection(studio)) return <Navigate to={`/p/${encodeURIComponent(pid)}/code`} replace />;

  if (project.error && isApiError(project.error) && project.error.status === 404) {
    return (
      <EmptyState
        icon={FolderX}
        title={t('workspace.notFound')}
        description={t('workspace.notFoundDesc', { pid })}
        actions={<Button variant="primary" onClick={() => navigate('/')}>{t('workspace.toHub')}</Button>}
      />
    );
  }

  const Studio = STUDIO_MODULES[studio];
  const center = (
    <ErrorBoundary resetKey={`${pid}/${studio}`}>
      {project.error && (
        <Banner kind="warn" title={t('workspace.projectLoadFailed')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void project.refetch()}>{t('common.retry')}</Button>}>
          {isApiError(project.error) ? project.error.message : ''}
        </Banner>
      )}
      <Suspense fallback={<SkeletonRows rows={10} />}>
        <Studio pid={pid} />
      </Suspense>
    </ErrorBoundary>
  );

  return <Dock key={`${studio}:${mode}`} studio={studio} pid={pid} center={center} mode={mode} />;
}
