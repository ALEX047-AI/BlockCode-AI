/**
 * Onboarding (артборд Onboarding): 7 шагов — приветствие, язык, тема, проект,
 * необязательный AI, инструменты, готово. Далее/Назад/Пропустить на каждом шаге,
 * список шагов слева. Флаг onboarding_done сохраняется в /settings. Ключ AI не нужен.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Blocks, Calculator, Check, Cloud, Cpu, FolderOpen, FolderPlus, Languages, Clock, Rocket } from 'lucide-react';
import { Button, Chip, Icon, Kbd, Note, OptionCardGroup } from '../../ds';
import { api } from '../../api/api';
import { useProjects } from '../../api/hooks';
import type { ThemeSetting, UiLanguage } from '../../api/types';
import { toGlobalSettings, useUiStore } from '../../state/ui';
import { openAiConnectionManager } from '../../shell/events';
import { STUDIOS } from '../../shell/studios';
import { useOpenDemo } from '../hub';
import { ThemePreview } from './ThemePreview';
import './onboarding.css';

export const ONBOARDING_STEPS = ['welcome', 'language', 'theme', 'project', 'ai', 'tools', 'done'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

type ProjectChoice = 'demo' | 'new' | 'open';
type AiChoice = 'later' | 'cloud' | 'local';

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

const STUDIO_DESC: Record<string, string> = {
  blocks: 'onboarding.tools.blocks',
  code: 'onboarding.tools.code',
  map: 'onboarding.tools.map',
  exec: 'onboarding.tools.exec',
  agents: 'onboarding.tools.agents',
  app: 'onboarding.tools.app',
};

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
  const [ai, setAi] = useState<AiChoice>('later');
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

  const themeLabel = t(`settings.theme.${theme}`);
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
            </>
          )}

          {step === 'language' && (
            <>
              <OptionCardGroup<UiLanguage>
                label={t('onboarding.language.title')}
                value={language}
                onChange={setLanguage}
                options={[
                  { value: 'ru', icon: Languages, title: 'Русский', description: 'Интерфейс, подсказки, сообщения об ошибках анализатора' },
                  { value: 'en', icon: Languages, title: 'English', description: 'Interface, hints and analyzer messages' },
                ]}
              />
              <Note>{t('onboarding.language.note')}</Note>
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

          {step === 'ai' && (
            <>
              <OptionCardGroup<AiChoice>
                label={t('onboarding.ai.title')}
                value={ai}
                onChange={setAi}
                options={[
                  { value: 'later', icon: Clock, title: t('onboarding.ai.later'), description: t('onboarding.ai.laterDesc') },
                  { value: 'cloud', icon: Cloud, title: t('onboarding.ai.cloud'), description: t('onboarding.ai.cloudDesc') },
                  { value: 'local', icon: Cpu, title: t('onboarding.ai.local'), description: t('onboarding.ai.localDesc') },
                ]}
              />
              {ai !== 'later' && (
                <div>
                  <Button variant="ai" onClick={() => openAiConnectionManager()} data-testid="onb-open-aicm">
                    {t('onboarding.ai.openManager')}
                  </Button>
                </div>
              )}
              <Note>{t('onboarding.ai.keysNote')}</Note>
            </>
          )}

          {step === 'tools' && (
            <ul className="bc-onb__tools">
              {STUDIOS.filter((s) => s.hotkey !== null).map((s) => (
                <li key={s.id}>
                  <Kbd>Alt {s.hotkey}</Kbd>
                  <Icon icon={s.icon} size={16} />
                  <strong>{t(s.labelKey)}</strong>
                  <span className="bc-muted">{t(STUDIO_DESC[s.id])}</span>
                </li>
              ))}
              <li>
                <Kbd>Ctrl K</Kbd>
                <span />
                <strong>{t('onboarding.tools.palette')}</strong>
                <span className="bc-muted">{t('onboarding.tools.paletteDesc')}</span>
              </li>
            </ul>
          )}

          {step === 'done' && (
            <>
              <p className="bc-muted bc-onb__lead">
                {project === 'demo' ? t('onboarding.done.demoLead') : project === 'new' ? t('onboarding.done.newLead') : t('onboarding.done.openLead')}
              </p>
              <div className="bc-onb__summary" aria-label={t('onboarding.done.summary')}>
                <Chip dot="ok">{language.toUpperCase()}</Chip>
                <Chip dot="ok">{themeLabel}</Chip>
                <Chip dot="ok">{t(`onboarding.project.${project}`)}</Chip>
                <Chip dot="fg3">{ai === 'later' ? t('onboarding.done.aiLater') : t('onboarding.done.aiManager')}</Chip>
              </div>
              <div>
                <Button variant="primary" size="lg" icon={Rocket} loading={finishing || demo.pending} onClick={() => void finish()} data-testid="onb-finish">
                  {finishLabel}
                </Button>
              </div>
            </>
          )}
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
          <Button variant="primary" iconRight={Check} loading={finishing} onClick={() => void finish()}>
            {t('onboarding.finish')}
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
