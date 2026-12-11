/**
 * Mobile Workspace (< 768) — отдельная оболочка (RESPONSIVE_SPEC «Mobile Workspace», артборды Mob-1…7).
 * 5 вкладок снизу: Проекты · Входящие · Код · Карта · AI. Исполнение, файлы, блоки, агенты и
 * приложение открываются из проекта. Данные — те же API и сторы, что у десктопа (общее состояние).
 *
 * Маршруты (общие с десктопом): `/` — проекты (`?p=<pid>` — обзор, `?new=1` — создание),
 * `/p/:pid/code?f=<путь>`, `/p/:pid/map?n=<id>`, `/p/:pid/blocks?f=`, `/p/:pid/exec?run=`,
 * `/p/:pid/agents?w=`, `/p/:pid/app`. Вкладки «Входящие» и «AI» — параметр `?tab=inbox|ai`
 * поверх текущего маршрута (кнопка «назад» возвращает к прежнему экрану).
 */
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Code, FolderOpen, Inbox, Map as MapIcon, Sparkles } from 'lucide-react';
import { Icon, SkeletonRows, ToastViewport, type LucideIcon } from '../ds';
import { useInbox, useProject } from '../api/hooks';
import { useProjectStore } from '../state/project';
import { BackendBanner } from '../shell/BackendBanner';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { useShellLocation } from '../shell/useShellLocation';
import { isProjection, type Projection } from '../state/types';
import { useMt } from './i18n';
import { applyTouchMode } from '../responsive/touchMode';
import '../shell/shell.css';
import './mobile.css';

const ProjectsScreen = lazy(() => import('./screens/Projects'));
const InboxScreen = lazy(() => import('./screens/Inbox'));
const CodeScreen = lazy(() => import('./screens/Code'));
const MapScreen = lazy(() => import('./screens/MapScreen'));
const BlocksScreen = lazy(() => import('./screens/Blocks'));
const ExecScreen = lazy(() => import('./screens/Exec'));
const AgentsScreen = lazy(() => import('./screens/Workflows'));
const AppScreen = lazy(() => import('./screens/Preview'));
const AiScreen = lazy(() => import('./screens/Ai'));

export type MobileTab = 'projects' | 'inbox' | 'code' | 'map' | 'ai';

interface TabDef {
  id: MobileTab;
  icon: LucideIcon;
}

export const MOBILE_TABS: TabDef[] = [
  { id: 'projects', icon: FolderOpen },
  { id: 'inbox', icon: Inbox },
  { id: 'code', icon: Code },
  { id: 'map', icon: MapIcon },
  { id: 'ai', icon: Sparkles },
];

/** Какая вкладка активна для маршрута. */
export function activeTabFor(studio: string | null, tab: string | null): MobileTab | null {
  if (tab === 'inbox' || tab === 'ai') return tab;
  if (studio === 'hub') return 'projects';
  if (studio === 'code' || studio === 'blocks') return 'code';
  if (studio === 'map') return 'map';
  if (studio === 'exec' || studio === 'agents' || studio === 'app') return 'projects';
  return null;
}

/** Атрибут на <html>: крупные цели касания и для порталов (листы, меню). */
export function useTouchMode(mode: 'mobile' | 'tablet') {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.touch = mode;
    // При уходе из оболочки (например, на онбординг) режим возвращается к значению по ширине окна.
    return () => {
      if (root.dataset.touch === mode) applyTouchMode();
    };
  }, [mode]);
}

/** Активный проект маршрута публикуется в общий стор (как это делает десктопный StudioWorkspace). */
function useActiveProjectSync(pid: string | null) {
  const project = useProject(pid);
  const setActive = useProjectStore((s) => s.setActiveProject);
  useEffect(() => {
    if (project.data) setActive(project.data.id, project.data.name);
  }, [project.data, setActive]);
}

export default function MobileShell() {
  const mt = useMt();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { studio, routePid, pid } = useShellLocation();
  useTouchMode('mobile');
  const tab = params.get('tab');
  const overviewPid = studio === 'hub' ? params.get('p') : null;
  useActiveProjectSync(routePid ?? overviewPid);
  const inbox = useInbox();
  const inboxCount = inbox.data?.length ?? 0;
  const active = activeTabFor(studio, tab);

  // Последний адрес каждой вкладки: возврат на вкладку открывает тот же файл/узел.
  const lastPath = useRef<Partial<Record<MobileTab, string>>>({});
  useEffect(() => {
    if (active && active !== 'inbox' && active !== 'ai') lastPath.current[active] = location.pathname + location.search;
  }, [active, location.pathname, location.search]);

  const basePath = location.pathname;
  const onTab = (id: MobileTab) => {
    if (id === 'inbox' || id === 'ai') {
      if (tab === id) return;
      navigate(`${basePath}?tab=${id}`);
      return;
    }
    if (id === active && !tab) {
      // Повторное касание активной вкладки — к её корню.
      if (id === 'projects') navigate('/');
      else if (pid) navigate(`/p/${encodeURIComponent(pid)}/${id}`);
      return;
    }
    const remembered = lastPath.current[id];
    if (remembered && (id === 'projects' || (pid && remembered.startsWith(`/p/${encodeURIComponent(pid)}/`)))) {
      navigate(remembered);
      return;
    }
    if (id === 'projects') navigate('/');
    else if (pid) navigate(`/p/${encodeURIComponent(pid)}/${id}`);
    else navigate('/');
  };

  let content;
  if (tab === 'inbox') content = <InboxScreen />;
  else if (tab === 'ai') content = <AiScreen pid={pid} />;
  else if (studio === 'hub') content = <ProjectsScreen />;
  else if (routePid && isProjection(studio)) content = <StudioScreen studio={studio} pid={routePid} />;
  else content = <Outlet />;

  return (
    <div className="bc-shell bc-mobile" data-shell="mobile">
      <BackendBanner />
      <main className="bc-mobile__content" id="bc-main">
        <ErrorBoundary resetKey={location.pathname + (tab ?? '')}>
          <Suspense fallback={<div className="bc-m-pad"><SkeletonRows rows={8} /></div>}>{content}</Suspense>
        </ErrorBoundary>
      </main>
      <nav className="bc-mobile__tabs" aria-label={mt('tabs.label')} data-testid="m-tabbar">
        {MOBILE_TABS.map((t) => {
          const needsProject = (t.id === 'code' || t.id === 'map') && !pid;
          return (
            <button
              key={t.id}
              type="button"
              className="bc-mobile__tab"
              data-testid={`m-tab-${t.id}`}
              aria-current={active === t.id ? 'page' : undefined}
              aria-disabled={needsProject || undefined}
              title={needsProject ? mt('tabs.needProject') : undefined}
              onClick={() => {
                if (!needsProject) onTab(t.id);
              }}
            >
              <span className="bc-mobile__tabicon">
                <Icon icon={t.icon} size={20} />
                {t.id === 'inbox' && inboxCount > 0 && <span className="bc-m-badge" aria-label={mt('tabs.inboxCount', { count: inboxCount })}>{inboxCount > 99 ? '99+' : inboxCount}</span>}
              </span>
              <span>{mt(`tabs.${t.id}`)}</span>
            </button>
          );
        })}
      </nav>
      <ToastViewport />
    </div>
  );
}

function StudioScreen({ studio, pid }: { studio: Projection; pid: string }) {
  switch (studio) {
    case 'code':
      return <CodeScreen pid={pid} />;
    case 'map':
      return <MapScreen pid={pid} />;
    case 'blocks':
      return <BlocksScreen pid={pid} />;
    case 'exec':
      return <ExecScreen pid={pid} />;
    case 'agents':
      return <AgentsScreen pid={pid} />;
    case 'app':
      return <AppScreen pid={pid} />;
    default:
      return null;
  }
}
