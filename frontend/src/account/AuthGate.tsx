/**
 * Маршрутные «ворота» режимов (CONTRACT §9):
 * * SystemGate — загружает режим (GET /system) один раз и показывает заглушку, пока он неизвестен;
 * * RequireSession — в облачном режиме без сессии уводит на /login?next=<текущий адрес>;
 * * AuthPagesGate — страницы входа существуют только в облаке без сессии (в local и после входа — на /);
 * * CloudOnly — страница учётной записи только в облачном режиме.
 */
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { Spinner, ToastViewport } from '../ds';
import { loadSystem, safeNext, useAuthStore } from './auth';
import { useAt } from './i18n';

function Waiting() {
  const at = useAt();
  return (
    <div className="bc-auth" aria-busy="true">
      <Spinner size={20} />
      <span className="bc-faint">{at('loading')}</span>
    </div>
  );
}

export function SystemGate() {
  const status = useAuthStore((s) => s.status);
  useEffect(() => {
    void loadSystem();
  }, []);
  if (status === 'loading') return <Waiting />;
  return <Outlet />;
}

export function RequireSession() {
  const status = useAuthStore((s) => s.status);
  const location = useLocation();
  if (status === 'anonymous') {
    const next = location.pathname + location.search;
    return <Navigate to={next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login'} replace />;
  }
  return <Outlet />;
}

export function AuthPagesGate() {
  const status = useAuthStore((s) => s.status);
  const [params] = useSearchParams();
  if (status === 'local') return <Navigate to="/" replace />;
  if (status === 'authenticated') return <Navigate to={safeNext(params.get('next'))} replace />;
  return (
    <>
      <Outlet />
      <ToastViewport />
    </>
  );
}

export function CloudOnly() {
  const status = useAuthStore((s) => s.status);
  if (status !== 'authenticated') return <Navigate to="/" replace />;
  return <Outlet />;
}
