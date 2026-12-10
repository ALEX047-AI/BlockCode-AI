/**
 * Настройки проекта (Set-Project): общие, генерация, анализ, исполнение (лимиты), автосохранение,
 * AI-политика проекта (/projects/{pid}/ai-policy), данные (экспорт/импорт/восстановление).
 * Поля проекта редактируются черновиком и сохраняются одним PATCH с base_revision (409 — конфликт).
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Download, History, RefreshCw, RotateCcw, Save, Sparkles, Upload } from 'lucide-react';
import { Banner, Button, Chip, Input, NumberInput, SegmentedControl, Select, SkeletonRows, Switch, TextArea } from '../../ds';
import { useAiPolicy, useAiProfiles, usePatchProject, useProject, useSaveAiPolicy } from '../../api/hooks';
import { isApiError } from '../../api/errors';
import type { FallbackPolicy, Project, ProjectAiPolicy, ProjectSettings } from '../../api/types';
import { toast } from '../../state/notifications';
import { openAiConnectionManager } from '../../shell/events';
import { errorText, useExportProject } from '../hub/actions';
import { RecoveryPanel } from '../hub/RecoveryPanel';
import { useImportFlow } from '../hub/useImportFlow';
import { SettingRow, SettingSection } from './SettingRow';

/* ------------------------------------------------------------- черновик */

export interface ProjectDraft {
  name: string;
  description: string;
  version: string;
  settings: ProjectSettings;
}

function draftOf(p: Project): ProjectDraft {
  return { name: p.name, description: p.description, version: p.version, settings: structuredClone(p.settings) };
}

/** Разница черновика и проекта → тело PATCH (только изменённые поля). */
export function diffDraft(p: Project, d: ProjectDraft): { name?: string; description?: string; version?: string; settings?: Partial<ProjectSettings> } {
  const out: { name?: string; description?: string; version?: string; settings?: Partial<ProjectSettings> } = {};
  if (d.name !== p.name) out.name = d.name;
  if (d.description !== p.description) out.description = d.description;
  if (d.version !== p.version) out.version = d.version;
  const s: Partial<ProjectSettings> = {};
  for (const k of Object.keys(d.settings) as (keyof ProjectSettings)[]) {
    if (JSON.stringify(d.settings[k]) !== JSON.stringify(p.settings[k])) (s as Record<string, unknown>)[k] = d.settings[k];
  }
  if (Object.keys(s).length > 0) out.settings = s;
  return out;
}

interface DraftCtx {
  project: Project;
  draft: ProjectDraft;
  update: (fn: (d: ProjectDraft) => ProjectDraft) => void;
  setSettings: <K extends keyof ProjectSettings>(key: K, value: ProjectSettings[K]) => void;
}

const Ctx = createContext<DraftCtx | null>(null);

function useDraft(): DraftCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('ProjectSettingsProvider не смонтирован');
  return c;
}

/** Обёртка настроек проекта: загрузка, черновик, панель сохранения. */
export function ProjectSettingsProvider({ pid, children }: { pid: string; children: ReactNode }) {
  const { t } = useTranslation();
  const q = useProject(pid);
  const patch = usePatchProject();
  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const prev = useRef<Project | null>(null);

  // Новые данные с сервера заменяют черновик, только если в нём нет несохранённых правок.
  useEffect(() => {
    if (!q.data) return;
    const before = prev.current;
    const next = q.data;
    setDraft((d) => (!d || !before || Object.keys(diffDraft(before, d)).length === 0 ? draftOf(next) : d));
    prev.current = next;
  }, [q.data]);

  if (q.isLoading) return <SkeletonRows rows={8} />;
  if (q.error || !q.data) {
    return (
      <Banner kind="err" title={t('settings.project.loadFailed')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void q.refetch()}>{t('common.retry')}</Button>}>
        {q.error ? errorText(q.error) : ''}
      </Banner>
    );
  }
  if (!draft) return null;
  const project = q.data;
  const changes = diffDraft(project, draft);
  const dirty = Object.keys(changes).length > 0;
  const conflict = patch.error && isApiError(patch.error) && patch.error.status === 409;
  const invalid = !draft.name.trim();

  const save = async () => {
    try {
      const p = await patch.mutateAsync({ pid, input: { ...changes, base_revision: project.revision } });
      setDraft(draftOf(p));
      toast.ok(t('settings.project.saved'), { message: t('hub.recovery.newRevision', { rev: p.revision }) });
    } catch {
      /* ошибка в панели */
    }
  };

  const value: DraftCtx = {
    project,
    draft,
    update: (fn) => setDraft((d) => (d ? fn(d) : d)),
    setSettings: (key, v) => setDraft((d) => (d ? { ...d, settings: { ...d.settings, [key]: v } } : d)),
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      {(dirty || patch.error) && (
        <div className="bc-set-savebar" role="region" aria-label={t('settings.project.saveBar')}>
          {patch.error ? (
            <Banner
              kind="err"
              title={conflict ? t('settings.project.conflict') : t('settings.project.saveFailed')}
              actions={
                conflict ? (
                  <Button
                    size="sm"
                    icon={RefreshCw}
                    onClick={() => {
                      patch.reset();
                      void q.refetch().then((r) => r.data && setDraft(draftOf(r.data)));
                    }}
                  >
                    {t('settings.project.reload')}
                  </Button>
                ) : undefined
              }
            >
              {errorText(patch.error)}
            </Banner>
          ) : (
            <span className="bc-muted">{t('settings.project.unsaved')}</span>
          )}
          <span className="bc-set-savebar__spacer" />
          <Button variant="ghost" icon={RotateCcw} onClick={() => { patch.reset(); setDraft(draftOf(project)); }} disabledReason={dirty ? undefined : t('settings.project.nothing')}>
            {t('settings.project.discard')}
          </Button>
          <Button variant="primary" icon={Save} loading={patch.isPending} disabledReason={!dirty ? t('settings.project.nothing') : invalid ? t('hub.create.nameRequired') : undefined} onClick={() => void save()} data-testid="project-save">
            {t('common.save')}
          </Button>
        </div>
      )}
    </Ctx.Provider>
  );
}

/* ------------------------------------------------------------- разделы */

export function GeneralSection() {
  const { t } = useTranslation();
  const { project, draft, update } = useDraft();
  return (
    <SettingSection id="general" title={t('settings.sections.general')}>
      <SettingRow label={t('hub.create.name')}>
        <Input sans value={draft.name} onChange={(e) => update((d) => ({ ...d, name: e.target.value }))} error={!draft.name.trim() ? t('hub.create.nameRequired') : undefined} aria-label={t('hub.create.name')} maxLength={120} />
      </SettingRow>
      <SettingRow label={t('hub.create.description')} wide>
        <TextArea value={draft.description} onChange={(e) => update((d) => ({ ...d, description: e.target.value }))} rows={3} aria-label={t('hub.create.description')} />
      </SettingRow>
      <SettingRow label={t('hub.inspector.version')} description={t('settings.project.versionDesc')}>
        <div style={{ width: 140 }}>
          <Input value={draft.version} onChange={(e) => update((d) => ({ ...d, version: e.target.value }))} aria-label={t('hub.inspector.version')} maxLength={32} />
        </div>
      </SettingRow>
      <SettingRow label={t('hub.inspector.id')} description={t('settings.project.idDesc')}>
        <span className="bc-mono">{project.id}</span>
      </SettingRow>
      <SettingRow label={t('hub.inspector.revision')}>
        <span className="bc-mono">#{project.revision}</span>
      </SettingRow>
      <SettingRow label={t('settings.project.projectLanguage')} description={t('settings.project.projectLanguageDesc')}>
        <SegmentedControl<'ru' | 'en'>
          label={t('settings.project.projectLanguage')}
          value={draft.settings.language}
          onChange={(v) => update((d) => ({ ...d, settings: { ...d.settings, language: v } }))}
          options={[
            { value: 'ru', label: 'RU' },
            { value: 'en', label: 'EN' },
          ]}
        />
      </SettingRow>
    </SettingSection>
  );
}

export function GenerationSection() {
  const { t } = useTranslation();
  const { draft, setSettings } = useDraft();
  const g = draft.settings.generation;
  return (
    <SettingSection id="generation" title={t('settings.sections.generation')} description={t('settings.generation.desc')}>
      <SettingRow label={t('settings.generation.indent')}>
        <SegmentedControl<string>
          label={t('settings.generation.indent')}
          value={String(g.indent)}
          onChange={(v) => setSettings('generation', { ...g, indent: Number(v) })}
          options={['2', '4'].map((v) => ({ value: v, label: t('settings.editor.spaces', { n: v }) }))}
        />
      </SettingRow>
      <SettingRow label={t('settings.generation.debounce')} description={t('settings.generation.debounceDesc')}>
        <div style={{ width: 120 }}>
          <NumberInput aria-label={t('settings.generation.debounce')} value={g.debounce_ms} min={0} max={5000} step={50} onChange={(v) => v !== null && setSettings('generation', { ...g, debounce_ms: v })} />
        </div>
      </SettingRow>
    </SettingSection>
  );
}

/** Список шаблонов путей: по одному на строку. */
function PatternList({ value, onChange, label }: { value: string[]; onChange: (v: string[]) => void; label: string }) {
  const [text, setText] = useState(value.join('\n'));
  useEffect(() => setText(value.join('\n')), [value]);
  return (
    <TextArea
      aria-label={label}
      className="bc-mono"
      rows={3}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onChange(text.split('\n').map((s) => s.trim()).filter(Boolean))}
    />
  );
}

export function AnalysisSection() {
  const { t } = useTranslation();
  const { draft, setSettings } = useDraft();
  const a = draft.settings.analysis;
  return (
    <SettingSection id="analysis" title={t('settings.sections.analysis')} description={t('settings.analysis.desc')}>
      <SettingRow label={t('settings.analysis.include')} description={t('settings.analysis.patternsHint')} wide>
        <PatternList label={t('settings.analysis.include')} value={a.include} onChange={(include) => setSettings('analysis', { ...a, include })} />
      </SettingRow>
      <SettingRow label={t('settings.analysis.exclude')} description={t('settings.analysis.patternsHint')} wide>
        <PatternList label={t('settings.analysis.exclude')} value={a.exclude} onChange={(exclude) => setSettings('analysis', { ...a, exclude })} />
      </SettingRow>
    </SettingSection>
  );
}

export function ExecutionSection() {
  const { t } = useTranslation();
  const { draft, setSettings } = useDraft();
  const e = draft.settings.execution;
  const num = (key: 'timeout_s' | 'max_steps' | 'max_events' | 'max_output_chars', min: number, max: number, step = 1) => (
    <div style={{ width: 140 }}>
      <NumberInput aria-label={t(`settings.execution.${key}`)} value={e[key]} min={min} max={max} step={step} onChange={(v) => v !== null && setSettings('execution', { ...e, [key]: v })} />
    </div>
  );
  return (
    <SettingSection id="execution" title={t('settings.sections.execution')} description={t('settings.execution.desc')}>
      <SettingRow label={t('settings.execution.entry')} description={t('settings.execution.entryDesc')}>
        <Input value={e.entry} onChange={(ev) => setSettings('execution', { ...e, entry: ev.target.value })} aria-label={t('settings.execution.entry')} />
      </SettingRow>
      <SettingRow label={t('settings.execution.timeout_s')}>{num('timeout_s', 0.5, 600, 0.5)}</SettingRow>
      <SettingRow label={t('settings.execution.max_steps')}>{num('max_steps', 1000, 10_000_000, 1000)}</SettingRow>
      <SettingRow label={t('settings.execution.max_events')}>{num('max_events', 100, 1_000_000, 100)}</SettingRow>
      <SettingRow label={t('settings.execution.max_output_chars')}>{num('max_output_chars', 1024, 10_000_000, 1024)}</SettingRow>
    </SettingSection>
  );
}

export function AutosaveSection() {
  const { t } = useTranslation();
  const { draft, setSettings } = useDraft();
  const a = draft.settings.autosave;
  return (
    <SettingSection id="autosave" title={t('settings.sections.autosave')}>
      <SettingRow label={t('settings.autosave.enabled')} description={t('settings.autosave.enabledDesc')}>
        <Switch checked={a.enabled} onChange={(v) => setSettings('autosave', { ...a, enabled: v })} aria-label={t('settings.autosave.enabled')} />
      </SettingRow>
      <SettingRow label={t('settings.autosave.interval')}>
        <div style={{ width: 120 }}>
          <NumberInput aria-label={t('settings.autosave.interval')} value={a.interval_ms} min={300} max={60_000} step={100} disabled={!a.enabled} onChange={(v) => v !== null && setSettings('autosave', { ...a, interval_ms: v })} />
        </div>
      </SettingRow>
    </SettingSection>
  );
}

/* ---------------------------------------------------------- AI-политика */

export function AiPolicySection({ pid }: { pid: string }) {
  const { t } = useTranslation();
  const q = useAiPolicy(pid);
  const profiles = useAiProfiles();
  const save = useSaveAiPolicy(pid);
  const [draft, setDraft] = useState<ProjectAiPolicy | null>(null);
  const [pattern, setPattern] = useState('');
  useEffect(() => {
    if (q.data) setDraft(q.data);
  }, [q.data]);
  const dirty = useMemo(() => !!draft && !!q.data && JSON.stringify(draft) !== JSON.stringify(q.data), [draft, q.data]);

  if (q.isLoading) return <SkeletonRows rows={4} />;
  if (q.error || !draft) {
    return (
      <SettingSection id="ai-policy" title={t('settings.sections.aiPolicy')}>
        <Banner kind="err" title={t('settings.policy.loadFailed')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void q.refetch()}>{t('common.retry')}</Button>}>
          {q.error ? errorText(q.error) : ''}
        </Banner>
      </SettingSection>
    );
  }
  const addPattern = () => {
    const p = pattern.trim();
    if (!p || draft.never_send.includes(p)) return;
    setDraft({ ...draft, never_send: [...draft.never_send, p] });
    setPattern('');
  };
  const profileOptions = [
    { value: '', label: t('settings.policy.useGlobal') },
    ...(profiles.data ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${p.provider}` })),
  ];
  return (
    <SettingSection id="ai-policy" title={t('settings.sections.aiPolicy')} description={t('settings.policy.desc')}>
      <SettingRow label={t('settings.policy.profile')} description={t('settings.policy.profileDesc')}>
        <div style={{ width: 260 }}>
          <Select<string>
            aria-label={t('settings.policy.profile')}
            value={draft.profile_id ?? ''}
            options={profileOptions}
            onChange={(v) => setDraft({ ...draft, profile_id: v || null })}
          />
        </div>
      </SettingRow>
      {profiles.data && profiles.data.length === 0 && (
        <Banner kind="info" actions={<Button size="sm" variant="ai" icon={Sparkles} onClick={() => openAiConnectionManager()}>{t('settings.ai.openManager')}</Button>}>
          {t('settings.policy.noProfiles')}
        </Banner>
      )}
      <SettingRow label={t('settings.policy.fallback')} description={t('settings.policy.fallbackDesc')}>
        <SegmentedControl<FallbackPolicy>
          label={t('settings.policy.fallback')}
          value={draft.fallback}
          onChange={(v) => setDraft({ ...draft, fallback: v })}
          options={[
            { value: 'deny', label: t('settings.policy.deny') },
            { value: 'ask', label: t('settings.policy.ask') },
            { value: 'allow', label: t('settings.policy.allow') },
          ]}
        />
      </SettingRow>
      <SettingRow label={t('settings.policy.neverSend')} description={t('settings.policy.neverSendDesc')} wide>
        <div className="bc-set-chips" data-testid="never-send">
          {draft.never_send.map((p) => (
            <Chip key={p} onRemove={() => setDraft({ ...draft, never_send: draft.never_send.filter((x) => x !== p) })} removeLabel={t('settings.policy.removePattern', { p })}>
              <span className="bc-mono">{p}</span>
            </Chip>
          ))}
        </div>
        <form
          className="bc-set-inline"
          onSubmit={(e) => {
            e.preventDefault();
            addPattern();
          }}
        >
          <Input size="sm" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder={t('settings.policy.patternPlaceholder')} aria-label={t('settings.policy.addPattern')} />
          <Button size="sm" type="submit" disabledReason={pattern.trim() ? undefined : t('settings.policy.patternEmpty')}>
            {t('settings.policy.addPattern')}
          </Button>
        </form>
      </SettingRow>
      <SettingRow label={t('settings.policy.review')} description={t('settings.policy.reviewDesc')}>
        <Switch checked disabled onChange={() => undefined} aria-label={t('settings.policy.review')} />
      </SettingRow>
      <SettingRow label={t('settings.policy.consent')}>
        <span className="bc-muted">{draft.external_consent_given ? t('settings.policy.consentGiven') : t('settings.policy.consentNot')}</span>
      </SettingRow>
      {save.error && <Banner kind="err" title={t('settings.policy.saveFailed')}>{errorText(save.error)}</Banner>}
      <div className="bc-set-inline">
        <Button variant="ghost" icon={RotateCcw} disabledReason={dirty ? undefined : t('settings.project.nothing')} onClick={() => q.data && setDraft(q.data)}>
          {t('settings.project.discard')}
        </Button>
        <Button
          variant="primary"
          icon={Save}
          loading={save.isPending}
          disabledReason={dirty ? undefined : t('settings.project.nothing')}
          onClick={() =>
            void save.mutateAsync(draft).then(
              () => toast.ok(t('settings.policy.saved')),
              () => undefined,
            )
          }
          data-testid="policy-save"
        >
          {t('settings.policy.save')}
        </Button>
      </div>
    </SettingSection>
  );
}

/* --------------------------------------------------------------- данные */

export function DataSection({ pid }: { pid: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const exportProject = useExportProject();
  const [recover, setRecover] = useState(false);
  const importFlow = useImportFlow((p) => navigate(`/p/${encodeURIComponent(p.id)}/settings`));
  return (
    <SettingSection id="data" title={t('settings.sections.data')}>
      <SettingRow label={t('settings.data.export')} description={t('settings.data.exportDesc')}>
        <Button icon={Download} onClick={() => void exportProject(pid)}>
          {t('hub.actions.export')}
        </Button>
      </SettingRow>
      <SettingRow label={t('settings.data.import')} description={t('settings.data.importDesc')}>
        <Button icon={Upload} loading={!!importFlow.progress} onClick={importFlow.pick}>
          {t('hub.actions.import')}
        </Button>
      </SettingRow>
      <SettingRow label={t('settings.data.restore')} description={t('settings.data.restoreDesc')}>
        <Button icon={History} onClick={() => setRecover(true)}>
          {t('hub.actions.recover')}
        </Button>
      </SettingRow>
      <RecoveryPanel pid={pid} open={recover} onClose={() => setRecover(false)} />
      {importFlow.element}
    </SettingSection>
  );
}
