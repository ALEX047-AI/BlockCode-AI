/**
 * Tablet Workspace (768–1023), артборды Tab-Land / Tab-Port.
 * Ландшафт: шапка 48 со вкладками студий · дерево 220 · рабочая область · AI/инспектор 320;
 * боковые панели сворачиваются кнопками, жестом от края и сочетаниями десктопа (Ctrl B, Ctrl Alt B).
 * Портрет: рабочая область + нижний лист-инспектор (не перекрывает выбранное — область уменьшается),
 * навигация по студиям внизу (6 пунктов). В центре — студии десктопа (studios/<x>/index.tsx, StudioProps)
 * без док-панелей dockview. Цели касания 40–44, все горячие клавиши десктопа работают.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType, type LazyExoticComponent, type PointerEvent as RPointerEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Blocks, ChevronDown, ChevronUp, Inbox, ListTree, PanelLeft, PanelRight, Search, Settings, Sparkles } from 'lucide-react';
import { Button, EmptyState, Icon, IconButton, SkeletonRows, ToastViewport } from '../ds';
import { useInbox, useProject } from '../api/hooks';
import { isApiError } from '../api/errors';
import { StudioTabs, RunButton } from '../shell/TopBar';
import { AiChip } from '../shell/AiChip';
import { UserMenu } from '../account/UserMenu';
import { BackendBanner } from '../shell/BackendBanner';
import { CommandPalette } from '../shell/CommandPalette';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { BC_EVENTS, onBcEvent, openCommandPalette } from '../shell/events';
import { useShellLocation } from '../shell/useShellLocation';
import { useDockRegistry } from '../shell/dockRegistry';
import { STUDIOS, studioPath } from '../shell/studios';
import type { StudioProps } from '../shell/StudioWorkspace';
import { isProjection, type Projection } from '../state/types';
import { useProjectStore } from '../state/project';
import { useTouchMode } from '../mobile/MobileShell';
import { isKeyboardResize } from '../responsive/breakpoints';
import { useTt } from './i18n';
import '../shell/shell.css';
import '../mobile/mobile.css';
import './tablet.css';

const AiPanel = lazy(() => import('../mobile/screens/Ai'));
const InboxPanel = lazy(() => import('../mobile/screens/Inbox'));

/** Студии десктопа — те же модули, что у StudioWorkspace (ленивая загрузка). */
const STUDIO_MODULES: Record<Projection, LazyExoticComponent<ComponentType<StudioProps>>> = {
  blocks: lazy(() => import('../studios/ublocks')),
  code: lazy(() => import('../studios/code')),
  map: lazy(() => import('../studios/arch')),
  exec: lazy(() => import('../studios/exec')),
  agents: lazy(() => import('../studios/agents')),
  app: lazy(() => import('../studios/app')),
};

export type Orientation = 'landscape' | 'portrait';

/** Ориентация по соотношению сторон окна. */
export function orientationFor(width: number, height: number): Orientation {
  return width >= height ? 'landscape' : 'portrait';
}

export function useOrientation(): Orientation {
  const read = () => orientationFor(window.innerWidth, window.innerHeight);
  const [o, setO] = useState<Orientation>(read);
  useEffect(() => {
    let lastWidth = window.innerWidth;
    const on = () => {
      // Виртуальная клавиатура меняет только высоту — это не поворот (иначе поле ввода теряет фокус).
      const keyboard = isKeyboardResize(lastWidth, window.innerWidth);
      lastWidth = window.innerWidth;
      if (!keyboard) setO(read());
    };
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  return o;
}

export type SidePanel = 'ai' | 'inspector' | 'inbox';

export default function TabletShell() {
  const tt = useTt();
  const location = useLocation();
  const { routePid, studio } = useShellLocation();
  const orientation = useOrientation();
  useTouchMode('tablet');
  const project = useProject(routePid);
  const inWorkspace = !!routePid && isProjection(studio);
  return (
    <div className="bc-shell bc-tablet" data-shell="tablet" data-orientation={orientation}>
      <header className="bc-tablet-bar" data-testid="t-topbar">
        <Link to="/" className="bc-tablet-bar__brand" aria-label={tt('home')}>
          <Icon icon={Blocks} size={20} />
        </Link>
        {routePid && <span className="bc-tablet-bar__project bc-ellipsis">{project.data?.name ?? routePid}</span>}
        {orientation === 'landscape' ? <StudioTabs compact /> : <span className="bc-topbar__spacer" />}
        <span className="bc-topbar__spacer" />
        <IconButton icon={Search} label={tt('palette')} onClick={() => openCommandPalette()} className="bc-tablet-bar__btn" />
        <AiChip />
        {inWorkspace && orientation === 'landscape' && <RunButton short />}
        <Link to={routePid ? `/p/${encodeURIComponent(routePid)}/settings` : '/settings'} className="bc-tablet-bar__link" aria-label={tt('settings')}>
          <Icon icon={Settings} size={20} />
        </Link>
        <UserMenu compact />
      </header>
      <BackendBanner />
      <main className="bc-shell__content bc-tablet__content" id="bc-main">
        <ErrorBoundary resetKey={location.pathname}>
          {inWorkspace ? <TabletWorkspace orientation={orientation} /> : <Outlet />}
        </ErrorBoundary>
      </main>
      {orientation === 'portrait' && <StudioNav />}
      <CommandPalette />
      <ToastViewport />
    </div>
  );
}

/** Навигация по студиям внизу (портрет): 6 пунктов. */
function StudioNav() {
  const tt = useTt();
  const navigate = useNavigate();
  const { studio, pid } = useShellLocation();
  return (
    <nav className="bc-tablet-nav" aria-label={tt('studios')} data-testid="t-studio-nav">
      {STUDIOS.filter((s) => s.id !== 'hub').map((s) => (
        <button
          key={s.id}
          type="button"
          className="bc-tablet-nav__item"
          aria-current={studio === s.id ? 'page' : undefined}
          aria-disabled={!pid || undefined}
          aria-keyshortcuts={s.hotkey ? `Alt+${s.hotkey}` : undefined}
          data-testid={`t-nav-${s.id}`}
          onClick={() => pid && navigate(studioPath(pid, s.id as Projection))}
        >
          <Icon icon={s.icon} size={20} />
          <span>{tt(`studio.${s.id}`)}</span>
        </button>
      ))}
    </nav>
  );
}

const EDGE = 24;
const SWIPE = 60;

/** Жест от края: свайп от левого края открывает дерево, от правого — правую панель. */
function useEdgeSwipe(onLeft: () => void, onRight: () => void) {
  const start = useRef<{ x: number; y: number; edge: 'l' | 'r' } | null>(null);
  return {
    onPointerDown: (e: RPointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') return;
      const w = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - w.left;
      if (x < EDGE) start.current = { x: e.clientX, y: e.clientY, edge: 'l' };
      else if (x > w.width - EDGE) start.current = { x: e.clientX, y: e.clientY, edge: 'r' };
      else start.current = null;
    },
    onPointerUp: (e: RPointerEvent<HTMLElement>) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const dx = e.clientX - s.x;
      if (Math.abs(e.clientY - s.y) > Math.abs(dx)) return;
      if (s.edge === 'l' && dx > SWIPE) onLeft();
      if (s.edge === 'r' && dx < -SWIPE) onRight();
    },
  };
}

/** Состояние панелей планшета (сохраняется на сессию). */
function usePanels(orientation: Orientation) {
  const [params, setParams] = useSearchParams();
  const [left, setLeft] = useState(true);
  const [right, setRight] = useState(orientation === 'landscape');
  const [side, setSide] = useState<SidePanel>('ai');
  const [sheet, setSheet] = useState(false);
  // ?tab=ai|inbox (общий с телефоном) открывает нужную панель.
  const tab = params.get('tab');
  useEffect(() => {
    if (tab === 'ai' || tab === 'inbox') {
      setSide(tab);
      setRight(true);
      setSheet(true);
    }
  }, [tab]);
  const showSide = useCallback(
    (p: SidePanel) => {
      setSide(p);
      setRight(true);
      setSheet(true);
      if (params.get('tab') && params.get('tab') !== p) {
        const next = new URLSearchParams(params);
        next.delete('tab');
        setParams(next, { replace: true });
      }
    },
    [params, setParams],
  );
  return { left, setLeft, right, setRight, side, showSide, sheet, setSheet };
}

function TabletWorkspace({ orientation }: { orientation: Orientation }) {
  const tt = useTt();
  const navigate = useNavigate();
  const { pid = '', studio } = useParams();
  const project = useProject(pid);
  const setActive = useProjectStore((s) => s.setActiveProject);
  const panels = usePanels(orientation);
  const inbox = useInbox();
  const { setLeft, setRight, setSheet } = panels;

  useEffect(() => {
    if (project.data) setActive(project.data.id, project.data.name);
  }, [project.data, setActive]);

  // Сочетания десктопа: Ctrl B — дерево, Ctrl Alt B — правая панель, Ctrl J — лист (портрет).
  useEffect(
    () =>
      onBcEvent(BC_EVENTS.toggleRegion, ({ region }) => {
        if (region === 'left') setLeft((v) => !v);
        else if (region === 'right') {
          setRight((v) => !v);
          setSheet((v) => !v);
        } else if (region === 'bottom') setSheet((v) => !v);
      }),
    [setLeft, setRight, setSheet],
  );

  const swipe = useEdgeSwipe(
    () => setLeft(true),
    () => {
      setRight(true);
      setSheet(true);
    },
  );

  if (!isProjection(studio)) return null;
  if (project.error && isApiError(project.error) && project.error.status === 404) {
    return <EmptyState title={tt('notFound')} description={pid} actions={<Button size="lg" onClick={() => navigate('/')}>{tt('toHub')}</Button>} />;
  }
  const Studio = STUDIO_MODULES[studio];
  const center = (
    <ErrorBoundary resetKey={`${pid}/${studio}`}>
      <Suspense fallback={<SkeletonRows rows={10} />}>
        <Studio pid={pid} />
      </Suspense>
    </ErrorBoundary>
  );
  const sideTabs = (
    <div className="bc-tablet-sidetabs" role="tablist" aria-label={tt('sidePanel')}>
      {(['ai', 'inspector', 'inbox'] as SidePanel[]).map((p) => (
        <button
          key={p}
          type="button"
          role="tab"
          aria-selected={panels.side === p}
          className="bc-tablet-sidetab"
          data-testid={`t-side-${p}`}
          onClick={() => panels.showSide(p)}
        >
          <Icon icon={p === 'ai' ? Sparkles : p === 'inspector' ? ListTree : Inbox} size={16} />
          {tt(`side.${p}`)}
          {p === 'inbox' && (inbox.data?.length ?? 0) > 0 && <span className="bc-tablet-count">{inbox.data?.length}</span>}
        </button>
      ))}
    </div>
  );
  const sideBody = <SideBody pid={pid} studio={studio} side={panels.side} />;

  if (orientation === 'landscape') {
    return (
      <div
        className="bc-tablet-land"
        data-testid="t-landscape"
        style={{ gridTemplateColumns: `${panels.left ? '220px' : '0px'} minmax(0, 1fr) ${panels.right ? '320px' : '0px'}` }}
        {...swipe}
      >
        <aside className="bc-tablet-pane bc-tablet-pane--left" aria-label={tt('tree')} hidden={!panels.left} data-testid="t-tree">
          <div className="bc-tablet-pane__head">
            <span className="bc-label">{tt('tree')}</span>
            <IconButton icon={PanelLeft} label={tt('collapseTree')} aria-keyshortcuts="Control+B" onClick={() => setLeft(false)} className="bc-tablet-touch" />
          </div>
          <div className="bc-tablet-pane__body">
            <RegistryPanel id="project" pid={pid} studio={studio} />
          </div>
        </aside>
        <section className="bc-tablet-center" aria-label={tt('workspace')} data-testid="t-center">
          {(!panels.left || !panels.right) && (
            <div className="bc-tablet-reopen">
              {!panels.left && <IconButton icon={PanelLeft} label={tt('showTree')} onClick={() => setLeft(true)} className="bc-tablet-touch" data-testid="t-show-tree" />}
              <span className="bc-topbar__spacer" />
              {!panels.right && <IconButton icon={PanelRight} label={tt('showSide')} onClick={() => setRight(true)} className="bc-tablet-touch" data-testid="t-show-side" />}
            </div>
          )}
          <div className="bc-tablet-center__body">{center}</div>
        </section>
        <aside className="bc-tablet-pane bc-tablet-pane--right" aria-label={tt('sidePanel')} hidden={!panels.right} data-testid="t-side">
          <div className="bc-tablet-pane__head">
            {sideTabs}
            <IconButton icon={PanelRight} label={tt('collapseSide')} aria-keyshortcuts="Control+Alt+B" onClick={() => setRight(false)} className="bc-tablet-touch" />
          </div>
          <div className="bc-tablet-pane__body">{sideBody}</div>
        </aside>
      </div>
    );
  }

  return (
    <div className="bc-tablet-port" data-testid="t-portrait" {...swipe}>
      <section className="bc-tablet-center bc-tablet-center--port" aria-label={tt('workspace')} data-testid="t-center">
        <div className="bc-tablet-center__body">{center}</div>
      </section>
      <section className={`bc-tablet-sheet${panels.sheet ? ' bc-tablet-sheet--open' : ''}`} aria-label={tt('inspectorSheet')} data-testid="t-sheet">
        <div className="bc-tablet-sheet__head">
          <button type="button" className="bc-tablet-sheet__grip" aria-expanded={panels.sheet} aria-label={panels.sheet ? tt('collapseSheet') : tt('expandSheet')} onClick={() => panels.setSheet(!panels.sheet)} data-testid="t-sheet-toggle">
            <Icon icon={panels.sheet ? ChevronDown : ChevronUp} size={16} />
          </button>
          {sideTabs}
        </div>
        {panels.sheet && <div className="bc-tablet-sheet__body">{sideBody}</div>}
      </section>
    </div>
  );
}

function SideBody({ pid, studio, side }: { pid: string; studio: Projection; side: SidePanel }) {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      {side === 'ai' && <AiPanel pid={pid} embedded />}
      {side === 'inspector' && <RegistryPanel id="inspector" pid={pid} studio={studio} />}
      {side === 'inbox' && <InboxPanel />}
    </Suspense>
  );
}

/** Панель из реестра дока (дерево проекта, инспектор UPG) — без dockview. */
function RegistryPanel({ id, pid, studio }: { id: string; pid: string; studio: Projection }) {
  const tt = useTt();
  const def = useDockRegistry((s) => s.panels[id]);
  if (!def) return <EmptyState title={tt('panelMissing')} />;
  const C = def.component;
  return (
    <ErrorBoundary resetKey={`${id}:${pid}`}>
      <C pid={pid} studio={studio} />
    </ErrorBoundary>
  );
}
