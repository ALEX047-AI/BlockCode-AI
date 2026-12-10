/**
 * Settings (Set-Global, Set-Project, Set-Sections): /settings — приложение, /p/:pid/settings — проект.
 * Слева — разделы «Приложение» и «Проект <pid>» с поиском, справа — содержимое раздела.
 * При непустом поиске все подходящие разделы показываются на одном листе.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SearchX } from 'lucide-react';
import { EmptyState, Input } from '../../ds';
import { useProjectStore } from '../../state/project';
import {
  AiSummarySection,
  AppearanceSection,
  DiagnosticsSection,
  EditorSection,
  KeysSection,
  LanguageSection,
  LayoutSection,
  PrivacySection,
} from './GlobalSections';
import {
  AiPolicySection,
  AnalysisSection,
  AutosaveSection,
  DataSection,
  ExecutionSection,
  GeneralSection,
  GenerationSection,
  ProjectSettingsProvider,
} from './ProjectSections';
import './settings.css';

interface SectionDef {
  id: string;
  titleKey: string;
  /** Дополнительные слова для поиска (ru + en). */
  keywords: string;
  render: (pid: string) => ReactNode;
}

export const GLOBAL_SECTIONS: SectionDef[] = [
  { id: 'appearance', titleKey: 'settings.sections.appearance', keywords: 'тема плотность шрифт ai метка анимации theme density font motion', render: () => <AppearanceSection /> },
  { id: 'language', titleKey: 'settings.sections.language', keywords: 'язык русский english language', render: () => <LanguageSection /> },
  { id: 'editor', titleKey: 'settings.sections.editor', keywords: 'редактор шрифт табуляция перенос мини-карта editor tab wrap minimap', render: () => <EditorSection /> },
  { id: 'keys', titleKey: 'settings.sections.keys', keywords: 'горячие клавиши сочетания hotkeys shortcuts keymap', render: () => <KeysSection /> },
  { id: 'layout', titleKey: 'settings.sections.layout', keywords: 'компоновка раскладка панели сброс layout panels reset', render: () => <LayoutSection /> },
  { id: 'ai', titleKey: 'settings.sections.ai', keywords: 'ai профиль подключение модель provider profile model connection', render: () => <AiSummarySection /> },
  { id: 'privacy', titleKey: 'settings.sections.privacy', keywords: 'приватность телеметрия ключи privacy telemetry keys', render: () => <PrivacySection /> },
  { id: 'diagnostics', titleKey: 'settings.sections.diagnostics', keywords: 'диагностика версия backend health python version', render: () => <DiagnosticsSection /> },
];

export const PROJECT_SECTIONS: SectionDef[] = [
  { id: 'general', titleKey: 'settings.sections.general', keywords: 'название описание версия name description version', render: () => <GeneralSection /> },
  { id: 'generation', titleKey: 'settings.sections.generation', keywords: 'генерация отступ блоки generation indent debounce', render: () => <GenerationSection /> },
  { id: 'analysis', titleKey: 'settings.sections.analysis', keywords: 'анализ upg исключения analysis include exclude', render: () => <AnalysisSection /> },
  { id: 'execution', titleKey: 'settings.sections.execution', keywords: 'исполнение лимиты тайм-аут запуск execution limits timeout entry', render: () => <ExecutionSection /> },
  { id: 'autosave', titleKey: 'settings.sections.autosave', keywords: 'автосохранение autosave interval', render: () => <AutosaveSection /> },
  { id: 'ai-policy', titleKey: 'settings.sections.aiPolicy', keywords: 'ai политика резерв никогда не отправлять policy fallback never send', render: (pid) => <AiPolicySection pid={pid} /> },
  { id: 'data', titleKey: 'settings.sections.data', keywords: 'экспорт импорт восстановление ревизия export import restore revision', render: (pid) => <DataSection pid={pid} /> },
];

/** Подходит ли раздел под поисковый запрос. */
export function matchSection(def: SectionDef, title: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return title.toLowerCase().includes(q) || def.keywords.toLowerCase().includes(q) || def.id.includes(q);
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pid: routePid } = useParams();
  const activePid = useProjectStore((s) => s.activeProjectId);
  const pid = routePid ?? activePid ?? null;
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');

  const requested = params.get('section');
  const isProjectSection = (id: string | null) => !!id && PROJECT_SECTIONS.some((s) => s.id === id);
  const section = requested && (GLOBAL_SECTIONS.some((s) => s.id === requested) || (isProjectSection(requested) && routePid))
    ? requested
    : routePid
      ? 'general'
      : 'appearance';

  const globalShown = useMemo(() => GLOBAL_SECTIONS.filter((s) => matchSection(s, t(s.titleKey), query)), [query, t]);
  const projectShown = useMemo(() => (pid ? PROJECT_SECTIONS.filter((s) => matchSection(s, t(s.titleKey), query)) : []), [pid, query, t]);
  const searching = query.trim().length > 0;

  const select = (id: string, project: boolean) => {
    if (project && pid && pid !== routePid) {
      navigate(`/p/${encodeURIComponent(pid)}/settings?section=${id}`);
      return;
    }
    setParams({ section: id }, { replace: true });
    setQuery('');
  };

  const navItem = (s: SectionDef, project: boolean) => (
    <button
      key={s.id}
      type="button"
      className="bc-set-nav__item"
      aria-current={!searching && section === s.id && (project ? !!routePid : true) ? 'page' : undefined}
      onClick={() => select(s.id, project)}
    >
      {t(s.titleKey)}
    </button>
  );

  const projectContent = (defs: SectionDef[]) =>
    routePid ? (
      <ProjectSettingsProvider pid={routePid}>
        {defs.map((d) => (
          <div key={d.id}>{d.render(routePid)}</div>
        ))}
      </ProjectSettingsProvider>
    ) : null;

  let content: ReactNode;
  if (searching) {
    content =
      globalShown.length === 0 && projectShown.length === 0 ? (
        <EmptyState icon={SearchX} title={t('settings.searchEmpty', { query })} />
      ) : (
        <>
          {globalShown.map((d) => (
            <div key={d.id}>{d.render(pid ?? '')}</div>
          ))}
          {projectContent(projectShown.filter(() => !!routePid))}
        </>
      );
  } else if (isProjectSection(section) && routePid) {
    content = projectContent(PROJECT_SECTIONS.filter((s) => s.id === section));
  } else {
    content = GLOBAL_SECTIONS.find((s) => s.id === section)?.render(pid ?? '');
  }

  return (
    <div className="bc-set" data-testid="settings">
      <nav className="bc-set-nav" aria-label={t('settings.navLabel')}>
        <Input search sans size="sm" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('settings.search')} aria-label={t('settings.search')} />
        <div className="bc-label bc-set-nav__caption">{t('settings.groups.app')}</div>
        {globalShown.map((s) => navItem(s, false))}
        {pid && (
          <>
            <div className="bc-label bc-set-nav__caption bc-ellipsis" title={pid}>
              {t('settings.groups.project', { pid })}
            </div>
            {projectShown.map((s) => navItem(s, true))}
          </>
        )}
        {!pid && <p className="bc-faint bc-set-nav__hint">{t('settings.noProject')}</p>}
      </nav>
      <main className="bc-set-content">
        <p className="bc-faint bc-set-content__note">{routePid ? t('settings.projectNote') : t('settings.appNote')}</p>
        {content}
      </main>
    </div>
  );
}
