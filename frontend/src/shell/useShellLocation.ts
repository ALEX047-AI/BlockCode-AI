import { useLocation } from 'react-router-dom';
import { useProjectStore } from '../state/project';
import { parseLocation } from './studios';

/** Студия и проект текущего маршрута; pid падает обратно на последний активный проект. */
export function useShellLocation() {
  const location = useLocation();
  const parsed = parseLocation(location.pathname);
  const activePid = useProjectStore((s) => s.activeProjectId);
  return {
    pathname: location.pathname,
    studio: parsed.studio,
    routePid: parsed.pid,
    pid: parsed.pid ?? activePid,
  };
}
