/** Планшет: ландшафт (дерево 220 · центр · панель 320), портрет (лист инспектора + навигация 6 студий). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { jsonResponse, mockFetch } from '../test-utils';
import { BC_EVENTS, emitBcEvent } from '../shell/events';
import { registerDockPanel } from '../shell/dockRegistry';
import TabletShell, { orientationFor } from './TabletShell';

// Студии десктопа и панели — заглушки: проверяется раскладка оболочки.
vi.mock('../studios/exec', () => ({ default: ({ pid }: { pid: string }) => <div data-testid="studio-exec">exec:{pid}</div> }));
vi.mock('../studios/agents', () => ({ default: () => <div data-testid="studio-agents" /> }));
vi.mock('../mobile/screens/Ai', () => ({ default: () => <div data-testid="panel-ai" /> }));
vi.mock('../mobile/screens/Inbox', () => ({ default: () => <div data-testid="panel-inbox" /> }));

function Probe() {
  const l = useLocation();
  return <div data-testid="loc">{l.pathname + l.search}</div>;
}

function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
}

function renderTablet(url = '/p/calc/exec') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          {/* Как в App.tsx: оболочка — макет, студия — дочерний маршрут /p/:pid/:studio. */}
          <Route element={<><TabletShell /><Probe /></>}>
            <Route path="/p/:pid/:studio" element={null} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let unregister: (() => void)[] = [];
beforeEach(() => {
  mockFetch({
    'GET /api/v2/projects/calc': () => jsonResponse({ id: 'calc', name: 'Калькулятор', files: [], settings: {} }),
    'GET /api/v2/inbox': () => jsonResponse([]),
    'GET /api/v2/ai/status': () => jsonResponse({ enabled: false, status: 'ok' }),
    'GET /api/v2/health': () => jsonResponse({ status: 'ok' }),
  });
  unregister = [
    registerDockPanel({ id: 'project', region: 'left', title: 'Проект', studios: 'all', component: () => <div data-testid="panel-tree" /> }),
    registerDockPanel({ id: 'inspector', region: 'right', title: 'Инспектор', studios: 'all', component: () => <div data-testid="panel-inspector" /> }),
  ];
});
afterEach(() => {
  cleanup();
  unregister.forEach((u) => u());
});

describe('ориентация планшета', () => {
  it('orientationFor по соотношению сторон', () => {
    expect(orientationFor(1023, 768)).toBe('landscape');
    expect(orientationFor(820, 1180)).toBe('portrait');
    expect(orientationFor(800, 800)).toBe('landscape');
  });
});

describe('TabletShell — ландшафт', () => {
  it('три колонки 220 · центр · 320, студия десктопа в центре, вкладки студий сверху', async () => {
    setViewport(1023, 768);
    renderTablet();
    const land = await screen.findByTestId('t-landscape');
    expect(land.style.gridTemplateColumns).toBe('220px minmax(0px, 1fr) 320px');
    expect(await screen.findByTestId('studio-exec')).toHaveTextContent('exec:calc');
    expect(within(screen.getByTestId('t-tree')).getByTestId('panel-tree')).toBeInTheDocument();
    expect(await screen.findByTestId('panel-ai')).toBeInTheDocument();
    expect(screen.queryByTestId('t-studio-nav')).toBeNull();
    expect(document.documentElement.dataset.touch).toBe('tablet');
    expect(screen.getByTestId('t-topbar')).toHaveTextContent('Калькулятор');
  });

  it('панели сворачиваются (кнопка и Ctrl+B) и возвращаются; правая — вкладки AI/Инспектор/Входящие', async () => {
    setViewport(1023, 768);
    renderTablet();
    const land = await screen.findByTestId('t-landscape');
    act(() => {
      emitBcEvent(BC_EVENTS.toggleRegion, { region: 'left' });
    });
    expect(land.style.gridTemplateColumns).toBe('0px minmax(0px, 1fr) 320px');
    expect(screen.getByTestId('t-tree')).toHaveAttribute('hidden');
    fireEvent.click(screen.getByTestId('t-show-tree'));
    expect(land.style.gridTemplateColumns).toBe('220px minmax(0px, 1fr) 320px');
    fireEvent.click(screen.getByTestId('t-side-inspector'));
    expect(await screen.findByTestId('panel-inspector')).toBeInTheDocument();
    expect(screen.getByTestId('t-side-inspector')).toHaveAttribute('aria-selected', 'true');
    act(() => {
      emitBcEvent(BC_EVENTS.toggleRegion, { region: 'right' });
    });
    expect(land.style.gridTemplateColumns).toBe('220px minmax(0px, 1fr) 0px');
    expect(screen.getByTestId('t-show-side')).toBeInTheDocument();
  });

  it('?tab=inbox открывает входящие в правой панели', async () => {
    setViewport(1023, 768);
    renderTablet('/p/calc/exec?tab=inbox');
    expect(await screen.findByTestId('panel-inbox')).toBeInTheDocument();
    expect(screen.getByTestId('t-side-inbox')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('TabletShell — портрет', () => {
  it('рабочая область + свёрнутый лист инспектора; навигация 6 студий внизу', async () => {
    setViewport(820, 1180);
    renderTablet();
    expect(await screen.findByTestId('t-portrait')).toBeInTheDocument();
    expect(screen.queryByTestId('t-landscape')).toBeNull();
    const nav = screen.getByTestId('t-studio-nav');
    expect(within(nav).getAllByRole('button')).toHaveLength(6);
    expect(screen.getByTestId('t-nav-exec')).toHaveAttribute('aria-current', 'page');
    const toggle = screen.getByTestId('t-sheet-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('panel-ai')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByTestId('panel-ai')).toBeInTheDocument();
  });

  it('навигация по студиям и переход в ландшафт при повороте', async () => {
    setViewport(820, 1180);
    renderTablet();
    await screen.findByTestId('t-portrait');
    fireEvent.click(screen.getByTestId('t-nav-agents'));
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/p/calc/agents'));
    expect(await screen.findByTestId('studio-agents')).toBeInTheDocument();
    setViewport(1180, 820);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(await screen.findByTestId('t-landscape')).toBeInTheDocument();
    expect(screen.queryByTestId('t-studio-nav')).toBeNull();
  });
});
