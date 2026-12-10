/** Выбор оболочки по брейкпоинту: DesktopShell / TabletShell / MobileShell. */
import { createContext, lazy, Suspense, useContext } from 'react';
import { DesktopShell } from '../shell/DesktopShell';
import { Spinner } from '../ds';
import { dockModeFor, shellFor, useBreakpoint, type Breakpoint } from './breakpoints';

const TabletShell = lazy(() => import('../tablet/TabletShell'));
const MobileShell = lazy(() => import('../mobile/MobileShell'));

const BreakpointContext = createContext<Breakpoint>('wide');

/** Брейкпоинт, выбранный оболочкой (для студий). */
export function useShellBreakpoint(): Breakpoint {
  return useContext(BreakpointContext);
}

/** Режим дока (compact — правая панель поверх). */
export function useDockMode(): 'full' | 'compact' {
  return dockModeFor(useContext(BreakpointContext));
}

export function ResponsiveShell() {
  const bp = useBreakpoint();
  const kind = shellFor(bp);
  return (
    <BreakpointContext.Provider value={bp}>
      {kind === 'desktop' ? (
        <DesktopShell />
      ) : (
        <Suspense fallback={<div style={{ display: 'grid', placeItems: 'center', height: '100%' }}><Spinner size={20} /></div>}>
          {kind === 'tablet' ? <TabletShell /> : <MobileShell />}
        </Suspense>
      )}
    </BreakpointContext.Provider>
  );
}
