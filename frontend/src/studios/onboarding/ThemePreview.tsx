/**
 * ThemePreview: миниатюра IDE в выбранной теме. Цвета берутся из токенов:
 * атрибут data-theme на контейнере переопределяет переменные только внутри превью.
 */
import type { ResolvedTheme } from '../../state/ui';
import './theme-preview.css';
import type { ThemeSetting } from '../../api/types';

function Mini({ theme }: { theme: ResolvedTheme }) {
  return (
    <span className="bc-theme-mini" data-theme={theme} aria-hidden="true">
      <span className="bc-theme-mini__top">
        <span className="bc-theme-mini__tab bc-theme-mini__tab--on" />
        <span className="bc-theme-mini__tab" />
        <span className="bc-theme-mini__tab" />
      </span>
      <span className="bc-theme-mini__body">
        <span className="bc-theme-mini__rail" />
        <span className="bc-theme-mini__code">
          <span className="bc-theme-mini__line">
            <i style={{ background: 'var(--kw)', width: '18%' }} />
            <i style={{ background: 'var(--fn)', width: '30%' }} />
          </span>
          <span className="bc-theme-mini__line">
            <i style={{ background: 'var(--fg3)', width: '10%' }} />
            <i style={{ background: 'var(--st)', width: '40%' }} />
          </span>
          <span className="bc-theme-mini__line">
            <i style={{ background: 'var(--fg3)', width: '10%' }} />
            <i style={{ background: 'var(--nu)', width: '14%' }} />
            <i style={{ background: 'var(--fg2)', width: '22%' }} />
          </span>
          <span className="bc-theme-mini__line">
            <i style={{ background: 'var(--acc)', width: '26%' }} />
          </span>
        </span>
      </span>
    </span>
  );
}

export function ThemePreview({ theme }: { theme: ThemeSetting }) {
  if (theme === 'system') {
    return (
      <span className="bc-theme-preview bc-theme-preview--split">
        <Mini theme="dark" />
        <Mini theme="light" />
      </span>
    );
  }
  return (
    <span className="bc-theme-preview">
      <Mini theme={theme} />
    </span>
  );
}
