/**
 * Знакомство в три шага: приветствие с выбором языка, тема, первый проект. Далее/Назад/Пропустить
 * на каждом шаге, список шагов слева. AI подключается позже (индикатор AI в шапке, настройки).
 * Флаг onboarding_done сохраняется в /settings.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Blocks, Calculator, Check, FolderOpen, FolderPlus, Languages, Rocket } from 'lucide-react';
import { Button, Icon, Note, OptionCardGroup } from '../../ds';
import { api } from '../../api/api';
import { useProjects } from '../../api/hooks';
import type { ThemeSetting, UiLanguage } from '../../api/types';
import { toGlobalSettings, useUiStore } from '../../state/ui';
import { useOpenDemo } from '../hub';
import { ThemePreview } from './ThemePreview';
import './onboarding.css';

export const ONBOARDING_STEPS = ['welcome', 'theme', 'project'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

type ProjectChoice = 'demo' | 'new' | 'open';

/** Отметить онбординг пройденным: локально и на сервере (без падения при недоступном backend). */
export async function markOnboardingDone(): Promise<void> {
  const store = useUiStore.getState();
  store.setOnboardingDone(true);
  try {
    await api.putSettings(toGlobalSettings(useUiStore.getState()));
    useUiStore.getState().markSynced();
  } catch {
    // Флаг сохранён локально; синхронизация настроек отправит его, когда backend появится.
  }
}

export default function OnboardingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const language = useUiStore((s) => s.language);
  const setLanguage = useUiStore((s) => s.setLanguage);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const [index, setIndex] = useState(0);
  const [visited, setVisited] = useState(0);
  const [project, setProject] = useState<ProjectChoice>('demo');
  const [finishing, setFinishing] = useState(false);
  const projects = useProjects();
  const demo = useOpenDemo();
  const heading = useRef<HTMLHeadingElement>(null);
  const step = ONBOARDING_STEPS[index];
  const last = index === ONBOARDING_STEPS.length - 1;

  // Фокус на заголовок шага: экранный диктор озвучивает переход.
  useEffect(() => {
    heading.current?.focus();
  }, [index]);

  const go = (i: number) => {
    const next = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, i));
    setIndex(next);
    setVisited((v) => Math.max(v, next));
  };

  const skip = async () => {
    await markOnboardingDone();
    navigate('/', { replace: true });
  };

  const finish = async () => {
    setFinishing(true);
    await markOnboardingDone();
    if (project === 'demo') await demo.run(projects.data);
    else if (project === 'new') navigate('/?create=1', { replace: true });
    else navigate('/', { replace: true });
    setFinishing(false);
  };

  const finishLabel = project === 'demo' ? t('onboarding.done.openDemo') : project === 'new' ? t('onboarding.done.createProject') : t('onboarding.done.toHub');

  return (
    <div className="bc-onb" data-testid="onboarding">
      <header className="bc-onb__head">
        <span className="bc-onb__brand">
          <Icon icon={Blocks} size={20} />
          BlockCode AI 2.0
        </span>
        <span className="bc-faint bc-mono">{t('onboarding.counter', { n: index + 1, total: ONBOARDING_STEPS.length })}</span>
      </header>

      <div className="bc-onb__body">
        <nav className="bc-onb__steps" aria-label={t('onboarding.stepsLabel')}>
          <ol>
            {ONBOARDING_STEPS.map((s, i) => {
              const state = i === index ? 'current' : i < index || i <= visited ? 'done' : 'todo';
              return (
                <li key={s}>
                  <button
                    type="button"
                    className="bc-onb__step"
                    data-state={state}
                    aria-current={i === index ? 'step' : undefined}
                    disabled={i > visited}
                    onClick={() => go(i)}
                  >
                    <span className="bc-onb__step-num bc-mono" aria-hidden="true">
                      {i < index ? <Check size={12} /> : i + 1}
                    </span>
                    <span>{t(`onboarding.steps.${s}`)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <main className="bc-onb__content" aria-labelledby="bc-onb-title">
          <div className="bc-label">{t('onboarding.stepCaption', { n: index + 1, name: t(`onboarding.steps.${step}`) })}</div>
          <h1 id="bc-onb-title" ref={heading} tabIndex={-1} className="bc-onb__title">
            {t(`onboarding.${step}.title`)}
          </h1>

          {step === 'welcome' && (
            <>
              <p className="bc-muted bc-onb__lead">{t('onboarding.welcome.lead')}</p>
              <ul className="bc-onb__features">
                {(['sync', 'upg', 'review'] as const).map((f) => (
                  <li key={f}>
                    <strong>{t(`onboarding.welcome.${f}.title`)}</strong>
                    <span className="bc-muted">{t(`onboarding.welcome.${f}.desc`)}</span>
                  </li>
                ))}
              </ul>
              <OptionCardGroup<UiLanguage>
                label={t('onboarding.language.title')}
                columns={2}
                value={language}
                onChange={setLanguage}
                options={[
                  // Названия языков — на самих языках (так их узнают), описание — на языке интерфейса.
                  { value: 'ru', icon: Languages, title: <span lang="ru">Русский</span>, description: t('onboarding.language.ruDesc') },
                  { value: 'en', icon: Languages, title: <span lang="en">English</span>, description: t('onboarding.language.enDesc') },
                ]}
              />
            </>
          )}

          {step === 'theme' && (
            <>
              <OptionCardGroup<ThemeSetting>
                label={t('onboarding.theme.title')}
                value={theme}
                onChange={setTheme}
                columns={3}
                options={(['dark', 'light', 'system'] as const).map((v) => ({
                  value: v,
                  title: t(`settings.theme.${v}`),
                  description: t(`onboarding.theme.${v}Desc`),
                  children: <ThemePreview theme={v} />,
                }))}
              />
              <Note>{t('onboarding.theme.note')}</Note>
            </>
          )}

          {step === 'project' && (
            <OptionCardGroup<ProjectChoice>
              label={t('onboarding.project.title')}
              value={project}
              onChange={setProject}
              options={[
                { value: 'demo', icon: Calculator, title: t('onboarding.project.demo'), description: t('onboarding.project.demoDesc') },
                { value: 'new', icon: FolderPlus, title: t('onboarding.project.new'), description: t('onboarding.project.newDesc') },
                { value: 'open', icon: FolderOpen, title: t('onboarding.project.open'), description: t('onboarding.project.openDesc') },
              ]}
            />
          )}
          {step === 'project' && <Note>{t('onboarding.project.aiLater')}</Note>}

        </main>
      </div>

      <footer className="bc-onb__foot">
        <Button variant="ghost" onClick={() => void skip()} data-testid="onb-skip">
          {t('onboarding.skip')}
        </Button>
        <span className="bc-onb__spacer" />
        <Button icon={ArrowLeft} disabledReason={index === 0 ? t('onboarding.firstStep') : undefined} onClick={() => go(index - 1)}>
          {t('onboarding.back')}
        </Button>
        {last ? (
          <Button variant="primary" icon={Rocket} loading={finishing || demo.pending} onClick={() => void finish()} data-testid="onb-finish">
            {finishLabel}
          </Button>
        ) : (
          <Button variant="primary" iconRight={ArrowRight} onClick={() => go(index + 1)} data-testid="onb-next">
            {t('onboarding.next')}
          </Button>
        )}
      </footer>
    </div>
  );
}
