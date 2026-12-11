/**
 * Корень приложения: провайдеры (TanStack Query), рантайм оболочки и маршруты.
 *
 *   /                      Project Hub
 *   /onboarding            первый запуск (полноэкранно, без оболочки IDE)
 *   /settings              глобальные настройки
 *   /p/:pid/settings       настройки проекта
 *   /p/:pid/:studio        рабочая область: blocks | code | map | exec | agents | app
 *   /login, /register, /reset   вход, регистрация, восстановление (только облачный режим без сессии)
 *   /account               учётная запись (только облачный режим)
 *
 * Режим (local/cloud) загружается до остального (SystemGate). В облаке без сессии всё, кроме страниц
 * входа, уводит на /login; в локальном режиме страниц входа нет.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { installUnsavedGuard, registerDirtyCheck } from './editor/unsavedGuard';
import { useProjectStore } from './state/project';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  createBrowserRouter,
  createMemoryRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
  type RouteObject,
} from 'react-router-dom';
import { createQueryClient } from './api/hooks';
import { useBackendMonitor } from './api/health';
import { useSettingsSync } from './state/settingsSync';
import { useUiStore } from './state/ui';
import { ShellRuntime } from './shell/ShellRuntime';
import { ResponsiveShell } from './responsive/ResponsiveShell';
import { StudioWorkspace } from './shell/StudioWorkspace';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { SkeletonRows, ToastViewport } from './ds';
import { AiHost } from './ai';
import { AuthPagesGate, CloudOnly, RequireSession, SystemGate } from './account/AuthGate';
import { routerBasename } from './basePath';
import { usePwaUpdates } from './pwa/usePwaUpdates';

const HubPage = lazy(() => import('./studios/hub'));
const OnboardingPage = lazy(() => import('./studios/onboarding'));
const SettingsPage = lazy(() => import('./studios/settings'));
const AccountPage = lazy(() => import('./account/AccountPage'));
const LoginPage = lazy(() => import('./account/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./account/AuthPages').then((m) => ({ default: m.RegisterPage })));
const ResetPage = lazy(() => import('./account/AuthPages').then((m) => ({ default: m.ResetPage })));

function PageFallback() {
  return (
    <div style={{ padding: 'var(--space-6)' }}>
      <SkeletonRows rows={8} />
    </div>
  );
}

/**
 * Первый запуск: после получения настроек с сервера, если онбординг не пройден,
 * Hub один раз за сессию уступает место онбордингу.
 */
function useFirstRunRedirect(): void {
  const navigate = useNavigate();
  const location = useLocation();
  const hydrated = useUiStore((s) => s.serverHydrated);
  const done = useUiStore((s) => s.onboardingDone);
  const redirected = useRef(false);
  useEffect(() => {
    if (redirected.current || !hydrated) return;
    redirected.current = true;
    if (!done && location.pathname === '/') navigate('/onboarding', { replace: true });
  }, [hydrated, done, location.pathname, navigate]);
}

/** Корневой маршрут: фоновые синхронизации и глобальные обработчики оболочки. */
function RootLayout() {
  useEffect(() => {
    const off = registerDirtyCheck(() => useProjectStore.getState().dirtyFiles().length > 0);
    const uninstall = installUnsavedGuard();
    return () => {
      off();
      uninstall();
    };
  }, []);
  useBackendMonitor();
  useSettingsSync();
  useFirstRunRedirect();
  usePwaUpdates();
  const location = useLocation();
  return (
    <>
      <ShellRuntime />
      {/* Хост AI-окон (AICM, QuickSwitch, ревью changeset) — один на всё приложение:
          точки входа AI работают в онбординге, настольной, планшетной и мобильной оболочках. */}
      <AiHost />
      <ErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<PageFallback />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </>
  );
}

/** Онбординг рисуется вне оболочки IDE, но с тостами. */
function BareLayout() {
  return (
    <>
      <Outlet />
      <ToastViewport />
    </>
  );
}

export const routes: RouteObject[] = [
  {
    element: <SystemGate />,
    children: [
      {
        element: <AuthPagesGate />,
        children: [
          {
            element: (
              <Suspense fallback={<PageFallback />}>
                <Outlet />
              </Suspense>
            ),
            children: [
              { path: 'login', element: <LoginPage /> },
              { path: 'register', element: <RegisterPage /> },
              { path: 'reset', element: <ResetPage /> },
            ],
          },
        ],
      },
      {
        element: <RequireSession />,
        children: [
          {
            element: <RootLayout />,
            children: [
              {
                element: <BareLayout />,
                children: [{ path: 'onboarding', element: <OnboardingPage /> }],
              },
              {
                element: <ResponsiveShell />,
                children: [
                  { index: true, element: <HubPage /> },
                  { path: 'settings', element: <SettingsPage /> },
                  { element: <CloudOnly />, children: [{ path: 'account', element: <AccountPage /> }] },
                  { path: 'p/:pid/settings', element: <SettingsPage /> },
                  { path: 'p/:pid', element: <Navigate to="code" replace /> },
                  { path: 'p/:pid/:studio', element: <StudioWorkspace /> },
                  { path: '*', element: <Navigate to="/" replace /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

/** Поведение react-router v7 включено заранее (без предупреждений в консоли). */
const ROUTER_FUTURE = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;

export interface AppProps {
  queryClient?: QueryClient;
  /** Для тестов: память вместо истории браузера. */
  initialPath?: string;
}

export function App({ queryClient, initialPath }: AppProps) {
  const [client] = useState(() => queryClient ?? createQueryClient());
  const [router] = useState(() =>
    initialPath
      ? createMemoryRouter(routes, { initialEntries: [initialPath], future: ROUTER_FUTURE })
      : createBrowserRouter(routes, { future: ROUTER_FUTURE, basename: routerBasename() }),
  );
  return (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </QueryClientProvider>
  );
}
