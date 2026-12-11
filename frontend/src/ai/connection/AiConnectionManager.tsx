/**
 * AI Connection Manager — отдельное модальное окно 1220×800 (с адаптацией).
 * Левая колонка — профили и провайдеры, центр — вкладки, правая — проверка/стоимость/превью, подвал — действия.
 *
 * Безопасность: ключ API живёт только в локальном состоянии этого компонента до отправки
 * PUT /ai/profiles/{id}/key и сразу после неё обнуляется; не попадает в store, localStorage, логи.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Download, Plus, Trash2, X } from 'lucide-react';
import { Banner, Button, ConnKindBadge, Dialog, IconButton, Switch, Tabs, useFocusTrap, useLayer } from '../../ds';
import { api } from '../../api/api';
import { ApiError } from '../../api/errors';
import { useAiPolicy, useAiStatus } from '../../api/hooks';
import type { ConnectionTestResult, FeatureAssignment, ProjectAiPolicy } from '../../api/types';
import { useProjectStore } from '../../state/project';
import { toast } from '../../state/notifications';
import { useAiT } from '../i18n';
import { aiApi, type AiProfileX, type AiProviderX } from '../aiApi';
import { invalidateAi, aiq, useAssignments, useModels, useProfilesX, useProviders } from '../queries';
import { useAiUi } from '../store';
import { keyVault } from './keyVault';
import {
  computeKind,
  formsEqual,
  formToInput,
  fromRows,
  keyRequired,
  newDraft,
  profileToForm,
  providerTitle,
  PROVIDER_ORDER,
  statusTone,
  switchProvider,
  toRows,
  validateForm,
  validateParams,
  type AssignmentRow,
  type FormErrors,
  type ProfileForm,
  type StatusAction,
} from './model';
import { ConnectionTab } from './ConnectionTab';
import { ModelsTab } from './ModelsTab';
import { ParamsTab } from './ParamsTab';
import { AssignmentTab } from './AssignmentTab';
import { LogTab } from './LogTab';
import { ConnectionTest, CostEstimate, IndicatorPreview } from './SidePanel';

type TabId = 'connection' | 'models' | 'params' | 'assign' | 'log';
const PARAM_FIELDS = new Set(['max_tokens', 'context_limit', 'timeout_sec', 'retries', 'parallel', 'temperature', 'top_p']);

type Pending = { kind: 'close' } | { kind: 'select'; id: string | null; provider?: AiProviderX } | { kind: 'delete' };

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const details = Array.isArray(e.details) ? (e.details as { msg?: string; loc?: unknown[] }[]).map((d) => d.msg).filter(Boolean).join('; ') : '';
    return details ? `${e.message}: ${details}` : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

export function AiConnectionManager() {
  const open = useAiUi((s) => s.aicmOpen);
  if (!open) return null;
  return <AicmWindow />;
}

function AicmWindow() {
  const tr = useAiT();
  const qc = useQueryClient();
  const close = useAiUi((s) => s.closeAicm);
  const target = useAiUi((s) => s.aicmTarget);
  const seq = useAiUi((s) => s.aicmSeq);
  const pid = useProjectStore((s) => s.activeProjectId);
  const providersQ = useProviders();
  const profilesQ = useProfilesX();
  const statusQ = useAiStatus();
  const assignQ = useAssignments();
  const policyQ = useAiPolicy(pid);
  // Стабильные ссылки: иначе `?? []` создаёт новый массив на каждый рендер и сбрасывает useMemo/useCallback.
  const providers = useMemo(() => providersQ.data ?? [], [providersQ.data]);
  const profiles = useMemo(() => profilesQ.data ?? [], [profilesQ.data]);
  const activeId = statusQ.data?.active_profile_id ?? null;
  const enabled = statusQ.data?.enabled ?? true;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProfileForm | null>(null);
  const [baseline, setBaseline] = useState<ProfileForm | null>(null);
  // Ключ и пароль хранилища — только здесь, до отправки.
  const [apiKey, setApiKey] = useState('');
  const [keyPassword, setKeyPassword] = useState('');
  const [tab, setTab] = useState<TabId>('connection');
  const [assignRows, setAssignRows] = useState<AssignmentRow[] | null>(null);
  const [policyDraft, setPolicyDraft] = useState<ProjectAiPolicy | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [showErrors, setShowErrors] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [includeGen, setIncludeGen] = useState(false);
  const [keyRejected, setKeyRejected] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [initSeq, setInitSeq] = useState(-1);
  const testAbort = useRef<AbortController | null>(null);
  const focusField = useRef<string | null>(null);
  const runAfterInit = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  const saved = useMemo(() => profiles.find((p) => p.id === selectedId) ?? null, [profiles, selectedId]);
  const modelsQ = useModels(saved?.id ?? null, tab === 'models' || tab === 'params' || testResult?.status === 'model_unavailable');
  const contextLength = modelsQ.data?.models.find((m) => m.id === draft?.default_model)?.context_length ?? null;

  /* ---------------------------------------------------------- инициализация */
  const selectProfile = useCallback(
    (id: string | null, provider?: AiProviderX) => {
      const p = id ? profiles.find((x) => x.id === id) ?? null : null;
      const form = p ? profileToForm(p) : newDraft(provider ?? 'openrouter', providers, profiles.length ? undefined : tr('aicm.defaultName'));
      setSelectedId(p ? p.id : null);
      setDraft(form);
      setBaseline(p ? form : null);
      setApiKey('');
      setKeyPassword('');
      setErrors({});
      setShowErrors(false);
      setSaveError(null);
      setTestResult(null);
      setTestError(null);
      setKeyRejected(false);
    },
    [profiles, providers, tr],
  );

  useEffect(() => {
    if (initSeq === seq || profilesQ.isLoading || statusQ.isLoading) return;
    setInitSeq(seq);
    if (target.newProvider) selectProfile(null, target.newProvider);
    else selectProfile(target.profileId ?? activeId ?? profiles[0]?.id ?? null);
    if (target.field) {
      focusField.current = target.field;
      setTab(PARAM_FIELDS.has(target.field) ? 'params' : 'connection');
    } else setTab('connection');
    runAfterInit.current = !!target.runTest;
  }, [seq, initSeq, profilesQ.isLoading, statusQ.isLoading, target, activeId, profiles, selectProfile]);

  useEffect(() => {
    if (assignRows === null && assignQ.data) setAssignRows(toRows(assignQ.data));
  }, [assignQ.data, assignRows]);
  useEffect(() => {
    if (policyDraft === null && policyQ.data) setPolicyDraft(policyQ.data);
  }, [policyQ.data, policyDraft]);

  // Фокус на нужном поле (тост «Исправить», переход из проверки).
  useEffect(() => {
    const f = focusField.current;
    if (!f || !draft) return;
    const id = setTimeout(() => {
      const el = document.getElementById(`aicm-field-${f}`);
      if (el) {
        el.focus();
        focusField.current = null;
      }
    }, 30);
    return () => clearTimeout(id);
  });

  /* ------------------------------------------------------------ состояние */
  const assignmentsDirty = !!assignRows && !!assignQ.data && JSON.stringify(fromRows(assignRows, assignQ.data)) !== JSON.stringify(fromRows(toRows(assignQ.data), assignQ.data));
  const policyDirty = !!policyDraft && !!policyQ.data && JSON.stringify(policyDraft) !== JSON.stringify(policyQ.data);
  const profileDirty = !!draft && (selectedId === null || !formsEqual(draft, baseline) || apiKey !== '');
  const dirty = profileDirty || assignmentsDirty || policyDirty;
  const paramErrors = draft ? validateParams(draft.params, contextLength) : {};
  const needKey = draft ? keyRequired(draft.provider, providers) : false;
  const liveErrors = draft
    ? validateForm(draft, { apiKeyEntered: apiKey.trim() !== '', hasStoredKey: !!saved?.has_key, keyRequired: needKey, passwordEntered: keyPassword.length >= 8 })
    : {};
  const shownErrors = showErrors ? { ...liveErrors, ...errors } : errors;

  /* ------------------------------------------------------------- действия */
  const requestClose = () => {
    if (testing) testAbort.current?.abort();
    if (dirty) setPending({ kind: 'close' });
    else close();
  };
  const requestSelect = (id: string | null, provider?: AiProviderX) => {
    if (id === selectedId && !provider) return;
    if (profileDirty) setPending({ kind: 'select', id, provider });
    else selectProfile(id, provider);
  };

  const save = async (activate: boolean): Promise<AiProfileX | null> => {
    if (!draft) return null;
    setShowErrors(true);
    setSaveError(null);
    if (Object.keys(liveErrors).length) {
      setTab('connection');
      const first = Object.keys(liveErrors)[0];
      focusField.current = first;
      return null;
    }
    if (Object.keys(paramErrors).length) {
      setTab('params');
      return null;
    }
    setBusy(true);
    let result: AiProfileX | null = saved;
    try {
      if (profileDirty || activate) {
        const input = formToInput(draft);
        result = saved ? await aiApi.updateProfile(saved.id, input) : await aiApi.createProfile(input);
        if (apiKey.trim()) {
          const key = apiKey.trim();
          if (draft.key_storage === 'browser_encrypted') await keyVault.save(result.id, key, keyPassword);
          result = await aiApi.setKey(result.id, key, draft.key_storage);
          setApiKey('');
          setKeyPassword('');
          setKeyRejected(false);
        }
        if (activate) await aiApi.activateProfile(result.id);
        if (activate && !enabled) await api.aiEnable();
        const form = profileToForm(result);
        setSelectedId(result.id);
        setDraft(form);
        setBaseline(form);
        qc.setQueryData(['ai', 'profiles'], (old: AiProfileX[] | undefined) => {
          const list = old ?? [];
          const r = result as AiProfileX;
          return list.some((p) => p.id === r.id) ? list.map((p) => (p.id === r.id ? r : p)) : [...list, r];
        });
      }
      if (assignmentsDirty && assignRows) {
        const next = await api.putAiAssignments(fromRows(assignRows, assignQ.data ?? []) as FeatureAssignment[]);
        qc.setQueryData(aiq.assignments, next);
        setAssignRows(toRows(next));
      }
      if (policyDirty && policyDraft && pid) {
        const next = await api.putAiPolicy(pid, policyDraft);
        qc.setQueryData(['project', pid, 'ai-policy'], next);
        setPolicyDraft(next);
      }
      invalidateAi(qc);
      setShowErrors(false);
      toast.ok(activate ? tr('aicm.savedActive', { name: result?.name ?? '' }) : tr('aicm.saved'));
      return result;
    } catch (e) {
      setSaveError(errorMessage(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    let profile = saved;
    if (!profile || profileDirty) {
      profile = await save(false);
      if (!profile) return;
    }
    if (!enabled) {
      setTestError(tr('test.disabled'));
      return;
    }
    const ctrl = new AbortController();
    testAbort.current = ctrl;
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    setKeyRejected(false);
    try {
      const res = await aiApi.test(profile.id, { model: draft?.default_model || undefined, include_generation: includeGen }, ctrl.signal);
      setTestResult(res);
      if (res.status === 'invalid_key') {
        setKeyRejected(true);
        setTab('connection');
        focusField.current = 'api_key';
      }
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'aborted')) setTestError(errorMessage(e));
    } finally {
      setTesting(false);
      testAbort.current = null;
      invalidateAi(qc);
    }
  };

  useEffect(() => {
    if (runAfterInit.current && saved && draft && !profileDirty) {
      runAfterInit.current = false;
      void runTest();
    }
  });

  const onAction = (a: StatusAction, arg?: string) => {
    if (!draft) return;
    switch (a) {
      case 'focusKey':
        setTab('connection');
        setApiKey('');
        focusField.current = 'api_key';
        break;
      case 'similarModels':
        if (arg) setDraft({ ...draft, default_model: arg });
        break;
      case 'increaseTimeout':
        setDraft({ ...draft, params: { ...draft.params, timeout_sec: Math.min(600, Math.round(draft.params.timeout_sec * 2)) } });
        setTab('params');
        focusField.current = 'timeout_sec';
        break;
      case 'reduceContext':
        setDraft({ ...draft, params: { ...draft.params, context_limit: Math.max(256, Math.round(draft.params.context_limit / 2)) } });
        setTab('params');
        focusField.current = 'context_limit';
        break;
      case 'enableAi':
        void api.aiEnable().then(() => invalidateAi(qc));
        break;
      default:
        break;
    }
  };

  const doDelete = async () => {
    if (!saved) {
      selectProfile(profiles[0]?.id ?? null);
      return;
    }
    setBusy(true);
    try {
      await aiApi.deleteProfile(saved.id);
      await keyVault.remove(saved.id);
      qc.setQueryData(['ai', 'profiles'], (old: AiProfileX[] | undefined) => (old ?? []).filter((p) => p.id !== saved.id));
      invalidateAi(qc);
      const next = profiles.find((p) => p.id !== saved.id) ?? null;
      selectProfile(next?.id ?? null);
      toast.ok(tr('aicm.deleted', { name: saved.name }));
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      const copy = await aiApi.duplicateProfile(saved.id);
      qc.setQueryData(['ai', 'profiles'], (old: AiProfileX[] | undefined) => [...(old ?? []), copy]);
      invalidateAi(qc);
      const form = profileToForm(copy);
      setSelectedId(copy.id);
      setDraft(form);
      setBaseline(form);
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const exportProfiles = async () => {
    try {
      await api.exportAiProfiles();
      toast.ok(tr('aicm.exported'));
    } catch (e) {
      toast.err(tr('aicm.exportFailed'), { message: errorMessage(e) });
    }
  };

  const toggleAi = async (on: boolean) => {
    try {
      if (on) await api.aiEnable();
      else await api.aiDisable();
      invalidateAi(qc);
    } catch (e) {
      toast.err(tr('aicm.toggleFailed'), { message: errorMessage(e) });
    }
  };

  const deleteKey = async () => {
    if (!saved) return;
    setBusy(true);
    try {
      const p = await aiApi.deleteKey(saved.id);
      await keyVault.remove(saved.id);
      qc.setQueryData(['ai', 'profiles'], (old: AiProfileX[] | undefined) => (old ?? []).map((x) => (x.id === p.id ? p : x)));
      invalidateAi(qc);
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const unlock = async (password: string) => {
    if (!saved) return;
    let key: string | null = await keyVault.unlock(saved.id, password);
    try {
      // Backend держит ключ из браузерного хранилища только в памяти сессии.
      const p = await aiApi.setKey(saved.id, key, 'session');
      qc.setQueryData(['ai', 'profiles'], (old: AiProfileX[] | undefined) => (old ?? []).map((x) => (x.id === p.id ? p : x)));
      invalidateAi(qc);
    } finally {
      key = null;
    }
  };

  /* ---------------------------------------------------------------- слои */
  useLayer(true, requestClose);
  useFocusTrap(dialogRef, true);

  const headerStatus = !enabled ? 'disabled' : testing ? 'connecting' : statusQ.data?.status ?? 'unconfigured';
  const activeProfile = profiles.find((p) => p.id === activeId);
  const kind = draft ? computeKind(draft.provider, draft.base_url) : 'external';
  const info = providers.find((p) => p.provider === draft?.provider);
  const providerList = PROVIDER_ORDER.filter((p) => p !== 'test' || providers.some((x) => x.provider === 'test'));

  const tabs = [
    { id: 'connection' as const, label: tr('tab.connection') },
    { id: 'models' as const, label: tr('tab.models') },
    { id: 'params' as const, label: tr('tab.params'), badge: Object.keys(paramErrors).length ? '!' : undefined },
    { id: 'assign' as const, label: tr('tab.assign') },
    { id: 'log' as const, label: tr('tab.log') },
  ];

  return createPortal(
    <div className="bc-scrim ai-scrim" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div ref={dialogRef} className="ai-aicm" role="dialog" aria-modal="true" aria-labelledby="aicm-title" tabIndex={-1} data-testid="aicm" style={{ '--aicm-w': '1220px', '--aicm-h': '800px' } as CSSProperties}>
        <header className="ai-aicm__head">
          <h2 id="aicm-title" className="ai-aicm__title">AI Connection Manager</h2>
          <span className="ai-status-line" data-testid="aicm-header-status" data-status={headerStatus}>
            <span className={`bc-dot bc-dot--${statusTone(headerStatus)}`} aria-hidden="true" />
            {headerStatus === 'ok' && activeProfile
              ? tr('aicm.headerOk', { name: activeProfile.name, model: activeProfile.default_model || '—', ms: activeProfile.latency_ms ?? '—' })
              : tr(`status.title.${headerStatus}`)}
          </span>
          <span className="ai-grow" />
          <IconButton icon={X} label={tr('common.close')} onClick={requestClose} data-testid="aicm-close" />
        </header>

        <div className="ai-aicm__body">
          {/* ------------------------------------------------ левая колонка */}
          <aside className="ai-aicm__left" aria-label={tr('aicm.profiles')}>
            <div className="ai-row ai-row--between">
              <h3 className="ai-h3">{tr('aicm.profiles')}</h3>
              <Button size="sm" variant="ghost" icon={Plus} onClick={() => requestSelect(null, 'openrouter')} data-testid="aicm-new">
                {tr('aicm.new')}
              </Button>
            </div>
            <ul className="ai-list" data-testid="aicm-profiles">
              {profiles.map((p) => (
                <li key={p.id}>
                  <button type="button" className="ai-list__item" aria-current={p.id === selectedId} onClick={() => requestSelect(p.id)} data-testid={`aicm-profile-${p.id}`}>
                    <span className={`bc-dot bc-dot--${statusTone(p.status)}`} aria-hidden="true" />
                    <span className="ai-grow bc-ellipsis">
                      {p.name}
                      {p.id === activeId && <span className="ai-small ai-acc"> · {tr('aicm.active')}</span>}
                      <span className="ai-small ai-muted ai-block">
                        {providerTitle(p.provider, providers)} · {tr(`status.short.${p.status}`)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
              {selectedId === null && draft && (
                <li>
                  <button type="button" className="ai-list__item" aria-current="true">
                    <span className="bc-dot bc-dot--fg3" aria-hidden="true" />
                    <span className="ai-grow bc-ellipsis">
                      {draft.name || tr('aicm.newProfile')}
                      <span className="ai-small ai-muted ai-block">{tr('aicm.unsavedProfile')}</span>
                    </span>
                  </button>
                </li>
              )}
            </ul>

            <h3 className="ai-h3">{tr('aicm.providers')}</h3>
            <ul className="ai-list" data-testid="aicm-providers">
              {providerList.map((p) => (
                <li key={p}>
                  <button
                    type="button"
                    className="ai-list__item"
                    aria-pressed={draft?.provider === p}
                    onClick={() => draft && setDraft(switchProvider(draft, p, providers))}
                    data-testid={`aicm-provider-${p}`}
                    disabled={testing}
                  >
                    <span className="ai-grow">{providerTitle(p, providers)}</span>
                    <span className="ai-small ai-muted">{p === 'test' ? tr('conn.testTag') : tr(`kind.${computeKind(p, providers.find((x) => x.provider === p)?.default_base_url ?? '')}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="ai-aicm__disable">
              <Switch checked={!enabled} onChange={(v) => void toggleAi(!v)} label={tr('aicm.disableAll')} />
              <p className="ai-small ai-muted">{tr('aicm.disableNote')}</p>
            </div>
          </aside>

          {/* ------------------------------------------------------ центр */}
          <main className="ai-aicm__center">
            {draft && (
              <div className="ai-row ai-aicm__ctitle">
                <strong className="bc-ellipsis">{draft.name || tr('aicm.newProfile')}</strong>
                <ConnKindBadge kind={kind} />
                {saved?.is_test && <span className="ai-tag">{tr('conn.testTag')}</span>}
              </div>
            )}
            <Tabs items={tabs} value={tab} onChange={setTab} label={tr('aicm.tabs')} panelId="aicm-tabpanel" />
            <div id="aicm-tabpanel" role="tabpanel" className="ai-aicm__panel">
              {saveError && (
                <Banner kind="err" title={tr('aicm.saveFailed')}>
                  {saveError}
                </Banner>
              )}
              {!draft ? (
                <p className="ai-small ai-muted">{tr('common.loading')}</p>
              ) : (
                <fieldset className="ai-plain" disabled={testing}>
                  {tab === 'connection' && (
                    <ConnectionTab
                      form={draft}
                      onChange={setDraft}
                      onProvider={(p) => setDraft(switchProvider(draft, p, providers))}
                      providers={providers}
                      saved={saved}
                      apiKey={apiKey}
                      onApiKey={(v) => {
                        setApiKey(v);
                        setKeyRejected(false);
                      }}
                      keyPassword={keyPassword}
                      onKeyPassword={setKeyPassword}
                      errors={shownErrors}
                      keyRejected={keyRejected}
                      onDeleteKey={() => void deleteKey()}
                      onUnlock={unlock}
                      busy={busy}
                    />
                  )}
                  {tab === 'models' && <ModelsTab profileId={saved?.id ?? null} provider={draft.provider} selected={draft.default_model} onSelect={(m) => setDraft({ ...draft, default_model: m })} />}
                  {tab === 'params' && <ParamsTab params={draft.params} onChange={(params) => setDraft({ ...draft, params })} errors={paramErrors} contextLength={contextLength} model={draft.default_model} />}
                  {tab === 'assign' && assignRows && (
                    <AssignmentTab rows={assignRows} onRows={setAssignRows} profiles={profiles} activeId={activeId} pid={pid} policy={policyDraft} onPolicy={setPolicyDraft} policyLoading={policyQ.isLoading} />
                  )}
                  {tab === 'log' && <LogTab profiles={profiles} />}
                </fieldset>
              )}
            </div>
          </main>

          {/* ------------------------------------------------ правая колонка */}
          <aside className="ai-aicm__right" aria-label={tr('aicm.side')}>
            {draft && (
              <>
                <ConnectionTest
                  canTest={!busy && enabled}
                  dirty={profileDirty}
                  testing={testing}
                  result={testResult}
                  error={testError}
                  includeGeneration={includeGen}
                  onIncludeGeneration={setIncludeGen}
                  onRun={() => void runTest()}
                  onCancel={() => testAbort.current?.abort()}
                  onAction={onAction}
                  provider={draft.provider}
                  kind={kind}
                  baseUrl={draft.base_url}
                  model={draft.default_model}
                  models={modelsQ.data?.models ?? []}
                  docsUrl={info?.docs_url}
                />
                <CostEstimate profileId={saved?.id ?? null} kind={kind} model={draft.default_model} maxTokens={draft.params.max_tokens} saved={!!saved && !profileDirty} />
                <IndicatorPreview name={draft.name} model={draft.default_model} status={testing ? 'connecting' : testResult?.status ?? saved?.status ?? 'unconfigured'} />
              </>
            )}
          </aside>
        </div>

        <footer className="ai-aicm__foot">
          <Button variant="ghost" icon={Trash2} onClick={() => setPending({ kind: 'delete' })} disabled={busy || testing} data-testid="aicm-delete">
            {tr('aicm.delete')}
          </Button>
          <Button variant="ghost" icon={Copy} onClick={() => void duplicate()} disabledReason={saved ? undefined : tr('aicm.saveFirst')} disabled={busy}>
            {tr('aicm.duplicate')}
          </Button>
          <Button variant="ghost" icon={Download} onClick={() => void exportProfiles()} data-testid="aicm-export">
            {tr('aicm.export')}
          </Button>
          <span className="ai-grow" />
          {dirty && (
            <span className="ai-small ai-warn" data-testid="aicm-dirty">
              ● {tr('aicm.dirty')}
            </span>
          )}
          <Button onClick={requestClose}>{tr('common.cancel')}</Button>
          <Button onClick={() => void save(false)} loading={busy} disabled={!dirty || testing} data-testid="aicm-save">
            {tr('aicm.save')}
          </Button>
          <Button variant="primary" onClick={() => void save(true)} loading={busy} disabled={testing} data-testid="aicm-save-activate">
            {tr('aicm.saveActivate')}
          </Button>
        </footer>
      </div>

      <Dialog
        open={pending?.kind === 'close' || pending?.kind === 'select'}
        onClose={() => setPending(null)}
        title={tr('aicm.unsavedTitle')}
        description={tr('aicm.unsavedDesc')}
        footer={
          <>
            <Button onClick={() => setPending(null)}>{tr('aicm.keepEditing')}</Button>
            <Button
              variant="danger"
              data-testid="aicm-discard"
              onClick={() => {
                const p = pending;
                setPending(null);
                if (p?.kind === 'close') {
                  setApiKey('');
                  close();
                } else if (p?.kind === 'select') selectProfile(p.id, p.provider);
              }}
            >
              {tr('aicm.discard')}
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
      <Dialog
        open={pending?.kind === 'delete'}
        onClose={() => setPending(null)}
        title={tr('aicm.deleteTitle', { name: draft?.name ?? '' })}
        description={saved ? tr('aicm.deleteDesc') : tr('aicm.deleteDraftDesc')}
        footer={
          <>
            <Button onClick={() => setPending(null)}>{tr('common.cancel')}</Button>
            <Button
              variant="danger"
              data-testid="aicm-delete-confirm"
              onClick={() => {
                setPending(null);
                void doDelete();
              }}
            >
              {tr('aicm.delete')}
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
    </div>,
    document.body,
  );
}
