/**
 * Tablet Workspace (768–1023) — БАЗОВАЯ оболочка фундамента.
 * Полный Tab-Land / Tab-Port (жесты от края, лист-инспектор, нижняя навигация в портрете)
 * реализует инженер планшетной версии. Сейчас: шапка 48 со вкладками студий,
 * содержимое маршрута, палитра, тосты. Все сочетания клавиш десктопа работают.
 */
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Blocks, Search, Settings } from 'lucide-react';
import { Icon, IconButton, ToastViewport } from '../ds';
import { StudioTabs } from '../shell/TopBar';
import { AiChip } from '../shell/AiChip';
import { BackendBanner } from '../shell/BackendBanner';
import { CommandPalette } from '../shell/CommandPalette';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { openCommandPalette } from '../shell/events';
import { useShellLocation } from '../shell/useShellLocation';
import '../shell/shell.css';
import './tablet.css';

export default function TabletShell() {
  const { t } = useTranslation();
  const location = useLocation();
  const { routePid } = useShellLocation();
  return (
    <div className="bc-shell" data-shell="tablet">
      <header className="bc-tablet-bar">
        <Link to="/" className="bc-tablet-bar__brand" aria-label={t('shell.home')}>
          <Icon icon={Blocks} size={20} />
        </Link>
        <StudioTabs />
        <span className="bc-topbar__spacer" />
        <IconButton icon={Search} label={t('shell.cmdk.placeholder')} onClick={() => openCommandPalette()} className="bc-tablet-bar__btn" />
        <AiChip />
        <Link
          to={routePid ? `/p/${encodeURIComponent(routePid)}/settings` : '/settings'}
          className="bc-tablet-bar__link"
          aria-label={t('shell.settings')}
        >
          <Icon icon={Settings} size={20} />
        </Link>
      </header>
      <BackendBanner />
      <main className="bc-shell__content" id="bc-main">
        <ErrorBoundary resetKey={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
      <CommandPalette />
      <ToastViewport />
    </div>
  );
}

