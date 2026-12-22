/** Десктопная оболочка IDE: TopBar · содержимое маршрута · StatusBar (без полосы иконок слева). */
import { Outlet, useLocation } from 'react-router-dom';
import { ToastViewport } from '../ds';
import { TopBar } from './TopBar';
import { StatusBar } from './StatusBar';
import { BackendBanner } from './BackendBanner';
import { CommandPalette } from './CommandPalette';
import { ErrorBoundary } from './ErrorBoundary';
import './shell.css';

export function DesktopShell() {
  const location = useLocation();
  return (
    <div className="bc-shell" data-shell="desktop">
      <TopBar />
      <BackendBanner />
      <div className="bc-shell__main">
        <main className="bc-shell__content" id="bc-main">
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      <StatusBar />
      <CommandPalette />
      <ToastViewport />
    </div>
  );
}
